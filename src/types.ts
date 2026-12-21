/** One validator's sparse weight row at a pinned block. */
export interface ValidatorRow {
  uid: number;
  /** SS58 hotkey — the stable identity; uids can be recycled over time. */
  hotkey: string;
  /** Sparse [minerUid, weight] pairs, sorted by minerUid. Weight is u16. */
  weights: Array<[number, number]>;
}

/** The full validator weight matrix of one subnet at one block. Immutable. */
export interface Snapshot {
  netuid: number;
  blockNumber: number;
  blockHash: string;
  /** Block timestamp, ms since epoch (from the chain's timestamp pallet). */
  timestampMs: number;
  /** Total uids registered on the subnet at this block. */
  subnetworkN: number;
  /** Only validator-permit uids; rows may be empty if a validator set no weights. */
  validators: ValidatorRow[];
}

/** Per-pair similarity aggregated across every snapshot both validators appear in. */
export interface PairReport {
  hotkeyA: string;
  hotkeyB: string;
  /** Uids seen for each hotkey across the window (usually one each). */
  uidsA: number[];
  uidsB: number[];
  /** Snapshots where both validators had a non-empty weight row. */
  coPresent: number;
  /** Of those, snapshots where the two rows were byte-identical. */
  exactMatches: number;
  /** exactMatches / coPresent, 0..1. */
  exactRate: number;
  meanCosine: number;
  minCosine: number;
  /** Mean relative deviation between the two rows, 0 = identical. */
  meanRelDev: number;
  /** meanRelDev as a fraction of the subnet baseline (median pair deviation). */
  devRatio: number;
  /** ISO dates of first/last exact match, if any. */
  firstExact: string | null;
  lastExact: string | null;
  /** Cosine similarity per co-present snapshot, oldest first. */
  cosineTrend: number[];
  verdict: "persistent-copy" | "suspicious" | "coincidental" | "independent";
}

export interface SubnetReport {
  netuid: number;
  snapshots: number;
  fromDate: string;
  toDate: string;
  validatorCountLatest: number;
  /** Median pairwise mean-relative-deviation: how different a typical pair is. */
  baselineRelDev: number;
  pairs: PairReport[];
}
