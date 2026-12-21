import { connect, fetchSnapshot, headBlockNumber, sampleBlocks, sleep } from "./chain.js";
import { readCached, writeCached } from "./cache.js";
import { analyzeSubnet } from "./similarity.js";
import { clustersForSubnet, crossSubnetRecurrence } from "./clusters.js";
import { lagForSubnet, summarizeLag } from "./lag.js";
import type { PairReport, Snapshot, SubnetReport } from "./types.js";

interface Args {
  subnets: number[];
  days: number;
  cadenceDays: number;
  json: boolean;
  /** Delay between uncached snapshot fetches — polite pacing for a public endpoint. */
  paceMs: number;
  /** Also print the cluster view (connected components of persistent-copy pairs). */
  clusters: boolean;
  /** Also run lag (follower) detection on persistent-copy pairs. */
  lag: boolean;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { subnets: [1, 64], days: 30, cadenceDays: 1, json: false, paceMs: 250, clusters: false, lag: false };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const next = () => argv[++i];
    switch (flag) {
      case "--subnets":
        args.subnets = next().split(",").map(Number);
        break;
      case "--days":
        args.days = Number(next());
        break;
      case "--cadence-days":
        args.cadenceDays = Number(next());
        break;
      case "--pace-ms":
        args.paceMs = Number(next());
        break;
      case "--json":
        args.json = true;
        break;
      case "--clusters":
        args.clusters = true;
        break;
      case "--lag":
        args.lag = true;
        break;
      case "--help":
        console.log(
          "Usage: pnpm detect [--subnets 1,64] [--days 30] [--cadence-days 1] [--json] [--clusters] [--lag]\n" +
            "Read-only: samples historical validator weight matrices from the public\n" +
            "Bittensor archive endpoint and flags persistent weight-copying pairs.",
        );
        process.exit(0);
      default:
        console.error(`Unknown flag: ${flag} (try --help)`);
        process.exit(1);
    }
  }
  return args;
}

const short = (hotkey: string) => `${hotkey.slice(0, 8)}…${hotkey.slice(-4)}`;
const pct = (x: number) => `${(x * 100).toFixed(0)}%`;

function trendArrow(trend: number[]): string {
  if (trend.length < 2) return "→";
  const first = trend.slice(0, Math.ceil(trend.length / 3));
  const last = trend.slice(-Math.ceil(trend.length / 3));
  const avg = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const delta = avg(last) - avg(first);
  return delta > 0.01 ? "↗ rising" : delta < -0.01 ? "↘ falling" : "→ steady";
}

function printPair(p: PairReport): void {
  console.log(
    `  [${p.verdict}] uid ${p.uidsA.join("/")} (${short(p.hotkeyA)}) ↔ ` +
      `uid ${p.uidsB.join("/")} (${short(p.hotkeyB)})`,
  );
  console.log(
    `    identical rows in ${p.exactMatches}/${p.coPresent} snapshots (${pct(p.exactRate)})` +
      (p.firstExact ? `, first ${p.firstExact}, last ${p.lastExact}` : ""),
  );
  console.log(
    `    mean deviation ${(p.meanRelDev * 100).toFixed(2)}% ` +
      `(${(p.devRatio * 100).toFixed(0)}% of subnet baseline), ` +
      `cosine mean ${p.meanCosine.toFixed(4)}, trend ${trendArrow(p.cosineTrend)}`,
  );
}

function printReport(r: SubnetReport): void {
  console.log(
    `\nSubnet ${r.netuid} — ${r.snapshots} snapshots, ${r.fromDate} → ${r.toDate}, ` +
      `${r.validatorCountLatest} validators at latest snapshot`,
  );
  console.log(
    `  Baseline: a typical validator pair here differs by ` +
      `${(r.baselineRelDev * 100).toFixed(2)}% on average.` +
      (r.baselineRelDev < 0.01
        ? " That is extremely low — the whole subnet's weights are near-identical\n" +
          "  (consensus-following or mass copying), so pair-level attribution is weak."
        : ""),
  );
  const flagged = r.pairs.filter((p) => p.verdict !== "independent");
  if (flagged.length === 0) {
    console.log("  No copying signal: no identical rows, no pair far below baseline.");
    return;
  }
  const MAX_SHOWN = 20;
  for (const p of flagged.slice(0, MAX_SHOWN)) printPair(p);
  if (flagged.length > MAX_SHOWN) {
    console.log(`  …and ${flagged.length - MAX_SHOWN} more flagged pairs (use --json for all)`);
  }
  const independent = r.pairs.length - flagged.length;
  if (independent > 0) console.log(`  (${independent} other pairs look independent)`);
}


function printClusters(r: SubnetReport): void {
  const clusters = clustersForSubnet(r);
  if (clusters.length === 0) {
    console.log(`  Clusters: none measurable on SN${r.netuid}.`);
    return;
  }
  clusters.forEach((c, i) => {
    console.log(
      `  Cluster ${i + 1} (SN${r.netuid}): ${c.members.length} hotkeys, ${c.edges} persistent edges, ` +
        `density ${pct(c.density)}, ${c.perfectEdges} at 100% identity, ${c.triangles.length} triangles`,
    );
    console.log(`    ${c.members.map((m) => `${short(m.hotkey)}(deg ${m.degree})`).join("  ")}`);
  });
}

function printLag(r: SubnetReport, snapshots: Snapshot[]): void {
  const s = summarizeLag(lagForSubnet(r.netuid, r.pairs, snapshots));
  console.log(
    `  Lag test (SN${r.netuid}): ${s.pairs} persistent pairs — same-day ${s.sameDay}, ` +
      `lagged ${s.lagged}, inconclusive ${s.inconclusive}`,
  );
  for (const p of s.laggedPairs) {
    const follower = p.bestLag!.follower === "A" ? p.hotkeyA : p.hotkeyB;
    const leader = p.bestLag!.follower === "A" ? p.hotkeyB : p.hotkeyA;
    console.log(
      `    [lagged] ${short(follower)} matches ${short(leader)} from ${p.bestLag!.lagDays}d ` +
        `earlier in ${pct(p.bestLag!.exactRate)} vs ${pct(p.sameDay.exactRate)} same-day`,
    );
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const api = await connect();
  try {
    const head = await headBlockNumber(api);
    const blocks = sampleBlocks(head, args.days, args.cadenceDays);
    if (!args.json) {
      console.log(
        `Head block ${head}; sampling ${blocks.length} blocks ` +
          `(${args.days}d window, every ${args.cadenceDays}d) for subnets ${args.subnets.join(", ")}`,
      );
    }

    const reports: SubnetReport[] = [];
    const snapshotsBySubnet = new Map<number, Snapshot[]>();
    for (const netuid of args.subnets) {
      const snapshots: Snapshot[] = [];
      let fetched = 0;
      for (const block of blocks) {
        const cached = await readCached(netuid, block);
        if (cached) {
          snapshots.push(cached);
          continue;
        }
        const snap = await fetchSnapshot(api, netuid, block);
        await writeCached(snap);
        snapshots.push(snap);
        fetched++;
        await sleep(args.paceMs);
      }
      if (!args.json) {
        console.log(
          `Subnet ${netuid}: ${snapshots.length} snapshots (${fetched} fetched, ` +
            `${snapshots.length - fetched} from cache)`,
        );
      }
      snapshotsBySubnet.set(netuid, snapshots);
      reports.push(analyzeSubnet(snapshots));
    }

    if (args.json) {
      console.log(JSON.stringify(reports, null, 2));
    } else {
      for (const r of reports) {
        printReport(r);
        if (args.clusters) printClusters(r);
        if (args.lag) printLag(r, snapshotsBySubnet.get(r.netuid) ?? []);
      }
      if (args.clusters && reports.length > 1) {
        const recurrence = crossSubnetRecurrence(reports);
        console.log("\nCross-subnet recurrence (validating on >1 scanned subnet):");
        if (recurrence.length === 0) console.log("  none");
        for (const r of recurrence) {
          console.log(
            `  ${short(r.hotkey)} validates SN${r.validatesOn.join(", SN")}; ` +
              `clustered on ${r.clusteredOn.length ? `SN${r.clusteredOn.join(", SN")}` : "none"}`,
          );
        }
      }
      console.log(
        "\nNote: identical or near-identical weights are a signal, not proof of intent — " +
          "validators may legitimately run the same scoring model. Persistence over time " +
          "is what separates copying from coincidence.",
      );
    }
  } finally {
    await api.disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
