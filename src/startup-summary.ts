import type { DeploymentBundle } from "@mierkhat/sdk";
import type { StartupConfig } from "./config.js";

/** Modes and epochs only: no URL, key or secret is copied into the event. */
export function startupSummary(
  config: StartupConfig,
  bundles: Pick<DeploymentBundle, "environment" | "epoch" | "enabled">[],
) {
  return {
    event: "service.startup",
    api: config.hosted ? "serverless" : "listener",
    worker: !config.workersEnabled
      ? "paused"
      : config.hosted
        ? "on-request"
        : "interval",
    scheduler: config.hosted ? "external-cron" : "interval",
    cronEndpoint: config.cronSecret ? "enabled" : "disabled",
    deployments: bundles
      .filter((b) => b.enabled)
      .map(({ environment, epoch }) => ({ environment, epoch })),
  };
}
