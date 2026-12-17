import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { bundleSchema, MierkhatError } from "@mierkhat/sdk";
import { createApp } from "./app.js";
import type { Providers } from "./providers.js";
import type { SetupService } from "./setup.js";
import { Conflict, type Store } from "./store.js";

const bundles = (
  JSON.parse(
    readFileSync(new URL("../sdk/deployments/index.json", import.meta.url), "utf8"),
  ) as unknown[]
).map((v) => bundleSchema.parse(v));

const owner = Keypair.random().publicKey();

// The faucet route is only a convenient way to raise each error through the handler.
async function faucetApp(error: Error) {
  return createApp({
    store: { pool: { query: vi.fn() } } as unknown as Store,
    providers: {} as Providers,
    bundles,
    origins: [],
    setup: { faucet: vi.fn().mockRejectedValue(error) } as unknown as SetupService,
  });
}

const post = (app: Awaited<ReturnType<typeof faucetApp>>, payload: object) =>
  app.inject({ method: "POST", url: "/v1/testnet/faucet", payload });

describe("status and retry matrix", () => {
  it.each([
    [400, "InvalidRequest", false, {}, new Error("unused")],
    [409, "Conflict", false, { owner }, new Conflict("IdempotencyConflict")],
    [422, "FaucetBusy", false, { owner }, new MierkhatError("FaucetBusy", "faucet.busy")],
    [503, "Unavailable", true, { owner }, new Error("ProvidersUnavailable")],
  ])("returns %i %s", async (status, code, retryable, payload, error) => {
    const app = await faucetApp(error);
    const response = await post(app, payload);
    expect(response.statusCode).toBe(status);
    expect(response.json()).toMatchObject({ code, retryable });
    await app.close();
  });

  it("returns 429 RateLimited with retry-after", async () => {
    const app = await faucetApp(new Error("ProvidersUnavailable"));
    for (let n = 0; n < 5; n++) await post(app, { owner });
    const response = await post(app, { owner });
    expect(response.statusCode).toBe(429);
    expect(response.json()).toMatchObject({ code: "RateLimited", retryable: true });
    expect(response.headers["retry-after"]).toBeDefined();
    await app.close();
  });
});
