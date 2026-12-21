import { test } from "node:test";
import assert from "node:assert/strict";
import { clustersForSubnet, crossSubnetRecurrence, globalClusters } from "../src/clusters.js";
import { lagForPair } from "../src/lag.js";
import type { PairReport, Snapshot, SubnetReport, ValidatorRow } from "../src/types.js";

function pair(a: string, b: string, exactRate = 1): PairReport {
  return {
    hotkeyA: a, hotkeyB: b, uidsA: [1], uidsB: [2], coPresent: 31,
    exactMatches: Math.round(exactRate * 31), exactRate, meanCosine: 1,
    minCosine: 1, meanRelDev: 0, devRatio: 0, firstExact: null,
    lastExact: null, cosineTrend: [], verdict: "persistent-copy",
  };
}

function report(netuid: number, pairs: PairReport[]): SubnetReport {
  return {
    netuid, snapshots: 31, fromDate: "2026-11-21", toDate: "2026-12-21",
    validatorCountLatest: 5, baselineRelDev: 0.05, pairs,
  };
}

test("clusters: triangle plus disjoint pair", () => {
  const clusters = clustersForSubnet(
    report(51, [pair("A", "B"), pair("B", "C"), pair("A", "C"), pair("D", "E", 0.6)]),
  );
  assert.equal(clusters.length, 2);
  assert.equal(clusters[0].members.length, 3);
  assert.equal(clusters[0].density, 1);
  assert.equal(clusters[0].triangles.length, 1);
  assert.deepEqual(clusters[0].triangles[0], ["A", "B", "C"]);
  assert.equal(clusters[1].members.length, 2);
});

test("clusters: chain has density < 1 and no triangles", () => {
  const clusters = clustersForSubnet(report(1, [pair("A", "B"), pair("B", "C")]));
  assert.equal(clusters.length, 1);
  assert.equal(clusters[0].triangles.length, 0);
  assert.ok(Math.abs(clusters[0].density - 2 / 3) < 1e-9);
  assert.equal(clusters[0].members[0].hotkey, "B"); // highest degree first
});

test("cross-subnet recurrence and global merge", () => {
  const reports = [
    report(51, [pair("A", "B"), pair("B", "C")]),
    report(64, [pair("A", "D")]),
    report(44, [pair("X", "Y")]),
  ];
  const recurrence = crossSubnetRecurrence(reports);
  const a = recurrence.find((r) => r.hotkey === "A")!;
  assert.deepEqual(a.validatesOn, [51, 64]);
  assert.deepEqual(a.clusteredOn, [51, 64]);
  const global = globalClusters(reports);
  assert.equal(global.length, 2);
  assert.deepEqual(global[0].subnets, [51, 64]);
  assert.equal(global[0].hotkeys.length, 4);
});

function row(hotkey: string, weights: Array<[number, number]>): ValidatorRow {
  return { uid: 1, hotkey, weights };
}

function snapshots(series: Record<string, Array<Array<[number, number]>>>): Snapshot[] {
  const days = Math.max(...Object.values(series).map((s) => s.length));
  return Array.from({ length: days }, (_, i) => ({
    netuid: 51,
    blockNumber: 7200 * (i + 1),
    blockHash: "0x0",
    timestampMs: Date.UTC(2026, 10, 21 + i),
    subnetworkN: 10,
    validators: Object.entries(series).map(([hk, rows]) => row(hk, rows[i])),
  }));
}

const vec = (w: number): Array<[number, number]> => [[1, w], [2, 1000 - w]];

test("lag: follower republishing leader's vector 2 days later is detected", () => {
  const leader = Array.from({ length: 20 }, (_, i) => vec(100 + i * 37));
  const follower = leader.map((_, i) => (i < 2 ? vec(999) : leader[i - 2]));
  const snaps = snapshots({ A: follower, B: leader });
  const r = lagForPair(51, pair("A", "B"), snaps);
  assert.equal(r.lagVerdict, "lagged");
  assert.equal(r.bestLag?.follower, "A");
  assert.equal(r.bestLag?.lagDays, 2);
  assert.equal(r.bestLag?.exactRate, 1);
});

test("lag: synchronised changing vectors are same-day, not lagged", () => {
  const shared = Array.from({ length: 20 }, (_, i) => vec(100 + i * 37));
  const snaps = snapshots({ A: shared, B: shared });
  const r = lagForPair(51, pair("A", "B"), snaps);
  assert.equal(r.lagVerdict, "same-day");
  assert.equal(r.sameDay.exactRate, 1);
  assert.equal(r.aFollowsB[0].exactRate, 0);
});

test("lag: static identical vectors are inconclusive", () => {
  const still = Array.from({ length: 20 }, () => vec(500));
  const snaps = snapshots({ A: still, B: still });
  const r = lagForPair(51, pair("A", "B"), snaps);
  assert.equal(r.lagVerdict, "inconclusive");
  assert.equal(r.changeRateA, 0);
});
