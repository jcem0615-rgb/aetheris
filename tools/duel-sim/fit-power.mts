// Fits the computable power model to Bradley-Terry ratings from a full
// round-robin over the sampled collections.
//
// WHY THIS AND NOT THE EARLIER FITS
//
// Power has to be computable for any collection, so it cannot simply BE a table
// of measured ratings - there are about 1.7 million shapes a hero. It has to be
// a formula, and the formula has to be fitted to something.
//
// Fitting it against "the same hero owning nothing" failed badly: a strong deck
// wins 79% to 88% against that reference, the log-odds of a saturated rate are
// enormous and badly pinned, and every weight came out about three times too
// large - 43 collections outside the band against 8.
//
// A round-robin Bradley-Terry fit uses every pairwise comparison instead of one
// weak anchor, so no rating rests on a saturated margin. These ratings are
// already in log-odds, which is the unit power is defined in, so fitting the
// model to them is a straight least squares.
//
//   node --experimental-strip-types tools/duel-sim/fit-power.mts <calibrate-output>
import { readFileSync } from 'node:fs';
import { HERO_BASE, HERO_SHOP, CARDS, MARKET, AP_PER_TURN, HAND_SIZE } from './policy.ts';

const src = process.argv[2];
if (!src) { console.error('give the calibrate --emit output file'); process.exit(1); }
const text = readFileSync(src, 'utf8');

// calibrate prints: label, rating, win%, buys, power
const rated: Array<{ label: string; rating: number }> = [];
for (const line of text.split('\n')) {
  const m = /^\s+(\S+)\s+(-?\d+\.\d+)\s+\d+\.\d+%/.exec(line);
  if (m) rated.push({ label: m[1], rating: Number(m[2]) });
}
if (rated.length < 50) { console.error(`only parsed ${rated.length} ratings - wrong file?`); process.exit(1); }

// --- rebuild each label's collection, so features can be computed from it
const BASE_COPIES = 2;
const burnTotal = (p: number) => { let t = 0; for (let v = p; v > 0; v -= 2) t += v; return t; };
const value = (c: any) => c.damage + Math.round((burnTotal(c.poison || 0) + (c.heal || 0) + (c.armor || 0)) * 0.5);
const deckOf = (hero: string, ids: string[]) => {
  const out: string[] = [];
  for (let c = 0; c < BASE_COPIES; c++) out.push(...(HERO_BASE as any)[hero]);
  return out.concat(ids);
};
function turnValueOf(deck: string[]): number {
  const counts: Record<string, number> = {};
  for (const id of deck) counts[id] = (counts[id] ?? 0) + 1;
  const types = Object.keys(counts).map((id) => ({ c: (CARDS as any)[id], n: counts[id] * HAND_SIZE / deck.length }))
    .filter((t) => t.c).sort((a, b) => value(b.c) - value(a.c));
  let ap = AP_PER_TURN, cards = HAND_SIZE, got = 0;
  for (const t of types) {
    if (ap <= 0 || cards <= 0) break;
    const take = Math.min(t.n, ap / t.c.ap, cards);
    got += take * value(t.c); ap -= take * t.c.ap; cards -= take;
  }
  return got;
}
const ofTier = (hero: string, tier: string) =>
  ((MARKET as any)[hero] as any[]).filter((s) => s.tier === tier).map((s) => s.id);

const TIERS = ['I', 'II', 'III', 'IV', 'V'];
function collectionFor(label: string): { hero: string; ids: string[] } | null {
  const plus = label.lastIndexOf('+');
  if (plus < 0) return null;
  const hero = label.slice(0, plus), spec = label.slice(plus + 1);
  if (!(HERO_SHOP as any)[hero]) return null;
  if (spec === '0') return { hero, ids: [] };
  if (spec === 'all95') return { hero, ids: (HERO_SHOP as any)[hero].slice() };
  const ids: string[] = [];
  for (const part of spec.split('/')) {
    let m = /^all([IVX]+)$/.exec(part);
    if (m) { ids.push(...ofTier(hero, m[1])); continue; }
    m = /^(\d+)x([IVX]+)$/.exec(part);
    if (m) { ids.push(...ofTier(hero, m[2]).slice(0, Number(m[1]))); continue; }
    return null;
  }
  return { hero, ids };
}

const rows: Array<{ rating: number; lnTv: number; counts: number[] }> = [];
let skipped = 0;
const REF = 228;
for (const r of rated) {
  const c = collectionFor(r.label);
  if (!c) { skipped++; continue; }
  const counts = TIERS.map((t) => c.ids.filter((id) => (MARKET as any)[c.hero].find((s: any) => s.id === id)?.tier === t).length);
  rows.push({ rating: r.rating, lnTv: Math.log(turnValueOf(deckOf(c.hero, c.ids)) / REF), counts });
}
console.log(`parsed ${rated.length} ratings, rebuilt ${rows.length} collections (${skipped} unparsed)\n`);

// --- least squares: rating ~ A*lnTv + sum_t w_t * n_t^alpha
function solve(A: number[][], b: number[]): number[] | null {
  const n = A.length;
  const M = A.map((row, i) => row.concat([b[i]]));
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    if (Math.abs(M[piv][col]) < 1e-12) return null;
    [M[col], M[piv]] = [M[piv], M[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col] / M[col][col];
      for (let k = col; k <= n; k++) M[r][k] -= f * M[col][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

function fit(alpha: number) {
  const feats = rows.map((r) => [r.lnTv, ...r.counts.map((n) => Math.pow(n, alpha))]);
  const k = feats[0].length;
  const AtA: number[][] = Array.from({ length: k }, () => new Array(k).fill(0));
  const Atb: number[] = new Array(k).fill(0);
  for (let i = 0; i < feats.length; i++) {
    for (let a = 0; a < k; a++) {
      Atb[a] += feats[i][a] * rows[i].rating;
      for (let b2 = 0; b2 < k; b2++) AtA[a][b2] += feats[i][a] * feats[i][b2];
    }
  }
  const coef = solve(AtA, Atb);
  if (!coef) return null;
  let ss = 0, tss = 0;
  const mean = rows.reduce((s, r) => s + r.rating, 0) / rows.length;
  let worst = 0;
  for (let i = 0; i < feats.length; i++) {
    const pred = feats[i].reduce((s, f, j) => s + f * coef[j], 0);
    const e = rows[i].rating - pred;
    ss += e * e; tss += (rows[i].rating - mean) ** 2;
    if (Math.abs(e) > worst) worst = Math.abs(e);
  }
  return { alpha, coef, r2: 1 - ss / tss, rmse: Math.sqrt(ss / rows.length), worst };
}

console.log('  alpha   R2      RMSE (log-odds)  worst residual');
let best: any = null;
for (let a = 0.6; a <= 2.21; a += 0.1) {
  const f = fit(Number(a.toFixed(2)));
  if (!f) continue;
  if (!best || f.rmse < best.rmse) best = f;
  console.log(`  ${f.alpha.toFixed(2)}   ${f.r2.toFixed(4)}  ${f.rmse.toFixed(4)}           ${f.worst.toFixed(3)}`);
}
console.log(`\nBest alpha ${best.alpha.toFixed(2)}, R2 ${best.r2.toFixed(4)}, RMSE ${best.rmse.toFixed(4)} log-odds`);
console.log(`  A (on ln turn value): ${best.coef[0].toFixed(4)}`);
TIERS.forEach((t, i) => console.log(`  w_${t.padEnd(3)} ${best.coef[i + 1].toFixed(5)}`));

// one power point is ln(1.5)/3 of log-odds
const UNIT = Math.log(1.5) / 3;
console.log(`\nAs power points (1 point = ln(1.5)/3 = ${UNIT.toFixed(4)} log-odds):`);
console.log(`  POWER_TV_SCALE   = ${(best.coef[0] / UNIT).toFixed(3)}`);
TIERS.forEach((t, i) => console.log(`  TIER_WEIGHT["${t}"] = ${(best.coef[i + 1] / UNIT).toFixed(5)}`));
console.log(`  TIER_EXPONENT    = ${best.alpha.toFixed(2)}`);
console.log(`\n  RMSE in power points: ${(best.rmse / UNIT).toFixed(2)} - the bracket is 2, so a`);
console.log('  residual much past 1 point means the model still cannot see something.');
