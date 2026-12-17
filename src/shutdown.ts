// The order matters: scheduled work still needs the app and the pool, so both
// stay open until the worker has drained.
export function createShutdown(steps: {
  stop: () => void;
  settle: () => Promise<void>;
  closeApp: () => Promise<unknown>;
  closePool: () => Promise<void>;
}) {
  let pending: Promise<void> | undefined;
  return function shutdown(): Promise<void> {
    if (pending) return pending;
    steps.stop();
    pending = (async () => {
      await steps.settle();
      await steps.closeApp();
      await steps.closePool();
    })();
    return pending;
  };
}
