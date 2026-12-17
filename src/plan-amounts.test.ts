import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { bundleSchema, I128_MAX } from "@mierkhat/sdk";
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

async function plan(targetRaw: string) {
  const { app, work } = testApp(async () => ({ targetRaw }));
  const server = await app;
  const response = await server.inject({
    method: "POST",
    url: "/v1/withdrawals/plan",
    payload: { owner, epoch, targetRaw },
  });
  await server.close();
  return { response, work };
}

describe("target amount boundaries", () => {
  it.each([
    ["one raw unit", "1"],
    ["the largest supported value", I128_MAX.toString()],
  ])("quotes %s without changing it", async (_, targetRaw) => {
    const { response, work } = await plan(targetRaw);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ targetRaw });
    expect(work).toHaveBeenCalledOnce();
  });

  it.each([
    ["a fraction of a raw unit", "1.5", 400],
    ["more than 39 digits", "1".repeat(40), 400],
    ["zero", "0", 422],
    ["one above the largest value", (I128_MAX + 1n).toString(), 422],
  ])("rejects %s before any quote", async (_, targetRaw, status) => {
    const { response, work } = await plan(targetRaw);
    expect(response.statusCode).toBe(status);
    expect(work).not.toHaveBeenCalled();
  });
});
