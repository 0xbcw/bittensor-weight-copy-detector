import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Snapshot } from "./types.js";

/**
 * On-disk snapshot cache, keyed by (netuid, blockNumber).
 * Historical block-pinned reads are immutable, so entries never invalidate:
 * once a snapshot is cached it is correct forever.
 */
const CACHE_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "cache");

function cachePath(netuid: number, blockNumber: number): string {
  return join(CACHE_ROOT, `sn${netuid}`, `${blockNumber}.json`);
}

export async function readCached(netuid: number, blockNumber: number): Promise<Snapshot | null> {
  const path = cachePath(netuid, blockNumber);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(await readFile(path, "utf8")) as Snapshot;
  } catch {
    return null; // corrupt entry: refetch rather than crash
  }
}

export async function writeCached(snapshot: Snapshot): Promise<void> {
  const path = cachePath(snapshot.netuid, snapshot.blockNumber);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(snapshot));
}
