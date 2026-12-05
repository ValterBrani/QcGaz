// Distances et temps de trajet PAR LA ROUTE : tiennent compte des rivières,
// des ponts et des traversiers, contrairement à la distance à vol d'oiseau.
//
// Calcul fait par le serveur d'itinéraires d'OpenStreetMap (moteur OSRM,
// hébergé par FOSSGIS) : https://routing.openstreetmap.de/about.html
// Règles d'usage respectées :
//  - au plus 1 requête par seconde, pas d'usage intensif : une seule requête
//    « table » couvre jusqu'à 100 stations, et les résultats sont gardés en mémoire ;
//  - attribution OpenStreetMap et lien « signaler une erreur de carte » (pied de page).
// Vie privée : la position est arrondie à 3 décimales (environ 100 m) avant l'envoi.

export const URL_OSRM = 'https://routing.openstreetmap.de/routed-car/table/v1/driving/';
export const MAX_DESTINATIONS = 100;
const DELAI_ENTRE_REQUETES = 1100; // ms
const DELAI_MAX_REPONSE = 10000; // ms

/** @typedef {{km: number, minutes: number}} Trajet */

/** Arrondit une position à 3 décimales (environ 100 m). */
export function arrondirPosition({ lat, lon }) {
  return { lat: Math.round(lat * 1000) / 1000, lon: Math.round(lon * 1000) / 1000 };
}

/**
 * URL d'une requête « table » : temps et distances de l'origine vers chaque destination.
 * @param {{lat: number, lon: number}} origine déjà arrondie
 * @param {Array<{lat: number, lon: number}>} destinations
 */
export function urlTable(origine, destinations) {
  const coordonnees = [origine, ...destinations].map((p) => `${p.lon.toFixed(5)},${p.lat.toFixed(5)}`).join(';');
  return `${URL_OSRM}${coordonnees}?sources=0&annotations=distance,duration&skip_waypoints=true`;
}

/**
 * Lit la réponse OSRM. Renvoie un trajet par destination (null si inaccessible).
 * @param {any} reponse JSON reçu
 * @param {number} nombre nombre de destinations demandées
 * @returns {Array<Trajet|null>}
 */
export function lireTable(reponse, nombre) {
  if (reponse?.code !== 'Ok') throw new Error(`calcul des trajets refusé (${reponse?.code ?? 'réponse invalide'})`);
  const distances = reponse.distances?.[0] ?? [];
  const durees = reponse.durations?.[0] ?? [];
  return Array.from({ length: nombre }, (_, i) => {
    // L'indice 0 est l'origine elle-même.
    const metres = distances[i + 1];
    const secondes = durees[i + 1];
    return Number.isFinite(metres) && Number.isFinite(secondes) ? { km: metres / 1000, minutes: secondes / 60 } : null;
  });
}

/**
 * Calcule et garde en mémoire les trajets depuis une origine.
 * Les requêtes passent une par une ; changer d'origine annule la requête en cours.
 */
export class CalculateurTrajets {
  /** @param {{chercher?: typeof fetch, delai?: number}} [options] */
  constructor({ chercher = (...args) => fetch(...args), delai = DELAI_ENTRE_REQUETES } = {}) {
    this.chercher = chercher;
    this.delai = delai;
    this.cleOrigine = null;
    /** @type {Map<string, Trajet|null>} clé de station → trajet (null = inaccessible) */
    this.trajets = new Map();
    this.controleur = null;
    this.file = Promise.resolve();
    this.dernierAppel = 0;
  }

  /** Clé de l'origine arrondie : sert à savoir si un résultat est encore d'actualité. */
  static cle(position) {
    const { lat, lon } = arrondirPosition(position);
    return `${lat},${lon}`;
  }

  /**
   * Obtient les trajets vers ces stations (les plus proches d'abord, au plus 100
   * nouvelles par requête). Les stations déjà calculées ne sont pas redemandées.
   * @param {{lat: number, lon: number}} position
   * @param {Array<{cle: string, lat: number, lon: number}>} stations
   * @returns {Promise<Map<string, Trajet|null>>}
   */
  demander(position, stations) {
    const cle = CalculateurTrajets.cle(position);
    if (cle !== this.cleOrigine) {
      this.controleur?.abort();
      this.controleur = new AbortController();
      this.cleOrigine = cle;
      this.trajets = new Map();
      this.file = Promise.resolve();
    }
    const { signal } = this.controleur;
    const trajets = this.trajets;
    const origine = arrondirPosition(position);
    // Une requête à la fois : la suivante profite des résultats de la précédente.
    const tache = this.file.then(async () => {
      const manquantes = stations.filter((s) => !trajets.has(s.cle)).slice(0, MAX_DESTINATIONS);
      if (!manquantes.length) return trajets;
      const attente = this.dernierAppel + this.delai - Date.now();
      if (attente > 0) await new Promise((r) => setTimeout(r, attente));
      if (signal.aborted) throw new DOMException('Position changée', 'AbortError');
      this.dernierAppel = Date.now();
      // Abandon si la position change OU si le serveur tarde trop.
      const signalRequete = typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, AbortSignal.timeout(DELAI_MAX_REPONSE)]) : signal;
      const reponse = await this.chercher(urlTable(origine, manquantes), { signal: signalRequete });
      if (!reponse.ok) throw new Error(`le serveur d'itinéraires a répondu ${reponse.status}`);
      const resultats = lireTable(await reponse.json(), manquantes.length);
      manquantes.forEach((s, i) => trajets.set(s.cle, resultats[i]));
      return trajets;
    });
    // Une erreur ne doit pas bloquer les demandes suivantes.
    this.file = tache.catch(() => {});
    return tache;
  }
}
