// Localisation de l'utilisateur : GPS du navigateur, recherche locale
// (ville ou code postal tirés des données de la Régie) et, en dernier recours,
// recherche d'adresse avec Nominatim (OpenStreetMap).

import { normaliserVille } from './donnees.js';

/**
 * @typedef {{lat: number, lon: number, libelle: string, source: 'gps'|'ville'|'code-postal'|'nominatim'}} Position
 */

/**
 * Demande la position au navigateur.
 * @returns {Promise<Position>}
 */
export function obtenirPositionGps() {
  return new Promise((resoudre, rejeter) => {
    if (!('geolocation' in navigator)) {
      rejeter(new Error("Votre navigateur ne permet pas la géolocalisation."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resoudre({
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          libelle: 'votre position',
          source: 'gps',
        }),
      (erreur) => {
        const messages = {
          1: "Accès à la position refusé. Cherchez plutôt une ville ou un code postal.",
          2: "Position introuvable pour le moment. Cherchez plutôt une ville ou un code postal.",
          3: "La géolocalisation a pris trop de temps. Réessayez ou cherchez une ville.",
        };
        rejeter(new Error(messages[erreur.code] ?? "Géolocalisation impossible."));
      },
      { enableHighAccuracy: false, timeout: 12000, maximumAge: 5 * 60 * 1000 },
    );
  });
}

/** Vrai si l'utilisateur a déjà autorisé la géolocalisation (pas de fenêtre surprise). */
export async function gpsDejaAutorise() {
  try {
    const etat = await navigator.permissions?.query({ name: 'geolocation' });
    return etat?.state === 'granted';
  } catch {
    return false;
  }
}

/** Moyenne des coordonnées d'un groupe de stations. */
function centre(stations) {
  const lat = stations.reduce((s, x) => s + x.lat, 0) / stations.length;
  const lon = stations.reduce((s, x) => s + x.lon, 0) / stations.length;
  return { lat, lon };
}

/**
 * Index de recherche construit à partir des stations elles-mêmes :
 * on retrouve une ville ou un code postal sans aucun appel réseau.
 */
export class IndexLieux {
  /** @param {Array<{ville: string, codePostal: string, lat: number, lon: number}>} stations */
  constructor(stations) {
    /** @type {Map<string, {nom: string, stations: any[]}>} */
    this.villes = new Map();
    /** @type {Map<string, any[]>} */
    this.codes = new Map();
    for (const s of stations) {
      if (s.ville) {
        const cle = normaliserVille(s.ville);
        if (!this.villes.has(cle)) this.villes.set(cle, { nom: s.ville, stations: [] });
        this.villes.get(cle).stations.push(s);
      }
      const code = s.codePostal.replace(/\s/g, '');
      if (/^[A-Z]\d[A-Z]\d[A-Z]\d$/.test(code)) {
        for (const c of [code, code.slice(0, 3)]) {
          if (!this.codes.has(c)) this.codes.set(c, []);
          this.codes.get(c).push(s);
        }
      }
    }
  }

  /** Noms de villes triés, pour les suggestions du champ de recherche. */
  nomsDeVilles() {
    return [...this.villes.values()].map((v) => v.nom).sort((a, b) => a.localeCompare(b, 'fr'));
  }

  /**
   * Cherche une ville ou un code postal connu.
   * @param {string} requete
   * @returns {Position|null}
   */
  chercher(requete) {
    const texte = requete.trim();
    const code = texte.toUpperCase().replace(/\s/g, '');
    // Code postal complet (« G5L 1A1 ») ou région de tri d'acheminement (« G5L »).
    if (/^[A-Z]\d[A-Z](\d[A-Z]\d)?$/.test(code)) {
      const trouve = this.codes.get(code) ?? this.codes.get(code.slice(0, 3));
      if (trouve?.length) {
        return { ...centre(trouve), libelle: code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code, source: 'code-postal' };
      }
      return null;
    }
    const ville = this.villes.get(normaliserVille(texte));
    if (ville) return { ...centre(ville.stations), libelle: ville.nom, source: 'ville' };
    return null;
  }
}

// --- Nominatim -------------------------------------------------------------
// Règles d'usage : https://operations.osmfoundation.org/policies/nominatim/
//  - au plus 1 requête par seconde, jamais de recherche « à chaque frappe » ;
//  - résultats mis en cache ; attribution OpenStreetMap affichée dans la page.
// Le navigateur envoie l'en-tête Referer, qui identifie le site.

const URL_NOMINATIM = 'https://nominatim.openstreetmap.org/search';
// Boîte du Québec (ouest, nord, est, sud) pour limiter les résultats.
const BOITE_QUEBEC = '-79.8,62.6,-57.1,44.9';
const cacheNominatim = new Map();
let dernierAppel = 0;

/**
 * Cherche une adresse avec Nominatim, une seule requête à la fois.
 * @param {string} requete
 * @returns {Promise<Position|null>}
 */
export async function chercherNominatim(requete) {
  const cle = requete.trim().toLowerCase();
  if (cacheNominatim.has(cle)) return cacheNominatim.get(cle);

  // Respect du délai d'une seconde entre deux appels.
  const attente = dernierAppel + 1100 - Date.now();
  if (attente > 0) await new Promise((r) => setTimeout(r, attente));
  dernierAppel = Date.now();

  const params = new URLSearchParams({
    q: requete.trim(),
    format: 'jsonv2',
    countrycodes: 'ca',
    viewbox: BOITE_QUEBEC,
    bounded: '1',
    limit: '1',
    'accept-language': 'fr',
  });
  const reponse = await fetch(`${URL_NOMINATIM}?${params}`, { headers: { Accept: 'application/json' } });
  if (!reponse.ok) throw new Error(`La recherche d'adresse a échoué (code ${reponse.status}).`);
  const resultats = await reponse.json();
  const premier = Array.isArray(resultats) ? resultats[0] : null;
  const position = premier
    ? {
        lat: Number(premier.lat),
        lon: Number(premier.lon),
        // On affiche ce que la personne a tapé : le nom renvoyé par Nominatim
        // commence souvent par un commerce voisin, ce qui prête à confusion.
        libelle: requete.trim(),
        source: /** @type {const} */ ('nominatim'),
      }
    : null;
  cacheNominatim.set(cle, position);
  return position;
}
