/**
 * Rank subnets by live on-chain emission-related storage (read-only).
 *
 * Usage: pnpm exec tsx scripts/rank-subnets.ts [wss-endpoint]
 * Default endpoint is the archive node; any Finney endpoint works for
 * head-state ranking (e.g. wss://entrypoint-finney.opentensor.ai:443).
 *
 * Prints every subtensorModule storage item matching
 * /subnet|emission|price|network/i from live runtime metadata, then, if
 * the dTAO pool items exist, ranks all subnets by:
 *   price      = subnetTAO / subnetAlphaOut   (emission share ∝ price)
 *   poolDepth  = subnetTAO                    (market-cap proxy)
 */
import { connect, headBlockNumber } from "../src/chain.js";

const TIMEOUT_MS = 60_000;

function withTimeout<T>(p: Promise<T>, label: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`timeout after ${TIMEOUT_MS}ms: ${label}`)), TIMEOUT_MS),
    ),
  ]);
}

type QueryFn = (...args: unknown[]) => Promise<{ toString(): string }>;

async function main(): Promise<void> {
  const endpoint = process.argv[2];
  const api = await withTimeout(connect(endpoint), "connect");
  try {
    const head = await headBlockNumber(api);
    const q = api.query.subtensorModule as unknown as Record<string, QueryFn>;
    const names = Object.keys(q).filter((n) => /subnet|emission|price|network/i.test(n));
    console.log(`endpoint ${endpoint ?? "(archive default)"} head block ${head}`);
    console.log(`subtensorModule storage matching /subnet|emission|price|network/i:`);
    for (const n of names.sort()) console.log(`  ${n}`);

    const total = Number((await q.totalNetworks()).toString());
    console.log(`totalNetworks = ${total}`);

    if (q.subnetTAO && q.subnetAlphaOut) {
      const rows: { netuid: number; tao: number; alphaOut: number; price: number }[] = [];
      for (let netuid = 0; netuid < total; netuid++) {
        const [tao, alphaOut] = await Promise.all([
          q.subnetTAO(netuid),
          q.subnetAlphaOut(netuid),
        ]);
        const taoN = Number(tao.toString()) / 1e9;
        const alphaN = Number(alphaOut.toString()) / 1e9;
        rows.push({ netuid, tao: taoN, alphaOut: alphaN, price: alphaN > 0 ? taoN / alphaN : 0 });
      }
      const byPrice = [...rows].sort((a, b) => b.price - a.price);
      const priceSum = rows.reduce((s, r) => s + r.price, 0);
      console.log(`\nTop 25 by pool price (subnetTAO/subnetAlphaOut), share = price/sum(prices):`);
      for (const r of byPrice.slice(0, 25)) {
        console.log(
          `  SN${r.netuid}\tprice ${r.price.toFixed(6)} TAO/alpha\tshare ${((r.price / priceSum) * 100).toFixed(2)}%\tpoolTAO ${r.tao.toFixed(1)}`,
        );
      }
      const byTao = [...rows].sort((a, b) => b.tao - a.tao);
      console.log(`\nTop 25 by pool depth (subnetTAO):`);
      for (const r of byTao.slice(0, 25)) {
        console.log(`  SN${r.netuid}\tpoolTAO ${r.tao.toFixed(1)}\tprice ${r.price.toFixed(6)}`);
      }
      console.log(`\nJSON:${JSON.stringify({ head, total, rows })}`);
    } else {
      console.log("subnetTAO/subnetAlphaOut not present in this runtime — inspect names above.");
    }
  } finally {
    await api.disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
