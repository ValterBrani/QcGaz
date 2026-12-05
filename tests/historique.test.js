// Tests de l'historique : format, moyennes et script de collecte.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { collecter } from '../scripts/collecter-historique.js';
import {
  moisDe,
  moisPrecedent,
  jourQuebec,
  decoderSerie,
  prixA,
  moyennePonderee,
  moyenneSurJours,
  encoderPrix,
  LIBELLE_QUEBEC,
} from '../js/historique.js';
import { cleStation } from '../js/donnees.js';

/** Petit fichier de la Régie, avec deux stations dans deux régions. */
function fichierRegie(generatedAt, prixA1 = '150.0¢', prixB1 = '160.0¢') {
  const station = (lon, lat, adresse, region, regulier) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [lon, lat] },
    properties: {
      Name: adresse,
      brand: 'Test',
      Status: 'En opération',
      Address: adresse,
      PostalCode: 'G5L 1A1',
      Region: region,
      Prices: [
        { GasType: 'Régulier', Price: regulier, IsAvailable: regulier != null },
        { GasType: 'Super', Price: '180.0¢', IsAvailable: true },
        { GasType: 'Diesel', Price: null, IsAvailable: false },
      ],
    },
  });
  return {
    type: 'FeatureCollection',
    metadata: { generated_at: generatedAt },
    features: [
      station(-68.5, 48.45, '1 rue A, Rimouski', 'Bas-Saint-Laurent', prixA1),
      station(-71.2, 46.8, '2 rue B, Québec', 'Capitale-Nationale', prixB1),
    ],
  };
}

const CLE_A = cleStation(48.45, -68.5, '1 rue A, Rimouski');

async function dossierTemporaire() {
  return mkdtemp(path.join(tmpdir(), 'historique-'));
}

async function lire(dossier, ...chemin) {
  return JSON.parse(await readFile(path.join(dossier, ...chemin), 'utf8'));
}

test('mois, mois précédent et jour au Québec', () => {
  assert.equal(moisDe(new Date('2026-12-05T15:35:00Z')), '2026-12');
  assert.equal(moisPrecedent('2026-01'), '2025-12');
  // 3 h UTC le 6 décembre = 22 h le 5 décembre au Québec.
  assert.equal(jourQuebec(new Date('2026-12-06T03:00:00Z')), '2026-12-05');
});

test('encodage des prix et décodage d’une série', () => {
  assert.equal(encoderPrix(166.4), 1664);
  assert.equal(encoderPrix(null), 0);
  const serie = decoderSerie([0, 1500, 1800, 0, 60, 1490, 1800, 0], '2026-12');
  assert.equal(serie.length, 2);
  assert.deepEqual(serie[1].prix, [149, 180, null]);
  assert.equal(serie[1].t, Date.UTC(2026, 11, 1, 1, 0));
  assert.deepEqual(prixA(serie, Date.UTC(2026, 11, 1, 0, 30)), [150, 180, null]);
  assert.equal(prixA(serie, Date.UTC(2026, 10, 30)), null);
});

test('moyenne pondérée par la durée', () => {
  const t0 = Date.UTC(2026, 11, 1);
  const serie = [
    { t: t0, prix: [150, null, null] },
    { t: t0 + 3 * 3600e3, prix: [160, null, null] },
  ];
  // 3 h à 150, 1 h à 160 → 152,5
  assert.equal(moyennePonderee(serie, 0, t0, t0 + 4 * 3600e3), 152.5);
  assert.equal(moyennePonderee(serie, 1, t0, t0 + 4 * 3600e3), null);
});

test('moyenne sur N jours à partir des moyennes quotidiennes', () => {
  const moyennes = {
    jours: {
      '2026-11-01': { [LIBELLE_QUEBEC]: [1400, 0, 0] },
      '2026-12-04': { [LIBELLE_QUEBEC]: [1500, 0, 0] },
      '2026-12-05': { [LIBELLE_QUEBEC]: [1520, 0, 0] },
    },
  };
  assert.deepEqual(moyenneSurJours(moyennes, LIBELLE_QUEBEC, 0, 7), { moyenne: 151, jours: 2 });
  assert.deepEqual(moyenneSurJours(moyennes, LIBELLE_QUEBEC, 1, 7), { moyenne: null, jours: 0 });
  assert.equal(moyenneSurJours(moyennes, LIBELLE_QUEBEC, 0, 40).jours, 3);
  // Aucun historique encore : pas d'erreur.
  assert.deepEqual(moyenneSurJours(null, LIBELLE_QUEBEC, 0, 7), { moyenne: null, jours: 0 });
  assert.deepEqual(moyenneSurJours({ jours: {} }, LIBELLE_QUEBEC, 0, 7, '2026-12-05'), { moyenne: null, jours: 0 });
});

test('collecte : premier relevé, relevé identique, puis changement de prix', async () => {
  const dossier = await dossierTemporaire();
  try {
    const r1 = await collecter({ json: fichierRegie('2026-12-05T15:35:00Z'), dossier });
    assert.equal(r1.ecrit, true);
    assert.equal(r1.changements, 2);
    const index = await lire(dossier, 'index.json');
    assert.deepEqual(index.mois, ['2026-12']);
    assert.equal(index.dernier, '2026-12-05T15:35:00.000Z');

    // Même relevé : rien n'est écrit.
    const r2 = await collecter({ json: fichierRegie('2026-12-05T15:35:00Z'), dossier });
    assert.equal(r2.ecrit, false);

    // Nouveau relevé mais aucun prix modifié : rien n'est écrit non plus.
    const r3 = await collecter({ json: fichierRegie('2026-12-05T16:05:00Z'), dossier });
    assert.equal(r3.ecrit, false);
    assert.equal((await lire(dossier, 'index.json')).dernier, '2026-12-05T15:35:00.000Z');

    // Une station change de prix : seule elle reçoit un nouveau groupe.
    const r4 = await collecter({ json: fichierRegie('2026-12-05T16:35:00Z', '148.9¢'), dossier });
    assert.equal(r4.ecrit, true);
    assert.equal(r4.changements, 1);
    const fragment = await lire(dossier, '2026-12', `${CLE_A.slice(-1)}.json`);
    const minuteDebut = (4 * 24 + 15) * 60 + 35;
    assert.deepEqual(fragment.stations[CLE_A], [minuteDebut, 1500, 1800, 0, minuteDebut + 60, 1489, 1800, 0]);

    // Les moyennes du jour existent pour la région et pour tout le Québec.
    const moyennes = await lire(dossier, 'moyennes.json');
    const jour = moyennes.jours['2026-12-05'];
    assert.ok(jour[LIBELLE_QUEBEC][0] > 1489 && jour[LIBELLE_QUEBEC][0] < 1600);
    assert.ok(jour['Bas-Saint-Laurent'][0] >= 1489 && jour['Bas-Saint-Laurent'][0] <= 1500);
    assert.equal(jour['Capitale-Nationale'][0], 1600);
    assert.equal(jour[LIBELLE_QUEBEC][2], 0); // aucun diesel
  } finally {
    await rm(dossier, { recursive: true, force: true });
  }
});

test('collecte : un nouveau mois reprend l’état complet, une station disparue est notée', async () => {
  const dossier = await dossierTemporaire();
  try {
    await collecter({ json: fichierRegie('2026-12-31T20:00:00Z'), dossier });
    // Nouveau mois, un seul prix a changé : toutes les stations sont écrites.
    const r = await collecter({ json: fichierRegie('2027-01-01T06:00:00Z', '151.0¢'), dossier });
    assert.equal(r.ecrit, true);
    assert.deepEqual((await lire(dossier, 'index.json')).mois, ['2026-12', '2027-01']);
    const fichiers = await readdir(path.join(dossier, '2027-01'));
    let total = 0;
    for (const f of fichiers) total += Object.keys((await lire(dossier, '2027-01', f)).stations).length;
    assert.equal(total, 2);

    // La station B disparaît du fichier : un groupe « non disponible » est ajouté.
    const sansB = fichierRegie('2027-01-01T07:00:00Z', '151.0¢');
    sansB.features.pop();
    const r2 = await collecter({ json: sansB, dossier });
    assert.equal(r2.ecrit, true);
    assert.equal(r2.changements, 1);
    // Et une seule fois : le relevé suivant identique n'écrit rien.
    const r3 = await collecter({ json: { ...sansB, metadata: { generated_at: '2027-01-01T07:30:00Z' } }, dossier });
    assert.equal(r3.ecrit, false);
  } finally {
    await rm(dossier, { recursive: true, force: true });
  }
});
