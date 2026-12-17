import { afterEach, it, expect, vi } from "vitest";
import { rpc, MierkhatError } from "@mierkhat/sdk";
import { Providers } from "./providers.js";
afterEach(() => vi.restoreAllMocks());

it("fails over retryable SDK read errors but preserves deterministic policy rejection", async () => {
  vi.spyOn(rpc.Server.prototype, "getNetwork").mockResolvedValue({
    passphrase: "expected", protocolVersion: "29",
  });
  vi.spyOn(rpc.Server.prototype, "getLatestLedger").mockResolvedValue({
    sequence: 100, closeTime: String(Math.floor(Date.now() / 1000)),
  } as Awaited<ReturnType<rpc.Server["getLatestLedger"]>>);
  const providers = new Providers(
    { testnet: ["https://first.example", "https://second.example"] },
    { testnet: "expected" },
  );
  const work = vi.fn()
    .mockRejectedValueOnce(new MierkhatError("ReadUnavailable", "service.unavailable", true))
    .mockResolvedValue("fresh read");
  expect(await providers.run("testnet", work)).toBe("fresh read");
  expect(work).toHaveBeenCalledTimes(2);
  const reject = vi.fn().mockRejectedValue(new MierkhatError("CodeChanged", "route.changed"));
  await expect(providers.run("testnet", reject)).rejects.toThrow("CodeChanged");
  expect(reject).toHaveBeenCalledTimes(1);
});
it("rejects environments without configured providers without invoking caller work", async () => {
  let invoked = false;
  await expect(
    new Providers({}, {}).run("unconfigured", async () => {
      invoked = true;
    }),
  ).rejects.toThrow("ProvidersUnavailable");
  expect(invoked).toBe(false);
});
it("rejects a wrong network fallback and only calls work on a fresh matching network", async () => {
  const getNetwork = vi
    .spyOn(rpc.Server.prototype, "getNetwork")
    .mockResolvedValueOnce({ passphrase: "wrong", protocolVersion: "29" })
    .mockResolvedValue({ passphrase: "expected", protocolVersion: "29" });
  vi.spyOn(rpc.Server.prototype, "getLatestLedger").mockResolvedValue({
    sequence: 100,
    closeTime: String(Math.floor(Date.now() / 1000)),
  } as Awaited<ReturnType<rpc.Server["getLatestLedger"]>>);
  const providers = new Providers(
    { testnet: ["https://first.example", "https://second.example"] },
    { testnet: "expected" },
  );
  let calls = 0;
  expect(
    await providers.run("testnet", async () => {
      calls++;
      return "fresh";
    }),
  ).toBe("fresh");
  expect(calls).toBe(1);
  expect(getNetwork).toHaveBeenCalledTimes(2);
});
it("does not let a stale ledger reach construction", async () => {
  vi.spyOn(rpc.Server.prototype, "getNetwork").mockResolvedValue({
    passphrase: "expected",
    protocolVersion: "29",
  });
  vi.spyOn(rpc.Server.prototype, "getLatestLedger").mockResolvedValue({
    sequence: 100,
    closeTime: "1",
  } as Awaited<ReturnType<rpc.Server["getLatestLedger"]>>);
  let calls = 0;
  await expect(
    new Providers(
      { testnet: ["https://first.example"] },
      { testnet: "expected" },
    ).run("testnet", async () => {
      calls++;
    }),
  ).rejects.toThrow("ProvidersUnavailable");
  expect(calls).toBe(0);
});

it("a rejected action on the half-open probe does not strand a healthy provider", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(1000000);
  const network = vi
    .spyOn(rpc.Server.prototype, "getNetwork")
    .mockRejectedValue(new Error("offline"));
  const providers = new Providers(
    { testnet: ["https://first.example"] },
    { testnet: "expected" },
  );
  for (let n = 0; n < 5; n++)
    await expect(providers.run("testnet", async () => 1)).rejects.toThrow(
      "ProvidersUnavailable",
    );
  now.mockReturnValue(1031000);
  network.mockResolvedValue({ passphrase: "expected", protocolVersion: "29" });
  vi.spyOn(rpc.Server.prototype, "getLatestLedger").mockResolvedValue({
    sequence: 100,
    closeTime: "1031",
  } as Awaited<ReturnType<rpc.Server["getLatestLedger"]>>);
  await expect(
    providers.run("testnet", async () => {
      throw new MierkhatError("SimulationRejected", "route.unsupported");
    }),
  ).rejects.toThrow("SimulationRejected");
  expect(await providers.run("testnet", async () => "recovered")).toBe(
    "recovered",
  );
});

function deferredNetwork() {
  let answer!: () => void;
  const response = new Promise<Awaited<ReturnType<rpc.Server["getNetwork"]>>>(
    (resolve) => {
      answer = () => resolve({ passphrase: "expected", protocolVersion: "29" });
    },
  );
  return { response, answer };
}

it("sends one recovery probe per endpoint, even when an older request fails late", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(1000000);
  const network = vi
    .spyOn(rpc.Server.prototype, "getNetwork")
    .mockResolvedValue({ passphrase: "expected", protocolVersion: "29" });
  vi.spyOn(rpc.Server.prototype, "getLatestLedger").mockResolvedValue({
    sequence: 100,
    closeTime: "1031",
  } as Awaited<ReturnType<rpc.Server["getLatestLedger"]>>);
  const providers = new Providers(
    { testnet: ["https://first.example"] },
    { testnet: "expected" },
  );
  let failSlow: (() => void) | undefined;
  const slow = providers.run(
    "testnet",
    () =>
      new Promise((_, reject) => {
        failSlow = () => reject(new Error("timeout"));
      }),
  );
  const slowOutcome = expect(slow).rejects.toThrow("ProvidersUnavailable");
  await vi.waitFor(() => expect(failSlow).toBeDefined());

  network.mockRejectedValue(new Error("offline"));
  for (let n = 0; n < 5; n++)
    await expect(providers.run("testnet", async () => 1)).rejects.toThrow(
      "ProvidersUnavailable",
    );

  now.mockReturnValue(1031000);
  const held = deferredNetwork();
  network.mockClear();
  network.mockReturnValueOnce(held.response);
  const probe = providers.run("testnet", async () => "probe");
  failSlow!();
  await slowOutcome;
  now.mockReturnValue(1062000);
  await expect(providers.run("testnet", async () => "second")).rejects.toThrow(
    "ProvidersUnavailable",
  );
  expect(network).toHaveBeenCalledTimes(1);

  held.answer();
  expect(await probe).toBe("probe");
  network.mockResolvedValue({ passphrase: "expected", protocolVersion: "29" });
  expect(await providers.run("testnet", async () => "later")).toBe("later");
});

function healthyRpc() {
  vi.spyOn(rpc.Server.prototype, "getNetwork").mockResolvedValue({
    passphrase: "expected",
    protocolVersion: "29",
  });
  vi.spyOn(rpc.Server.prototype, "getLatestLedger").mockResolvedValue({
    sequence: 100,
    closeTime: String(Math.floor(Date.now() / 1000)),
  } as Awaited<ReturnType<rpc.Server["getLatestLedger"]>>);
  return new Providers(
    { testnet: ["https://first.example", "https://second.example"] },
    { testnet: "expected" },
  );
}

it("reports exhausted RPC providers as the rpc family", async () => {
  const providers = healthyRpc();
  await expect(
    providers.run("testnet", async () => {
      throw new MierkhatError("ReadUnavailable", "service.unavailable", true);
    }),
  ).rejects.toMatchObject({ family: "rpc", message: "ProvidersUnavailable" });
});

it("reports a Horizon outage as its own family without blaming RPC", async () => {
  const providers = healthyRpc();
  const work = vi
    .fn()
    .mockRejectedValue(
      new MierkhatError("HorizonUnavailable", "service.unavailable", true),
    );
  for (let n = 0; n < 6; n++)
    await expect(providers.run("testnet", work)).rejects.toMatchObject({
      family: "horizon",
      message: "ProvidersUnavailable",
    });
  expect(work).toHaveBeenCalledTimes(6);
  expect(await providers.run("testnet", async () => "rpc ok")).toBe("rpc ok");
});
