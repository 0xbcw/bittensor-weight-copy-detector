import type { PairReport, SubnetReport } from "./types.js";

/**
 * Cluster view: connected components of the persistent-copy graph.
 *
 * Nodes are validator hotkeys; an edge joins two hotkeys whose weight rows
 * were byte-identical in >=50% of >=5 co-present snapshots (the
 * `persistent-copy` verdict from src/similarity.ts). A cluster is a set of
 * validators linked by such edges — directly or through intermediaries.
 *
 * A cluster shows shared weight vectors, not intent: a shared reference
 * implementation or public weights feed produces the same structure as
 * copying. See the limitations section of the README.
 */

export interface ClusterMember {
  hotkey: string;
  /** Persistent-copy edges from this hotkey to other cluster members. */
  degree: number;
  /** Mean exact-match rate across this member's in-cluster edges. */
  meanExactRate: number;
}

export interface Cluster {
  netuid: number;
  /** Members sorted by degree descending, then hotkey. */
  members: ClusterMember[];
  /** Persistent-copy edges inside the cluster. */
  edges: number;
  /** edges / possible edges among members, 0..1. 1 = every pair identical-persistent. */
  density: number;
  /** Edges identical in 100% of co-present snapshots. */
  perfectEdges: number;
  minExactRate: number;
  medianExactRate: number;
  /** Complete subgraphs of size 3 (mutually persistent triples), if any. */
  triangles: string[][];
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length === 0 ? 0 : s[Math.floor(s.length / 2)];
};

/** Connected components of persistent-copy pairs within one subnet report. */
export function clustersForSubnet(report: SubnetReport): Cluster[] {
  const edges = report.pairs.filter((p) => p.verdict === "persistent-copy");
  return components(report.netuid, edges);
}

function components(netuid: number, edges: PairReport[]): Cluster[] {
  // Union-find over hotkeys.
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let root = x;
    while (parent.get(root) !== root) root = parent.get(root)!;
    let cur = x;
    while (parent.get(cur) !== root) {
      const next = parent.get(cur)!;
      parent.set(cur, root);
      cur = next;
    }
    return root;
  };
  for (const e of edges) {
    for (const hk of [e.hotkeyA, e.hotkeyB]) if (!parent.has(hk)) parent.set(hk, hk);
    const ra = find(e.hotkeyA);
    const rb = find(e.hotkeyB);
    if (ra !== rb) parent.set(ra, rb);
  }

  const byRoot = new Map<string, { members: Set<string>; edges: PairReport[] }>();
  for (const hk of parent.keys()) {
    const root = find(hk);
    if (!byRoot.has(root)) byRoot.set(root, { members: new Set(), edges: [] });
    byRoot.get(root)!.members.add(hk);
  }
  for (const e of edges) byRoot.get(find(e.hotkeyA))!.edges.push(e);

  const clusters: Cluster[] = [...byRoot.values()].map(({ members, edges: es }) => {
    const degree = new Map<string, number>();
    const rateSum = new Map<string, number>();
    const adjacency = new Map<string, Set<string>>();
    for (const hk of members) {
      degree.set(hk, 0);
      rateSum.set(hk, 0);
      adjacency.set(hk, new Set());
    }
    for (const e of es) {
      degree.set(e.hotkeyA, degree.get(e.hotkeyA)! + 1);
      degree.set(e.hotkeyB, degree.get(e.hotkeyB)! + 1);
      rateSum.set(e.hotkeyA, rateSum.get(e.hotkeyA)! + e.exactRate);
      rateSum.set(e.hotkeyB, rateSum.get(e.hotkeyB)! + e.exactRate);
      adjacency.get(e.hotkeyA)!.add(e.hotkeyB);
      adjacency.get(e.hotkeyB)!.add(e.hotkeyA);
    }

    // Triangles: triples where all three pairwise edges exist.
    const sorted = [...members].sort();
    const triangles: string[][] = [];
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        if (!adjacency.get(sorted[i])!.has(sorted[j])) continue;
        for (let k = j + 1; k < sorted.length; k++) {
          if (
            adjacency.get(sorted[i])!.has(sorted[k]) &&
            adjacency.get(sorted[j])!.has(sorted[k])
          ) {
            triangles.push([sorted[i], sorted[j], sorted[k]]);
          }
        }
      }
    }

    const rates = es.map((e) => e.exactRate);
    const n = members.size;
    return {
      netuid,
      members: sorted
        .map((hotkey) => ({
          hotkey,
          degree: degree.get(hotkey)!,
          meanExactRate: degree.get(hotkey)! ? rateSum.get(hotkey)! / degree.get(hotkey)! : 0,
        }))
        .sort((a, b) => b.degree - a.degree || a.hotkey.localeCompare(b.hotkey)),
      edges: es.length,
      density: n < 2 ? 0 : es.length / ((n * (n - 1)) / 2),
      perfectEdges: es.filter((e) => e.exactRate === 1).length,
      minExactRate: Math.min(...rates),
      medianExactRate: median(rates),
      triangles,
    };
  });

  return clusters.sort(
    (a, b) => b.members.length - a.members.length || b.edges - a.edges,
  );
}

export interface HotkeyRecurrence {
  hotkey: string;
  /** Subnets where this hotkey validates (appears in any pair). */
  validatesOn: number[];
  /** Subnets where it sits in a persistent-copy cluster. */
  clusteredOn: number[];
  /** Total persistent-copy edges across all subnets. */
  totalEdges: number;
}

/**
 * Cross-subnet recurrence: for every hotkey validating on >1 scanned
 * subnet, where does it sit in a persistent-copy cluster? This is the
 * network-level view — dependence structured around recurring identities.
 */
export function crossSubnetRecurrence(reports: SubnetReport[]): HotkeyRecurrence[] {
  const validates = new Map<string, Set<number>>();
  const clustered = new Map<string, Set<number>>();
  const edgeCount = new Map<string, number>();
  for (const r of reports) {
    for (const p of r.pairs) {
      for (const hk of [p.hotkeyA, p.hotkeyB]) {
        if (!validates.has(hk)) validates.set(hk, new Set());
        validates.get(hk)!.add(r.netuid);
      }
      if (p.verdict === "persistent-copy") {
        for (const hk of [p.hotkeyA, p.hotkeyB]) {
          if (!clustered.has(hk)) clustered.set(hk, new Set());
          clustered.get(hk)!.add(r.netuid);
          edgeCount.set(hk, (edgeCount.get(hk) ?? 0) + 1);
        }
      }
    }
  }
  return [...validates.entries()]
    .filter(([, sns]) => sns.size > 1)
    .map(([hotkey, sns]) => ({
      hotkey,
      validatesOn: [...sns].sort((a, b) => a - b),
      clusteredOn: [...(clustered.get(hotkey) ?? [])].sort((a, b) => a - b),
      totalEdges: edgeCount.get(hotkey) ?? 0,
    }))
    .sort(
      (a, b) =>
        b.clusteredOn.length - a.clusteredOn.length ||
        b.validatesOn.length - a.validatesOn.length,
    );
}

export interface GlobalCluster {
  /** Per-subnet clusters merged by shared hotkeys. */
  subnetClusters: Array<{ netuid: number; size: number; edges: number }>;
  /** Distinct hotkeys across the merged component. */
  hotkeys: string[];
  /** Subnets spanned. */
  subnets: number[];
}

/**
 * Global components: merge per-subnet clusters that share a hotkey. Shows
 * whether subnet-level clusters are isolated or one network-spanning
 * structure held together by recurring identities.
 */
export function globalClusters(reports: SubnetReport[]): GlobalCluster[] {
  const perSubnet = reports.flatMap((r) =>
    clustersForSubnet(r).map((c) => ({ netuid: r.netuid, cluster: c })),
  );
  const parent = perSubnet.map((_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const firstSeen = new Map<string, number>();
  perSubnet.forEach(({ cluster }, i) => {
    for (const m of cluster.members) {
      const prev = firstSeen.get(m.hotkey);
      if (prev === undefined) firstSeen.set(m.hotkey, i);
      else parent[find(i)] = find(prev);
    }
  });

  const byRoot = new Map<number, number[]>();
  perSubnet.forEach((_, i) => {
    const root = find(i);
    if (!byRoot.has(root)) byRoot.set(root, []);
    byRoot.get(root)!.push(i);
  });

  return [...byRoot.values()]
    .map((idxs) => ({
      subnetClusters: idxs.map((i) => ({
        netuid: perSubnet[i].netuid,
        size: perSubnet[i].cluster.members.length,
        edges: perSubnet[i].cluster.edges,
      })),
      hotkeys: [
        ...new Set(idxs.flatMap((i) => perSubnet[i].cluster.members.map((m) => m.hotkey))),
      ].sort(),
      subnets: [...new Set(idxs.map((i) => perSubnet[i].netuid))].sort((a, b) => a - b),
    }))
    .sort((a, b) => b.subnets.length - a.subnets.length || b.hotkeys.length - a.hotkeys.length);
}
