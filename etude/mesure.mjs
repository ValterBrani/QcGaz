// Mesure fine : un relevé toutes les 5 minutes, puis comparaison des fréquences de collecte.
//   node etude/mesure.mjs <dépôt> <fichier.jsonl> <heures>        mesure
//   node etude/mesure.mjs <dépôt> <dossier ou fichier> analyse    analyse (un dossier = plusieurs parties)
// Étude ponctuelle, pour choisir la fréquence de collecte de l'historique. Ne pas fusionner dans main.
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
const [, , depot, fichier, mode] = process.argv;
const { analyserCollection, URL_DONNEES } = await import(pathToFileURL(path.join(depot, 'js/donnees.js')).href);
const MIN = 60000, PAS = 5 * MIN;

async function mesurer(heures) {
  const fin = Date.now() + heures * 60 * MIN; let etag = null, dernier = null; const etat = new Map(); let n = 0, erreurs = 0;
  while (Date.now() < fin) {
    try {
      const r = await fetch(URL_DONNEES, { headers: { 'user-agent': 'prix-essence-quebec/1.0 (etude ponctuelle)', ...(etag && { 'if-none-match': etag }) }, signal: AbortSignal.timeout(30000) });
      if (r.status === 200) {
        etag = r.headers.get('etag'); const { genereLe, stations } = analyserCollection(await r.json());
        if (genereLe && +genereLe !== dernier) {
          const chg = {}; for (const s of stations) { const p = Math.round((s.prix['Régulier'].prix ?? 0) * 10); if (etat.get(s.cle)?.p !== p) { chg[s.cle] = dernier ? p : [p, s.region]; etat.set(s.cle, { p }); } }
          fs.appendFileSync(fichier, JSON.stringify({ t: +genereLe, chg }) + '\n'); dernier = +genereLe; n++;
        }
      } else if (r.status !== 304) erreurs++;
    } catch { erreurs++; }
    await new Promise((r) => setTimeout(r, PAS - (Date.now() % PAS) + 45000)); // 45 s après chaque publication
  }
  console.log(`mesure terminée : ${n} versions du fichier, ${erreurs} erreur(s)`);
}

function analyser() {
  const fichiers = fs.statSync(fichier).isDirectory() ? fs.readdirSync(fichier).filter((f) => f.endsWith('.jsonl')).map((f) => path.join(fichier, f)) : [fichier];
  // Chaque partie commence par un état complet ; on les remet bout à bout dans l'ordre du temps.
  const lignes = fichiers.flatMap((f) => fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))).sort((a, b) => a.t - b.t);
  if (lignes.length < 3) return console.log('pas assez de relevés');
  const t0 = lignes[0].t, t1 = lignes.at(-1).t, h = (t1 - t0) / 36e5; const series = new Map(), region = new Map();
  for (const { t, chg } of lignes) for (const [c, v] of Object.entries(chg)) { const p = Array.isArray(v) ? (region.set(c, v[1]), v[0]) : v; const s = series.get(c) ?? series.set(c, []).get(c); if (s.at(-1)?.p !== p) s.push({ t, p }); }
  const trous = lignes.slice(1).map((l, i) => l.t - lignes[i].t).filter((d) => d > 16 * MIN);
  console.log(`${lignes.length} versions sur ${h.toFixed(1)} h, ${trous.length} trou(s) de plus de 16 min (max ${(Math.max(0, ...trous) / MIN).toFixed(0)} min)`);
  const complet = [...series].filter(([, s]) => s[0].t === t0 && s.every((x) => x.p));
  // À quelle heure du Québec les prix bougent-ils ?
  const heure = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', hour: '2-digit', hourCycle: 'h23' }); const parHeure = {};
  for (const [, s] of complet) s.forEach((x, i) => { if (i) { const b = (parHeure[heure.format(x.t)] ??= [0, 0]); b[x.p > s[i - 1].p ? 0 : 1]++; } });
  console.log('\nPar heure du Québec (hausses / baisses) : ' + Object.keys(parHeure).sort().map((k) => `${k} h ${parHeure[k][0]}/${parHeure[k][1]}`).join(', '));
  const groupes = { 'Tout le Québec': () => true, 'Montréal + Laval': (c) => ['Montréal', 'Laval'].includes(region.get(c)) };
  for (const [nom, garde] of Object.entries(groupes)) {
    const g = complet.filter(([c]) => garde(c)).map(([, s]) => s); const vrais = g.reduce((a, s) => a + s.length - 1, 0);
    console.log(`\n${nom} : ${g.length} stations, ${vrais} changements, ${(vrais / g.length / (h / 24)).toFixed(2)} par station et par jour ; aucune variation : ${(100 * g.filter((s) => s.length === 1).length / g.length).toFixed(0)} %`);
    const val = (s, t) => { let v = s[0].p; for (const x of s) { if (x.t > t) break; v = x.p; } return v; };
    for (const [lib, d] of [['10 min', 10], ['30 min', 30], ['1 h', 60], ['2 h', 120], ['4 h', 240], ['6 h', 360], ['12 h', 720]]) {
      if (d * MIN * 2 > t1 - t0) continue; let vus = 0, err = 0, np = 0; const phases = 4;
      for (let k = 0; k < phases; k++) for (const s of g) {
        const dates = [t0]; for (let t = t0 + (d * MIN * (k + 1)) / phases; t <= t1; t += d * MIN) dates.push(t); let prec = null;
        const r = dates.map((t) => val(s, t)); for (const v of r) { if (prec !== null && v !== prec) vus++; prec = v; }
        if (s.length > 1) { let i = 0; for (let t = t0; t <= t1; t += 5 * MIN) { while (i + 1 < dates.length && dates[i + 1] <= t) i++; err += Math.abs(val(s, t) - r[i]); np++; } } else np += Math.floor((t1 - t0) / (5 * MIN)) + 1;
      }
      console.log(`  toutes les ${lib.padEnd(6)} : ${(100 * vus / phases / Math.max(1, vrais)).toFixed(0).padStart(3)} % des changements vus, erreur moyenne de la courbe ${(err / np / 10).toFixed(2)} ¢`);
    }
  }
}
if (mode === 'analyse') analyser();
else await mesurer(Number(mode));
