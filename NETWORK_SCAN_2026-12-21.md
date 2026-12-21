# Bittensor Network Scan — 2026-12-21

**Status: prepared and ranked, but the 8-subnet fetch could not run in this
session.** Chain RPC egress is denied for background/proactivity work:
`wss://archive.chain.opentensor.ai:443` and
`wss://entrypoint-finney.opentensor.ai:443` both closed abnormally (1006)
on every attempt, and HTTPS JSON-RPC POST to both hosts returned
`policy_denied (proactivity_read_only_preparation)`. The same archive
endpoint worked from the main session earlier today (SN1/SN64 cache
timestamps 12:12 UTC, 2026-12-21), so this is a session egress policy, not
an endpoint outage. No alternate route was used to circumvent the denial.

Everything below that could be done offline was done: subnet selection from
live rankings, exact run command, and independent re-verification of the
existing SN1/SN64 results from cache (which reproduced the reported
4 and 9 persistent-copy pairs exactly, and surfaced a cross-subnet hotkey).

## Run it (main session, ~10–13 min)

```bash
export PATH="$HOME/.local/bin:$PATH"
cd ~/workspace/bittensor-detector
pnpm detect --subnets 51,4,120,8,53,44,9,110,1,64 --days 30 --cadence-days 1 --json > NETWORK_SCAN_2026-12-21.json
# human-readable version: same command without --json
# afterwards, offline cross-subnet check over all cached subnets:
pnpm exec tsx scripts/analyze-cache.ts --subnets 51,4,120,8,53,44,9,110,1,64
```

Cost estimate: 8 new subnets × 31 daily snapshots = 248 fetches at the
built-in polite pacing (250 ms between fetches, ~2–3 s per
subnet-snapshot per README). SN1/SN64 snapshots are already cached on the
same block grid (multiples of 7,200; blocks 9,554,400–9,770,400), so they
cost nothing to re-include. Note: `cache/sn1/` also holds 31 off-grid
snapshots (+476 blocks) from an earlier run; the CLI's grid anchoring
ignores them, and `scripts/analyze-cache.ts` filters to the grid so
offline numbers match the CLI exactly.

## Which subnets, and why

Ranking method: live emission/market-cap rankings cross-checked from two
sources crawled 2026-12-21 12:30 UTC — TaoScope leaderboard
(taoscope.org/leaderboard; emission in TAO) and the TaoNews subnet
directory (taonews.ai/subnets; TaoStats data, on-chain snapshot
2026-12-21 12:00 UTC; emission share %). An on-chain storage ranking
script (`scripts/rank-subnets.ts`, ranks by `subnetTAO/subnetAlphaOut`
pool price and pool depth from live runtime metadata) is ready to run
once chain access is available; it could not run here due to the blocker
above, so no on-chain ranking is claimed.

Selected 8 additional subnets (established, top emission + market cap,
8–17 validators each so scan cost stays bounded, varied miner counts so
row-length effects differ across subnets):

| Subnet | Name | Emission (TaoScope) | Emission share (TaoStats via TaoNews) | Mkt cap rank | Validators / miners |
|---|---|---|---|---|---|
| SN51 | lium.io | 682.57 τ (#1) | 6.3% | 1 | 8v / 69m |
| SN4 | Targon | 353.04 τ (#3) | 3.13% | 3 | 9v / 4m |
| SN120 | Affine | 300.67 τ (#4) | 3.55% | 5 | 17v / 201m |
| SN8 | Vanta | 275.69 τ (#5) | 2.5% | 4 | 12v / 16m |
| SN53 | engy | 196.81 τ (#7) | 1.79% | 6 | 13v / 9m |
| SN9 | iota | 176.03 τ (#9) | 1.59% | 8 | 11v / 2m |
| SN110 | Green Compute | 167.65 τ (#10) | 2.22% | 11 | 12v / 5m |
| SN44 | Score | — (outside top 10) | 1.53% | 7 | 9v / 13m |

Already scanned: SN64 Chutes (emission #2, 376.99 τ / 3.35%) and SN1 Apex
(0.33%, mkt cap rank 34 — small-subnet contrast case). Total scope: 10
subnets.

Deliberately excluded despite headline emission numbers: SN135 Layer 1
(9.98% share per TaoStats, 245.21 τ per TaoScope) and SN141 TensorArx
(177.77 τ per TaoScope but 0% per TaoStats). Both are brand-new, tiny
(4v/2m and 2v/2m), the two sources disagree on SN141, and neither is
likely to have a full 30 days of weight history — weak copy-detection
targets today, interesting anomaly case studies later. Emission shares
are also in flux: runtime upgrades on 15–18 Dec 2026 changed emission
splitting (maturity discount live since 18 Dec), per The TAO Daily's
19 Dec analysis, so treat exact percentages as same-day snapshots.

## Verified results so far (SN1 + SN64, from cache, offline re-analysis)

31 daily snapshots, 2026-11-21 → 2026-12-21, same thresholds as README
(persistent-copy = identical rows in ≥50% of ≥5 co-present snapshots).

| Subnet | Validators (latest) | Baseline deviation | Avg active row length | Pairs | Persistent-copy | Suspicious | Strongest pair exact-match |
|---|---|---|---|---|---|---|---|
| SN1 Apex | 11 | 26.35% | 4.7 | 36 | 4 | 12 | 81% (25/31) |
| SN64 Chutes | 22 | 1.41% | 16.0 | 91 | 9 | 33 | 100% (31/31, two pairs; another 25/25) |

The 8 selected subnets have **no results yet** — the table above is the
complete verified set until the fetch runs. Raw JSON (status, selection,
cached SN1/SN64 reports, cross-subnet hotkeys) is in
`NETWORK_SCAN_2026-12-21.json`; the run command above overwrites it with
the full 10-subnet CLI output.

### Structure worth noting

- **SN64's 9 persistent pairs form two clusters**, not isolated pairs:
  a 4-hotkey cluster (`5E2LP6En…`, `5FLoWCDo…`, `5FxupdBa…`, `5DqctMkK…`,
  pairwise 96–100% identical) and a 3-hotkey cluster (`5G9hfkx9…`,
  `5GRbxcRk…`, `5GbxGHN3…`, 90–100% identical). With ~16-entry rows,
  31/31 byte-identical rows are hard to explain by coincidence.
- **SN1's 4 persistent pairs** are a 3-hotkey triangle (`5E2LP6En…`,
  `5HBugr1S…`, `5CsvRJXu…`, 54–81% identical) plus one separate pair
  (61%). Baseline deviation is a healthy 26.35%, so these pairs stand out
  against genuinely different typical validators — but rows average only
  4.7 entries, which weakens each individual match.
- **Cross-subnet:** hotkey `5E2LP6EnZ54m3wS8s1yPvD5c3xo71kQroBw7aUVK32TKeZ5u`
  sits in a persistent-copy cluster on **both** SN1 and SN64. That is
  consistent with one operator running the same scoring stack (or copying
  the same source) across subnets — direction and intent unknown. This is
  the strongest single nugget so far, and exactly what the 8-subnet scan
  would test at network scale: does this hotkey (or others) recur?

## Limitations — read before accusing anyone

- **Similarity is not proof of intent.** Validators may legitimately run
  the same open-source scoring model or reference implementation, or
  converge independently on the same top miners.
- **Tiny rows carry little information.** SN1's ~4.7-entry rows make
  identical rows far less surprising than SN64's ~16-entry rows. The
  baseline comparison mitigates but does not eliminate this.
- **Whole-subnet near-identical baselines weaken attribution.** SN64's
  baseline deviation is only 1.41% — most validator pairs there already
  agree closely (consensus-following or mass copying), so pair-level
  claims on SN64 need the exact-match persistence, not just closeness.
  SN1's 26.35% baseline makes its persistent pairs comparatively cleaner
  evidence per pair, despite tinier rows.
- **Direction is unknown.** Matching rows don't say who copied whom, or
  whether both copy a third party or a public weights feed. The
  cross-subnet hotkey likewise doesn't establish which cluster, if any,
  is the source.
- **Daily sampling** can miss intra-epoch copying; a one-epoch-lagging
  copier shows as near-identical rather than identical.
- Thresholds (50% / 10% / 20%-of-baseline) are heuristics in
  `src/similarity.ts`, not ground truth.
- **Selection bias:** top-emission subnets are the most scrutinised and
  best-resourced; findings there don't generalise to all 141 subnets.
  Emission rankings themselves shifted during the window (15–18 Dec
  runtime changes), so "top subnet" is a 21 Dec snapshot, not a property
  of the whole 30 days.

## Files

- `NETWORK_SCAN_2026-12-21.md` — this report.
- `NETWORK_SCAN_2026-12-21.json` — status + selection + cached SN1/SN64
  raw reports (to be overwritten by the full CLI run above).
- `scripts/rank-subnets.ts` — on-chain emission ranking (ready, unrun).
- `scripts/analyze-cache.ts` — offline re-analysis + cross-subnet check
  over cached snapshots (verified: reproduces SN1=4, SN64=9).
- No `src/` changes. `pnpm typecheck` passes.
