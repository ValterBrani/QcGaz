// Tests des trajets par la route (sans réseau : le serveur OSRM est simulé).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arrondirPosition, urlTable, lireTable, CalculateurTrajets, MAX_DESTINATIONS } from '../js/itineraires.js';

test('la position envoyée est arrondie à environ 100 m', () => {
  assert.deepEqual(arrondirPosition({ lat: 46.80349, lon: -71.17761 }), { lat: 46.803, lon: -71.178 });
  assert.equal(CalculateurTrajets.cle({ lat: 46.80349, lon: -71.17761 }), CalculateurTrajets.cle({ lat: 46.8031, lon: -71.1779 }));
});

test('URL de la requête « table » : origine en premier, longitude puis latitude', () => {
  const url = urlTable({ lat: 46.803, lon: -71.178 }, [{ lat: 46.813017, lon: -71.205358 }]);
  assert.equal(
    url,
    'https://routing.openstreetmap.de/routed-car/table/v1/driving/-71.17800,46.80300;-71.20536,46.81302?sources=0&annotations=distance,duration&skip_waypoints=true',
  );
});

test('lecture de la réponse : km, minutes et stations inaccessibles', () => {
  // Réponse réelle Lévis → Québec (traversier) et Lévis → Lévis, plus une destination sans trajet.
  const reponse = { code: 'Ok', distances: [[0, 6590.2, 1467.1, null]], durations: [[0, 1979.7, 190, null]] };
  const [quebec, levis, ile] = lireTable(reponse, 3);
  assert.ok(Math.abs(quebec.km - 6.5902) < 1e-9);
  assert.equal(Math.round(quebec.minutes), 33);
  assert.equal(Math.round(levis.minutes * 10) / 10, 3.2);
  assert.equal(ile, null);
  assert.throws(() => lireTable({ code: 'TooBig' }, 1), /TooBig/);
});

/** Faux serveur OSRM : 1 km et 1 minute par destination, et journal des appels. */
function fauxServeur() {
  const appels = [];
  const chercher = async (url) => {
    appels.push(url);
    const n = url.split('?')[0].split('/').pop().split(';').length - 1;
    const ligne = [0, ...Array.from({ length: n }, (_, i) => (i + 1) * 1000)];
    return { ok: true, json: async () => ({ code: 'Ok', distances: [ligne], durations: [ligne.map((m) => m * 0.06)] }) };
  };
  return { appels, chercher };
}

const stations = (n, prefixe = 's') => Array.from({ length: n }, (_, i) => ({ cle: `${prefixe}${i}`, lat: 46 + i / 1000, lon: -71 }));
const origine = { lat: 46.8, lon: -71.2 };

test('les trajets déjà calculés ne sont pas redemandés', async () => {
  const { appels, chercher } = fauxServeur();
  const calc = new CalculateurTrajets({ chercher, delai: 0 });
  const liste = stations(3);
  const trajets = await calc.demander(origine, liste);
  assert.deepEqual(trajets.get('s1'), { km: 2, minutes: 2 });
  await calc.demander(origine, liste);
  assert.equal(appels.length, 1);
  // Une nouvelle station seulement : une requête avec cette seule destination.
  await calc.demander(origine, [...liste, { cle: 'nouvelle', lat: 47, lon: -71 }]);
  assert.equal(appels.length, 2);
  assert.equal(appels[1].split('?')[0].split(';').length, 2);
});

test('au plus 100 destinations par requête', async () => {
  const { appels, chercher } = fauxServeur();
  const calc = new CalculateurTrajets({ chercher, delai: 0 });
  const trajets = await calc.demander(origine, stations(150));
  assert.equal(appels.length, 1);
  assert.equal(trajets.size, MAX_DESTINATIONS);
});

test('deux demandes simultanées ne font qu’une requête', async () => {
  const { appels, chercher } = fauxServeur();
  const calc = new CalculateurTrajets({ chercher, delai: 0 });
  const liste = stations(5);
  await Promise.all([calc.demander(origine, liste), calc.demander(origine, liste)]);
  assert.equal(appels.length, 1);
});

test('changer de position repart de zéro et annule la demande en attente', async () => {
  const { appels, chercher } = fauxServeur();
  const calc = new CalculateurTrajets({ chercher, delai: 50 });
  await calc.demander(origine, stations(2));
  // La 2e demande attend le délai entre requêtes… et la position change pendant ce temps.
  const enAttente = calc.demander(origine, stations(2, 'x'));
  const autre = calc.demander({ lat: 45.5, lon: -73.6 }, stations(2));
  await assert.rejects(enAttente, { name: 'AbortError' });
  const trajets = await autre;
  assert.equal(trajets.size, 2);
  assert.ok(trajets.has('s0'));
  assert.equal(appels.length, 2);
});

test('une erreur du serveur est signalée et ne bloque pas la suite', async () => {
  let echouer = true;
  const calc = new CalculateurTrajets({
    delai: 0,
    chercher: async (url) => (echouer ? { ok: false, status: 429 } : fauxServeur().chercher(url)),
  });
  await assert.rejects(calc.demander(origine, stations(2)), /429/);
  echouer = false;
  const trajets = await calc.demander(origine, stations(2));
  assert.equal(trajets.size, 2);
});
