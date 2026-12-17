import { expect, it, vi } from "vitest";
import type { DeploymentBundle } from "@mierkhat/sdk";
import type { Providers } from "./providers.js";
import type { AttemptRow } from "./store.js";
import { observeOne } from "./worker.js";

const hash = "a".repeat(64);
const bundle = { environment: "testnet", epoch: "e1" } as DeploymentBundle;

function setup(row: Partial<AttemptRow> | undefined) {
  const store = {
    getAttempt: vi.fn().mockResolvedValue(row),
    claim: vi.fn(),
    record: vi.fn(),
    update: vi.fn(),
  };
  const run = vi.fn().mockRejectedValue(new Error("ProvidersUnavailable"));
  const observe = () =>
    observeOne(store, { run } as unknown as Providers, [bundle], "testnet", hash);
  return { store, run, observe };
}

it.each(["pending", "succeeded"])(
  "reports an unavailable provider and leaves the %s row alone",
  async (state) => {
    const { store, observe } = setup({ epoch: "e1", state });
    expect(await observe()).toMatchObject({
      tracked: true,
      storedState: state,
      observed: { state: "unknown" },
    });
    expect(store.claim).not.toHaveBeenCalled();
    expect(store.record).not.toHaveBeenCalled();
    expect(store.update).not.toHaveBeenCalled();
  },
);

it("does not query a provider for an untracked hash", async () => {
  const { run, observe } = setup(undefined);
  expect(await observe()).toMatchObject({ tracked: false, storedState: null });
  expect(run).not.toHaveBeenCalled();
});
