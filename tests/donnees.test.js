// Tests du module de données : lancer avec « node --test » (Node 20 ou plus).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  analyserPrix,
  analyserCollection,
  normaliserStation,
  normaliserVille,
  cleStation,
  villeDepuisAdresse,
  normaliserBanniere,
  distanceKm,
  echellePrix,
  classePrix,
  SANS_BANNIERE,
} from '../js/donnees.js';

// Exemple tiré du vrai fichier de la Régie.
const exemple = {
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [-79.019574, 48.246759] },
  properties: {
    Name: '2642-4101 Québec Inc.',
    brand: 'Shell',
    Status: 'En opération',
    Address: '230 av. Murdoch, Rouyn-Noranda',
    PostalCode: 'J9X 1E7',
    Region: 'Abitibi-Témiscamingue',
    Prices: [
      { GasType: 'Régulier', Price: '166.4¢', IsAvailable: true },
      { GasType: 'Super', Price: '204.4¢', IsAvailable: true },
      { GasType: 'Diesel', Price: null, IsAvailable: false },
    ],
  },
};

test('analyserPrix convertit les chaînes de la Régie', () => {
  assert.equal(analyserPrix('166.4¢'), 166.4);
  assert.equal(analyserPrix(' 159,9 ¢ '), 159.9);
  assert.equal(analyserPrix('170¢'), 170);
  assert.equal(analyserPrix(155.9), 155.9);
});

test('analyserPrix rejette les prix absents, mal formés ou absurdes', () => {
  for (const valeur of [null, undefined, '', '¢', 'N/D', '12.3.4¢', '-150¢', '0¢', '9999¢', NaN, {}]) {
    assert.equal(analyserPrix(valeur), null, `valeur : ${String(valeur)}`);
  }
});

test('normaliserStation produit une station complète', () => {
  const s = normaliserStation(exemple);
  assert.equal(s.banniere, 'Shell');
  assert.equal(s.ville, 'Rouyn-Noranda');
  assert.equal(s.ouverte, true);
  assert.deepEqual(s.prix['Régulier'], { prix: 166.4, dispo: true });
  assert.deepEqual(s.prix.Diesel, { prix: null, dispo: false });
  assert.match(s.cle, /^[0-9a-z]{6,11}$/);
});

test('un prix présent mais IsAvailable=false est traité comme non disponible', () => {
  const f = structuredClone(exemple);
  f.properties.Prices[0].IsAvailable = false;
  assert.deepEqual(normaliserStation(f).prix['Régulier'], { prix: null, dispo: false });
});

test('un carburant absent du fichier est non disponible', () => {
  const f = structuredClone(exemple);
  f.properties.Prices = [{ GasType: 'Régulier', Price: '150.0¢', IsAvailable: true }];
  const s = normaliserStation(f);
  assert.equal(s.prix.Super.dispo, false);
  assert.equal(s.prix.Diesel.dispo, false);
});

test('les coordonnées invalides (ex. 0,0) sont écartées', () => {
  const f = structuredClone(exemple);
  f.geometry.coordinates = [0, 0];
  assert.equal(normaliserStation(f), null);
  assert.equal(normaliserStation({ properties: {} }), null);
});

test('une station fermée est marquée comme telle', () => {
  const f = structuredClone(exemple);
  f.properties.Status = 'Fermé temporairement';
  const s = normaliserStation(f);
  assert.equal(s.ouverte, false);
  assert.equal(s.statut, 'Fermé temporairement');
});

test('la clé de station est stable et dépend des coordonnées arrondies et de l’adresse', () => {
  const a = cleStation(48.246759, -79.019574, '230 av. Murdoch, Rouyn-Noranda');
  assert.equal(a, cleStation(48.24676, -79.01957, '230  AV. Murdoch, Rouyn-Noranda'));
  assert.notEqual(a, cleStation(48.246759, -79.019574, '232 av. Murdoch, Rouyn-Noranda'));
  assert.notEqual(a, cleStation(48.2475, -79.019574, '230 av. Murdoch, Rouyn-Noranda'));
});

test('analyserCollection lit la date et ignore les doublons et stations invalides', () => {
  const invalide = structuredClone(exemple);
  invalide.geometry.coordinates = [0, 0];
  const resultat = analyserCollection({
    metadata: { generated_at: '2026-12-05T15:35:00.4941277Z' },
    features: [exemple, structuredClone(exemple), invalide],
  });
  assert.equal(resultat.stations.length, 1);
  assert.equal(resultat.ignorees, 2);
  assert.equal(resultat.genereLe.toISOString(), '2026-12-05T15:35:00.494Z');
});

test('villeDepuisAdresse et normaliserVille', () => {
  assert.equal(villeDepuisAdresse('1021 Boul. Jacques-Cartier, MONT-JOLI'), 'Mont-Joli');
  assert.equal(villeDepuisAdresse("686 route de la Cédrière, SAINTE-ANGÈLE-DE-MÉRICI"), 'Sainte-Angèle-De-Mérici');
  assert.equal(villeDepuisAdresse('sans virgule'), '');
  assert.equal(normaliserVille('St-Jérôme'), normaliserVille('SAINT JÉRÔME'));
  assert.equal(normaliserVille("Ste-Anne-des-Monts"), 'sainte anne des monts');
});

test('normaliserBanniere regroupe les stations sans bannière', () => {
  assert.equal(normaliserBanniere(null), SANS_BANNIERE);
  assert.equal(normaliserBanniere('Aucun'), SANS_BANNIERE);
  assert.equal(normaliserBanniere('Indépendant'), SANS_BANNIERE);
  assert.equal(normaliserBanniere(' Esso '), 'Esso');
});

test('distanceKm : Montréal – Québec ≈ 233 km', () => {
  const d = distanceKm(45.5019, -73.5674, 46.8139, -71.208);
  assert.ok(d > 225 && d < 240, `distance obtenue : ${d}`);
  assert.equal(distanceKm(46, -71, 46, -71), 0);
});

test('classes de prix : échelle centrée sur la médiane', () => {
  const echelle = echellePrix([150, 151, 152, 153, 154, 155, 156, 157, 158, 159]);
  assert.equal(echelle.mediane, 154.5);
  assert.equal(classePrix(150, echelle), 0);
  assert.equal(classePrix(154, echelle), 1);
  assert.equal(classePrix(154.5, echelle), 2);
  assert.equal(classePrix(155, echelle), 3);
  assert.equal(classePrix(159, echelle), 4);
  // Tous les prix égaux : classe du milieu.
  assert.equal(classePrix(150, echellePrix([150, 150, 150])), 2);
});

test('classes de prix : beaucoup de prix identiques (cas réel en ville)', () => {
  // 1 station moins chère, 18 à la médiane, 1 plus chère.
  const prix = [152.9, ...Array(18).fill(156.4), 158.9];
  const echelle = echellePrix(prix);
  assert.equal(classePrix(152.9, echelle), 0);
  assert.equal(classePrix(156.4, echelle), 2);
  assert.equal(classePrix(158.9, echelle), 4);
});
