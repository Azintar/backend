import { readFileSync, writeFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { bundleSchema } from "@mierkhat/sdk";
import { createApp } from "./app.js";
import type { Providers } from "./providers.js";
import type { Store } from "./store.js";

const snapshotUrl = new URL("../docs/openapi.json", import.meta.url);
const bundles = (
  JSON.parse(
    readFileSync(new URL("../sdk/deployments/index.json", import.meta.url), "utf8"),
  ) as unknown[]
).map((v) => bundleSchema.parse(v));

// Key order carries no meaning, so sort it to keep the diff about real changes.
function stable(value: unknown): string {
  return JSON.stringify(
    value,
    (_key, v: unknown) =>
      v && typeof v === "object" && !Array.isArray(v)
        ? Object.fromEntries(
            Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)),
          )
        : v,
    2,
  );
}

it("keeps docs/openapi.json in step with the app", async () => {
  const app = await createApp({
    store: { pool: { query: vi.fn() } } as unknown as Store,
    providers: {} as Providers,
    bundles,
    origins: [],
  });
  const live: unknown = (await app.inject("/v1/openapi.json")).json();
  await app.close();
  if (process.env.UPDATE_OPENAPI === "1")
    writeFileSync(snapshotUrl, JSON.stringify(live, null, 2) + "\n");
  const snapshot: unknown = JSON.parse(readFileSync(snapshotUrl, "utf8"));
  expect(
    stable(snapshot),
    "docs/openapi.json is stale. Regenerate it with: UPDATE_OPENAPI=1 pnpm exec vitest run src/openapi-snapshot.test.ts",
  ).toBe(stable(live));
});
