/**
 * Build the static web report (docs/index.html) from a scan JSON file.
 *
 * Usage: pnpm web-report [--scan NETWORK_SCAN_RESULTS_2026-12-21.json]
 *                        [--out docs/index.html]
 *
 * The page is a single self-contained HTML file: inline CSS and SVG, no
 * external assets, works offline and on GitHub Pages. Headline numbers,
 * per-subnet table, clusters and cross-subnet recurrence are computed
 * from the scan JSON; the lag section is computed from the local snapshot
 * cache when present (omitted with a note otherwise), so the page stays
 * reproducible from the same inputs as the CLI.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  clustersForSubnet,
  crossSubnetRecurrence,
  globalClusters,
} from "../src/clusters.js";
import { lagForSubnet, summarizeLag } from "../src/lag.js";
import { loadCachedSnapshots } from "../src/offline.js";
import type { SubnetReport } from "../src/types.js";

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const short = (hk: string) => `${hk.slice(0, 8)}…${hk.slice(-4)}`;
const pct = (x: number, digits = 0) => `${(x * 100).toFixed(digits)}%`;

/** Horizontal bar chart as inline SVG. Values normalised to the max. */
function barChart(
  rows: Array<{ label: string; value: number; display: string; color: string }>,
  width = 640,
): string {
  const rowH = 26;
  const labelW = 92;
  const max = Math.max(...rows.map((r) => r.value), 1e-9);
  const bars = rows
    .map((r, i) => {
      const y = i * rowH;
      const w = Math.max(2, ((width - labelW - 90) * r.value) / max);
      return (
        `<text x="${labelW - 8}" y="${y + 16}" text-anchor="end" class="svg-label">${esc(r.label)}</text>` +
        `<rect x="${labelW}" y="${y + 4}" width="${w.toFixed(1)}" height="16" rx="3" fill="${r.color}"/>` +
        `<text x="${labelW + w + 8}" y="${y + 16}" class="svg-value">${esc(r.display)}</text>`
      );
    })
    .join("\n");
  return `<svg viewBox="0 0 ${width} ${rows.length * rowH}" role="img" class="chart">${bars}</svg>`;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const arg = (flag: string, fallback: string) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : fallback;
  };
  const scanPath = arg("--scan", "NETWORK_SCAN_RESULTS_2026-12-21.json");
  const outPath = arg("--out", "docs/index.html");
  const reports = JSON.parse(await readFile(scanPath, "utf8")) as SubnetReport[];
  reports.sort((a, b) => a.netuid - b.netuid);

  const persistent = reports.flatMap((r) =>
    r.pairs.filter((p) => p.verdict === "persistent-copy"),
  );
  const perfect = persistent.filter((p) => p.exactRate === 1);
  const recurrence = crossSubnetRecurrence(reports);
  const global = globalClusters(reports);
  const fromDate = reports[0]?.fromDate ?? "";
  const toDate = reports[0]?.toDate ?? "";
  const snapshots = reports[0]?.snapshots ?? 0;

  // Lag section from cache, when available.
  const lagReports = [];
  for (const r of reports) {
    const snaps = await loadCachedSnapshots(r.netuid);
    if (snaps.length > 0) lagReports.push(...lagForSubnet(r.netuid, r.pairs, snaps));
  }
  const lag = lagReports.length ? summarizeLag(lagReports) : null;

  const subnetRows = reports
    .map((r) => {
      const counts = { "persistent-copy": 0, suspicious: 0 };
      for (const p of r.pairs) if (p.verdict in counts) counts[p.verdict as keyof typeof counts]++;
      const strongest = r.pairs[0];
      const regime =
        r.pairs.length === 0
          ? "unmeasurable"
          : r.baselineRelDev < 0.01
            ? "saturated"
            : "differentiated";
      return `<tr>
        <td>SN${r.netuid}</td><td>${r.validatorCountLatest}</td>
        <td>${r.pairs.length ? pct(r.baselineRelDev, 2) : "—"}</td>
        <td>${r.pairs.length}</td><td><strong>${counts["persistent-copy"]}</strong></td>
        <td>${counts.suspicious}</td>
        <td>${strongest ? `${strongest.exactMatches}/${strongest.coPresent}` : "—"}</td>
        <td><span class="tag ${regime}">${regime}</span></td></tr>`;
    })
    .join("\n");

  const clusterSections = reports
    .map((r) => {
      const clusters = clustersForSubnet(r);
      if (clusters.length === 0)
        return `<h3>SN${r.netuid}</h3><p class="muted">No persistent-copy clusters measurable.</p>`;
      const items = clusters
        .map(
          (c, i) => `<li><strong>Cluster ${i + 1}:</strong> ${c.members.length} hotkeys,
            ${c.edges} persistent edges, density ${pct(c.density)},
            ${c.perfectEdges} edges at 100% identity, median exact rate
            ${pct(c.medianExactRate)}, ${c.triangles.length} mutually-persistent triangles.<br>
            <span class="mono">${c.members.map((m) => `${short(m.hotkey)} (deg ${m.degree})`).join(" · ")}</span></li>`,
        )
        .join("\n");
      return `<h3>SN${r.netuid} <span class="muted">(${r.validatorCountLatest} validators)</span></h3><ul>${items}</ul>`;
    })
    .join("\n");

  const recurrenceRows = recurrence
    .map(
      (r) => `<tr><td class="mono" title="${esc(r.hotkey)}">${short(r.hotkey)}</td>
        <td>${r.validatesOn.map((n) => `SN${n}`).join(", ")}</td>
        <td>${r.clusteredOn.length ? r.clusteredOn.map((n) => `SN${n}`).join(", ") : "—"}</td>
        <td>${r.totalEdges}</td></tr>`,
    )
    .join("\n");

  const baselineChart = barChart(
    reports
      .filter((r) => r.pairs.length > 0)
      .map((r) => ({
        label: `SN${r.netuid}`,
        value: r.baselineRelDev,
        display: pct(r.baselineRelDev, 2),
        color: r.baselineRelDev < 0.01 ? "#e07a5f" : "#3d8bfd",
      })),
  );
  const pairsChart = barChart(
    reports.map((r) => {
      const n = r.pairs.filter((p) => p.verdict === "persistent-copy").length;
      return { label: `SN${r.netuid}`, value: n, display: String(n), color: "#81b29a" };
    }),
  );

  const lagSection = lag
    ? `<p>For each of the ${lag.pairs} persistent-copy pairs we tested whether one
       validator's vector matches the other's vector from 1–7 days earlier better
       than the same-day match (a follower signature).</p>
       <ul>
         <li><strong>Same-day synchronised:</strong> ${lag.sameDay} pairs — no lag
             beats the same-day match by a clear margin.</li>
         <li><strong>Lagged:</strong> ${lag.lagged} pairs.</li>
         <li><strong>Inconclusive:</strong> ${lag.inconclusive} pairs whose rows
             barely change at daily resolution, so events cannot be ordered.</li>
       </ul>
       <p>The test has power: the median validator row changes on
       ${pct(lag.medianChangeRate)} of days. The SN51 triangle
       (<span class="mono">5E2LP6En…</span>, <span class="mono">5G9hfkx9…</span>,
       <span class="mono">5DkUT93x…</span>) changes its ~91-entry row every single
       day, is identical same-day in 31/31 snapshots, and matches at lag 1 in
       0% — synchronised to the day, not trailing. That rules out slow
       (≥1 day) copying for these pairs; it cannot distinguish same-epoch
       copying from a shared scoring stack or reference implementation, and
       direction remains unresolved.</p>`
    : `<p class="muted">Lag analysis omitted: snapshot cache not present at build time.
       Run <code>pnpm lag</code> after fetching snapshots.</p>`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Bittensor Weight-Copy Detector — network scan report</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; background: #101418; color: #e6edf3;
         font: 16px/1.6 -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
  main { max-width: 860px; margin: 0 auto; padding: 40px 20px 64px; }
  h1 { font-size: 1.9rem; line-height: 1.25; margin: 0 0 8px; }
  h2 { font-size: 1.35rem; margin: 40px 0 12px; border-bottom: 1px solid #2a333d; padding-bottom: 6px; }
  h3 { font-size: 1.05rem; margin: 22px 0 6px; }
  a { color: #6cb2f5; }
  .muted { color: #9aa7b4; }
  .mono, code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.92em; }
  .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin: 24px 0; }
  .stat { background: #171e26; border: 1px solid #2a333d; border-radius: 10px; padding: 16px; }
  .stat .num { font-size: 1.8rem; font-weight: 700; }
  .stat .lbl { color: #9aa7b4; font-size: 0.9rem; }
  table { border-collapse: collapse; width: 100%; margin: 12px 0; font-size: 0.95rem; }
  th, td { text-align: left; padding: 7px 10px; border-bottom: 1px solid #2a333d; }
  th { color: #9aa7b4; font-weight: 600; }
  .tag { border-radius: 20px; padding: 1px 10px; font-size: 0.82rem; }
  .tag.saturated { background: #4a2c22; color: #f0a58c; }
  .tag.differentiated { background: #1d3557; color: #9ec5fe; }
  .tag.unmeasurable { background: #2a333d; color: #9aa7b4; }
  .chart { width: 100%; height: auto; margin: 8px 0 20px; }
  .svg-label { fill: #9aa7b4; font-size: 13px; }
  .svg-value { fill: #e6edf3; font-size: 13px; }
  .callout { background: #171e26; border-left: 4px solid #e07a5f; border-radius: 6px; padding: 14px 18px; margin: 20px 0; }
  pre { background: #171e26; border: 1px solid #2a333d; border-radius: 8px; padding: 14px; overflow-x: auto; }
  footer { margin-top: 48px; color: #9aa7b4; font-size: 0.9rem; }
</style>
</head>
<body>
<main>
<h1>Validator weight-setting on Bittensor is far less independent than the validator count suggests</h1>
<p class="muted">Bittensor Weight-Copy Detector · ${reports.length} subnets × ${snapshots} daily
snapshots, ${fromDate} → ${toDate} · read-only, from public archive storage ·
<a href="https://github.com/0xbcw/bittensor-weight-copy-detector">source on GitHub</a></p>

<div class="stats">
  <div class="stat"><div class="num">${persistent.length}</div>
    <div class="lbl">persistent-copy pairs (identical rows in ≥50% of snapshots)</div></div>
  <div class="stat"><div class="num">${perfect.length}</div>
    <div class="lbl">pairs identical in 100% of snapshots</div></div>
  <div class="stat"><div class="num">${recurrence[0]?.clusteredOn.length ?? 0} / ${reports.length}</div>
    <div class="lbl">subnets where the most recurrent hotkey sits in a copy cluster</div></div>
  <div class="stat"><div class="num">${global[0]?.hotkeys.length ?? 0}</div>
    <div class="lbl">hotkeys in the largest cross-subnet component (${global[0]?.subnets.length ?? 0} subnets)</div></div>
</div>

<p>Two validators are a <em>persistent-copy pair</em> when their sparse weight rows are
byte-identical in at least half of the daily snapshots where both were active.
That is a measurement of shared weight vectors — <strong>not proof of intent</strong>:
a shared open-source reference implementation or public weights feed produces the
same fingerprint as copying. What the data establishes is the structure and scale
of the dependence.</p>

<h2>Per-subnet results</h2>
<table>
<tr><th>Subnet</th><th>Validators</th><th>Baseline deviation</th><th>Pairs</th>
<th>Persistent-copy</th><th>Suspicious</th><th>Strongest pair</th><th>Regime</th></tr>
${subnetRows}
</table>
<p><strong>Baseline deviation</strong> is how much a typical validator pair differs.
Near zero (<span class="tag saturated">saturated</span>) means the whole subnet has
converged to one shared vector, so the finding is subnet-level convergence rather
than individual attribution. Where validators genuinely differ
(<span class="tag differentiated">differentiated</span>), persistent identical pairs
stand out as specific relationships.</p>
<h3>Baseline deviation by subnet</h3>
${baselineChart}
<h3>Persistent-copy pairs by subnet</h3>
${pairsChart}

<h2>Clusters</h2>
<p>Connected components of the persistent-copy graph. Density is the share of
possible in-cluster pairs that are persistent-copy edges; a triangle is three
validators pairwise persistent.</p>
${clusterSections}
<div class="callout"><strong>One network-spanning structure.</strong> Merging per-subnet
clusters by shared hotkeys yields a single component of ${global[0]?.hotkeys.length ?? 0}
hotkeys spanning ${global[0]?.subnets.length ?? 0} of ${reports.length} subnets
(${global[0]?.subnets.map((n) => `SN${n}`).join(", ") ?? ""}) — the subnet clusters are
not isolated coincidences but one connected structure held together by recurring
identities. The cleanest single example is SN51: a 9-hotkey cluster containing a
triangle identical in 31/31 snapshots on ~91-entry rows, on a subnet whose typical
pair differs by 7.70%.</div>

<h2>Cross-subnet recurrence</h2>
<p>Only ${recurrence.length} hotkeys validate on more than one scanned subnet.
${recurrence.filter((r) => r.clusteredOn.length > 1).length} of them sit in
persistent-copy clusters on multiple subnets.</p>
<table>
<tr><th>Hotkey</th><th>Validates on</th><th>In copy clusters on</th><th>Persistent edges</th></tr>
${recurrenceRows}
</table>

<h2>Lag detection: is anyone trailing?</h2>
${lagSection}

<h2>Limitations — read before accusing anyone</h2>
<ul>
<li><strong>Similarity is not proof of intent.</strong> Same reference implementation,
same public weights feed, or independent convergence all produce identical rows.
Long rows rule out coincidence, not legitimate sharing.</li>
<li><strong>Saturated baselines weaken pair attribution.</strong> On saturated subnets
the honest claim is subnet-level convergence.</li>
<li><strong>Tiny rows carry little information.</strong> Identical 2-entry rows are
weak evidence per pair; ~91-entry rows (SN51) are not.</li>
<li><strong>Direction unknown.</strong> Matching rows don't say who copied whom, or
whether both follow a third party. Lag analysis rules out ≥1-day trailing for
nearly all pairs but cannot resolve same-epoch direction.</li>
<li><strong>Daily sampling</strong> can miss intra-epoch copying.</li>
<li><strong>Selection bias:</strong> top-emission subnets only; one subnet (SN120)
was unmeasurable — one validator-permit holder in storage, which is "no data",
not "clean".</li>
</ul>

<h2>Reproduce it</h2>
<pre>pnpm install
pnpm detect --subnets 51,4,120,8,53,44,9,110,1,64 --days 30 --clusters --lag
pnpm clusters   # cluster view from cache, offline
pnpm lag        # lag detection from cache, offline
pnpm web-report # regenerate this page from the scan JSON</pre>
<p>Read-only storage queries against the public archive endpoint
<code>wss://archive.chain.opentensor.ai:443</code>, block-pinned and cached
immutably. No wallet, no signing, no funds.</p>

<footer>Built for the Bittensor Global Hackathon, Track 2 (Tools &amp; Infrastructure),
by 0xbcw. Generated by <code>scripts/build-web-report.ts</code> from
<code>${esc(scanPath)}</code>. Similarity is a signal worth investigating, not a verdict.</footer>
</main>
</body>
</html>
`;

  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, html);
  console.log(
    `Wrote ${outPath} (${(html.length / 1024).toFixed(1)} KB) from ${scanPath}` +
      (lag ? ` with lag section (${lag.pairs} pairs)` : " without lag section (no cache)"),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
