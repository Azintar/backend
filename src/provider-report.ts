import { MierkhatError } from "@mierkhat/sdk";

/** `rejected` means the provider answered and the action itself was refused. */
export type ProviderOutcome = "ok" | "rejected" | "timeout" | "failed";

export interface ProviderEvent {
  /** Position in the configured list, such as `testnet-1`. Never the URL. */
  alias: string;
  outcome: ProviderOutcome;
  latencyMs: number;
}

export function outcomeOf(error: unknown): ProviderOutcome {
  if (error instanceof MierkhatError && !error.retryable) return "rejected";
  return error instanceof Error && /timeout|timed out|ECONNABORTED/i.test(error.message)
    ? "timeout"
    : "failed";
}

// Error text is left out on purpose: it can carry the endpoint and its key.
export function logProviderEvent({ alias, outcome, latencyMs }: ProviderEvent): void {
  console.log(`provider ${alias} ${outcome} ${latencyMs}ms`);
}
