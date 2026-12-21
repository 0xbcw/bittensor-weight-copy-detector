/**
 * Offline re-analysis of cached snapshots — no chain connection needed.
 *
 * Usage: pnpm exec tsx scripts/analyze-cache.ts [--subnets 1,64] [--json]
 *
 * Only snapshots on the canonical sampling grid (block % 7200 === 0, the
 * daily grid src/chain.ts sampleBlocks produces) are used, so results
 * reproduce the CLI's 31-snapshot window exactly even if the cache also
 * holds off-grid snapshots from other runs.
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { analyzeSubnet } from "../src/similarity.js";
import type { Snapshot, SubnetReport } from "../src/types.js";

const BLOCKS_PER_DAY = 7200;

async function loadCached(netuid: number): Promise<Snapshot[]> {
  const dir = join(process.cwd(), "cache", `sn${netuid}`);
  const files = (await readdir(dir)).filter((f) => f.endsWith(".json"));
  const snaps: Snapshot[] = [];
  for (const f of files) {
    const snap = JSON.parse(await readFile(join(dir, f), "utf8")) as Snapshot;
    if (snap.blockNumber % BLOCKS_PER_DAY === 0) snaps.push(snap);
  }
  return snaps.sort((a, b) => a.blockNumber - b.blockNumber);
}

function summarize(r: SubnetReport, snaps: Snapshot[]): void {
  const counts = { "persistent-copy": 0, suspicious: 0, coincidental: 0, independent: 0 };
  for (const p of r.pairs) counts[p.verdict]++;
  const strongest = r.pairs[0];
  const rowLens = snaps.flatMap((s) =>
    s.validators.filter((v) => v.weights.length >= 2).map((v) => v.weights.length),
  );
  const avgRow = rowLens.length ? rowLens.reduce((s, x) => s + x, 0) / rowLens.length : 0;
  console.log(
    `SN${r.netuid}: ${r.snapshots} snapshots ${r.fromDate}→${r.toDate}, ` +
      `${r.validatorCountLatest} validators (latest), baseline deviation ` +
      `${(r.baselineRelDev * 100).toFixed(2)}%, avg active row length ${avgRow.toFixed(1)}`,
  );
  console.log(
    `  pairs ${r.pairs.length}: persistent-copy ${counts["persistent-copy"]}, ` +
      `suspicious ${counts.suspicious}, coincidental ${counts.coincidental}, ` +
      `independent ${counts.independent}`,
  );
  if (strongest) {
    console.log(
      `  strongest pair: ${strongest.hotkeyA.slice(0, 8)}… ↔ ${strongest.hotkeyB.slice(0, 8)}… ` +
        `identical ${strongest.exactMatches}/${strongest.coPresent} ` +
        `(${(strongest.exactRate * 100).toFixed(0)}%), verdict ${strongest.verdict}`,
    );
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const json = argv.includes("--json");
  const idx = argv.indexOf("--subnets");
  const subnets = idx >= 0 ? argv[idx + 1].split(",").map(Number) : [1, 64];

  const reports: SubnetReport[] = [];
  for (const netuid of subnets) {
    const snaps = await loadCached(netuid);
    if (snaps.length === 0) {
      console.error(`SN${netuid}: no on-grid cached snapshots`);
      continue;
    }
    const report = analyzeSubnet(snaps);
    reports.push(report);
    if (!json) summarize(report, snaps);
  }

  // Cross-subnet: hotkeys in persistent-copy pairs on more than one subnet.
  const byHotkey = new Map<string, Set<number>>();
  for (const r of reports) {
    for (const p of r.pairs) {
      if (p.verdict !== "persistent-copy") continue;
      for (const hk of [p.hotkeyA, p.hotkeyB]) {
        if (!byHotkey.has(hk)) byHotkey.set(hk, new Set());
        byHotkey.get(hk)!.add(r.netuid);
      }
    }
  }
  const cross = [...byHotkey.entries()].filter(([, sns]) => sns.size > 1);

  if (json) {
    console.log(
      JSON.stringify(
        {
          reports,
          crossSubnetPersistentHotkeys: cross.map(([hotkey, sns]) => ({
            hotkey,
            subnets: [...sns].sort((a, b) => a - b),
          })),
        },
        null,
        2,
      ),
    );
  } else {
    console.log(
      cross.length
        ? `Cross-subnet persistent-copy hotkeys: ${cross
            .map(([hk, sns]) => `${hk.slice(0, 8)}… on SN${[...sns].join(", SN")}`)
            .join("; ")}`
        : "Cross-subnet persistent-copy hotkeys: none among scanned subnets.",
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
