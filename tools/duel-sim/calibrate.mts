// What is a hero rung actually worth, in power?
//
// powerOf prices progression with two hand-picked weights: a rung on the hero
// ladder costs 2, a bought shop skill costs 3. Those numbers were reasoned
// about, not measured, and fairness.mts shows what that cost: at the opening
// bracket of 2, storm-knight+0 wins 71.1% of the duels it is given and pyra+1
// wins 26.7%. A player who paid 150 AC for a Pyra skill is handed a duel they
// lose three times in four.
//
// The bracket can only protect anyone if equal power means equal strength. So
// stop guessing. Play every loadout against every other, fit a strength
// rating to the results, and read the weights off the fit.
//
// The fit is Bradley-Terry: each loadout gets a strength p, and the model says
// i beats j with probability p_i / (p_i + p_j). Solved by the standard MM
// iteration, which needs no gradient and cannot diverge here.
//
// Turning a rating into an integer power is the whole point, so the conversion
// is pinned to the band fairness.mts enforces. A duel is "fair" there at
// 40-60%, and 60% is exactly a 1.5x strength ratio, i.e. ln(1.5) in log-odds.
// Rounding to an integer can cost half a unit at each end, so a gap of B
// integer points can hide up to B+1 units of real difference: the scale is set
// so that B+1 units is ln(1.5), and a power gap within B is then inside the
// band by construction rather than by hope.
//
//   node tools/duel-sim/extract.mjs
//   node --experimental-strip-types tools/duel-sim/calibrate.mts [duelsPerPair] [bracket]
import { duel, loadouts } from './policy.ts';

const DUELS = Number(process.argv[2] ?? 300);
const BRACKET = Number(process.argv[3] ?? 2);
const BAND = Math.log(1.5);               // 60% expressed as log-odds
const SCALE = (BRACKET + 1) / BAND;       // rating units -> power points

const L = loadouts();
const n = L.length;
const wins: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
const games: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));

console.log(`Calibrating ${n} loadouts, ${DUELS} duels per pairing ` +
            `(${(n * (n - 1) / 2 * DUELS).toLocaleString()} duels total).`);

for (let i = 0; i < n; i++) {
  for (let j = i + 1; j < n; j++) {
    for (let d = 0; d < DUELS; d++) {
      const aWon = duel(L[i].hero, L[i].owned, L[j].hero, L[j].owned);
      if (aWon) wins[i][j]++; else wins[j][i]++;
      games[i][j]++; games[j][i]++;
    }
  }
}

// ---- Bradley-Terry by MM iteration -------------------------------------
// p_i <- W_i / sum_j ( n_ij / (p_i + p_j) ).  Normalised each pass so the
// scale cannot drift; converges in a few dozen passes at this size.
const W = L.map((_, i) => wins[i].reduce((a, b) => a + b, 0));
let p = new Array(n).fill(1);
for (let pass = 0; pass < 500; pass++) {
  const next = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    let denom = 0;
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      denom += games[i][j] / (p[i] + p[j]);
    }
    // A loadout that never wins would send p to zero and log to -Infinity;
    // floor it at something small instead so the scale stays finite.
    next[i] = denom > 0 ? Math.max(W[i] / denom, 1e-6) : p[i];
  }
  const geo = Math.exp(next.reduce((a, b) => a + Math.log(b), 0) / n);
  p = next.map((v) => v / geo);
}

const rating = p.map((v) => Math.log(v));
const power = rating.map((r) => Math.round(r * SCALE));

// ---- emit, for pasting into the duel function ---------------------------
// Strength is not additive, so this is a table rather than a weight. valen
// measures +12 for the cheap skill and +20 for the dear one, but +19 for both
// together, not +32: a second skill competes with the first for the four card
// slots a hand has. Any formula of the form base + sum(weights) would price
// "owns both" about 13 points above what it plays like, which is most of the
// bracket. A hundred skills a hero cannot be tabulated and will need a fitted
// curve with that diminishing term in it; twenty-two can, exactly.
//
// Powers are shifted so the weakest loadout sits at 0. Only differences matter
// to the bracket, and keeping them non-negative avoids a negative power
// landing in matchmaking_queue and in anything that displays it.
if (process.argv.includes('--emit')) {
  const lo = Math.min(...power);
  const key = (l: any) => {
    const ids = Object.keys(l.owned).sort();
    return ids.length ? `${l.hero}|${ids.join(',')}` : l.hero;
  };
  console.log('\n// ---- paste into supabase/functions/duel/index.ts ----');
  console.log('const LOADOUT_POWER: Record<string, number> = {');
  L.map((l, i) => ({ k: key(l), v: power[i] - lo, label: L[i].label }))
   .sort((a, b) => a.v - b.v)
   .forEach((r) => console.log(`  ${JSON.stringify(r.k).padEnd(46)}: ${String(r.v).padStart(3)},   // ${r.label}`));
  console.log('};');
  console.log(`// scale: 1 point = ${(1 / SCALE).toFixed(4)} log-odds; a gap of ${BRACKET} stays inside 40-60%`);
  console.log(`// spread: 0 to ${Math.max(...power) - lo}`);
}

// ---- report -------------------------------------------------------------
const rows = L.map((l, i) => ({
  label: l.label, hero: l.hero, buys: l.buys,
  rating: rating[i], power: power[i],
  overall: (W[i] / games[i].reduce((a, b) => a + b, 0)) * 100,
})).sort((a, b) => a.rating - b.rating);

console.log(`\nscale: 1 power point = ${(1 / SCALE).toFixed(4)} log-odds ` +
            `(a gap of ${BRACKET} stays inside 40-60%)\n`);
console.log('  loadout                 rating   measured   old power   NEW power');
for (const r of rows) {
  const old = r.hero === 'pyra' || r.hero === 'sylph' || r.hero === 'valen' || r.hero === 'nyx'
    ? 0 + r.buys * 3
    : null;
  console.log(`  ${r.label.padEnd(22)} ${r.rating.toFixed(3).padStart(7)}   ` +
              `${r.overall.toFixed(1).padStart(5)}%   ` +
              `${(old === null ? '-' : String(old)).padStart(9)}   ` +
              `${String(r.power).padStart(9)}`);
}

// What do the fitted ratings say a rung and a purchase are worth?
console.log('\n--- what the fit says progression is worth ---');
const byHero: Record<string, number[]> = {};
L.forEach((l, i) => { (byHero[l.hero] ??= [])[l.buys] = rating[i]; });
const buyDeltas: number[] = [];
for (const [hero, rs] of Object.entries(byHero)) {
  const steps = rs.slice(1).map((r, k) => r - rs[k]).filter((v) => Number.isFinite(v));
  steps.forEach((s) => buyDeltas.push(s));
  console.log(`  ${hero.padEnd(18)} per bought skill: ` +
              steps.map((s) => `${s >= 0 ? '+' : ''}${(s * SCALE).toFixed(1)}`).join(', ') + ' power');
}
const rung0 = HERO_RUNG_BASE(byHero);
function HERO_RUNG_BASE(bh: Record<string, number[]>) {
  const base = Object.entries(bh).map(([h, rs]) => ({ h, r: rs[0] }));
  base.sort((a, b) => a.r - b.r);
  console.log('\n  hero at +0, weakest first (gap to previous, in power):');
  base.forEach((b, k) => {
    const gap = k ? (b.r - base[k - 1].r) * SCALE : 0;
    console.log(`    ${b.h.padEnd(18)} power ${(b.r * SCALE).toFixed(1).padStart(6)}` +
                (k ? `   (+${gap.toFixed(1)} over ${base[k - 1].h})` : ''));
  });
  return base;
}
const meanBuy = buyDeltas.reduce((a, b) => a + b, 0) / buyDeltas.length * SCALE;
console.log(`\n  mean value of one bought skill: ${meanBuy.toFixed(1)} power ` +
            `(the shipped weight is 3)`);
