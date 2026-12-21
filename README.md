# Bittensor Weight-Copy Detector

A read-only tool that detects **weight-copying / collusion patterns among
Bittensor subnet validators** from public on-chain history.

In Bittensor, validators earn rewards partly for agreeing with consensus,
which creates an incentive to simply copy another validator's weights
instead of scoring miners independently. Copying leaves a statistical
fingerprint: two validators whose weight rows are byte-identical, or
near-identical with tiny perturbations, snapshot after snapshot. This tool
measures that fingerprint over time and separates **persistent copying**
from one-off coincidence.

Built for the Bittensor Global Hackathon, Track 2 (Tools & Infrastructure).

## How it works

1. **Backfill sampler** — for each subnet in scope, it samples the full
   validator weight matrix at a fixed cadence (default: daily) over a
   trailing window (default: 30 days), reading historical storage pinned
   to specific blocks via `api.at(blockHash)` on the public archive
   endpoint `wss://archive.chain.opentensor.ai:443`. No forward
   snapshotting is needed: the archive serves at least 180 days of
   history, verified live.
2. **Immutable cache** — snapshots are cached on disk under
   `cache/sn<netuid>/<block>.json`, keyed by (block, netuid). Historical
   reads never change, so the cache never invalidates and repeat runs are
   instant. Sample blocks are anchored to a fixed grid so runs reuse the
   same blocks.
3. **Pairwise scoring** — every validator pair (keyed by hotkey, the
   stable identity) is compared across all snapshots where both had a
   non-trivial weight row:
   - **Exact-match rate**: fraction of snapshots where the two sparse
     weight rows are byte-identical.
   - **Mean relative deviation**: average `|a−b| / max(a,b)` across
     weighted miners. This is the primary near-copy metric — cosine
     similarity saturates near 0.998 for *everyone* on real subnets,
     because rows are tiny (often ~4 entries) and all validators weight
     the same top miners.
   - **Subnet baseline**: the median pair deviation. A pair is only
     suspicious relative to how different a typical pair on that subnet
     is. If the baseline itself is near zero, the whole subnet's weights
     are near-identical (consensus-following or mass copying) and
     pair-level attribution is weak — the report says so explicitly.
4. **Verdicts** — `persistent-copy` (identical in ≥50% of ≥5 co-present
   snapshots), `suspicious` (identical in ≥10%, or deviation ≤20% of
   baseline — the copy-with-noise signature), `coincidental` (signal too
   thin to judge), `independent`.
5. **Cluster view** — persistent-copy pairs form a graph per subnet; its
   connected components are the clusters. Density, 100%-identity edges and
   mutually-persistent triangles summarise how clique-like each cluster is.
   Merging clusters across subnets by shared hotkeys shows whether they are
   isolated or one network-spanning structure, and hotkey recurrence shows
   which identities hold it together.
6. **Lag (follower) detection** — same-day identity cannot order events, so
   each persistent-copy pair is also tested at lags of 1–7 days in both
   directions: does A(t) match B(t−L) better than B(t)? Pairs whose rows
   barely change at daily resolution are reported `inconclusive` rather
   than forced into a direction.

## Run it

```bash
pnpm install
pnpm detect                          # subnets 1 and 64, trailing 30 days, daily
pnpm detect --subnets 1 --days 90    # one subnet, longer window
pnpm detect --subnets 1,64,8 --days 30 --cadence-days 1
pnpm detect --json                   # machine-readable report
pnpm detect --subnets 51,1,64 --clusters --lag   # + cluster view and lag test
pnpm clusters                        # cluster view from cache (offline, no chain)
pnpm lag                             # lag detection from cache (offline)
pnpm lag --include-suspicious        # also test suspicious pairs for trailing
pnpm web-report                      # regenerate docs/index.html from scan JSON
pnpm test                            # unit tests (clusters + lag)
```

First run fetches from the archive endpoint (roughly 2–3 s per
subnet-snapshot, politely paced); later runs reuse the cache.

## Data source

- Public archive endpoint `wss://archive.chain.opentensor.ai:443`,
  read-only storage queries only (`subtensorModule.weights`,
  `validatorPermit`, `keys`, `subnetworkN`) via polkadot-js.
- The `subnetInfo_getMetagraph` raw RPC is deliberately avoided: it
  returns SCALE-encoded bytes and fails to decode at older runtime
  versions, whereas block-pinned storage queries handle old runtimes.
- No wallet, no signing, no TAO, no funds. Anyone can reproduce every
  number in the report from public chain data.

## Network scan findings (2026-12-21)

10 subnets (the top-emission set SN51, 4, 120, 8, 53, 44, 9, 110, plus
SN1 and SN64) × 31 daily snapshots, 2026-11-21 → 2026-12-21. Full
report: `NETWORK_SCAN_RESULTS_2026-12-21.md`.

- **293 persistent-copy pairs across 9 of 10 subnets** (SN120 had one
  validator-permit holder in storage — unmeasurable, not clean);
  123 pairs identical in 100% of snapshots.
- **Two regimes.** Saturated subnets (SN4, SN8, SN9, SN44, SN110) have
  baseline deviation ≈0% — the typical pair is already near-identical,
  so the finding is subnet-level convergence to one shared weight
  vector. Differentiated subnets (SN1 26.35%, SN51 7.70%, SN53 4.01%,
  SN64 1.41% baseline) still contain specific persistent identical
  pairs and clusters — e.g. SN51's 9-hotkey cluster with a triangle
  identical 31/31 on ~91-entry rows.
- **Cross-subnet recurrence:** only 7 hotkeys validate on more than one
  scanned subnet; 6 are in persistent-copy pairs on multiple subnets,
  the most recurrent on 8 of 10. Weight-setting dependence is
  structured around a handful of recurring identities, not random pairs.
- **Clusters:** every measurable subnet's persistent-copy pairs form one
  dominant cluster (SN53: all 13 validators, density 100%; SN51: 9 hotkeys,
  density 53%, 16 triangles including the 31/31 triangle). Merged across
  subnets by shared hotkeys, they form **one component of 52 hotkeys
  spanning 9 of 10 subnets** — only SN44's second pair sits outside it.
- **Lag:** 0 of 293 persistent-copy pairs show a follower lag of 1–7 days;
  290 are synchronised same-day and 3 are inconclusive (static rows). The
  test has power — the median row changes on 29% of days, and the SN51
  triangle changes daily yet matches at lag 1 in 0% of snapshots. Slow
  copying is ruled out; same-epoch copying vs a shared stack is not
  distinguishable at daily resolution.
- **Web report:** `docs/index.html` is a single self-contained page
  (offline, GitHub Pages-ready) generated by `pnpm web-report` from the
  scan JSON.
- Operational note: cold-cache fetches at this scale hit the archive
  endpoint's historical-work rate budget after ~4.5 subnets; slower
  pacing (`--pace-ms 1500`) plus the immutable cache make resumes
  lossless.

## Limitations — read before accusing anyone

- **Similarity is not proof of intent.** Validators may legitimately run
  the same open-source scoring model, use the same reference
  implementation, or independently converge on the same top miners.
  Identical rows are a signal worth investigating, not a verdict.
- **Tiny rows carry little information.** When a subnet's validators each
  weight only ~4 miners, identical rows are far less surprising than on
  a subnet with 100-entry rows. The baseline comparison mitigates this
  but does not eliminate it.
- **Direction is unknown.** If A and B match, the data alone doesn't say
  who copied whom, or whether both copy a third party (or a public
  weights feed). Lag analysis rules out trailing by ≥1 day for nearly all
  pairs, but same-epoch direction needs finer-than-daily sampling.
- **Sampling cadence.** Daily snapshots can miss copying that happens
  within an epoch, and weights change between epochs; a copier lagging
  by one epoch may show as near-identical rather than identical.
- Thresholds (50% / 10% / 20%-of-baseline) are heuristics, exposed in
  `src/similarity.ts` for tuning, not ground truth.

## Layout

```
src/chain.ts       archive connection, block-pinned snapshot fetch, sampling grid
src/cache.ts       immutable on-disk snapshot cache
src/similarity.ts  pairwise scoring, baseline, verdicts
src/clusters.ts    connected components, cross-subnet recurrence, global merge
src/lag.ts         follower-lag detection (1–7 days, both directions)
src/offline.ts     cache loading for offline analysis (no chain connection)
src/cli.ts         CLI flags and human-readable report
src/types.ts       shared types
scripts/           offline cluster/lag analysis, web-report generator, subnet ranking
tests/             unit tests for clusters and lag (node:test)
docs/index.html    generated static web report (pnpm web-report)
cache/             fetched snapshots (safe to delete; refetched on demand)
```
