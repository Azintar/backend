import { afterEach, expect, it, vi } from "vitest";
import { rpc } from "@mierkhat/sdk";
import { logProviderEvent, type ProviderEvent } from "./provider-report.js";
import { Providers } from "./providers.js";

afterEach(() => vi.restoreAllMocks());

it("reports each attempt by alias and never logs an endpoint or key", async () => {
  vi.spyOn(rpc.Server.prototype, "getNetwork")
    .mockRejectedValueOnce(new Error("timeout of 10000ms at https://first.example/?key=secret"))
    .mockResolvedValue({ passphrase: "expected", protocolVersion: "29" });
  vi.spyOn(rpc.Server.prototype, "getLatestLedger").mockResolvedValue({
    sequence: 100,
    closeTime: String(Math.floor(Date.now() / 1000)),
  } as Awaited<ReturnType<rpc.Server["getLatestLedger"]>>);
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const events: ProviderEvent[] = [];
  const providers = new Providers(
    { testnet: ["https://first.example/?key=secret", "https://second.example"] },
    { testnet: "expected" },
    (event) => {
      events.push(event);
      logProviderEvent(event);
    },
  );
  await providers.run("testnet", async () => "ok");
  expect(events.map(({ alias, outcome }) => [alias, outcome])).toEqual([
    ["testnet-1", "timeout"],
    ["testnet-2", "ok"],
  ]);
  const output = log.mock.calls.flat().join("\n");
  expect(output).not.toMatch(/https|example|secret/);
});
