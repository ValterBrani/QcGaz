// Point d'entrée de la page : chargement des données, filtres, liste, fiche et carte.

import {
  URL_DONNEES,
  CARBURANTS,
  SANS_BANNIERE,
  analyserCollection,
  normaliserCodePostal,
  distanceKm,
  echellePrix,
  classePrix,
  quantile,
} from './donnees.js';
import { obtenirPositionGps, gpsDejaAutorise, IndexLieux, chercherNominatim } from './geo.js';
import { CalculateurTrajets, MAX_DESTINATIONS } from './itineraires.js';
// Historique des prix (courbe sur la fiche, moyennes 7 et 30 jours).
import './historique-ui.js';

// --- Réglages ----------------------------------------------------------------

const TAILLE_PAGE = 50; // stations affichées avant « Afficher plus »
const RAYONS = [2, 5, 10, 20, 50, 100, 0]; // 0 = sans limite
const FUSEAU = 'America/Toronto'; // heure du Québec (heure de l'Est)
const DELAI_AUTO_RAFRAICHISSEMENT = 10 * 60 * 1000; // 10 minutes
const AGE_DONNEES_SUSPECT = 3 * 60 * 60 * 1000; // au-delà de 3 h, on prévient
const CLE_PREFERENCES = 'prix-essence:preferences';
const ECRAN_LARGE = window.matchMedia('(min-width: 960px)');

// Codes courts pour l'URL (?carburant=diesel).
const CODES_CARBURANT = { regulier: 'Régulier', super: 'Super', diesel: 'Diesel' };
const codeCarburant = (c) => Object.keys(CODES_CARBURANT).find((k) => CODES_CARBURANT[k] === c);

const FILTRES_PAR_DEFAUT = {
  carburant: 'Régulier',
  rayon: 10,
  tri: 'prix',
  banniere: '',
  region: '',
  masquerFermees: true,
};

// --- État de la page -----------------------------------------------------------

const etat = {
  /** @type {ReturnType<typeof analyserCollection>['stations']} */
  stations: [],
  /** @type {Map<string, any>} */
  parCle: new Map(),
  /** @type {Date|null} date de génération du fichier par la Régie */
  genereLe: null,
  /** @type {Date|null} dernière vérification réussie */
  verifieLe: null,
  chargement: false,
  erreur: '',
  /** @type {import('./geo.js').Position|null} */
  position: null,
  /** Code postal fourni par le lien (?codepostal=), gardé dans l'URL tant qu'il définit la position. */
  codePostalUrl: null,
  /** @type {Map<string, import('./itineraires.js').Trajet|null>|null} trajets par la route depuis la position */
  trajets: null,
  /** '' | 'chargement' | 'ok' | 'erreur' */
  trajetsStatut: '',
  /** Origine (arrondie) pour laquelle le calcul a échoué : on ne réessaie pas en boucle. */
  trajetsEchec: null,
  filtres: { ...FILTRES_PAR_DEFAUT },
  limite: TAILLE_PAGE,
  /** @type {Array<{station: any, prix: number, distance: number|null, trajet?: import('./itineraires.js').Trajet|null, classe: number}>} */
  resultats: [],
  /** @type {{bas: number, mediane: number, haut: number}|null} échelle de couleur des prix */
  echelle: null,
  sansPrix: 0,
  vue: 'liste',
  /** @type {IndexLieux|null} */
  index: null,
  /** @type {Awaited<ReturnType<typeof import('./carte.js').creerCarte>>|null} */
  carte: null,
  recadrerCarte: true,
};

// --- Raccourcis DOM ------------------------------------------------------------

const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

/**
 * Crée un élément. Le texte est toujours inséré avec textContent :
 * aucune donnée externe n'est interprétée comme du HTML.
 */
function el(balise, attributs = {}, ...enfants) {
  const noeud = document.createElement(balise);
  for (const [nom, valeur] of Object.entries(attributs)) {
    if (valeur === false || valeur == null) continue;
    if (nom === 'classe') noeud.className = valeur;
    else if (nom === 'texte') noeud.textContent = valeur;
    else noeud.setAttribute(nom, valeur === true ? '' : valeur);
  }
  for (const enfant of enfants) {
    if (enfant == null || enfant === false) continue;
    noeud.append(enfant instanceof Node ? enfant : document.createTextNode(String(enfant)));
  }
  return noeud;
}

// --- Mise en forme ---------------------------------------------------------------

const formatPrix = new Intl.NumberFormat('fr-CA', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const formaterPrix = (cents) => `${formatPrix.format(cents)} ¢`;
const formaterEcart = (cents) => `+${formatPrix.format(cents)} ¢`;

function formaterDistance(km) {
  if (km == null) return '';
  if (km < 1) return `${Math.max(10, Math.round((km * 1000) / 10) * 10)} m`;
  if (km < 10) return `${formatPrix.format(km)} km`;
  return `${Math.round(km)} km`;
}

/** Durée de trajet : « 7 min », « 1 h 05 ». */
function formaterDuree(minutes) {
  const total = Math.max(1, Math.round(minutes));
  if (total < 60) return `${total} min`;
  return `${Math.floor(total / 60)} h ${String(total % 60).padStart(2, '0')}`;
}

/** Heure au format HH:MM, à l'heure du Québec. */
function formaterHeure(date) {
  const parties = new Intl.DateTimeFormat('fr-CA', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: FUSEAU,
  }).formatToParts(date);
  const h = parties.find((p) => p.type === 'hour')?.value ?? '00';
  const m = parties.find((p) => p.type === 'minute')?.value ?? '00';
  return `${h}:${m}`;
}

/** « à 10:35 », ou « le 4 décembre à 22:10 » si ce n'est pas aujourd'hui. */
function formaterMoment(date) {
  const jour = (d) => new Intl.DateTimeFormat('fr-CA', { dateStyle: 'short', timeZone: FUSEAU }).format(d);
  if (jour(date) === jour(new Date())) return `à ${formaterHeure(date)}`;
  const date_ = new Intl.DateTimeFormat('fr-CA', { day: 'numeric', month: 'long', timeZone: FUSEAU }).format(date);
  return `le ${date_} à ${formaterHeure(date)}`;
}

const pluriel = (n, mot, motPluriel = `${mot}s`) => `${n.toLocaleString('fr-CA')} ${n > 1 ? motPluriel : mot}`;

// --- Préférences (localStorage) et URL partageable -------------------------------

function lirePreferences() {
  try {
    const brut = JSON.parse(localStorage.getItem(CLE_PREFERENCES) ?? '{}');
    return {
      ...(CARBURANTS.includes(brut.carburant) && { carburant: brut.carburant }),
      ...(RAYONS.includes(brut.rayon) && { rayon: brut.rayon }),
      ...(['prix', 'distance'].includes(brut.tri) && { tri: brut.tri }),
      ...(typeof brut.masquerFermees === 'boolean' && { masquerFermees: brut.masquerFermees }),
    };
  } catch {
    return {};
  }
}

function enregistrerPreferences() {
  const { carburant, rayon, tri, masquerFermees } = etat.filtres;
  try {
    localStorage.setItem(CLE_PREFERENCES, JSON.stringify({ carburant, rayon, tri, masquerFermees }));
  } catch {
    // Stockage indisponible (navigation privée, etc.) : sans conséquence.
  }
}

/**
 * Lit l'URL : filtres (?carburant=diesel&rayon=5&region=…), code postal de départ
 * (?codepostal=G1K) et vue ouverte en premier (?vue=carte).
 * Le code postal qui donne la position (lien ou recherche) est écrit dans l'URL,
 * pour pouvoir partager la page ou la mettre en favori. La position GPS, une ville
 * ou une adresse n'y sont jamais écrites.
 */
function lireUrl() {
  const p = new URLSearchParams(location.search);
  const f = {};
  if (CODES_CARBURANT[p.get('carburant')]) f.carburant = CODES_CARBURANT[p.get('carburant')];
  if (p.has('rayon') && RAYONS.includes(Number(p.get('rayon')))) f.rayon = Number(p.get('rayon'));
  if (['prix', 'distance'].includes(p.get('tri'))) f.tri = p.get('tri');
  if (p.get('banniere')) f.banniere = p.get('banniere');
  if (p.get('region')) f.region = p.get('region');
  if (p.get('fermees') === '1') f.masquerFermees = false;
  return {
    filtres: f,
    station: p.get('station'),
    codePostal: p.get('codepostal')?.trim() || null,
    vue: p.get('vue') === 'carte' ? 'carte' : 'liste',
  };
}

function ecrireUrl(stationOuverte = null) {
  const f = etat.filtres;
  const p = new URLSearchParams();
  if (etat.codePostalUrl) p.set('codepostal', etat.codePostalUrl);
  if (etat.vue === 'carte') p.set('vue', 'carte');
  if (f.carburant !== FILTRES_PAR_DEFAUT.carburant) p.set('carburant', codeCarburant(f.carburant));
  if (f.rayon !== FILTRES_PAR_DEFAUT.rayon) p.set('rayon', String(f.rayon));
  if (f.tri !== FILTRES_PAR_DEFAUT.tri) p.set('tri', f.tri);
  if (f.banniere) p.set('banniere', f.banniere);
  if (f.region) p.set('region', f.region);
  if (!f.masquerFermees) p.set('fermees', '1');
  if (stationOuverte) p.set('station', stationOuverte);
  const requete = p.toString();
  history.replaceState(null, '', `${location.pathname}${requete ? `?${requete}` : ''}`);
}

// --- Chargement des données --------------------------------------------------------

async function chargerDonnees() {
  if (etat.chargement) return;
  etat.chargement = true;
  etat.erreur = '';
  $('bouton-rafraichir').setAttribute('aria-busy', 'true');
  afficherFraicheur();
  try {
    // « no-cache » : le navigateur revalide avec If-None-Match (ETag) et reçoit
    // un simple 304 si le fichier n'a pas changé. Pas d'en-tête ajouté à la main,
    // donc pas de requête CORS préalable.
    const reponse = await fetch(URL_DONNEES, { cache: 'no-cache' });
    if (!reponse.ok) throw new Error(`le serveur a répondu ${reponse.status}`);
    const { genereLe, stations, ignorees } = analyserCollection(await reponse.json());
    if (!stations.length) throw new Error('le fichier ne contient aucune station');
    if (ignorees) console.info(`${ignorees} station(s) ignorée(s) : coordonnées invalides ou doublon.`);

    etat.stations = stations;
    etat.parCle = new Map(stations.map((s) => [s.cle, s]));
    etat.genereLe = genereLe;
    etat.verifieLe = new Date();
    etat.index = new IndexLieux(stations);
    remplirListesDeroulantes();
    remplirSuggestionsVilles();
    calculerEtAfficher();
  } catch (erreur) {
    console.error(erreur);
    etat.erreur = `Impossible de charger les prix (${erreur.message}).`;
  } finally {
    etat.chargement = false;
    $('bouton-rafraichir').removeAttribute('aria-busy');
    afficherFraicheur();
  }
}

function afficherFraicheur() {
  const zone = $('etat-donnees');
  zone.classList.toggle('erreur', Boolean(etat.erreur));
  if (etat.chargement && !etat.genereLe) {
    zone.textContent = 'Chargement des prix…';
    return;
  }
  const morceaux = [];
  if (etat.erreur) morceaux.push(etat.erreur, etat.genereLe ? 'Les prix affichés sont ceux du dernier chargement.' : 'Réessayez avec « Rafraîchir ».');
  if (etat.genereLe) {
    morceaux.push(`Données mises à jour ${formaterMoment(etat.genereLe)}.`);
    if (Date.now() - etat.genereLe.getTime() > AGE_DONNEES_SUSPECT) {
      morceaux.push('Attention : la Régie n’a pas publié de mise à jour depuis plus de 3 heures.');
    }
  }
  if (etat.chargement) morceaux.push('Vérification…');
  else if (etat.verifieLe && !etat.erreur) morceaux.push(`Vérifié à ${formaterHeure(etat.verifieLe)}.`);
  zone.textContent = morceaux.join(' ');
}

function remplirListesDeroulantes() {
  const compter = (cle) => {
    const comptes = new Map();
    for (const s of etat.stations) comptes.set(s[cle], (comptes.get(s[cle]) ?? 0) + 1);
    return [...comptes].sort((a, b) => {
      // « Sans bannière » à la fin, le reste en ordre alphabétique.
      if (a[0] === SANS_BANNIERE) return 1;
      if (b[0] === SANS_BANNIERE) return -1;
      return a[0].localeCompare(b[0], 'fr');
    });
  };
  for (const [id, cle] of [
    ['filtre-banniere', 'banniere'],
    ['filtre-region', 'region'],
  ]) {
    const select = /** @type {HTMLSelectElement} */ ($(id));
    const valeur = etat.filtres[cle];
    const options = compter(cle).map(([nom, n]) => el('option', { value: nom, texte: `${nom} (${n})` }));
    // Une valeur venue de l'URL qui n'existe plus est gardée, marquée « 0 ».
    if (valeur && !options.some((o) => o.value === valeur)) options.push(el('option', { value: valeur, texte: `${valeur} (0)` }));
    select.replaceChildren(el('option', { value: '', texte: 'Toutes' }), ...options);
    select.value = valeur;
  }
}

function remplirSuggestionsVilles() {
  $('villes').replaceChildren(...etat.index.nomsDeVilles().map((v) => el('option', { value: v })));
}

// --- Calcul des résultats ----------------------------------------------------------

/**
 * Applique les filtres pour un carburant et trie le résultat.
 * @param {string} carburant
 */
function filtrer(carburant) {
  const f = etat.filtres;
  const pos = etat.position;
  const resultats = [];
  let sansPrix = 0;
  for (const s of etat.stations) {
    if (f.masquerFermees && !s.ouverte) continue;
    if (f.banniere && s.banniere !== f.banniere) continue;
    if (f.region && s.region !== f.region) continue;
    const distance = pos ? distanceKm(pos.lat, pos.lon, s.lat, s.lon) : null;
    if (pos && f.rayon && distance > f.rayon) continue;
    const p = s.prix[carburant];
    if (!p?.dispo) {
      sansPrix++;
      continue;
    }
    // trajet : objet = calculé par la route ; null = aucun trajet routier ; undefined = pas (encore) calculé.
    const trajet = pos && etat.trajets ? etat.trajets.get(s.cle) : undefined;
    resultats.push({ station: s, prix: p.prix, distance, trajet, classe: 2 });
  }
  const parDistance = f.tri === 'distance' && pos;
  // Tri « Temps de trajet » : d'abord les stations dont le trajet par la route est connu
  // (par durée), puis celles pas encore calculées (à vol d'oiseau), puis les inaccessibles.
  const groupe = (r) => (r.trajet ? 0 : r.trajet === undefined ? 1 : 2);
  resultats.sort((a, b) =>
    parDistance
      ? groupe(a) - groupe(b) || (a.trajet && b.trajet ? a.trajet.minutes - b.trajet.minutes : a.distance - b.distance) || a.prix - b.prix
      : a.prix - b.prix || (a.distance ?? 0) - (b.distance ?? 0) || a.station.nom.localeCompare(b.station.nom, 'fr'),
  );
  return { resultats, sansPrix };
}

// --- Trajets par la route ------------------------------------------------------------

const calculateurTrajets = new CalculateurTrajets();

/**
 * Demande les trajets par la route des stations les plus proches (au plus 100,
 * en une requête). Les stations déjà calculées ne sont pas redemandées.
 */
function majTrajets() {
  const pos = etat.position;
  if (!pos || !etat.resultats.length) return;
  const cle = CalculateurTrajets.cle(pos);
  if (etat.trajetsEchec === cle) return;
  const proches = [...etat.resultats].sort((a, b) => a.distance - b.distance).slice(0, MAX_DESTINATIONS);
  const manquantes = proches.filter((r) => r.trajet === undefined).map((r) => r.station);
  if (!manquantes.length) return;

  etat.trajetsStatut = 'chargement';
  afficherListe();
  const toujoursLaMeme = () => etat.position && CalculateurTrajets.cle(etat.position) === cle;
  calculateurTrajets
    .demander(pos, manquantes)
    .then((trajets) => {
      if (!toujoursLaMeme()) return;
      etat.trajets = trajets;
      etat.trajetsStatut = 'ok';
      calculerEtAfficher();
    })
    .catch((erreur) => {
      if (!toujoursLaMeme()) return; // la position a changé entre-temps
      console.warn('Trajets par la route indisponibles :', erreur);
      etat.trajetsEchec = cle;
      etat.trajetsStatut = 'erreur';
      afficherListe();
    });
}

function calculerEtAfficher() {
  const { resultats, sansPrix } = filtrer(etat.filtres.carburant);
  etat.echelle = echellePrix(resultats.map((r) => r.prix));
  for (const r of resultats) r.classe = classePrix(r.prix, etat.echelle);
  etat.resultats = resultats;
  etat.sansPrix = sansPrix;
  afficherListe();
  afficherCarte();
  // Point d'extension : la tendance des prix (historique) se met à jour.
  document.dispatchEvent(new CustomEvent('resultats-affiches', { detail: { carburant: etat.filtres.carburant, region: etat.filtres.region } }));
  majTrajets();
}

// --- Liste ---------------------------------------------------------------------------

function afficherListe() {
  const f = etat.filtres;
  const pos = etat.position;
  const { resultats } = etat;

  // Titre
  const lieu = pos ? (pos.source === 'gps' ? 'de vous' : `de ${pos.libelle}`) : null;
  let titre;
  if (pos && f.tri === 'distance') titre = `Les plus proches ${lieu}`;
  else if (pos) titre = `Les moins chères près ${lieu}`;
  else if (f.region) titre = `Les moins chères — ${f.region}`;
  else titre = 'Les moins chères au Québec';
  $('titre-liste').textContent = `${titre} · ${f.carburant}`;

  // Résumé
  const resume = [];
  if (resultats.length) {
    const prix = resultats.map((r) => r.prix).sort((a, b) => a - b);
    const zone = pos ? (f.rayon ? ` dans un rayon de ${f.rayon} km (à vol d'oiseau)` : '') : f.region ? '' : ' au Québec';
    resume.push(`${pluriel(resultats.length, 'station')}${zone}`);
    resume.push(`de ${formaterPrix(prix[0])} à ${formaterPrix(prix[prix.length - 1])}`);
    resume.push(`médiane ${formaterPrix(quantile(prix, 0.5))}`);
  }
  if (etat.sansPrix) resume.push(`${pluriel(etat.sansPrix, 'station')} sans prix pour ce carburant (non affichées)`);
  if (!pos) resume.push('Localisez-vous pour voir les distances');
  else if (resultats.length) {
    const statut = {
      chargement: 'calcul des trajets par la route…',
      ok:
        resultats.length > MAX_DESTINATIONS
          ? `temps de trajet par la route (sans circulation) pour les ${MAX_DESTINATIONS} plus proches`
          : 'temps de trajet par la route (sans circulation)',
      erreur: "trajets par la route indisponibles : distances à vol d'oiseau (≈)",
    }[etat.trajetsStatut];
    if (statut) resume.push(statut);
  }
  $('resume').textContent = resume.join(' · ');

  // Option « Distance » utilisable seulement avec une position.
  const optionDistance = /** @type {HTMLSelectElement} */ ($('filtre-tri')).querySelector('option[value="distance"]');
  optionDistance.disabled = !pos;

  // Éléments de la liste
  const meilleur = resultats.reduce((min, r) => Math.min(min, r.prix), Infinity);
  const visibles = resultats.slice(0, etat.limite);
  $('liste-stations').replaceChildren(...visibles.map((r, i) => elementStation(r, i + 1, meilleur)));

  const restant = resultats.length - visibles.length;
  const boutonPlus = $('bouton-plus');
  boutonPlus.hidden = restant <= 0;
  boutonPlus.textContent = `Afficher ${Math.min(TAILLE_PAGE, restant)} stations de plus (${restant.toLocaleString('fr-CA')} restantes)`;

  // Liste vide : on propose d'élargir le rayon ou de retirer les filtres.
  const vide = $('liste-vide');
  vide.hidden = resultats.length > 0 || !etat.stations.length;
  if (!vide.hidden) {
    const prochainRayon = RAYONS.find((r) => r > f.rayon) ?? 0;
    const actions = [];
    if (pos && f.rayon) {
      actions.push(
        el('button', { type: 'button', classe: 'bouton bouton-petit', 'data-rayon': String(prochainRayon) }, prochainRayon ? `Élargir à ${prochainRayon} km` : 'Retirer la limite de distance'),
      );
    }
    if (f.banniere || f.region) actions.push(el('button', { type: 'button', classe: 'bouton bouton-petit', 'data-reinitialiser': '' }, 'Retirer bannière et région'));
    vide.replaceChildren(el('span', { texte: 'Aucune station ne correspond à ces critères. ' }), ...actions);
  }

  majCompteFiltres();
}

function elementStation(r, rang, meilleur) {
  const s = r.station;
  const ecart = r.prix - meilleur;
  return el(
    'li',
    {},
    el(
      'button',
      { type: 'button', classe: 'station', 'data-cle': s.cle },
      el('span', { classe: 'station-rang', 'aria-hidden': 'true', texte: String(rang) }),
      el('span', { classe: `station-prix classe-${r.classe}` }, el('span', { classe: 'pastille-classe', 'aria-hidden': 'true' }), formaterPrix(r.prix)),
      el(
        'span',
        { classe: 'station-infos' },
        el('span', { classe: 'station-nom' }, el('strong', { texte: s.banniere }), s.ville ? ` · ${s.ville}` : ''),
        el('span', { classe: 'station-adresse', texte: s.adresse }),
        !s.ouverte ? el('span', { classe: 'etiquette-fermee', texte: s.statut }) : null,
      ),
      el(
        'span',
        { classe: 'station-cote' },
        ...elementsTrajet(r),
        el('span', { classe: 'station-ecart', texte: ecart > 0.05 ? formaterEcart(ecart) : 'meilleur prix' }),
      ),
    ),
  );
}

/**
 * Distance affichée à droite d'une station : temps et kilomètres par la route
 * quand ils sont connus, sinon « ≈ » et la distance à vol d'oiseau.
 */
function elementsTrajet(r) {
  if (r.distance == null) return [];
  if (r.trajet) {
    return [
      el('span', { classe: 'station-distance', texte: formaterDuree(r.trajet.minutes) }),
      el('span', { classe: 'station-km', title: 'par la route', texte: formaterDistance(r.trajet.km) }),
    ];
  }
  const titre = r.trajet === null ? "aucun trajet routier trouvé ; distance à vol d'oiseau" : "distance à vol d'oiseau";
  return [el('span', { classe: 'station-distance', title: titre, texte: `≈ ${formaterDistance(r.distance)}` })];
}

function majCompteFiltres() {
  const f = etat.filtres;
  const n = (f.banniere ? 1 : 0) + (f.region ? 1 : 0) + (f.masquerFermees ? 0 : 1);
  $('compte-filtres').textContent = n ? `(${n} actif${n > 1 ? 's' : ''})` : '';
}

// --- Fiche station ---------------------------------------------------------------------

function ouvrirFiche(cle) {
  const s = etat.parCle.get(cle);
  if (!s) return;
  const dialogue = /** @type {HTMLDialogElement} */ ($('fiche'));

  $('fiche-banniere').textContent = s.banniere;
  $('fiche-titre').textContent = s.nom;
  $('fiche-adresse').textContent = [s.adresse, s.codePostal].filter(Boolean).join(' · ');

  const details = [s.region, s.ouverte ? 'Ouverte' : s.statut];
  if (etat.position) {
    const lieu = etat.position.source === 'gps' ? 'de vous' : `de ${etat.position.libelle}`;
    const trajet = etat.trajets?.get(s.cle);
    if (trajet) {
      details.push(`à ${formaterDuree(trajet.minutes)} ${lieu} par la route (${formaterDistance(trajet.km)}, sans circulation)`);
    } else {
      details.push(`à ${formaterDistance(distanceKm(etat.position.lat, etat.position.lon, s.lat, s.lon))} ${lieu} (à vol d'oiseau)`);
    }
  }
  $('fiche-details').textContent = details.join(' · ');

  // Prix de chaque carburant, avec le rang parmi les stations filtrées.
  $('fiche-prix').replaceChildren(
    ...CARBURANTS.map((carburant) => {
      const p = s.prix[carburant];
      let rang = '—';
      if (p.dispo) {
        const { resultats } = filtrer(carburant);
        const tries = [...resultats].sort((a, b) => a.prix - b.prix);
        const position = tries.findIndex((r) => r.prix >= p.prix);
        if (position >= 0 && tries.some((r) => r.station.cle === cle)) rang = `${position + 1}${position === 0 ? 're' : 'e'} sur ${tries.length}`;
      }
      return el(
        'tr',
        { classe: carburant === etat.filtres.carburant ? 'carburant-choisi' : '' },
        el('th', { scope: 'row', texte: carburant }),
        el('td', { classe: 'prix', texte: p.dispo ? formaterPrix(p.prix) : 'Non disponible' }),
        el('td', { texte: rang }),
      );
    }),
  );

  const destination = `${s.lat.toFixed(6)},${s.lon.toFixed(6)}`;
  $('fiche-google').setAttribute('href', `https://www.google.com/maps/dir/?api=1&destination=${destination}`);
  $('fiche-apple').setAttribute('href', `https://maps.apple.com/?daddr=${destination}&dirflg=d`);
  $('fiche-carte').dataset.cle = cle;

  // Point d'extension : l'historique des prix (2e étape) se branche ici.
  document.dispatchEvent(new CustomEvent('fiche-ouverte', { detail: { station: s, carburant: etat.filtres.carburant } }));

  ecrireUrl(cle);
  if (!dialogue.open) dialogue.showModal();
}

// --- Carte ---------------------------------------------------------------------------------

function carteVisible() {
  return ECRAN_LARGE.matches || etat.vue === 'carte';
}

let creationCarte = null;

/** Crée la carte au premier affichage (chargement paresseux de Leaflet). */
async function assurerCarte() {
  if (etat.carte) return etat.carte;
  creationCarte ??= import('./carte.js')
    .then(({ creerCarte }) => creerCarte($('carte'), { onSelection: ouvrirFiche, formaterPrix }))
    .then((carte) => {
      etat.carte = carte;
      etat.recadrerCarte = true;
      return carte;
    })
    .catch((erreur) => {
      creationCarte = null;
      $('carte').replaceChildren(el('p', { classe: 'erreur-carte', texte: erreur.message }));
      throw erreur;
    });
  return creationCarte;
}

async function afficherCarte() {
  if (!carteVisible() || !etat.stations.length) return;
  try {
    const carte = await assurerCarte();
    carte.redimensionner();
    carte.afficherStations(etat.resultats, etat.echelle);
    carte.afficherPosition(etat.position, etat.filtres.rayon);
    if (etat.recadrerCarte) {
      carte.recadrer(etat.position, etat.filtres.rayon);
      etat.recadrerCarte = false;
    }
  } catch {
    // Message déjà affiché dans la zone de la carte.
  }
}

function changerVue(vue) {
  etat.vue = vue;
  document.body.dataset.vue = vue;
  $('vue-liste').setAttribute('aria-pressed', String(vue === 'liste'));
  $('vue-carte').setAttribute('aria-pressed', String(vue === 'carte'));
  afficherCarte();
}

/** Amène la bascule Liste / Carte en haut de l'écran, pour voir la vue choisie (mobile). */
function montrerVue() {
  document.querySelector('.bascule-vues').scrollIntoView({ block: 'start' });
}

// --- Position ---------------------------------------------------------------------------------

/**
 * @param {import('./geo.js').Position|null} position
 * @param {{codePostalUrl?: string|null}} [options] code postal qui donne la position (lien ou recherche), écrit dans l'URL
 */
function definirPosition(position, { codePostalUrl = null } = {}) {
  etat.position = position;
  etat.limite = TAILLE_PAGE;
  etat.recadrerCarte = true;
  // Nouvelle position : les trajets par la route sont à recalculer.
  etat.trajets = null;
  etat.trajetsStatut = '';
  etat.trajetsEchec = null;
  const zone = $('position-actuelle');
  zone.classList.remove('erreur');
  if (position) {
    const origine = { gps: 'position GPS', ville: 'ville', 'code-postal': 'code postal', nominatim: 'adresse' }[position.source];
    zone.replaceChildren(
      el('span', {}, 'Autour de : ', el('strong', { texte: position.source === 'gps' ? 'votre position' : position.libelle }), ` (${origine})`),
      el('button', { type: 'button', classe: 'bouton-lien', id: 'bouton-effacer-position' }, 'Effacer'),
    );
    zone.hidden = false;
  } else {
    zone.hidden = true;
  }
  // Une autre position (GPS, recherche, « Effacer ») retire le code postal du lien.
  if (etat.codePostalUrl !== codePostalUrl) {
    etat.codePostalUrl = codePostalUrl;
    ecrireUrl();
  }
  calculerEtAfficher();
}

function afficherErreurPosition(message) {
  const zone = $('position-actuelle');
  zone.classList.add('erreur');
  zone.textContent = message;
  zone.hidden = false;
}

async function localiser() {
  const bouton = $('bouton-gps');
  bouton.setAttribute('aria-busy', 'true');
  bouton.disabled = true;
  try {
    definirPosition(await obtenirPositionGps());
  } catch (erreur) {
    afficherErreurPosition(erreur.message);
    $('champ-recherche').focus();
  } finally {
    bouton.removeAttribute('aria-busy');
    bouton.disabled = false;
  }
}

async function rechercher(requete) {
  if (!requete.trim()) return;
  // Un code postal cherché reste dans l'adresse (?codepostal=G1K1A1) ; une ville ou une adresse, non.
  const options = { codePostalUrl: normaliserCodePostal(requete) };
  // 1) Ville ou code postal connus des données : instantané, sans réseau.
  const locale = etat.index?.chercher(requete);
  if (locale) {
    definirPosition(locale, options);
    return;
  }
  // 2) Sinon, adresse via Nominatim (une requête, à la demande seulement).
  const zone = $('position-actuelle');
  zone.classList.remove('erreur');
  zone.textContent = `Recherche de « ${requete} »…`;
  zone.hidden = false;
  try {
    const position = await chercherNominatim(requete);
    if (position) definirPosition(position, options);
    else afficherErreurPosition(`Aucun lieu trouvé au Québec pour « ${requete} ». Essayez une ville ou un code postal.`);
  } catch (erreur) {
    afficherErreurPosition(erreur.message);
  }
}

// --- Filtres ------------------------------------------------------------------------------------

function appliquerFiltresAuxControles() {
  const f = etat.filtres;
  for (const radio of document.querySelectorAll('input[name="carburant"]')) radio.checked = radio.value === f.carburant;
  $('filtre-rayon').value = String(f.rayon);
  $('filtre-tri').value = f.tri;
  $('filtre-banniere').value = f.banniere;
  $('filtre-region').value = f.region;
  $('filtre-fermees').checked = f.masquerFermees;
  if (f.banniere || f.region || !f.masquerFermees) $('filtre-banniere').closest('details').open = true;
}

function changerFiltres(modifs, { recadrer = false } = {}) {
  Object.assign(etat.filtres, modifs);
  etat.limite = TAILLE_PAGE;
  if (recadrer) etat.recadrerCarte = true;
  appliquerFiltresAuxControles();
  enregistrerPreferences();
  ecrireUrl();
  calculerEtAfficher();
}

// --- Branchement des événements -------------------------------------------------------------------

function brancherEvenements() {
  $('bouton-gps').addEventListener('click', localiser);
  $('form-recherche').addEventListener('submit', (e) => {
    e.preventDefault();
    rechercher(/** @type {HTMLInputElement} */ ($('champ-recherche')).value);
  });
  $('position-actuelle').addEventListener('click', (e) => {
    if (e.target.closest('#bouton-effacer-position')) definirPosition(null);
  });

  for (const radio of document.querySelectorAll('input[name="carburant"]')) {
    radio.addEventListener('change', () => changerFiltres({ carburant: radio.value }));
  }
  $('filtre-rayon').addEventListener('change', (e) => changerFiltres({ rayon: Number(e.target.value) }, { recadrer: true }));
  $('filtre-tri').addEventListener('change', (e) => changerFiltres({ tri: e.target.value }));
  $('filtre-banniere').addEventListener('change', (e) => changerFiltres({ banniere: e.target.value }, { recadrer: !etat.position }));
  $('filtre-region').addEventListener('change', (e) => changerFiltres({ region: e.target.value }, { recadrer: !etat.position }));
  $('filtre-fermees').addEventListener('change', (e) => changerFiltres({ masquerFermees: e.target.checked }));
  $('bouton-reinitialiser').addEventListener('click', () =>
    changerFiltres({ banniere: '', region: '', masquerFermees: true }, { recadrer: !etat.position }),
  );

  $('liste-vide').addEventListener('click', (e) => {
    const bouton = e.target.closest('button');
    if (!bouton) return;
    if (bouton.dataset.rayon != null) changerFiltres({ rayon: Number(bouton.dataset.rayon) }, { recadrer: true });
    if (bouton.hasAttribute('data-reinitialiser')) changerFiltres({ banniere: '', region: '' }, { recadrer: !etat.position });
  });

  $('liste-stations').addEventListener('click', (e) => {
    const bouton = e.target.closest('button.station');
    if (bouton) ouvrirFiche(bouton.dataset.cle);
  });
  $('bouton-plus').addEventListener('click', () => {
    etat.limite += TAILLE_PAGE;
    afficherListe();
  });

  $('bouton-rafraichir').addEventListener('click', chargerDonnees);

  const basculer = (vue) => {
    changerVue(vue);
    ecrireUrl();
    montrerVue();
  };
  $('vue-liste').addEventListener('click', () => basculer('liste'));
  $('vue-carte').addEventListener('click', () => basculer('carte'));
  ECRAN_LARGE.addEventListener('change', () => afficherCarte());

  const dialogue = /** @type {HTMLDialogElement} */ ($('fiche'));
  $('fiche-fermer').addEventListener('click', () => dialogue.close());
  dialogue.addEventListener('close', () => ecrireUrl());
  // Clic sur le fond (hors du contenu) : ferme la fiche.
  dialogue.addEventListener('click', (e) => {
    if (e.target === dialogue) dialogue.close();
  });
  $('fiche-carte').addEventListener('click', async () => {
    const cle = $('fiche-carte').dataset.cle;
    dialogue.close();
    if (!ECRAN_LARGE.matches) changerVue('carte');
    try {
      const carte = await assurerCarte();
      await afficherCarte();
      carte.centrerSur(cle);
    } catch {
      // Message déjà affiché.
    }
  });

  // Rafraîchit en revenant sur l'onglet si les données ont plus de 10 minutes,
  // et toutes les 10 minutes tant que la page est visible.
  const rafraichirSiAncien = () => {
    if (document.visibilityState !== 'visible' || !etat.verifieLe) return;
    if (Date.now() - etat.verifieLe.getTime() > DELAI_AUTO_RAFRAICHISSEMENT) chargerDonnees();
    else afficherFraicheur();
  };
  document.addEventListener('visibilitychange', rafraichirSiAncien);
  setInterval(rafraichirSiAncien, 60 * 1000);
}

// --- Démarrage ----------------------------------------------------------------------------------------

async function demarrer() {
  const depuisUrl = lireUrl();
  etat.filtres = { ...FILTRES_PAR_DEFAUT, ...lirePreferences(), ...depuisUrl.filtres };
  appliquerFiltresAuxControles();
  // La carte est gérée en CSS : on retire « hidden » (présent pour le cas sans JavaScript).
  $('section-carte').hidden = false;
  changerVue(depuisUrl.vue);
  brancherEvenements();
  // Lien « ?vue=carte » sur mobile : on amène la carte à l'écran, sous la recherche et les filtres.
  const carteEnPremier = depuisUrl.vue === 'carte' && !ECRAN_LARGE.matches;
  if (carteEnPremier) montrerVue();

  await chargerDonnees();
  if (depuisUrl.codePostal) {
    const code = normaliserCodePostal(depuisUrl.codePostal);
    if (code) await rechercher(`${code.slice(0, 3)} ${code.slice(3)}`.trim());
    else afficherErreurPosition(`Le code postal du lien (« ${depuisUrl.codePostal} ») n'est pas valide. Exemple : G1K ou G1K 1A1.`);
    // La ligne « Autour de… » a décalé la page ; en cas d'erreur, on remonte pour la montrer.
    if (carteEnPremier) etat.position ? montrerVue() : window.scrollTo({ top: 0 });
  }
  if (depuisUrl.station && etat.parCle.has(depuisUrl.station)) ouvrirFiche(depuisUrl.station);

  // Si la géolocalisation est déjà autorisée, on s'en sert sans rien demander,
  // sauf si le lien impose déjà un code postal.
  if (!depuisUrl.codePostal && (await gpsDejaAutorise())) localiser();
}

demarrer();
