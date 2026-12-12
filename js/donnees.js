// Lecture et nettoyage des données de la Régie de l'énergie du Québec.
//
// Ce module est « pur » : aucune dépendance au DOM. Il est utilisé par la page
// (navigateur) et peut aussi être importé par Node (tests, scripts d'historique),
// ce qui garantit que la clé de station est calculée partout de la même façon.

/** Fichier publié par la Régie : GeoJSON compressé (le navigateur décompresse seul). */
export const URL_DONNEES = 'https://regieessencequebec.ca/stations.geojson.gz';

/** Types de carburant, dans l'ordre d'affichage. */
export const CARBURANTS = ['Régulier', 'Super', 'Diesel'];

/** Valeur de `Status` pour une station ouverte. */
export const STATUT_OUVERT = 'En opération';

/** Libellé commun pour les stations sans bannière (null, « Aucun », « Indépendant »). */
export const SANS_BANNIERE = 'Sans bannière';

// Boîte englobante généreuse du Québec : écarte les coordonnées absurdes
// (le fichier contient par exemple une station de test placée en 0,0).
const LIMITES_QUEBEC = { latMin: 44, latMax: 63.5, lonMin: -80, lonMax: -56.5 };

// Bornes de plausibilité d'un prix, en cents le litre.
const PRIX_MIN = 30;
const PRIX_MAX = 600;

/**
 * Convertit un prix de la Régie (« 166.4¢ ») en nombre de cents (166.4).
 * Accepte aussi la virgule décimale et les espaces. Renvoie null si le prix
 * est absent, mal formé ou invraisemblable.
 * @param {unknown} valeur
 * @returns {number|null}
 */
export function analyserPrix(valeur) {
  if (typeof valeur === 'number') {
    return Number.isFinite(valeur) && valeur >= PRIX_MIN && valeur <= PRIX_MAX ? valeur : null;
  }
  if (typeof valeur !== 'string') return null;
  const nettoye = valeur.replace(/[¢\s ]/g, '').replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(nettoye)) return null;
  const prix = Number(nettoye);
  return prix >= PRIX_MIN && prix <= PRIX_MAX ? prix : null;
}

/**
 * Met un texte en forme pour les comparaisons : minuscules, sans accents,
 * espaces uniformisés. « Saint-Jérôme » → « saint-jerome ».
 * @param {unknown} texte
 */
export function normaliserTexte(texte) {
  return String(texte ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normalise un nom de ville pour la recherche : « St-Jérôme », « Saint Jérôme »
 * et « SAINT-JÉRÔME » donnent tous « saint jerome ».
 * @param {unknown} ville
 */
export function normaliserVille(ville) {
  return normaliserTexte(ville)
    .replace(/[-'’.]/g, ' ')
    .replace(/\bste\b/g, 'sainte')
    .replace(/\bst\b/g, 'saint')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Met un code postal canadien en forme : « g1k 1a1 » et « G1K-1A1 » donnent
 * « G1K1A1 ». Les trois premiers caractères seuls (« G1K ») sont acceptés.
 * @param {unknown} texte
 * @returns {string|null} null si ce n'est pas un code postal
 */
export function normaliserCodePostal(texte) {
  const code = String(texte ?? '').toUpperCase().replace(/[\s-]/g, '');
  return /^[A-Z]\d[A-Z](\d[A-Z]\d)?$/.test(code) ? code : null;
}

/**
 * Hachage 53 bits rapide et déterministe (cyrb53, domaine public).
 * Sert à produire des clés de station courtes et stables.
 * @param {string} texte
 * @returns {string} en base 36 (au plus 11 caractères)
 */
export function hacher(texte) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < texte.length; i++) {
    const c = texte.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/**
 * Clé stable d'une station. Le fichier n'a pas d'identifiant : on combine les
 * coordonnées arrondies à 4 décimales (environ 10 m) et l'adresse normalisée,
 * puis on hache le tout pour obtenir une clé courte (ex. « 3k9x0w2a1bq »).
 * @param {number} lat
 * @param {number} lon
 * @param {string} adresse
 */
export function cleStation(lat, lon, adresse) {
  return hacher(`${lat.toFixed(4)},${lon.toFixed(4)}|${normaliserTexte(adresse)}`);
}

/** Vrai si les coordonnées sont des nombres situés au Québec (ou presque). */
export function coordonneesValides(lat, lon) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= LIMITES_QUEBEC.latMin &&
    lat <= LIMITES_QUEBEC.latMax &&
    lon >= LIMITES_QUEBEC.lonMin &&
    lon <= LIMITES_QUEBEC.lonMax
  );
}

/**
 * Extrait la ville d'une adresse « 230 av. Murdoch, Rouyn-Noranda ».
 * Les villes écrites en majuscules (« MONT-JOLI ») sont remises en casse normale.
 * @param {string} adresse
 */
export function villeDepuisAdresse(adresse) {
  const morceaux = String(adresse ?? '').split(',');
  if (morceaux.length < 2) return '';
  const ville = morceaux[morceaux.length - 1].trim();
  if (ville && ville === ville.toUpperCase()) {
    return ville.toLowerCase().replace(/(^|[\s'’-])(\p{L})/gu, (_, sep, lettre) => sep + lettre.toUpperCase());
  }
  return ville;
}

/** Uniformise le nom de bannière (null, « Aucun » et « Indépendant » sont regroupés). */
export function normaliserBanniere(banniere) {
  const texte = String(banniere ?? '').trim();
  if (!texte || /^(aucun|aucune|independant|indépendant)$/i.test(texte)) return SANS_BANNIERE;
  return texte;
}

/**
 * Transforme une « Feature » GeoJSON en objet station prêt à afficher.
 * Renvoie null si la station est inutilisable (pas de coordonnées valides).
 * @param {any} feature
 */
export function normaliserStation(feature) {
  const coords = feature?.geometry?.coordinates;
  const p = feature?.properties ?? {};
  if (!Array.isArray(coords)) return null;
  const lon = Number(coords[0]);
  const lat = Number(coords[1]);
  if (!coordonneesValides(lat, lon)) return null;

  const adresse = String(p.Address ?? '').trim();
  const banniere = normaliserBanniere(p.brand);
  const statut = String(p.Status ?? '').trim() || 'Inconnu';

  // Un prix par carburant ; absent, mal formé ou « non disponible » → prix null.
  /** @type {Record<string, {prix: number|null, dispo: boolean}>} */
  const prix = {};
  for (const carburant of CARBURANTS) prix[carburant] = { prix: null, dispo: false };
  for (const entree of Array.isArray(p.Prices) ? p.Prices : []) {
    const type = String(entree?.GasType ?? '').trim();
    if (!(type in prix)) continue;
    const valeur = analyserPrix(entree.Price);
    const dispo = entree.IsAvailable !== false && valeur !== null;
    prix[type] = { prix: dispo ? valeur : null, dispo };
  }

  return {
    cle: cleStation(lat, lon, adresse),
    nom: String(p.Name ?? '').trim() || banniere,
    banniere,
    statut,
    ouverte: statut === STATUT_OUVERT,
    adresse,
    ville: villeDepuisAdresse(adresse),
    codePostal: String(p.PostalCode ?? '').trim().toUpperCase(),
    region: String(p.Region ?? '').trim() || 'Région inconnue',
    lat,
    lon,
    prix,
  };
}

/**
 * Analyse le FeatureCollection complet.
 * @param {any} json
 * @returns {{genereLe: Date|null, stations: ReturnType<typeof normaliserStation>[], ignorees: number}}
 */
export function analyserCollection(json) {
  const features = Array.isArray(json?.features) ? json.features : [];
  const stations = [];
  const vues = new Set();
  let ignorees = 0;
  for (const feature of features) {
    const station = normaliserStation(feature);
    // On écarte les stations invalides et les doublons exacts éventuels.
    if (!station || vues.has(station.cle)) {
      ignorees++;
      continue;
    }
    vues.add(station.cle);
    stations.push(station);
  }
  const date = json?.metadata?.generated_at ? new Date(json.metadata.generated_at) : null;
  return { genereLe: date && !Number.isNaN(date.getTime()) ? date : null, stations, ignorees };
}

/**
 * Distance à vol d'oiseau en kilomètres (formule de haversine).
 */
export function distanceKm(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Quantile d'un tableau DÉJÀ TRIÉ (interpolation linéaire).
 * @param {number[]} tries
 * @param {number} q entre 0 et 1
 */
export function quantile(tries, q) {
  if (!tries.length) return NaN;
  const pos = (tries.length - 1) * q;
  const bas = Math.floor(pos);
  const haut = Math.ceil(pos);
  return tries[bas] + (tries[haut] - tries[bas]) * (pos - bas);
}

// En dessous de cet écart (en cents), deux prix sont considérés égaux.
const TOLERANCE_PRIX = 0.05;

/**
 * Échelle de couleur des prix, centrée sur la médiane (échelle divergente).
 * Les bornes « bas » et « haut » sont les 5e et 95e centiles, pour qu'une
 * station isolée très chère n'écrase pas toutes les autres couleurs.
 * Plusieurs stations ont souvent exactement le même prix : une échelle par
 * quintiles les mettrait toutes dans la même couleur, d'où ce choix.
 * @param {number[]} prix
 * @returns {{bas: number, mediane: number, haut: number}}
 */
export function echellePrix(prix) {
  const tries = [...prix].sort((a, b) => a - b);
  return { bas: quantile(tries, 0.05), mediane: quantile(tries, 0.5), haut: quantile(tries, 0.95) };
}

/**
 * Classe d'un prix sur l'échelle : 0 = bien sous la médiane, 1 = sous la médiane,
 * 2 = à la médiane, 3 = au-dessus, 4 = bien au-dessus.
 * @param {number} prix
 * @param {{bas: number, mediane: number, haut: number}} echelle
 */
export function classePrix(prix, echelle) {
  const { bas, mediane, haut } = echelle ?? {};
  if (!Number.isFinite(mediane) || Math.abs(prix - mediane) < TOLERANCE_PRIX) return 2;
  if (prix < mediane) {
    const etendue = mediane - bas;
    return etendue < TOLERANCE_PRIX || (mediane - prix) / etendue >= 0.5 ? 0 : 1;
  }
  const etendue = haut - mediane;
  return etendue < TOLERANCE_PRIX || (prix - mediane) / etendue >= 0.5 ? 4 : 3;
}
