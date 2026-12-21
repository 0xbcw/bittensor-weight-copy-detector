import { ApiPromise, WsProvider } from "@polkadot/api";
import type { Snapshot, ValidatorRow } from "./types.js";

export const ARCHIVE_ENDPOINT = "wss://archive.chain.opentensor.ai:443";

/** Finney block time is ~12s, so one day ≈ 7,200 blocks. */
export const BLOCKS_PER_DAY = 7200;

export async function connect(endpoint = ARCHIVE_ENDPOINT): Promise<ApiPromise> {
  const provider = new WsProvider(endpoint);
  const api = await ApiPromise.create({ provider, noInitWarn: true });
  await api.isReady;
  return api;
}

export async function headBlockNumber(api: ApiPromise): Promise<number> {
  const header = await api.rpc.chain.getHeader();
  return header.number.toNumber();
}

/**
 * Fetch one subnet's validator weight matrix pinned to a specific block.
 *
 * Storage queries only (subtensorModule.weights / validatorPermit / keys).
 * The subnetInfo_getMetagraph raw RPC is deliberately avoided: it returns
 * SCALE bytes and fails to decode at old runtime versions, whereas
 * api.at() fetches per-block metadata and reads old storage fine.
 */
export async function fetchSnapshot(
  api: ApiPromise,
  netuid: number,
  blockNumber: number,
): Promise<Snapshot> {
  const blockHash = (await api.rpc.chain.getBlockHash(blockNumber)).toHex();
  const at = await api.at(blockHash);
  const q = at.query.subtensorModule;

  const [subnetworkN, permits, timestamp] = await Promise.all([
    q.subnetworkN(netuid),
    q.validatorPermit(netuid),
    at.query.timestamp.now(),
  ]);

  const permitUids: number[] = [];
  (permits as unknown as { toJSON(): boolean[] }).toJSON().forEach((has, uid) => {
    if (has) permitUids.push(uid);
  });

  // One parallel batch per subnet: weights + hotkey identity per validator.
  const validators: ValidatorRow[] = await Promise.all(
    permitUids.map(async (uid) => {
      const [weights, hotkey] = await Promise.all([
        q.weights(netuid, uid),
        q.keys(netuid, uid),
      ]);
      const pairs = (weights as unknown as { toJSON(): Array<[number, number]> })
        .toJSON()
        .map(([minerUid, w]): [number, number] => [Number(minerUid), Number(w)])
        .sort((a, b) => a[0] - b[0]);
      return { uid, hotkey: hotkey.toString(), weights: pairs };
    }),
  );

  return {
    netuid,
    blockNumber,
    blockHash,
    timestampMs: Number(timestamp.toString()),
    subnetworkN: Number(subnetworkN.toString()),
    validators,
  };
}

/**
 * Block numbers to sample, anchored to a fixed grid (multiples of the
 * cadence) rather than to the moving head, so repeated runs hit the same
 * blocks and the immutable cache actually gets reused.
 */
export function sampleBlocks(head: number, days: number, cadenceDays: number): number[] {
  const step = cadenceDays * BLOCKS_PER_DAY;
  const latest = Math.floor(head / step) * step;
  const blocks: number[] = [];
  for (let b = latest; b >= latest - days * BLOCKS_PER_DAY; b -= step) {
    blocks.push(b);
  }
  return blocks.reverse(); // oldest first
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
