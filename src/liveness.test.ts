import { readFileSync } from "node:fs";
import { bundleSchema } from "@mierkhat/sdk";
import { expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import type { Providers } from "./providers.js";
import type { Store } from "./store.js";

const bundles = (
  JSON.parse(
    readFileSync(new URL("../sdk/deployments/index.json", import.meta.url), "utf8"),
  ) as unknown[]
).map((v) => bundleSchema.parse(v));

it("stays alive while readiness reports a disconnected database", async () => {
  const query = vi.fn(async () => {
    throw new Error("connection refused");
  });
  const app = await createApp({
    store: { pool: { query } } as unknown as Store,
    providers: {} as Providers,
    bundles,
    origins: [],
  });
  try {
    const live = await app.inject({ method: "GET", url: "/v1/live" });
    expect(live.statusCode).toBe(200);
    expect(live.json()).toEqual({ status: "alive" });
    expect(live.headers["cache-control"]).toBe("no-store");
    expect(query).not.toHaveBeenCalled();

    const health = await app.inject({ method: "GET", url: "/v1/health" });
    expect(health.statusCode).toBe(503);
    expect(health.json()).toEqual({ status: "unavailable" });

    const environments = await app.inject({ method: "GET", url: "/v1/environments" });
    expect(environments.statusCode).toBe(200);
    expect(environments.json()).toHaveLength(bundles.filter((b) => b.enabled).length);
  } finally {
    await app.close();
  }
});
