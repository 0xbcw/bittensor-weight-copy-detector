import type { PairReport, Snapshot, SubnetReport, ValidatorRow } from "./types.js";

/** Byte-identical sparse rows (both already sorted by minerUid). */
export function rowsIdentical(a: ValidatorRow, b: ValidatorRow): boolean {
  if (a.weights.length !== b.weights.length) return false;
  return a.weights.every(([uid, w], i) => uid === b.weights[i][0] && w === b.weights[i][1]);
}

/** Cosine similarity over the union of miner uids either validator weighted. */
export function cosine(a: ValidatorRow, b: ValidatorRow): number {
  const mapB = new Map(b.weights);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [uid, w] of a.weights) {
    normA += w * w;
    const wb = mapB.get(uid);
    if (wb !== undefined) dot += w * wb;
  }
  for (const [, w] of b.weights) normB += w * w;
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Mean relative deviation between two rows over the union of weighted
 * miners: mean(|a-b| / max(a,b)), missing entries counting as 0.
 * 0 = identical; ~1 = disjoint. This discriminates far better than cosine
 * on real subnets, where rows are tiny (often 4 entries) and everyone
 * weights the same top miners, pushing all cosines to ~0.998.
 */
export function meanRelDev(a: ValidatorRow, b: ValidatorRow): number {
  const mapA = new Map(a.weights);
  const mapB = new Map(b.weights);
  const uids = new Set([...mapA.keys(), ...mapB.keys()]);
  if (uids.size === 0) return 0;
  let sum = 0;
  for (const uid of uids) {
    const wa = mapA.get(uid) ?? 0;
    const wb = mapB.get(uid) ?? 0;
    sum += Math.abs(wa - wb) / Math.max(wa, wb);
  }
  return sum / uids.size;
}

export interface Thresholds {
  /** Minimum co-present snapshots before any verdict stronger than coincidental. */
  minCoPresent: number;
  /** Exact-match rate at/above which a pair is flagged persistent-copy. */
  persistentExactRate: number;
  /** Exact-match rate at/above which a pair is at least suspicious. */
  suspiciousExactRate: number;
  /**
   * A pair whose mean relative deviation is at most this fraction of the
   * subnet baseline (median pair deviation) is suspicious even without
   * exact matches — the copy-with-noise signature.
   */
  suspiciousDevRatio: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = {
  minCoPresent: 5,
  persistentExactRate: 0.5,
  suspiciousExactRate: 0.1,
  suspiciousDevRatio: 0.2,
};

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length === 0 ? 0 : s[Math.floor(s.length / 2)];
};

/**
 * Aggregate pairwise similarity across snapshots. Pairs are keyed by hotkey
 * (stable identity), not uid. Rows with fewer than 2 entries are excluded
 * from pairing — an empty row, or a validator weighting only itself,
 * carries no copying signal.
 */
export function analyzeSubnet(
  snapshots: Snapshot[],
  thresholds: Thresholds = DEFAULT_THRESHOLDS,
): SubnetReport {
  const sorted = [...snapshots].sort((a, b) => a.blockNumber - b.blockNumber);
  interface Acc {
    uidsA: Set<number>;
    uidsB: Set<number>;
    cosines: number[];
    relDevs: number[];
    exactDates: string[];
  }
  const accs = new Map<string, Acc>();

  for (const snap of sorted) {
    const active = snap.validators.filter((v) => v.weights.length >= 2);
    const date = new Date(snap.timestampMs).toISOString().slice(0, 10);
    for (let i = 0; i < active.length; i++) {
      for (let j = i + 1; j < active.length; j++) {
        const [a, b] =
          active[i].hotkey < active[j].hotkey
            ? [active[i], active[j]]
            : [active[j], active[i]];
        const key = `${a.hotkey}|${b.hotkey}`;
        let acc = accs.get(key);
        if (!acc) {
          acc = { uidsA: new Set(), uidsB: new Set(), cosines: [], relDevs: [], exactDates: [] };
          accs.set(key, acc);
        }
        acc.uidsA.add(a.uid);
        acc.uidsB.add(b.uid);
        acc.cosines.push(cosine(a, b));
        acc.relDevs.push(meanRelDev(a, b));
        if (rowsIdentical(a, b)) acc.exactDates.push(date);
      }
    }
  }

  // Subnet baseline: how different is a typical validator pair here?
  // Pair-level attribution is only meaningful relative to this.
  const baselineRelDev = median(
    [...accs.values()].map((acc) => acc.relDevs.reduce((s, x) => s + x, 0) / acc.relDevs.length),
  );

  const pairs: PairReport[] = [...accs.entries()].map(([key, acc]) => {
    const [hotkeyA, hotkeyB] = key.split("|");
    const coPresent = acc.cosines.length;
    const exactMatches = acc.exactDates.length;
    const exactRate = coPresent === 0 ? 0 : exactMatches / coPresent;
    const meanCosine = acc.cosines.reduce((s, c) => s + c, 0) / Math.max(coPresent, 1);
    const pairRelDev = acc.relDevs.reduce((s, x) => s + x, 0) / Math.max(coPresent, 1);
    const devRatio = baselineRelDev > 0 ? pairRelDev / baselineRelDev : 1;

    let verdict: PairReport["verdict"] = "independent";
    if (coPresent >= thresholds.minCoPresent && exactRate >= thresholds.persistentExactRate) {
      verdict = "persistent-copy";
    } else if (
      coPresent >= thresholds.minCoPresent &&
      (exactRate >= thresholds.suspiciousExactRate || devRatio <= thresholds.suspiciousDevRatio)
    ) {
      verdict = "suspicious";
    } else if (exactRate > 0 || devRatio <= thresholds.suspiciousDevRatio) {
      verdict = "coincidental";
    }

    return {
      hotkeyA,
      hotkeyB,
      uidsA: [...acc.uidsA].sort((x, y) => x - y),
      uidsB: [...acc.uidsB].sort((x, y) => x - y),
      coPresent,
      exactMatches,
      exactRate,
      meanCosine,
      minCosine: Math.min(...acc.cosines),
      meanRelDev: pairRelDev,
      devRatio,
      firstExact: acc.exactDates[0] ?? null,
      lastExact: acc.exactDates[acc.exactDates.length - 1] ?? null,
      cosineTrend: acc.cosines,
      verdict,
    };
  });

  pairs.sort((a, b) => b.exactRate - a.exactRate || a.meanRelDev - b.meanRelDev);

  const latest = sorted[sorted.length - 1];
  return {
    netuid: latest.netuid,
    snapshots: sorted.length,
    fromDate: new Date(sorted[0].timestampMs).toISOString().slice(0, 10),
    toDate: new Date(latest.timestampMs).toISOString().slice(0, 10),
    validatorCountLatest: latest.validators.length,
    baselineRelDev,
    pairs,
  };
}
