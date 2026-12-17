import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { bundleSchema } from "@mierkhat/sdk";
import { createApp } from "./app.js";
import type { Providers } from "./providers.js";
import type { Store } from "./store.js";

const bundles = (
  JSON.parse(
    readFileSync(
      new URL("../sdk/deployments/index.json", import.meta.url),
      "utf8",
    ),
  ) as unknown[]
).map((v) => bundleSchema.parse(v));

function testApp(run: () => Promise<unknown>) {
  const work = vi.fn(run);
  const app = createApp({
    store: { pool: {} } as unknown as Store,
    providers: { run: work } as unknown as Providers,
    bundles,
    origins: ["http://localhost:5173"],
  });
  return { app, work };
}

const owner = Keypair.random().publicKey();
const epoch = "positions-dual-mka-v1";

async function readiness(snapshot: Record<string, unknown>) {
  const { app } = testApp(async () => snapshot);
  const server = await app;
  const response = await server.inject({
    method: "POST",
    url: "/v1/withdrawals/readiness",
    payload: { owner, epoch },
  });
  await server.close();
  return response;
}

describe("readiness ledger marker", () => {
  it("comes from the evaluated snapshot and keeps amounts exact", async () => {
    const response = await readiness({
      status: "full",
      observedLedger: 4321,
      observedAt: "1700000000",
      checkedAt: new Date().toISOString(),
      holdingsRaw: "170141183460469231731687303715884105727",
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      evaluatedLedger: 4321,
      holdingsRaw: "170141183460469231731687303715884105727",
    });
    expect(response.json()).not.toHaveProperty("receipt");
  });

  it("is null when no ledger was evaluated", async () => {
    const response = await readiness({
      status: "unknown",
      observedLedger: 0,
      reason: "ReadUnavailable",
    });
    expect(response.json()).toMatchObject({
      status: "unknown",
      evaluatedLedger: null,
    });
  });
});
