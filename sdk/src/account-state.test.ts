import { afterEach, describe, expect, it, vi } from "vitest";
import { Horizon, Keypair, nativeToScVal } from "@stellar/stellar-sdk";
import { accountState, TESTNET_ISSUER } from "./live.js";
import { bundleSchema } from "./model.js";
import registry from "../deployments/index.json" with { type: "json" };

vi.mock("./rpc.js", async (original) => ({
  ...(await original<typeof import("./rpc.js")>()),
  latestLedger: async () => ({ sequence: 1, timestamp: "0" }),
  readContract: async () => nativeToScVal(0n, { type: "i128" }),
}));

const b = bundleSchema.parse(registry[0]);
const owner = Keypair.random().publicKey();
const native = { asset_type: "native", balance: "10.0000000" };
const read = () => accountState(b, {} as never, owner);
const loadAccount = () => vi.spyOn(Horizon.Server.prototype, "loadAccount");
const funded = (balances: unknown[]) =>
  loadAccount().mockResolvedValue({ sequence: "1", balances } as never);

describe("account state", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reports a missing account without any balance", async () => {
    loadAccount().mockRejectedValue({ response: { status: 404 } });
    const state = await read();
    expect(state).toEqual({ owner, funded: false, tokens: [], ledger: 1 });
  });

  it("marks a missing trustline as untrusted", async () => {
    funded([native]);
    for (const token of (await read()).tokens)
      expect(token).toMatchObject({ trusted: false, balanceRaw: "0" });
  });

  it("marks a true zero balance as trusted", async () => {
    funded([
      native,
      ...b.tokens.map((token) => ({
        asset_type: "credit_alphanum4",
        asset_code: token.symbol,
        asset_issuer: TESTNET_ISSUER,
        balance: "0.0000000",
      })),
    ]);
    for (const token of (await read()).tokens)
      expect(token).toMatchObject({ trusted: true, balanceRaw: "0" });
  });

  it("does not turn a Horizon failure into a zero balance", async () => {
    loadAccount().mockRejectedValue({ response: { status: 500 } });
    await expect(read()).rejects.toBeDefined();
  });
});
