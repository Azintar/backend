import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { bundleSchema } from "@mierkhat/sdk";
import { createApp } from "./app.js";
import type { Providers } from "./providers.js";
import type { Store } from "./store.js";
import { migrationRoutes } from "./tools.js";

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

describe("migration route summary", () => {
  it("lists supported routes without starting a quote", async () => {
    const { app, work } = testApp(async () => ({}));
    const server = await app;
    const response = await server.inject({
      method: "GET",
      url: "/v1/migrations/routes",
    });
    await server.close();
    expect(response.statusCode).toBe(200);
    const sources = response
      .json()
      .routes.map((r: { source: { epoch: string } }) => r.source.epoch);
    expect(sources).toEqual(
      bundles.filter((b) => b.enabled && b.migration).map((b) => b.epoch),
    );
    expect(response.body).not.toMatch(/xdr|receipt/i);
    expect(work).not.toHaveBeenCalled();
  });

  it("does not advertise disabled or withdrawal-only routes", () => {
    const disabled = bundles.map((b) => ({ ...b, enabled: !b.migration }));
    expect(migrationRoutes(disabled)).toEqual([]);
    expect(migrationRoutes(bundles.filter((b) => !b.migration))).toEqual([]);
  });
});
