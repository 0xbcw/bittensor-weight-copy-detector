import { meanRelDev, rowsIdentical } from "./similarity.js";
import type { PairReport, Snapshot, ValidatorRow } from "./types.js";

/**
 * Lag (follower) detection for persistent-copy pairs.
 *
 * Same-day identity cannot distinguish "A copies B", "B copies A", and
 * "both follow a shared source". A lagged copier can: if A republishes
 * B's vector L days later, A(t) should match B(t-L) better than B(t).
 * For each pair we test lags 1..7 days in both directions against the
 * same-day baseline, using exact-match rate and mean relative deviation.
 *
 * Identifiability caveat, measured not assumed: if a validator's row
 * rarely changes between daily snapshots, every lag matches equally and
 * the test is inconclusive for that pair — daily sampling cannot resolve
 * sub-day or static-vector following. Each result carries both rows'
 * change rates so the reader can judge.
 */

export interface LagPoint {
  lagDays: number;
  /** Comparisons made (both rows present, non-trivial). */
  comparisons: number;
  exactRate: number;
  meanRelDev: number;
}

export type LagVerdict =
  /** Same-day match is at least as good as every lag: synchronised vectors. */
  | "same-day"
  /** A lagged match beats same-day by a clear margin: follower signature. */
  | "lagged"
  /** Rows too static (or matches too uniform) for daily data to resolve direction. */
  | "inconclusive";

export interface PairLagReport {
  netuid: number;
  hotkeyA: string;
  hotkeyB: string;
  verdict: PairReport["verdict"];
  /** Fraction of consecutive snapshots where each row changed at all. */
  changeRateA: number;
  changeRateB: number;
  sameDay: LagPoint;
  /** A(t) vs B(t-L): A following B. Index 0 = lag 1. */
  aFollowsB: LagPoint[];
  /** B(t) vs A(t-L): B following A. Index 0 = lag 1. */
  bFollowsA: LagPoint[];
  lagVerdict: LagVerdict;
  /** Best lagged direction/lag, when lagVerdict is "lagged". */
  bestLag: { follower: "A" | "B"; lagDays: number; exactRate: number } | null;
}

const MAX_LAG = 7;
/** Exact-rate margin a lag must beat same-day by to count as a follower signal. */
const LAG_MARGIN = 0.15;
/** Below this daily change rate, lag is unidentifiable for a pair. */
const STATIC_CHANGE_RATE = 0.1;

function rowSeries(snapshots: Snapshot[], hotkey: string): Array<ValidatorRow | null> {
  return snapshots.map((snap) => {
    const row = snap.validators.find((v) => v.hotkey === hotkey);
    return row && row.weights.length >= 2 ? row : null;
  });
}

function changeRate(series: Array<ValidatorRow | null>): number {
  let compared = 0;
  let changed = 0;
  for (let i = 1; i < series.length; i++) {
    if (series[i] && series[i - 1]) {
      compared++;
      if (!rowsIdentical(series[i]!, series[i - 1]!)) changed++;
    }
  }
  return compared === 0 ? 0 : changed / compared;
}

function compareAtLag(
  follower: Array<ValidatorRow | null>,
  leader: Array<ValidatorRow | null>,
  lag: number,
): LagPoint {
  let comparisons = 0;
  let exact = 0;
  let devSum = 0;
  for (let t = lag; t < follower.length; t++) {
    const f = follower[t];
    const l = leader[t - lag];
    if (!f || !l) continue;
    comparisons++;
    if (rowsIdentical(f, l)) exact++;
    devSum += meanRelDev(f, l);
  }
  return {
    lagDays: lag,
    comparisons,
    exactRate: comparisons === 0 ? 0 : exact / comparisons,
    meanRelDev: comparisons === 0 ? 0 : devSum / comparisons,
  };
}

export function lagForPair(
  netuid: number,
  pair: PairReport,
  snapshots: Snapshot[],
): PairLagReport {
  const sorted = [...snapshots].sort((a, b) => a.blockNumber - b.blockNumber);
  const seriesA = rowSeries(sorted, pair.hotkeyA);
  const seriesB = rowSeries(sorted, pair.hotkeyB);
  const sameDay = compareAtLag(seriesA, seriesB, 0);
  const aFollowsB = Array.from({ length: MAX_LAG }, (_, i) =>
    compareAtLag(seriesA, seriesB, i + 1),
  );
  const bFollowsA = Array.from({ length: MAX_LAG }, (_, i) =>
    compareAtLag(seriesB, seriesA, i + 1),
  );
  const changeRateA = changeRate(seriesA);
  const changeRateB = changeRate(seriesB);

  const candidates = [
    ...aFollowsB.map((p) => ({ follower: "A" as const, ...p })),
    ...bFollowsA.map((p) => ({ follower: "B" as const, ...p })),
  ].filter((p) => p.comparisons >= 5);
  const best = candidates.sort((x, y) => y.exactRate - x.exactRate)[0];

  let lagVerdict: LagVerdict;
  let bestLag: PairLagReport["bestLag"] = null;
  if (changeRateA < STATIC_CHANGE_RATE && changeRateB < STATIC_CHANGE_RATE) {
    // Neither vector moves enough at daily resolution to order events.
    lagVerdict = "inconclusive";
  } else if (best && best.exactRate >= sameDay.exactRate + LAG_MARGIN) {
    lagVerdict = "lagged";
    bestLag = { follower: best.follower, lagDays: best.lagDays, exactRate: best.exactRate };
  } else {
    lagVerdict = "same-day";
  }

  return {
    netuid,
    hotkeyA: pair.hotkeyA,
    hotkeyB: pair.hotkeyB,
    verdict: pair.verdict,
    changeRateA,
    changeRateB,
    sameDay,
    aFollowsB,
    bFollowsA,
    lagVerdict,
    bestLag,
  };
}

/**
 * Lag reports for every pair with one of the given verdicts (default:
 * persistent-copy only). Suspicious pairs can be included to check whether
 * near-copy pairs hide a lagged follower that same-day scoring underrates.
 */
export function lagForSubnet(
  netuid: number,
  pairs: PairReport[],
  snapshots: Snapshot[],
  verdicts: Array<PairReport["verdict"]> = ["persistent-copy"],
): PairLagReport[] {
  return pairs
    .filter((p) => verdicts.includes(p.verdict))
    .map((p) => lagForPair(netuid, p, snapshots));
}

export interface LagSummary {
  pairs: number;
  sameDay: number;
  lagged: number;
  inconclusive: number;
  /** Median daily row-change rate across analysed validators. */
  medianChangeRate: number;
  laggedPairs: PairLagReport[];
}

export function summarizeLag(reports: PairLagReport[]): LagSummary {
  const rates = reports.flatMap((r) => [r.changeRateA, r.changeRateB]).sort((a, b) => a - b);
  return {
    pairs: reports.length,
    sameDay: reports.filter((r) => r.lagVerdict === "same-day").length,
    lagged: reports.filter((r) => r.lagVerdict === "lagged").length,
    inconclusive: reports.filter((r) => r.lagVerdict === "inconclusive").length,
    medianChangeRate: rates.length ? rates[Math.floor(rates.length / 2)] : 0,
    laggedPairs: reports.filter((r) => r.lagVerdict === "lagged"),
  };
}
