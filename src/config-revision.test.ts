import { readFileSync } from "node:fs";
import { bundleSchema, type DeploymentBundle } from "@mierkhat/sdk";
import { expect, it } from "vitest";
import { createApp } from "./app.js";
import { configRevision } from "./config-revision.js";
import type { Providers } from "./providers.js";
import type { Store } from "./store.js";

const bundles = (
  JSON.parse(
    readFileSync(new URL("../sdk/deployments/index.json", import.meta.url), "utf8"),
  ) as unknown[]
).map((v) => bundleSchema.parse(v));

async function environments(registry: DeploymentBundle[]) {
  const app = await createApp({
    store: { pool: {} } as unknown as Store,
    providers: {} as Providers,
    bundles: registry,
    origins: [],
  });
  try {
    return await app.inject({ method: "GET", url: "/v1/environments" });
  } finally {
    await app.close();
  }
}

it("is stable across restarts and changes with a registry edit", async () => {
  const first = await environments(bundles);
  const restarted = await environments(structuredClone(bundles));
  const edited = structuredClone(bundles);
  edited[0]!.vaultName = "Renamed vault";
  const changed = await environments(edited);

  const revision = first.headers["x-config-revision"];
  expect(revision).toMatch(/^[a-f0-9]{16}$/);
  expect(restarted.headers["x-config-revision"]).toBe(revision);
  expect(changed.headers["x-config-revision"]).not.toBe(revision);
  expect(first.json()).toEqual(bundles.filter((b) => b.enabled));
});

it("ignores object key order", () => {
  expect(configRevision([{ a: 1, b: { c: 2, d: 3 } }])).toBe(
    configRevision([{ b: { d: 3, c: 2 }, a: 1 }]),
  );
});
