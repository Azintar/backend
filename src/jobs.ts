import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";

/** Each cycle still uses the database leases in the individual services. */
export function createJobRunner(
  tasks: (() => Promise<unknown>)[],
  enabled = () => true,
) {
  let active: Promise<void> | undefined;
  let window: Promise<void> | undefined;
  let stopped = false;
  let wake: (() => void) | undefined;
  const canStart = () => !stopped && enabled();
  function runOnce(): Promise<void> {
    if (active) return active;
    if (!canStart()) return Promise.resolve();
    active = (async () => {
      const results = await Promise.allSettled(tasks.map((task) => task()));
      const failed = results.find((result) => result.status === "rejected");
      if (failed?.status === "rejected") throw failed.reason;
    })().finally(() => {
      active = undefined;
    });
    return active;
  }
  function pauseBetweenRounds(): Promise<void> {
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        wake = undefined;
        resolve();
      }, 15000);
      wake = () => {
        clearTimeout(timer);
        wake = undefined;
        resolve();
      };
    });
  }
  function runWindow(): Promise<void> {
    if (window) return window;
    window = (async () => {
      for (let round = 0; round < 4 && canStart(); round++) {
        if (round) {
          await pauseBetweenRounds();
          if (!canStart()) break;
        }
        await runOnce();
      }
    })().finally(() => {
      window = undefined;
    });
    return window;
  }
  // Shutdown signal: no new round starts after this, a round that already
  // started still runs to the end, and a window sleeping between rounds
  // wakes at once instead of holding shutdown for the rest of the pause.
  function stop(): void {
    if (stopped) return;
    stopped = true;
    wake?.();
  }
  return {
    runOnce,
    runWindow,
    stop,
    settle: async () => {
      await Promise.allSettled([active, window]);
    },
  };
}

export function registerScheduledJobs(
  app: FastifyInstance,
  secret: string | undefined,
  run: () => Promise<void>,
) {
  app.route({
    method: ["GET", "POST"],
    url: "/v1/internal/run",
    config: { rateLimit: false },
    handler: async (request, reply) => {
      const digest = (value: string) =>
        createHash("sha256").update(value).digest();
      if (
        !secret ||
        !timingSafeEqual(
          digest(request.headers.authorization ?? ""),
          digest("Bearer " + secret),
        )
      )
        return reply.code(401).send({ code: "Unauthorized" });
      await run();
      return { completed: true };
    },
  });
}
