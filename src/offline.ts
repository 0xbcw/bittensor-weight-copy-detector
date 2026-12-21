import { readdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Snapshot } from "./types.js";

/**
 * Offline access to the immutable snapshot cache — no chain connection.
 * Only snapshots on the canonical daily grid (block % 7200 === 0, the grid
 * src/chain.ts sampleBlocks produces) are returned, so offline analysis
 * reproduces the CLI's window exactly even if the cache also holds
 * off-grid snapshots from other runs.
 */
export const BLOCKS_PER_DAY = 7200;

const CACHE_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "cache");

export async function loadCachedSnapshots(netuid: number): Promise<Snapshot[]> {
  const dir = join(CACHE_ROOT, `sn${netuid}`);
  if (!existsSync(dir)) return [];
  const files = (await readdir(dir)).filter((f) => f.endsWith(".json"));
  const snaps: Snapshot[] = [];
  for (const f of files) {
    const snap = JSON.parse(await readFile(join(dir, f), "utf8")) as Snapshot;
    if (snap.blockNumber % BLOCKS_PER_DAY === 0) snaps.push(snap);
  }
  return snaps.sort((a, b) => a.blockNumber - b.blockNumber);
}

/** Netuids that have at least one on-grid cached snapshot. */
export async function cachedSubnets(): Promise<number[]> {
  if (!existsSync(CACHE_ROOT)) return [];
  const dirs = await readdir(CACHE_ROOT);
  const netuids: number[] = [];
  for (const d of dirs) {
    const m = /^sn(\d+)$/.exec(d);
    if (m && (await loadCachedSnapshots(Number(m[1]))).length > 0) {
      netuids.push(Number(m[1]));
    }
  }
  return netuids.sort((a, b) => a - b);
}
