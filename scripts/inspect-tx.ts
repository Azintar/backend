/** Observe-only support command: prints what is stored and what providers report. */
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { bundleSchema } from "@mierkhat/sdk";
import { Providers } from "../src/providers.js";
import { Store } from "../src/store.js";
import { observeOne } from "../src/worker.js";

const [hash, environment = "testnet"] = process.argv.slice(2);
const databaseUrl = process.env.DATABASE_URL;
if (
  !hash ||
  !/^[a-f0-9]{64}$/.test(hash) ||
  (environment !== "testnet" && environment !== "local") ||
  !databaseUrl
) {
  console.error("usage: DATABASE_URL=... pnpm inspect:tx <hash> [testnet|local]");
  process.exit(2);
}

const registry =
  process.env.DEPLOYMENT_REGISTRY ||
  new URL("../sdk/deployments/index.json", import.meta.url);
const bundles = (JSON.parse(await readFile(registry, "utf8")) as unknown[]).map(
  (v) => bundleSchema.parse(v),
);
// The session is read-only, so PostgreSQL itself rejects any write.
const pool = new Pool({
  connectionString: databaseUrl,
  options: "-c default_transaction_read_only=on",
});
// Payloads are never read or decrypted, so the real payload key is not needed.
const store = new Store(pool, Buffer.alloc(32));
const providers = new Providers(
  {
    testnet: (
      process.env.TESTNET_RPC_URLS ?? "https://soroban-testnet.stellar.org"
    ).split(","),
    local: (
      process.env.LOCAL_RPC_URLS ?? "http://127.0.0.1:8000/soroban/rpc"
    ).split(","),
  },
  Object.fromEntries(bundles.map((b) => [b.environment, b.networkPassphrase])),
);

try {
  const report = await observeOne(store, providers, bundles, environment, hash);
  console.log(JSON.stringify(report, null, 2));
} catch {
  // Driver errors can echo connection details, so none are printed.
  console.error("Inspection failed: check DATABASE_URL and the registry.");
  process.exitCode = 1;
} finally {
  await pool.end();
}
