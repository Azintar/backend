import { readFileSync } from "node:fs";
import {
  bundleSchema,
  validateIntent,
  type DeploymentBundle,
  type ExitDraft,
} from "@mierkhat/sdk";
import { expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import type { Providers } from "./providers.js";
import type { Store } from "./store.js";

const bundles = (
  JSON.parse(
    readFileSync(new URL("../sdk/deployments/index.json", import.meta.url), "utf8"),
  ) as unknown[]
).map((v) => bundleSchema.parse(v));

const docs = readFileSync(new URL("../docs/API.md", import.meta.url), "utf8");
function example(name: string) {
  const match = new RegExp("```json " + name + "\\n([\\s\\S]*?)```").exec(docs);
  if (!match) throw new Error(`docs/API.md has no ${name} example`);
  return JSON.parse(match[1]!);
}

it("accepts the documented quote, prepare and tracking calls", async () => {
  const prepare = example("prepare-request") as ExitDraft;
  const quote = example("quote-response");
  const tracked = example("tracking-response");
  const bundle = bundles.find((b) => b.epoch === prepare.epoch) as DeploymentBundle;

  expect(() => validateIntent(prepare, bundle)).not.toThrow();
  expect(BigInt(prepare.intent.min_receive) <= BigInt(quote.receiveRaw)).toBe(true);
  expect(tracked.receipt.sharesSpent).toBe(prepare.intent.shares);
  expect(tracked.receipt.intentId).toBe(prepare.intent.intent_id);
  expect(tracked.receipt.profileHash).toBe(bundle.profileHash);

  const run = vi.fn().mockResolvedValueOnce(quote).mockResolvedValueOnce({ draft: prepare });
  const app = await createApp({
    store: {
      pool: { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) },
      saveReview: vi.fn(async (review: object) => ({
        ...review,
        reviewId: example("submit-request").reviewId,
      })),
      getAttempt: vi.fn(async () => ({
        state: "succeeded",
        epoch: prepare.epoch,
        observation: tracked,
      })),
    } as unknown as Store,
    providers: { run } as unknown as Providers,
    bundles,
    origins: [],
  });
  try {
    const quoted = await app.inject({
      method: "POST",
      url: "/v1/exit/quote",
      payload: example("quote-request"),
    });
    expect(quoted.statusCode).toBe(200);

    const prepared = await app.inject({
      method: "POST",
      url: "/v1/exit/prepare",
      payload: prepare,
    });
    expect(prepared.statusCode).toBe(200);
    expect(prepared.json().reviewId).toBe(example("submit-request").reviewId);

    const status = await app.inject({
      method: "GET",
      url: example("submit-response").statusUrl,
    });
    expect(status.statusCode).toBe(200);
    expect(status.json()).toEqual(tracked);
  } finally {
    await app.close();
  }
});
