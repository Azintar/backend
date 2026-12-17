import { expect, it } from "vitest";
import { parseStartupConfig } from "./config.js";
import { startupSummary } from "./startup-summary.js";

it("reports modes and enabled epochs without credential values", () => {
  const config = parseStartupConfig({
    DATABASE_URL: "postgresql://user:db-secret@localhost:5432/db",
    PAYLOAD_KEY: "a".repeat(64),
    CRON_SECRET: "cron-secret",
  });
  const summary = startupSummary(config, [
    { environment: "testnet", epoch: "one", enabled: true },
    { environment: "local", epoch: "two", enabled: false },
  ]);

  expect(summary).toEqual({
    event: "service.startup",
    api: "listener",
    worker: "interval",
    scheduler: "interval",
    cronEndpoint: "enabled",
    deployments: [{ environment: "testnet", epoch: "one" }],
  });
  expect(JSON.stringify(summary)).not.toMatch(/secret|aaaa/);
});
