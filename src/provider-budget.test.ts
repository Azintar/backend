import { afterEach, expect, it, vi } from "vitest";
import { rpc } from "@mierkhat/sdk";
import { Providers } from "./providers.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const endpoints = { testnet: ["https://first.example", "https://second.example"] };
const networks = { testnet: "expected" };
const healthy = { passphrase: "expected", protocolVersion: "29" };

function freshLedger() {
  vi.spyOn(rpc.Server.prototype, "getLatestLedger").mockImplementation(
    async () =>
      ({
        sequence: 100,
        closeTime: String(Math.floor(Date.now() / 1000)),
      }) as Awaited<ReturnType<rpc.Server["getLatestLedger"]>>,
  );
}

it("does not start a fallback once an earlier provider has used up the budget", async () => {
  vi.useFakeTimers();
  freshLedger();
  const network = vi
    .spyOn(rpc.Server.prototype, "getNetwork")
    .mockImplementationOnce(async () => {
      vi.setSystemTime(Date.now() + 4_500);
      throw new Error("slow");
    })
    .mockResolvedValue(healthy);
  const work = vi.fn(async () => "late");
  await expect(
    new Providers(endpoints, networks).run("testnet", work, Date.now() + 5_000),
  ).rejects.toThrow("ProvidersUnavailable");
  expect(network).toHaveBeenCalledTimes(1);
  expect(work).not.toHaveBeenCalled();
});

it("gives the fallback only what is left of the original budget", async () => {
  vi.useFakeTimers();
  freshLedger();
  vi.spyOn(rpc.Server.prototype, "getNetwork")
    .mockImplementationOnce(async () => {
      vi.setSystemTime(Date.now() + 3_000);
      throw new Error("slow");
    })
    .mockImplementation(() => new Promise<never>(() => {}));
  const outcome = expect(
    new Providers(endpoints, networks).run("testnet", async () => 1, Date.now() + 5_000),
  ).rejects.toThrow("ProvidersUnavailable");
  await vi.advanceTimersByTimeAsync(2_000);
  await outcome;
});
