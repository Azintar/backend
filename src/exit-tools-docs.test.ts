import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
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

const docs = readFileSync(
  new URL("../docs/EXIT_TOOLS.md", import.meta.url),
  "utf8",
);

/** The JSON payload of the documented curl call for one route. */
function documentedPayload(path: string) {
  const at = docs.indexOf(`"<BASE_URL>${path}"`);
  expect(at, `docs/EXIT_TOOLS.md has no curl example for ${path}`).toBeGreaterThan(-1);
  const match = /-d '(\{[^']*\})'/.exec(docs.slice(at));
  expect(match, `curl example for ${path} has no JSON payload`).not.toBeNull();
  return JSON.parse(match![1]!) as Record<string, unknown>;
}

it("sends the documented target-planning and watch examples through their routes", async () => {
  const planPayload = documentedPayload("/v1/withdrawals/plan");
  const watchPayload = documentedPayload("/v1/watches");
  expect(planPayload.targetRaw).toBe("9000000");
  expect(watchPayload).toMatchObject({
    kind: "exit",
    sharesRaw: "10000000",
    minimumRaw: "9000000",
  });

  const run = vi.fn(async () => ({
    quote: {},
    draft: {},
    review: { reviewId: null, transactionXdr: "unsigned-xdr" },
    observedLedger: 1,
    observedAt: "1893455880",
    targetRaw: planPayload.targetRaw,
    testedCandidates: 1,
    holdingsRaw: "20000000",
  }));
  const client = {
    query: vi.fn(async (sql: string) =>
      sql.includes("INSERT INTO withdrawal_watches")
        ? { rows: [{ expires_at: "2030-01-08T00:00:00.000Z" }], rowCount: 1 }
        : { rows: [], rowCount: 0 },
    ),
    release: vi.fn(),
  };
  const app = await createApp({
    store: {
      pool: { connect: vi.fn(async () => client) },
    } as unknown as Store,
    providers: { run } as unknown as Providers,
    bundles,
    origins: [],
  });
  try {
    const plan = await app.inject({
      method: "POST",
      url: "/v1/withdrawals/plan",
      payload: planPayload,
    });
    expect(plan.statusCode).toBe(200);
    // The plan preflight carries an unsigned envelope, but no saved review.
    expect(plan.json().review).toEqual({
      reviewId: null,
      transactionXdr: "unsigned-xdr",
    });

    const watch = await app.inject({
      method: "POST",
      url: "/v1/watches",
      headers: { "x-watch-key": "a".repeat(64) },
      payload: watchPayload,
    });
    expect(watch.statusCode).toBe(200);
    // A watch response holds no draft, review or XDR for a wallet to sign.
    expect(Object.keys(watch.json()).sort()).toEqual(["expiresAt", "id"]);
    expect(watch.body).not.toContain("transactionXdr");
  } finally {
    await app.close();
  }
});

it("states which response the wallet signs in the documented flow", () => {
  expect(docs).toContain("`review.reviewId: null`");
  expect(docs).toContain("saved review from `POST /v1/exit/prepare`");
  expect(docs).toContain("No response contains anything to sign");
  expect(docs).toContain("not been reproduced against live testnet");
});
