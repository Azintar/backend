import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { bundleSchema } from "@mierkhat/sdk";
import { Keypair } from "@stellar/stellar-sdk";
import { createApp } from "./app.js";
import type { Providers } from "./providers.js";
import type { Store } from "./store.js";

const registry = (
  JSON.parse(
    readFileSync(new URL("../sdk/deployments/index.json", import.meta.url), "utf8"),
  ) as unknown[]
).map((v) => bundleSchema.parse(v));
const live = registry[0]!;
const historical = { ...registry[1]!, enabled: false };
const owner = Keypair.random().publicKey();
const hash = "ab".repeat(32);

function makeApp(run: () => Promise<unknown> = async () => ({})) {
  const store = {
    pool: { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) },
    getAttempt: vi.fn(async () => ({
      state: "succeeded",
      epoch: historical.epoch,
      observation: { state: "succeeded" },
    })),
    getReview: vi.fn(async () => ({ expired: false, review: {} })),
  } as unknown as Store;
  return createApp({
    store,
    providers: { run } as unknown as Providers,
    bundles: [live, historical],
    origins: ["http://localhost:5173"],
  });
}

it("separates unknown, disabled and readable historical epochs", async () => {
  const app = await makeApp();
  try {
    const unknown = await app.inject(`/v1/accounts/${owner}?epoch=never-registered`);
    expect(unknown.statusCode).toBe(422);
    expect(unknown.json()).toMatchObject({
      code: "UnsupportedDeployment",
      copyKey: "route.unsupported",
    });

    const disabled = await app.inject(`/v1/accounts/${owner}?epoch=${historical.epoch}`);
    expect(disabled.statusCode).toBe(422);
    expect(disabled.json()).toMatchObject({
      code: "DisabledDeployment",
      copyKey: "route.disabled",
    });

    const readable = await app.inject(`/v1/transactions/${hash}?environment=testnet`);
    expect(readable.statusCode).toBe(200);
    expect(readable.json()).toEqual({ state: "succeeded" });

    const unaffected = await app.inject("/v1/environments");
    expect(unaffected.statusCode).toBe(200);
    expect(unaffected.json()).toHaveLength(1);
  } finally {
    await app.close();
  }
});

it("caches only public deployment descriptions", async () => {
  const app = await makeApp();
  try {
    const profile = `/v1/profiles/${live.profileHash}?environment=${live.environment}`;
    for (const url of ["/v1/environments", profile]) {
      const res = await app.inject(url);
      expect(res.statusCode).toBe(200);
      expect(res.headers["cache-control"]).toBe("public, max-age=60");
    }
    for (const url of [
      `/v1/accounts/${owner}`,
      "/v1/reviews/00000000-0000-4000-8000-000000000000?environment=testnet",
      `/v1/transactions/${hash}?environment=testnet`,
    ]) {
      const res = await app.inject(url);
      expect(res.statusCode).toBe(200);
      expect(res.headers["cache-control"]).toBe("no-store");
    }
  } finally {
    await app.close();
  }
});

it("returns the request ID on success and failure", async () => {
  const app = await makeApp();
  try {
    const ok = await app.inject("/v1/environments");
    expect(ok.statusCode).toBe(200);
    expect(ok.headers["x-request-id"]).toBeTruthy();

    const failed = await app.inject("/v1/accounts/not-an-account");
    expect(failed.statusCode).toBe(400);
    expect(failed.headers["x-request-id"]).toBe(failed.json().requestId);
  } finally {
    await app.close();
  }
});

it("sends Retry-After only for transient failures", async () => {
  const app = await makeApp(async () => {
    throw new Error("ProvidersUnavailable");
  });
  try {
    const transient = await app.inject("/v1/network");
    expect(transient.statusCode).toBe(503);
    expect(transient.headers["retry-after"]).toBe("30");

    const invalid = await app.inject("/v1/accounts/not-an-account");
    expect(invalid.statusCode).toBe(400);
    expect(invalid.headers["retry-after"]).toBeUndefined();

    const permanent = await app.inject(`/v1/accounts/${owner}?epoch=never-registered`);
    expect(permanent.statusCode).toBe(422);
    expect(permanent.headers["retry-after"]).toBeUndefined();

    const unaffected = await app.inject("/v1/environments");
    expect(unaffected.statusCode).toBe(200);
    expect(unaffected.headers["retry-after"]).toBeUndefined();
  } finally {
    await app.close();
  }
});
