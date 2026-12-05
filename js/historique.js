// Format de l'historique des prix, partagé par le script de collecte (Node)
// et par la page (navigateur). Module pur : aucune dépendance au DOM ni à Node.
//
// Organisation des fichiers dans data/historique/ :
//
//   index.json            liste des mois disponibles et date du dernier relevé
//   moyennes.json         moyennes quotidiennes par région et pour tout le Québec
//   AAAA-MM/<x>.json      relevés du mois, répartis en 36 fragments selon le
//                         dernier caractère de la clé de station (0-9, a-z)
//
// Dans un fragment, chaque station a une liste « à plat » de groupes de 4 nombres :
//   [minute, régulier, super, diesel, minute, régulier, super, diesel, …]
//   - minute : minutes écoulées depuis le début du mois (UTC) ;
//   - prix   : dixièmes de cent (1664 = 166,4 ¢), 0 = non disponible.
// Un groupe n'est ajouté que si un prix de la station a changé. Le premier
// groupe de chaque mois reprend l'état complet : chaque mois se lit seul.

export const VERSION_HISTORIQUE = 1;
export const FUSEAU_QUEBEC = 'America/Toronto';
export const LIBELLE_QUEBEC = 'Tout le Québec';
export const TAILLE_GROUPE = 4;

/** Mois (UTC) d'une date : « 2026-12 ». */
export function moisDe(date) {
  return date.toISOString().slice(0, 7);
}

/** Début du mois (UTC), en millisecondes. */
export function debutMois(mois) {
  const [annee, m] = mois.split('-').map(Number);
  return Date.UTC(annee, m - 1, 1);
}

/** Mois précédent : « 2026-01 » → « 2025-12 ». */
export function moisPrecedent(mois) {
  const d = new Date(debutMois(mois));
  d.setUTCMonth(d.getUTCMonth() - 1);
  return moisDe(d);
}

/** Fragment (fichier) d'une station : dernier caractère de sa clé. */
export function fragmentDe(cle) {
  return cle.slice(-1);
}

/** Prix en cents (ou null) → entier en dixièmes de cent (0 = non disponible). */
export function encoderPrix(prix) {
  return prix == null ? 0 : Math.round(prix * 10);
}

/** Entier en dixièmes de cent → prix en cents (ou null). */
export function decoderPrix(valeur) {
  return valeur ? valeur / 10 : null;
}

/** Jour au Québec d'un instant : « 2026-12-05 ». */
export function jourQuebec(instant) {
  // Le format « en-CA » donne directement AAAA-MM-JJ.
  return new Intl.DateTimeFormat('en-CA', { timeZone: FUSEAU_QUEBEC }).format(instant);
}

/**
 * Décode la liste à plat d'une station en points datés.
 * @param {number[]} plat
 * @param {string} mois
 * @returns {Array<{t: number, prix: Array<number|null>}>} t en millisecondes
 */
export function decoderSerie(plat, mois) {
  const origine = debutMois(mois);
  const points = [];
  for (let i = 0; i + TAILLE_GROUPE <= plat.length; i += TAILLE_GROUPE) {
    points.push({
      t: origine + plat[i] * 60000,
      prix: [decoderPrix(plat[i + 1]), decoderPrix(plat[i + 2]), decoderPrix(plat[i + 3])],
    });
  }
  return points;
}

/**
 * Prix en vigueur à un instant donné (dernier point antérieur ou égal).
 * @param {Array<{t: number, prix: Array<number|null>}>} serie triée par t
 * @param {number} instant
 */
export function prixA(serie, instant) {
  let resultat = null;
  for (const point of serie) {
    if (point.t > instant) break;
    resultat = point.prix;
  }
  return resultat;
}

/**
 * Moyenne pondérée par la durée d'un carburant sur une période.
 * Les périodes « non disponible » sont ignorées.
 * @param {Array<{t: number, prix: Array<number|null>}>} serie triée par t
 * @param {number} indice indice du carburant (0 = Régulier, 1 = Super, 2 = Diesel)
 * @param {number} debut millisecondes
 * @param {number} fin millisecondes
 * @returns {number|null}
 */
export function moyennePonderee(serie, indice, debut, fin) {
  let somme = 0;
  let duree = 0;
  for (let i = 0; i < serie.length; i++) {
    const a = Math.max(serie[i].t, debut);
    const b = Math.min(i + 1 < serie.length ? serie[i + 1].t : fin, fin);
    const prix = serie[i].prix[indice];
    if (b > a && prix != null) {
      somme += prix * (b - a);
      duree += b - a;
    }
  }
  return duree ? somme / duree : null;
}

/**
 * Moyenne des valeurs quotidiennes d'une région sur les N derniers jours.
 * @param {{carburants: string[], jours: Record<string, Record<string, number[]>>}} moyennes
 * @param {string} region nom de région ou LIBELLE_QUEBEC
 * @param {number} indice indice du carburant
 * @param {number} nbJours 7 ou 30
 * @param {string} [jusquA] dernier jour inclus (AAAA-MM-JJ) ; par défaut le plus récent
 * @returns {{moyenne: number|null, jours: number}}
 */
export function moyenneSurJours(moyennes, region, indice, nbJours, jusquA) {
  const jours = Object.keys(moyennes?.jours ?? {}).sort();
  // Pas encore d'historique (fichier absent ou vide).
  if (!jours.length) return { moyenne: null, jours: 0 };
  const fin = jusquA ?? jours[jours.length - 1];
  const limite = new Date(`${fin}T12:00:00Z`);
  limite.setUTCDate(limite.getUTCDate() - (nbJours - 1));
  const debut = limite.toISOString().slice(0, 10);
  const valeurs = jours
    .filter((j) => j >= debut && j <= fin)
    .map((j) => moyennes.jours[j]?.[region]?.[indice])
    .filter((v) => v > 0);
  if (!valeurs.length) return { moyenne: null, jours: 0 };
  return { moyenne: valeurs.reduce((s, v) => s + v, 0) / valeurs.length / 10, jours: valeurs.length };
}
