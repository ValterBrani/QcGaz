// Collecte de l'historique des prix, lancée par GitHub Actions toutes les 30 minutes.
//
//   node scripts/collecter-historique.js                  télécharge le fichier de la Régie
//   node scripts/collecter-historique.js --fichier x.json  utilise un fichier local (tests)
//   option --dossier <chemin>                              dossier de sortie (data/historique par défaut)
//
// N'écrit RIEN si aucun prix n'a changé depuis le dernier relevé enregistré.
// Le format des fichiers est décrit dans js/historique.js.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { URL_DONNEES, CARBURANTS, analyserCollection } from '../js/donnees.js';
import {
  VERSION_HISTORIQUE,
  LIBELLE_QUEBEC,
  TAILLE_GROUPE,
  moisDe,
  debutMois,
  fragmentDe,
  encoderPrix,
  decoderSerie,
  prixA,
  jourQuebec,
} from '../js/historique.js';

const HEURE = 60 * 60 * 1000;
const JOURS_CONSERVES_MOYENNES = 400;
const AGENT = 'prix-essence-quebec/1.0 (historique des prix ; GitHub Actions)';

// --- Lecture / écriture ------------------------------------------------------

async function lireJson(fichier) {
  try {
    return JSON.parse(await readFile(fichier, 'utf8'));
  } catch (erreur) {
    if (erreur.code === 'ENOENT') return null;
    throw erreur;
  }
}

/**
 * Écrit un objet JSON avec une entrée par ligne : les fichiers restent lisibles
 * et git ne stocke que de petites différences d'un relevé à l'autre.
 */
function jsonUneEntreeParLigne(entete, nomListe, entrees) {
  const debut = JSON.stringify(entete).slice(0, -1);
  const lignes = [...entrees].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([cle, valeur]) => `${JSON.stringify(cle)}:${JSON.stringify(valeur)}`);
  return `${debut},${JSON.stringify(nomListe)}:{\n${lignes.join(',\n')}\n}}\n`;
}

/** Charge tous les fragments d'un mois : Map clé de station → liste à plat. */
async function chargerMois(dossier, mois) {
  const stations = new Map();
  const fragments = '0123456789abcdefghijklmnopqrstuvwxyz';
  for (const f of fragments) {
    const contenu = await lireJson(path.join(dossier, mois, `${f}.json`));
    for (const [cle, plat] of Object.entries(contenu?.stations ?? {})) stations.set(cle, plat);
  }
  return stations;
}

/** Dernier état connu (prix encodés) de chaque station d'un mois. */
function dernierEtat(stationsMois) {
  const etat = new Map();
  for (const [cle, plat] of stationsMois) {
    if (plat.length >= TAILLE_GROUPE) etat.set(cle, plat.slice(-3));
  }
  return etat;
}

const egal = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

// --- Moyennes quotidiennes ---------------------------------------------------------

/**
 * Recalcule les moyennes d'aujourd'hui et d'hier (heure du Québec).
 * Chaque jour est échantillonné toutes les heures : on prend le prix en vigueur
 * de chaque station à chaque heure pleine (et à l'instant du relevé), on fait la
 * moyenne par région, puis la moyenne de ces échantillons sur la journée.
 * Ainsi un prix resté en place 20 heures pèse plus qu'un prix de 10 minutes.
 */
async function majMoyennes(dossier, index, instant, regionParCle) {
  const fin = instant.getTime();
  const debut = fin - 48 * HEURE;

  // Séries de toutes les stations sur les 48 dernières heures (1 ou 2 mois).
  const series = new Map();
  for (const mois of new Set([moisDe(new Date(debut)), moisDe(instant)])) {
    if (!index.mois.includes(mois)) continue;
    for (const [cle, plat] of await chargerMois(dossier, mois)) {
      series.set(cle, [...(series.get(cle) ?? []), ...decoderSerie(plat, mois)]);
    }
  }

  const aujourdHui = jourQuebec(instant);
  const hier = jourQuebec(new Date(fin - 24 * HEURE));
  const echantillons = [];
  for (let t = Math.ceil(debut / HEURE) * HEURE; t < fin; t += HEURE) echantillons.push(t);
  echantillons.push(fin);

  // jour → région → carburant → liste des moyennes horaires
  /** @type {Map<string, Map<string, number[][]>>} */
  const parJour = new Map();
  for (const t of echantillons) {
    const jour = jourQuebec(new Date(t));
    if (jour !== aujourdHui && jour !== hier) continue;
    const sommes = new Map(); // région → [[somme, n] × 3]
    for (const [cle, serie] of series) {
      const prix = prixA(serie, t);
      const region = regionParCle.get(cle);
      if (!prix || !region) continue;
      for (const nom of [region, LIBELLE_QUEBEC]) {
        if (!sommes.has(nom)) sommes.set(nom, CARBURANTS.map(() => [0, 0]));
        prix.forEach((p, i) => {
          if (p != null) {
            sommes.get(nom)[i][0] += p;
            sommes.get(nom)[i][1] += 1;
          }
        });
      }
    }
    if (!parJour.has(jour)) parJour.set(jour, new Map());
    for (const [nom, valeurs] of sommes) {
      if (!parJour.get(jour).has(nom)) parJour.get(jour).set(nom, CARBURANTS.map(() => []));
      valeurs.forEach(([somme, n], i) => n && parJour.get(jour).get(nom)[i].push(somme / n));
    }
  }

  const fichier = path.join(dossier, 'moyennes.json');
  const existant = (await lireJson(fichier)) ?? {};
  const jours = new Map(Object.entries(existant.jours ?? {}));
  for (const [jour, regions] of parJour) {
    const valeurs = {};
    for (const [nom, listes] of regions) {
      valeurs[nom] = listes.map((l) => (l.length ? Math.round((l.reduce((s, v) => s + v, 0) / l.length) * 10) : 0));
    }
    if (Object.keys(valeurs).length) jours.set(jour, valeurs);
  }
  // On ne garde qu'un peu plus d'un an de moyennes.
  const conserves = [...jours.keys()].sort().slice(-JOURS_CONSERVES_MOYENNES);
  const entete = { version: VERSION_HISTORIQUE, carburants: CARBURANTS, unite: 'dixièmes de cent par litre' };
  await writeFile(fichier, jsonUneEntreeParLigne(entete, 'jours', conserves.map((j) => [j, jours.get(j)])));
}

// --- Collecte ------------------------------------------------------------------------

/**
 * Enregistre un relevé dans le dossier d'historique.
 * @param {{json: any, dossier: string}} options
 * @returns {Promise<{ecrit: boolean, raison?: string, changements?: number, mois?: string}>}
 */
export async function collecter({ json, dossier }) {
  const { genereLe, stations } = analyserCollection(json);
  if (!genereLe) throw new Error('metadata.generated_at absent ou invalide');
  if (!stations.length) throw new Error('aucune station dans le fichier');

  await mkdir(dossier, { recursive: true });
  const fichierIndex = path.join(dossier, 'index.json');
  const index = (await lireJson(fichierIndex)) ?? { version: VERSION_HISTORIQUE, mois: [], dernier: null };

  if (index.dernier && genereLe.getTime() <= Date.parse(index.dernier)) {
    return { ecrit: false, raison: `relevé du ${genereLe.toISOString()} déjà enregistré` };
  }

  const mois = moisDe(genereLe);
  const stationsMois = index.mois.includes(mois) ? await chargerMois(dossier, mois) : new Map();
  const moisNouveau = stationsMois.size === 0;

  // État précédent : ce mois-ci, ou le dernier mois enregistré si le mois commence.
  let precedent = dernierEtat(stationsMois);
  if (moisNouveau) {
    const moisAvant = index.mois.filter((m) => m < mois).at(-1);
    if (moisAvant) precedent = dernierEtat(await chargerMois(dossier, moisAvant));
  }

  const actuel = new Map(stations.map((s) => [s.cle, CARBURANTS.map((c) => encoderPrix(s.prix[c].prix))]));
  const changees = [...actuel].filter(([cle, prix]) => !precedent.has(cle) || !egal(precedent.get(cle), prix)).map(([cle]) => cle);
  // Station disparue du fichier : on note « non disponible » (une seule fois).
  const disparues = [...precedent].filter(([cle, prix]) => !actuel.has(cle) && prix.some(Boolean)).map(([cle]) => cle);

  if (!changees.length && !disparues.length) {
    return { ecrit: false, raison: 'aucun prix n’a changé depuis le dernier relevé' };
  }

  // Nouveau mois : état complet de toutes les stations, pour que le mois se lise seul.
  const aEcrire = moisNouveau ? [...actuel.keys()] : [...changees, ...disparues];
  const minute = Math.round((genereLe.getTime() - debutMois(mois)) / 60000);
  const fragmentsModifies = new Set();
  for (const cle of aEcrire) {
    const prix = actuel.get(cle) ?? CARBURANTS.map(() => 0);
    const plat = stationsMois.get(cle) ?? [];
    // Deux relevés dans la même minute : le plus récent remplace l'autre.
    if (plat.length >= TAILLE_GROUPE && plat[plat.length - TAILLE_GROUPE] === minute) plat.splice(-TAILLE_GROUPE);
    plat.push(minute, ...prix);
    stationsMois.set(cle, plat);
    fragmentsModifies.add(fragmentDe(cle));
  }

  await mkdir(path.join(dossier, mois), { recursive: true });
  for (const fragment of fragmentsModifies) {
    const entrees = [...stationsMois].filter(([cle]) => fragmentDe(cle) === fragment);
    const entete = { version: VERSION_HISTORIQUE, mois, format: 'minute depuis le début du mois (UTC), puis Régulier, Super, Diesel en dixièmes de cent (0 = non disponible)' };
    await writeFile(path.join(dossier, mois, `${fragment}.json`), jsonUneEntreeParLigne(entete, 'stations', entrees));
  }

  index.version = VERSION_HISTORIQUE;
  index.mois = [...new Set([...index.mois, mois])].sort();
  index.dernier = genereLe.toISOString();
  index.stations = actuel.size;
  await writeFile(fichierIndex, `${JSON.stringify(index, null, 2)}\n`);

  await majMoyennes(dossier, index, genereLe, new Map(stations.map((s) => [s.cle, s.region])));

  return { ecrit: true, changements: changees.length + disparues.length, mois };
}

// --- Exécution en ligne de commande -------------------------------------------------------

async function principal() {
  const args = process.argv.slice(2);
  const option = (nom) => {
    const i = args.indexOf(nom);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const dossier = option('--dossier') ?? path.join('data', 'historique');
  const fichier = option('--fichier');

  let json;
  if (fichier) {
    json = JSON.parse(await readFile(fichier, 'utf8'));
  } else {
    // fetch décompresse le gzip tout seul (content-encoding: gzip).
    const reponse = await fetch(URL_DONNEES, { headers: { 'user-agent': AGENT } });
    if (!reponse.ok) throw new Error(`téléchargement impossible : HTTP ${reponse.status}`);
    json = await reponse.json();
  }

  const resultat = await collecter({ json, dossier });
  console.log(
    resultat.ecrit
      ? `Relevé enregistré (${resultat.mois}) : ${resultat.changements} station(s) modifiée(s).`
      : `Rien à enregistrer : ${resultat.raison}.`,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  principal().catch((erreur) => {
    console.error(`Erreur : ${erreur.message}`);
    process.exit(1);
  });
}
