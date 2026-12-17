import { afterEach, expect, it, vi } from "vitest";
import { rpc } from "@mierkhat/sdk";
import { Providers } from "./providers.js";
afterEach(() => vi.restoreAllMocks());

it("skips a failing endpoint until exactly the cooldown expiry", async () => {
  const getNetwork = vi
    .spyOn(rpc.Server.prototype, "getNetwork")
    .mockRejectedValue(new Error("synthetic outage"));
  const providers = new Providers(
    { testnet: ["https://only.example"] },
    { testnet: "expected" },
  );
  let clock = 1_000_000;
  providers.now = () => clock;
  const attempt = () =>
    expect(providers.run("testnet", async () => "unused")).rejects.toThrow(
      "ProvidersUnavailable",
    );

  for (let i = 0; i < 5; i++) await attempt();
  clock += 29_999;
  await attempt();
  expect(getNetwork).toHaveBeenCalledTimes(5);
  clock += 1;
  await attempt();
  expect(getNetwork).toHaveBeenCalledTimes(6);
});
