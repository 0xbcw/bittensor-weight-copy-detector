/**
 * Lag (follower) detection over cached snapshots — no chain connection.
 *
 * Usage: pnpm lag [--subnets 51,1,64] [--include-suspicious] [--json]
 *
 * For each persistent-copy pair, tests whether A(t) matches B(t-L) or
 * B(t) matches A(t-L) for L = 1..7 days better than the same-day match.
 * Pairs whose rows barely change at daily resolution are reported as
 * inconclusive rather than forced into a direction.
 */
import { analyzeSubnet } from "../src/similarity.js";
import { lagForSubnet, summarizeLag, type PairLagReport } from "../src/lag.js";
import { cachedSubnets, loadCachedSnapshots } from "../src/offline.js";

const short = (hk: string) => `${hk.slice(0, 8)}…${hk.slice(-4)}`;
const pct = (x: number) => `${(x * 100).toFixed(0)}%`;

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const json = argv.includes("--json");
  const includeSuspicious = argv.includes("--include-suspicious");
  const idx = argv.indexOf("--subnets");
  const subnets =
    idx >= 0 ? argv[idx + 1].split(",").map(Number) : await cachedSubnets();
  const verdicts = includeSuspicious
    ? (["persistent-copy", "suspicious"] as const)
    : (["persistent-copy"] as const);

  const all: PairLagReport[] = [];
  const perSubnet: Array<{ netuid: number; reports: PairLagReport[] }> = [];
  for (const netuid of subnets) {
    const snaps = await loadCachedSnapshots(netuid);
    if (snaps.length === 0) {
      console.error(`SN${netuid}: no on-grid cached snapshots (run pnpm detect first)`);
      continue;
    }
    const report = analyzeSubnet(snaps);
    const reports = lagForSubnet(netuid, report.pairs, snaps, [...verdicts]);
    perSubnet.push({ netuid, reports });
    all.push(...reports);
  }
  const summary = summarizeLag(all);

  if (json) {
    console.log(JSON.stringify({ summary: { ...summary, laggedPairs: undefined }, perSubnet }, null, 2));
    return;
  }

  for (const { netuid, reports } of perSubnet) {
    const s = summarizeLag(reports);
    console.log(
      `SN${netuid}: ${s.pairs} pair(s) — same-day ${s.sameDay}, lagged ${s.lagged}, ` +
        `inconclusive (static rows) ${s.inconclusive}`,
    );
    for (const r of reports.filter((x) => x.lagVerdict === "lagged")) {
      const follower = r.bestLag!.follower === "A" ? r.hotkeyA : r.hotkeyB;
      const leader = r.bestLag!.follower === "A" ? r.hotkeyB : r.hotkeyA;
      console.log(
        `  [lagged] ${short(follower)} matches ${short(leader)} from ` +
          `${r.bestLag!.lagDays}d earlier in ${pct(r.bestLag!.exactRate)} of snapshots ` +
          `vs ${pct(r.sameDay.exactRate)} same-day`,
      );
    }
  }

  console.log(
    `\nTotal: ${summary.pairs} pairs — same-day ${summary.sameDay}, ` +
      `lagged ${summary.lagged}, inconclusive ${summary.inconclusive}. ` +
      `Median daily row-change rate ${(summary.medianChangeRate * 100).toFixed(0)}%.`,
  );
  console.log(
    "Reading: 'same-day' means vectors are synchronised at daily resolution " +
      "(shared source, same-epoch copying, or shared implementation — direction " +
      "unresolved). 'Inconclusive' means rows move too rarely for daily " +
      "snapshots to order events; finer cadence would be needed.",
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
