// Historique des prix dans la page : courbe sur la fiche station et moyennes
// sur 7 et 30 jours (station, région, tout le Québec).
// Les fichiers viennent de data/historique/, publiés avec la page.

import { CARBURANTS } from './donnees.js';
import {
  LIBELLE_QUEBEC,
  moisDe,
  fragmentDe,
  decoderSerie,
  moyennePonderee,
  moyenneSurJours,
  jourQuebec,
} from './historique.js';

const DOSSIER = 'data/historique';
const JOUR = 24 * 60 * 60 * 1000;
const DUREE_CACHE = 10 * 60 * 1000;
const FUSEAU = 'America/Toronto';

const formatPrix = new Intl.NumberFormat('fr-CA', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const formaterPrix = (p) => (p == null ? '—' : `${formatPrix.format(p)} ¢`);
const formatDate = new Intl.DateTimeFormat('fr-CA', { day: 'numeric', month: 'short', timeZone: FUSEAU });
const formatHeure = new Intl.DateTimeFormat('fr-CA', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: FUSEAU });
/** « 30 nov. 02:15 » (le format fr-CA par défaut donnerait « 02 h 15 »). */
const formatDateHeure = {
  format(t) {
    const parties = formatHeure.formatToParts(t);
    const valeur = (type) => parties.find((p) => p.type === type)?.value ?? '00';
    return `${formatDate.format(t)} ${valeur('hour')}:${valeur('minute')}`;
  },
};

// --- Chargement (avec petit cache en mémoire) ---------------------------------------

const cache = new Map();

/** Lit un fichier JSON de l'historique ; null s'il n'existe pas (encore). */
async function lire(chemin) {
  const enCache = cache.get(chemin);
  if (enCache && Date.now() - enCache.le < DUREE_CACHE) return enCache.promesse;
  const promesse = fetch(`${DOSSIER}/${chemin}`, { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  cache.set(chemin, { le: Date.now(), promesse });
  return promesse;
}

/** Série complète d'une station sur les mois couvrant la période. */
async function serieStation(cle, debut, fin, moisDisponibles) {
  // Le premier groupe de chaque mois contient l'état complet : le prix en vigueur
  // au début de la période est donc toujours connu.
  const mois = [...new Set([moisDe(new Date(debut)), moisDe(new Date(fin))])].filter((m) => moisDisponibles.includes(m));
  const fichiers = await Promise.all(mois.map((m) => lire(`${m}/${fragmentDe(cle)}.json`)));
  return fichiers.flatMap((f, i) => (f?.stations?.[cle] ? decoderSerie(f.stations[cle], mois[i]) : []));
}

// --- Graphique SVG ---------------------------------------------------------------------

const SVG = 'http://www.w3.org/2000/svg';
function svg(balise, attributs = {}) {
  const noeud = document.createElementNS(SVG, balise);
  for (const [nom, valeur] of Object.entries(attributs)) noeud.setAttribute(nom, String(valeur));
  return noeud;
}

/** Graduations « rondes » pour l'axe des prix. */
function graduations(min, max, nombre = 4) {
  const brut = (max - min) / nombre;
  const puissance = 10 ** Math.floor(Math.log10(brut));
  const pas = [1, 2, 2.5, 5, 10].map((m) => m * puissance).find((p) => p >= brut) ?? brut;
  const ticks = [];
  for (let v = Math.ceil(min / pas) * pas; v <= max + 1e-9; v += pas) ticks.push(Math.round(v * 10) / 10);
  return ticks;
}

/**
 * Dessine la courbe : prix de la station (escalier) et moyennes quotidiennes
 * de la région et du Québec (lignes pointillées).
 */
function dessinerGraphique({ points, region, quebec, debut, fin, nomRegion, carburant }) {
  const L = 640;
  const H = 220;
  const marge = { g: 46, d: 12, h: 12, b: 26 };
  const valeurs = [...points.map((p) => p.prix), ...region.map((p) => p.prix), ...quebec.map((p) => p.prix)].filter((v) => v != null);
  if (!valeurs.length) return null;
  let min = Math.min(...valeurs);
  let max = Math.max(...valeurs);
  if (max - min < 4) {
    const centre = (max + min) / 2;
    min = centre - 2;
    max = centre + 2;
  }
  min -= (max - min) * 0.08;
  max += (max - min) * 0.08;

  const x = (t) => marge.g + ((t - debut) / (fin - debut)) * (L - marge.g - marge.d);
  const y = (p) => marge.h + (1 - (p - min) / (max - min)) * (H - marge.h - marge.b);

  const racine = svg('svg', { viewBox: `0 0 ${L} ${H}`, class: 'graphique', role: 'img' });
  const titre = svg('title');
  const derniers = points.filter((p) => p.prix != null);
  titre.textContent = derniers.length
    ? `Prix du ${carburant} à cette station, du ${formatDate.format(debut)} au ${formatDate.format(fin)} : entre ${formaterPrix(Math.min(...derniers.map((p) => p.prix)))} et ${formaterPrix(Math.max(...derniers.map((p) => p.prix)))}.`
    : `Moyennes du ${carburant} pour la région et le Québec.`;
  racine.append(titre);

  // Grille et axe des prix
  for (const v of graduations(min, max)) {
    racine.append(svg('line', { x1: marge.g, x2: L - marge.d, y1: y(v), y2: y(v), class: 'grille' }));
    const etiquette = svg('text', { x: marge.g - 6, y: y(v) + 4, class: 'axe', 'text-anchor': 'end' });
    etiquette.textContent = Number.isInteger(v) ? `${v} ¢` : `${formatPrix.format(v)} ¢`;
    racine.append(etiquette);
  }
  // Axe du temps : environ 5 dates
  const etapes = Math.min(5, Math.max(2, Math.round((fin - debut) / JOUR)));
  for (let i = 0; i <= etapes; i++) {
    const t = debut + ((fin - debut) * i) / etapes;
    const etiquette = svg('text', { x: x(t), y: H - 6, class: 'axe', 'text-anchor': i === 0 ? 'start' : i === etapes ? 'end' : 'middle' });
    etiquette.textContent = formatDate.format(t);
    racine.append(etiquette);
  }

  // Moyennes quotidiennes (une valeur par jour, placée à midi)
  const ligne = (serie, classe) => {
    const segments = serie.filter((p) => p.prix != null).map((p) => `${x(p.t).toFixed(1)},${y(p.prix).toFixed(1)}`);
    if (segments.length > 1) racine.append(svg('polyline', { points: segments.join(' '), class: classe }));
    else if (segments.length === 1) {
      const [cx, cy] = segments[0].split(',');
      racine.append(svg('circle', { cx, cy, r: 3, class: `${classe} point` }));
    }
  };
  ligne(quebec, 'serie-quebec');
  ligne(region, 'serie-region');

  // Prix de la station : en escalier, interrompu quand le prix est indisponible.
  let chemin = '';
  points.forEach((p, i) => {
    const suivant = i + 1 < points.length ? points[i + 1].t : fin;
    if (p.prix == null) return;
    const debutSegment = Math.max(p.t, debut);
    chemin += `M${x(debutSegment).toFixed(1)},${y(p.prix).toFixed(1)}H${x(Math.min(suivant, fin)).toFixed(1)}`;
    const prochain = points[i + 1];
    if (prochain?.prix != null) chemin += `V${y(prochain.prix).toFixed(1)}`;
  });
  if (chemin) racine.append(svg('path', { d: chemin, class: 'serie-station' }));

  // Survol : ligne verticale et infobulle avec les valeurs à cet instant.
  const repere = svg('line', { y1: marge.h, y2: H - marge.b, class: 'repere', visibility: 'hidden' });
  racine.append(repere);
  const zone = svg('rect', { x: marge.g, y: 0, width: L - marge.g - marge.d, height: H, fill: 'transparent' });
  racine.append(zone);

  const bulle = document.createElement('div');
  bulle.className = 'bulle-graphique';
  bulle.hidden = true;

  const valeurA = (serie, t, parJour) => {
    if (parJour) return serie.find((p) => jourQuebec(new Date(p.t)) === jourQuebec(new Date(t)))?.prix ?? null;
    let v = null;
    for (const p of serie) {
      if (p.t > t) break;
      v = p.prix;
    }
    return v;
  };
  const survol = (evenement) => {
    const boite = racine.getBoundingClientRect();
    const px = ((evenement.clientX - boite.left) / boite.width) * L;
    const t = debut + ((px - marge.g) / (L - marge.g - marge.d)) * (fin - debut);
    if (t < debut || t > fin) return;
    repere.setAttribute('x1', px);
    repere.setAttribute('x2', px);
    repere.setAttribute('visibility', 'visible');
    const lignes = [
      formatDateHeure.format(t),
      `Station : ${formaterPrix(valeurA(points, t, false))}`,
      `${nomRegion} (moy. du jour) : ${formaterPrix(valeurA(region, t, true))}`,
      `Québec (moy. du jour) : ${formaterPrix(valeurA(quebec, t, true))}`,
    ];
    bulle.replaceChildren(...lignes.map((texte, i) => Object.assign(document.createElement(i ? 'span' : 'strong'), { textContent: texte })));
    bulle.hidden = false;
    const gauche = evenement.clientX - boite.left;
    bulle.style.left = `${Math.min(Math.max(gauche - 105, 0), boite.width - 210)}px`;
  };
  zone.addEventListener('pointermove', survol);
  zone.addEventListener('pointerdown', survol);
  zone.addEventListener('pointerleave', () => {
    repere.setAttribute('visibility', 'hidden');
    bulle.hidden = true;
  });

  const conteneur = document.createElement('div');
  conteneur.className = 'conteneur-graphique';
  conteneur.append(racine, bulle);
  return conteneur;
}

// --- Fiche station ---------------------------------------------------------------------------

let ficheEnCours = 0;

async function afficherHistoriqueStation({ station, carburant }) {
  const zone = document.getElementById('fiche-historique');
  if (!zone) return;
  const jeton = ++ficheEnCours;
  zone.hidden = true;
  zone.replaceChildren();

  const index = await lire('index.json');
  if (!index?.mois?.length || jeton !== ficheEnCours) return;

  const indice = CARBURANTS.indexOf(carburant);
  const fin = Date.now();
  const debut30 = fin - 30 * JOUR;
  const [serie, moyennes] = await Promise.all([serieStation(station.cle, debut30, fin, index.mois), lire('moyennes.json')]);
  if (jeton !== ficheEnCours) return;

  // Période réellement couverte : l'historique peut être plus court que 30 jours.
  const premierJour = Object.keys(moyennes?.jours ?? {}).sort()[0];
  const debutDonnees = Math.min(serie[0]?.t ?? Infinity, premierJour ? Date.parse(`${premierJour}T12:00:00Z`) : Infinity);
  const debut = Number.isFinite(debutDonnees) ? Math.max(debut30, debutDonnees) : debut30;
  const debutAffiche = Math.min(debut, fin - JOUR); // au moins 24 h à l'écran

  const points = serie.map((p) => ({ t: p.t, prix: p.prix[indice] }));
  const parJour = (nom) =>
    Object.entries(moyennes?.jours ?? {})
      .map(([jour, regions]) => ({ t: Date.parse(`${jour}T17:00:00Z`), prix: regions[nom]?.[indice] ? regions[nom][indice] / 10 : null }))
      .filter((p) => p.t >= debutAffiche - JOUR / 2 && p.t <= fin + JOUR / 2)
      .sort((a, b) => a.t - b.t);

  const titre = document.createElement('h3');
  titre.textContent = `Évolution du prix · ${carburant}`;
  zone.append(titre);

  const graphique = dessinerGraphique({
    points,
    region: parJour(station.region),
    quebec: parJour(LIBELLE_QUEBEC),
    debut: debutAffiche,
    fin,
    nomRegion: station.region,
    carburant,
  });
  if (graphique) {
    const legende = document.createElement('ul');
    legende.className = 'legende-graphique';
    for (const [classe, texte] of [
      ['serie-station', 'Cette station'],
      ['serie-region', `${station.region} (moyenne du jour)`],
      ['serie-quebec', 'Tout le Québec (moyenne du jour)'],
    ]) {
      const element = document.createElement('li');
      const trait = document.createElement('span');
      trait.className = `trait ${classe}`;
      trait.setAttribute('aria-hidden', 'true');
      element.append(trait, texte);
      legende.append(element);
    }
    zone.append(legende, graphique);
  }

  // Tableau des moyennes sur 7 et 30 jours (aussi l'équivalent texte du graphique).
  const station7 = moyennePonderee(serie, indice, fin - 7 * JOUR, fin);
  const station30 = moyennePonderee(serie, indice, debut30, fin);
  const r7 = moyenneSurJours(moyennes, station.region, indice, 7, jourQuebec(new Date(fin)));
  const r30 = moyenneSurJours(moyennes, station.region, indice, 30, jourQuebec(new Date(fin)));
  const q7 = moyenneSurJours(moyennes, LIBELLE_QUEBEC, indice, 7, jourQuebec(new Date(fin)));
  const q30 = moyenneSurJours(moyennes, LIBELLE_QUEBEC, indice, 30, jourQuebec(new Date(fin)));

  const tableau = document.createElement('table');
  tableau.className = 'tableau-moyennes';
  tableau.innerHTML = '<caption>Prix moyen</caption><thead><tr><th scope="col"></th><th scope="col">7 jours</th><th scope="col">30 jours</th></tr></thead>';
  const corps = document.createElement('tbody');
  for (const [libelle, v7, v30] of [
    ['Cette station', station7, station30],
    [station.region, r7.moyenne, r30.moyenne],
    [LIBELLE_QUEBEC, q7.moyenne, q30.moyenne],
  ]) {
    const rangee = document.createElement('tr');
    const entete = document.createElement('th');
    entete.scope = 'row';
    entete.textContent = libelle;
    rangee.append(entete);
    for (const v of [v7, v30]) {
      const cellule = document.createElement('td');
      cellule.textContent = formaterPrix(v);
      rangee.append(cellule);
    }
    corps.append(rangee);
  }
  tableau.append(corps);
  zone.append(tableau);

  // Même décompte que la tendance sous la liste : nombre de jours ayant des données.
  const joursCouverts = Math.max(1, q30.jours || Math.round((fin - debut) / JOUR));
  if (joursCouverts < 30) {
    const note = document.createElement('p');
    note.className = 'note-historique';
    note.textContent = `L'historique est collecté depuis le ${formatDate.format(debut)} : les moyennes « 30 jours » portent sur ${joursCouverts} jour${joursCouverts > 1 ? 's' : ''} pour l'instant.`;
    zone.append(note);
  }
  zone.hidden = false;
}

// --- Tendance sous la liste -------------------------------------------------------------------

let tendanceEnCours = 0;

async function afficherTendance({ carburant, region }) {
  const zone = document.getElementById('tendance');
  if (!zone) return;
  const jeton = ++tendanceEnCours;
  const moyennes = await lire('moyennes.json');
  if (jeton !== tendanceEnCours) return;
  const indice = CARBURANTS.indexOf(carburant);
  const nom = region || LIBELLE_QUEBEC;
  const m7 = moyenneSurJours(moyennes, nom, indice, 7);
  const m30 = moyenneSurJours(moyennes, nom, indice, 30);
  if (m7.moyenne == null) {
    zone.hidden = true;
    return;
  }
  const lieu = region ? `en ${region}` : 'au Québec';
  zone.textContent = `Prix moyen du ${carburant} ${lieu} : ${formaterPrix(m7.moyenne)} sur 7 jours, ${formaterPrix(m30.moyenne)} sur 30 jours${m30.jours < 30 ? ` (historique de ${m30.jours} jour${m30.jours > 1 ? 's' : ''})` : ''}.`;
  zone.hidden = false;
}

// --- Branchement -------------------------------------------------------------------------------

document.addEventListener('fiche-ouverte', (e) => afficherHistoriqueStation(e.detail));
document.addEventListener('resultats-affiches', (e) => afficherTendance(e.detail));
