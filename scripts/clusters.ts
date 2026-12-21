/**
 * Cluster view over cached snapshots — no chain connection needed.
 *
 * Usage: pnpm clusters [--subnets 51,1,64] [--json]
 *        pnpm exec tsx scripts/clusters.ts [--subnets ...] [--json]
 *
 * Groups persistent-copy pairs into connected components per subnet, then
 * merges across subnets by shared hotkeys and reports hotkey recurrence.
 * Clusters show shared weight vectors, not intent — a shared reference
 * implementation produces the same structure as copying.
 */
import { analyzeSubnet } from "../src/similarity.js";
import {
  clustersForSubnet,
  crossSubnetRecurrence,
  globalClusters,
} from "../src/clusters.js";
import { cachedSubnets, loadCachedSnapshots } from "../src/offline.js";
import type { SubnetReport } from "../src/types.js";

const short = (hk: string) => `${hk.slice(0, 8)}…${hk.slice(-4)}`;
const pct = (x: number) => `${(x * 100).toFixed(0)}%`;

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const json = argv.includes("--json");
  const idx = argv.indexOf("--subnets");
  const subnets =
    idx >= 0 ? argv[idx + 1].split(",").map(Number) : await cachedSubnets();

  const reports: SubnetReport[] = [];
  for (const netuid of subnets) {
    const snaps = await loadCachedSnapshots(netuid);
    if (snaps.length === 0) {
      console.error(`SN${netuid}: no on-grid cached snapshots (run pnpm detect first)`);
      continue;
    }
    reports.push(analyzeSubnet(snaps));
  }

  const perSubnet = reports.map((r) => ({
    netuid: r.netuid,
    validatorsLatest: r.validatorCountLatest,
    clusters: clustersForSubnet(r),
  }));
  const recurrence = crossSubnetRecurrence(reports);
  const global = globalClusters(reports);

  if (json) {
    console.log(JSON.stringify({ perSubnet, recurrence, global }, null, 2));
    return;
  }

  for (const { netuid, validatorsLatest, clusters } of perSubnet) {
    if (clusters.length === 0) {
      console.log(`\nSN${netuid}: no persistent-copy clusters measurable.`);
      continue;
    }
    console.log(`\nSN${netuid} — ${clusters.length} cluster(s), ${validatorsLatest} validators at latest snapshot`);
    clusters.forEach((c, i) => {
      console.log(
        `  Cluster ${i + 1}: ${c.members.length} hotkeys, ${c.edges} persistent edges ` +
          `(density ${pct(c.density)}, ${c.perfectEdges} at 100% identity, ` +
          `median exact rate ${pct(c.medianExactRate)}, min ${pct(c.minExactRate)})`,
      );
      for (const m of c.members) {
        console.log(
          `    ${short(m.hotkey)}  degree ${m.degree}, mean exact rate ${pct(m.meanExactRate)}`,
        );
      }
      if (c.triangles.length > 0) {
        console.log(`    mutually-persistent triangles: ${c.triangles.length}`);
        for (const t of c.triangles.slice(0, 5)) {
          console.log(`      ${t.map(short).join(" ↔ ")}`);
        }
        if (c.triangles.length > 5) console.log(`      …and ${c.triangles.length - 5} more`);
      }
    });
  }

  console.log("\nCross-subnet recurrence (hotkeys validating on >1 scanned subnet):");
  if (recurrence.length === 0) console.log("  none");
  for (const r of recurrence) {
    console.log(
      `  ${short(r.hotkey)}  validates on SN${r.validatesOn.join(", SN")}; ` +
        `in copy clusters on ${r.clusteredOn.length ? `SN${r.clusteredOn.join(", SN")}` : "none"}; ` +
        `${r.totalEdges} persistent edges total`,
    );
  }

  console.log("\nGlobal components (per-subnet clusters merged by shared hotkeys):");
  global.forEach((g, i) => {
    console.log(
      `  Component ${i + 1}: ${g.hotkeys.length} distinct hotkeys across ` +
        `${g.subnets.length} subnet(s) (SN${g.subnets.join(", SN")}); ` +
        g.subnetClusters.map((s) => `SN${s.netuid}:${s.size}`).join(" "),
    );
  });

  console.log(
    "\nNote: clusters show shared weight vectors, not intent — validators may " +
      "legitimately run the same reference implementation or weights feed.",
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
