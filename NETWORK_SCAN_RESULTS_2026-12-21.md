# Bittensor Network Scan — Results, 2026-12-21

**10 subnets × 31 daily snapshots (2026-11-21 → 2026-12-21), read-only,
from public archive storage.** Raw output:
`NETWORK_SCAN_RESULTS_2026-12-21.json`. Method and subnet selection:
`NETWORK_SCAN_2026-12-21.md`. Reproduce with:

```bash
export PATH="$HOME/.local/bin:$PATH"
cd ~/workspace/bittensor-detector
pnpm detect --subnets 51,4,120,8,53,44,9,110,1,64 --days 30 --cadence-days 1 --json
```

Run note: the first attempt hit the archive endpoint's
`Historical work rate limit exceeded` budget after ~4.5 subnets
(SN51/4/120/8 complete, SN53 partial). After a 4-minute wait the
remaining subnets fetched cleanly at slower pacing (`--pace-ms 1500`);
the cache made the resume lossless. Total wall time ~13 min including
the wait. Anyone reproducing the full 10-subnet fetch from cold cache
should expect the same budget and pace accordingly — this is itself a
useful operational finding for Track 2 tooling.

## Headline numbers

- **293 persistent-copy pairs** (byte-identical weight rows in ≥50% of
  ≥5 co-present daily snapshots) across **9 of 10 subnets** scanned.
  The tenth, SN120, had only one validator-permit holder in storage
  across the window, so no pairs were measurable — that is "no data",
  not "clean".
- **123 pairs were identical in 100% of snapshots** (≥14 co-present).
- The same small set of hotkeys recurs in copy clusters across subnets:
  one hotkey sits in a persistent-copy cluster on **8 of the 10
  subnets**, another on **7**. Only 7 hotkeys validate on more than one
  scanned subnet at all — and 6 of those 7 are in persistent-copy pairs
  on multiple subnets.

## Per-subnet results

| Subnet | Validators (latest) | Baseline deviation | Avg active row | Pairs | Persistent-copy | Suspicious | Strongest pair |
|---|---|---|---|---|---|---|---|
| SN51 lium.io | 11 | 7.70% | 91.5 | 36 | 19 | 14 | 31/31 (100%) |
| SN4 Targon | 15 | 0.02% | 3.9 | 63 | 53 | 0 | 14/14 (100%) |
| SN120 Affine | 1 | — | 19.7 | 0 | 0 | 0 | — |
| SN8 Vanta | 15 | 0.00% | 94.7 | 78 | 28 | 36 | 31/31 (100%) |
| SN53 engy | 13 | 4.01% | 10.9 | 91 | 78 | 0 | 31/31 (100%) |
| SN44 Score | 15 | 0.00% | 215.5 | 6 | 2 | 0 | 31/31 (100%) |
| SN9 iota | 13 | 0.00% | 2.0 | 55 | 45 | 10 | 31/31 (100%) |
| SN110 Green Compute | 18 | 0.01% | 5.0 | 78 | 55 | 0 | 14/14 (100%) |
| SN1 Apex | 11 | 26.35% | 4.7 | 36 | 4 | 12 | 25/31 (81%) |
| SN64 Chutes | 22 | 1.41% | 16.0 | 91 | 9 | 33 | 25/25 (100%) |

Two regimes emerge, and they need different readings:

1. **Saturated subnets (baseline ≈ 0%): SN4, SN8, SN9, SN44, SN110.**
   The typical validator pair already has near-identical weights, so a
   "persistent-copy" verdict there is close to tautological — the
   finding is the saturation itself: on these subnets, independent
   scoring has effectively collapsed into one shared weight vector
   (consensus-following, a dominant reference implementation, or mass
   copying — this data cannot distinguish). SN44 is the extreme case
   per pair: only 4 validators set non-trivial rows, forming two pairs
   with 204- and 227-entry rows identical in all 31 snapshots. Rows
   that long do not match by coincidence; those pairs share a weight
   source, whatever it is.
2. **Differentiated subnets (baseline 1.4–26%): SN1, SN64, SN53, SN51.**
   Here typical validators genuinely differ, so persistent identical
   pairs stand out as specific relationships. SN51 is the strongest
   case: 91-entry average rows, 7.70% baseline, yet 19 persistent-copy
   pairs forming one 9-hotkey cluster, including a triangle
   (`5E2LP6En…`, `5G9hfkx9…`, `5DkUT93x…`) identical in 31/31
   snapshots. SN53: all 13 validators in one cluster, 78 of 91 pairs
   persistent, 38 pairs at 100% — near-total convergence despite a
   4.01% baseline.

### Clusters (connected components of persistent-copy pairs)

- SN51: one 9-hotkey cluster (of 11 validators).
- SN4: one 11-hotkey cluster.
- SN8: one 8-hotkey cluster.
- SN53: one 13-hotkey cluster — every validator.
- SN44: two disjoint pairs (the only 4 active rows).
- SN9: one 10-hotkey cluster.
- SN110: one 11-hotkey cluster.
- SN1: a 3-hotkey triangle plus one separate pair.
- SN64: a 4-hotkey cluster and a 3-hotkey cluster.
- SN120: none measurable.

## Cross-subnet recurrence — the network-level story

Only 7 hotkeys validate on more than one of the 10 scanned subnets.
Six of them are in persistent-copy pairs on multiple subnets:

| Hotkey | Validates on | In copy clusters on |
|---|---|---|
| `5E2LP6EnZ54m3wS8s1yPvD5c3xo71kQroBw7aUVK32TKeZ5u` | 1, 4, 8, 9, 51, 53, 64, 110 | all 8 |
| `5G9hfkx9wGB1CLMT9WXkpHSAiYzjZb5o1Boyq4KAdDhjwrc5` | 4, 8, 9, 51, 53, 64, 110 | all 7 |
| `5CAQAgXxoU3NPo1YG5VQKz4Ackh7goNx3TvPD9A6LoqA7FmJ` | 1, 4, 9, 51, 53 | all 5 |
| `5FLoWCDovMPeH3Gv4syQSZ8TuKcMv6N27g8diDU8zJSeRv8m` | 8, 9, 53, 64, 110 | all 5 |
| `5CsvRJXuR955WojnGMdok1hbhffZyB4N5ocrv82f3p5A2zVp` | 1, 53, 110 | all 3 |
| `5GP7c3fFazW9GXK8Up3qgu2DJBk8inu4aK9TZy3RuoSWVCMi` | 9, 44, 51, 53, 64, 110 | 44, 51 |

The two most recurrent hotkeys are paired with each other at 100%
identity on SN51 (31/31, ~91-entry rows) and co-occur in clusters
almost everywhere they validate. This is consistent with a small set of
operators running the same scoring stack — or copying the same source —
across most top subnets. It is also consistent with large validators
legitimately running a shared open-source reference implementation.
Direction and intent are unknown; what the data establishes is that
weight-setting on top subnets is far less independent than the validator
count suggests, and the dependence is structured around a handful of
recurring identities rather than random pairs.

## Limitations — read before accusing anyone

- **Similarity is not proof of intent.** Same reference implementation,
  same public weights feed, or independent convergence on top miners
  all produce identical rows. Long rows (SN51 ~91, SN44 ~215 entries)
  rule out coincidence, not legitimate sharing.
- **Saturated baselines weaken pair attribution** (see regime 1 above).
  On SN4/SN8/SN9/SN44/SN110 the honest claim is subnet-level
  convergence, not individual copying.
- **Tiny rows carry little information** (SN9 avg 2.0, SN4 3.9, SN1 4.7
  entries): identical rows there are weak evidence per pair.
- **Direction unknown**: matching rows don't say who copied whom, or
  whether both follow a third party.
- **Daily sampling** can miss intra-epoch copying; one-epoch-lag
  copiers show as near-identical, not identical.
- **SN120 unmeasured**: one validator-permit holder in storage; other
  mechanisms (mechagraph) are out of scope for this tool today.
- **Selection bias**: top-emission subnets only; findings don't
  generalise to all ~141 subnets. Emission rankings shifted mid-window
  (15–18 Dec runtime changes).
- Thresholds (50% / 10% / 20%-of-baseline) are heuristics in
  `src/similarity.ts`, not ground truth.

## Suggested submission framing (Track 2)

Lead with measurement, not accusation: "Across 10 top subnets and 31
days of public archive data, validator weight-setting is dominated by
shared weight vectors — 293 persistent identical-row pairs, whole
subnets converged to a single vector, and a handful of hotkeys recurring
in copy clusters on up to 8 subnets. This tool makes that structure
visible and reproducible from public data alone." The saturated-vs-
differentiated regime split and the cross-subnet recurrence table are
the two exhibits; SN51's 31/31 triangle on ~91-entry rows is the
cleanest single example.
