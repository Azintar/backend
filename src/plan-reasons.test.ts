import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { bundleSchema, MierkhatError } from "@mierkhat/sdk";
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

async function plan(failure: Error) {
  const { app } = testApp(async () => {
    throw failure;
  });
  const server = await app;
  const response = await server.inject({
    method: "POST",
    url: "/v1/withdrawals/plan",
    payload: { owner, epoch, targetRaw: "10000000" },
  });
  await server.close();
  return response;
}

describe("target plan reason codes", () => {
  it.each([
    ["TargetUnavailable", "insufficient_shares"],
    ["StaleQuote", "stale_input"],
    ["QuoteRoute", "route_unavailable"],
  ])("maps %s to %s", async (code, reason) => {
    const response = await plan(new MierkhatError(code, "plan.unavailable"));
    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({ code, reason });
    expect(response.json()).not.toHaveProperty("receipt");
  });

  it("treats exhausted providers as unavailable route data", async () => {
    const response = await plan(new Error("ProvidersUnavailable"));
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({
      code: "Unavailable",
      reason: "route_unavailable",
    });
  });

  it("adds no reason to unrelated failures", async () => {
    const response = await plan(
      new MierkhatError("UnsupportedDeployment", "route.unsupported"),
    );
    expect(response.json()).not.toHaveProperty("reason");
  });
});
