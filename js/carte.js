// Carte Leaflet, chargée seulement quand on l'affiche (la liste reste rapide).
// Leaflet vient d'un CDN, version épinglée, avec empreinte d'intégrité (SRI).

const LEAFLET = {
  css: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  cssSri: 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=',
  js: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
  jsSri: 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=',
};

/**
 * Couleurs des 5 classes de prix (échelle divergente, sûre pour les daltoniens) :
 * bleu = parmi les moins chers, gris = autour de la médiane, rouge = parmi les plus chers.
 */
export const COULEURS_CLASSES = ['#1757ac', '#84b9f3', '#bdbdbd', '#f0948a', '#b3261e'];

let promesseLeaflet = null;

/** Charge Leaflet (CSS + JS) une seule fois. */
function chargerLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  promesseLeaflet ??= new Promise((resoudre, rejeter) => {
    const lien = document.createElement('link');
    lien.rel = 'stylesheet';
    lien.href = LEAFLET.css;
    lien.integrity = LEAFLET.cssSri;
    lien.crossOrigin = 'anonymous';
    document.head.append(lien);

    const script = document.createElement('script');
    script.src = LEAFLET.js;
    script.integrity = LEAFLET.jsSri;
    script.crossOrigin = 'anonymous';
    script.onload = () => resoudre(window.L);
    script.onerror = () => {
      promesseLeaflet = null;
      rejeter(new Error('Impossible de charger la carte (Leaflet). Vérifiez votre connexion.'));
    };
    document.head.append(script);
  });
  return promesseLeaflet;
}

/**
 * Crée la carte dans un conteneur.
 * @param {HTMLElement} conteneur
 * @param {{onSelection: (cle: string) => void, formaterPrix: (p: number) => string}} options
 */
export async function creerCarte(conteneur, options) {
  const L = await chargerLeaflet();

  const carte = L.map(conteneur, { preferCanvas: true, zoomControl: true }).setView([46.8, -71.5], 6);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(carte);

  const rendu = L.canvas({ padding: 0.5, tolerance: 6 });
  const coucheStations = L.layerGroup().addTo(carte);
  const couchePosition = L.layerGroup().addTo(carte);
  /** @type {Map<string, any>} */
  const marqueurs = new Map();

  // Légende : du moins cher au plus cher, avec les seuils réels.
  const legende = L.control({ position: 'bottomleft' });
  let elementLegende;
  legende.onAdd = () => {
    elementLegende = L.DomUtil.create('div', 'legende-carte');
    L.DomEvent.disableClickPropagation(elementLegende);
    return elementLegende;
  };
  legende.addTo(carte);

  return {
    /**
     * Affiche les stations filtrées.
     * @param {Array<{station: any, prix: number, classe: number}>} resultats
     * @param {{bas: number, mediane: number, haut: number}} echelle échelle de couleur
     */
    afficherStations(resultats, echelle) {
      coucheStations.clearLayers();
      marqueurs.clear();
      // Les plus chères d'abord : les moins chères sont dessinées par-dessus.
      const ordre = [...resultats].sort((a, b) => b.prix - a.prix);
      for (const r of ordre) {
        const s = r.station;
        const marqueur = L.circleMarker([s.lat, s.lon], {
          renderer: rendu,
          radius: 7,
          color: '#1f1f1f',
          weight: 1,
          fillColor: COULEURS_CLASSES[r.classe],
          fillOpacity: 1,
        });
        // Contenu construit avec textContent (jamais de HTML venant des données),
        // et seulement au survol, pour rester léger avec 2 500 stations.
        marqueur.bindTooltip(
          () => {
            const bulle = document.createElement('div');
            const ligne1 = document.createElement('strong');
            ligne1.textContent = `${options.formaterPrix(r.prix)} · ${s.banniere}`;
            const ligne2 = document.createElement('div');
            ligne2.textContent = s.adresse;
            bulle.append(ligne1, ligne2);
            return bulle;
          },
          { direction: 'top', offset: [0, -6] },
        );
        marqueur.on('click', () => options.onSelection(s.cle));
        marqueur.addTo(coucheStations);
        marqueurs.set(s.cle, marqueur);
      }
      majLegende(echelle, resultats.length);
    },

    /** Affiche la position de recherche et le cercle du rayon. */
    afficherPosition(position, rayonKm) {
      couchePosition.clearLayers();
      if (!position) return;
      if (rayonKm) {
        L.circle([position.lat, position.lon], {
          radius: rayonKm * 1000,
          color: '#1757ac',
          weight: 1.5,
          dashArray: '4 4',
          fill: false,
          interactive: false,
        }).addTo(couchePosition);
      }
      L.circleMarker([position.lat, position.lon], {
        radius: 8,
        color: '#ffffff',
        weight: 3,
        fillColor: '#6a4ce2',
        fillOpacity: 1,
        interactive: false,
      }).addTo(couchePosition);
    },

    /** Recadre sur la zone utile : le rayon autour de la position, sinon les stations. */
    recadrer(position, rayonKm) {
      if (position && rayonKm) {
        carte.fitBounds(L.latLng(position.lat, position.lon).toBounds(rayonKm * 2000), { padding: [16, 16] });
      } else if (position) {
        carte.setView([position.lat, position.lon], 12);
      } else if (marqueurs.size) {
        carte.fitBounds(L.featureGroup([...marqueurs.values()]).getBounds(), { padding: [16, 16], maxZoom: 14 });
      }
    },

    /** Centre la carte sur une station et affiche son infobulle. */
    centrerSur(cle) {
      const m = marqueurs.get(cle);
      if (!m) return;
      carte.setView(m.getLatLng(), Math.max(carte.getZoom(), 15));
      m.openTooltip();
    },

    /** À appeler quand le conteneur change de taille ou redevient visible. */
    redimensionner() {
      carte.invalidateSize();
    },
  };

  function majLegende(echelle, nombre) {
    if (!elementLegende) return;
    elementLegende.replaceChildren();
    const titre = document.createElement('p');
    titre.className = 'legende-titre';
    titre.textContent = nombre
      ? `${nombre} station${nombre > 1 ? 's' : ''} · médiane ${options.formaterPrix(echelle.mediane)}`
      : 'Aucune station';
    elementLegende.append(titre);
    if (!nombre) return;
    const libelles = ['bien sous la médiane', 'sous la médiane', 'à la médiane', 'au-dessus de la médiane', 'bien au-dessus de la médiane'];
    const rangee = document.createElement('div');
    rangee.className = 'legende-echelle';
    COULEURS_CLASSES.forEach((couleur, i) => {
      const pastille = document.createElement('span');
      pastille.className = 'pastille';
      pastille.style.background = couleur;
      pastille.title = libelles[i];
      rangee.append(pastille);
    });
    const bornes = document.createElement('p');
    bornes.className = 'legende-bornes';
    const bas = document.createElement('span');
    bas.textContent = 'moins cher';
    const haut = document.createElement('span');
    haut.textContent = 'plus cher';
    bornes.append(bas, haut);
    elementLegende.append(rangee, bornes);
  }
}
