import { EventEmitter } from "node:events";
import type { Pool } from "pg";
import { afterEach, expect, it, vi } from "vitest";
import { closePool, trackPool } from "./close-pool.js";
import { createJobRunner } from "./jobs.js";
import { createShutdown } from "./shutdown.js";

afterEach(() => vi.useRealTimers());

function fixture(task: () => Promise<unknown>) {
  const events: string[] = [];
  let stopping = false;
  const jobs = createJobRunner([task], () => !stopping);
  const pool = trackPool(
    Object.assign(new EventEmitter(), {
      end: async () => {
        events.push("pool end");
      },
    }) as unknown as Pool,
  );
  const shutdown = createShutdown({
    stop: () => {
      stopping = true;
      jobs.stop();
    },
    settle: jobs.settle,
    closeApp: async () => {
      events.push("app closed");
    },
    closePool: () => closePool(pool),
  });
  return { events, jobs, shutdown };
}

it("closes the pool only after in-flight database work has finished", async () => {
  let release!: () => void;
  const query = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { events, jobs, shutdown } = fixture(async () => {
    await query;
    events.push("worker done");
  });
  void jobs.runOnce();
  const done = shutdown();
  expect(shutdown()).toBe(done);
  await new Promise((resolve) => setImmediate(resolve));
  expect(events).toEqual([]);
  release();
  await done;
  expect(events).toEqual(["worker done", "app closed", "pool end"]);
});

it("wakes a sleeping scheduled window on shutdown and starts no new round", async () => {
  vi.useFakeTimers();
  const task = vi.fn(async () => {});
  const { events, jobs, shutdown } = fixture(task);
  void jobs.runWindow();
  await vi.advanceTimersByTimeAsync(0);
  const done = shutdown();
  // No timer advance: the stop signal ends the between-rounds pause, so
  // shutdown does not wait out the remaining 15 seconds.
  await done;
  expect(task).toHaveBeenCalledTimes(1);
  expect(events).toEqual(["app closed", "pool end"]);
  await vi.advanceTimersByTimeAsync(60000);
  expect(task).toHaveBeenCalledTimes(1);
});
