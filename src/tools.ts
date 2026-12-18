import { z } from "zod";
import type { FastifyInstance } from "fastify";
import {
  accountSchema,
  amountSchema,
  rawAmount,
  withdrawalReadiness,
  planWithdrawal,
  quoteMigration,
  assert,
  MierkhatError,
  type DeploymentBundle,
  type WithdrawalReadiness,
} from "@mierkhat/sdk";
import type { Providers } from "./providers.js";
import { WatchService } from "./watches.js";
const common = z
  .object({
    owner: accountSchema,
    epoch: z.string().min(1).max(80),
    movementBps: z.number().int().min(1).max(500).default(50),
  })
  .strict();
const capability = z.string().regex(/^[a-f0-9]{64}$/);
/** Marks a readiness result with the ledger the SDK evaluated, or null. */
export function withEvaluatedLedger(result: WithdrawalReadiness) {
  return {
    ...result,
    evaluatedLedger: result.observedLedger > 0 ? result.observedLedger : null,
  };
}
export type PlanUnavailableReason =
  "insufficient_shares" | "stale_input" | "route_unavailable";
const planReasons: Record<string, PlanUnavailableReason> = {
  NoShares: "insufficient_shares",
  TargetUnavailable: "insufficient_shares",
  StaleQuote: "stale_input",
  StaleSequence: "stale_input",
  QuoteAmount: "route_unavailable",
  QuoteRoute: "route_unavailable",
  Zero: "route_unavailable",
  ReadUnavailable: "route_unavailable",
};
export function planUnavailableReason(
  error: unknown,
): PlanUnavailableReason | undefined {
  if (error instanceof MierkhatError) return planReasons[error.code];
  if (error instanceof Error && error.message === "ProvidersUnavailable")
    return "route_unavailable";
  return undefined;
}
/** Supported migration routes from the registry. Builds no transaction. */
export function migrationRoutes(bundles: readonly DeploymentBundle[]) {
  const enabled = bundles.filter((b) => b.enabled);
  return enabled.flatMap((b) => {
    const migration = b.migration;
    if (!migration) return [];
    return [
      {
        environment: b.environment,
        source: {
          epoch: b.epoch,
          vaultName: b.vaultName,
          shareDecimals: b.shareDecimals,
        },
        destination: {
          epochs: enabled
            .filter(
              (d) =>
                !d.migration &&
                d.environment === b.environment &&
                d.profile.vault.address === migration.destination.address,
            )
            .map((d) => d.epoch),
          vaultName: migration.destinationName,
          shareDecimals: migration.destinationShareDecimals,
        },
      },
    ];
  });
}
export function exitToolPaths() {
  const post = (summary: string, schema: z.ZodType) => ({
    post: {
      summary,
      requestBody: {
        required: true,
        content: { "application/json": { schema: z.toJSONSchema(schema) } },
      },
      responses: {
        "200": {
          description:
            "Advisory simulation result only. It is not a transaction, receipt, authorization or guarantee that a later ledger will produce the same result.",
        },
        "422": {
          description:
            "Unsupported route, invalid positive amount or rejected preflight; no transaction was submitted.",
        },
        "503": { description: "Provider unavailable" },
      },
    },
  });
  const headers = [
    {
      name: "id",
      in: "path",
      required: true,
      schema: { type: "string", format: "uuid" },
    },
    {
      name: "X-Watch-Key",
      in: "header",
      required: true,
      schema: { type: "string", pattern: "^[a-f0-9]{64}$" },
      description: "Private browser capability; never put this in a URL",
    },
  ];
  return {
    "/v1/withdrawals/readiness": post(
      "Test a supported position's complete withdrawal",
      common,
    ),
    "/v1/withdrawals/plan": {
      ...post(
        "Find a tested share spend for a receiving target (read-only advisory; does not submit a transaction)",
        common.extend({ targetRaw: amountSchema }),
      ),
      post: {
        ...post(
          "Find a tested share spend for a receiving target (read-only advisory; does not submit a transaction)",
          common.extend({ targetRaw: amountSchema }),
        ).post,
        responses: {
          ...post(
            "Find a tested share spend for a receiving target (read-only advisory; does not submit a transaction)",
            common.extend({ targetRaw: amountSchema }),
          ).post.responses,
          "200": {
            description:
              "Available target plan. The quote, draft and unsigned review are advisory preflight artifacts, not a signed transaction, submitted transaction or receipt.",
            content: {
              "application/json": {
                examples: {
                  availableTarget: {
                    summary: "Target can be met by a tested share spend",
                    value: {
                      observedLedger: 123456,
                      observedAt: "2026-12-18T12:00:00.000Z",
                      targetRaw: "9000000",
                      testedCandidates: 2,
                      holdingsRaw: "20000000",
                      quote: { sharesRaw: "10000000", receiveRaw: "9500000", ledger: 123456 },
                      draft: { environment: "testnet", epoch: "example-epoch", intent: { shares: "10000000", min_receive: "9000000" } },
                      review: { preparedLedger: 123456, expectedReceiveRaw: "9500000", transactionXdr: "<unsigned-envelope>" }
                    }
                  }
                }
              }
            }
          },
          "422": {
            description: "The requested target is unreachable or the request is invalid; no transaction was submitted.",
            content: {
              "application/json": {
                examples: {
                  unreachableTarget: {
                    summary: "Available shares cannot meet the requested target",
                    value: {
                      code: "TargetUnavailable",
                      copyKey: "plan.unavailable",
                      retryable: false,
                      requestId: "req-example",
                      reason: "insufficient_shares"
                    }
                  }
                }
              }
            }
          },
          "503": {
            description: "Provider unavailable; no transaction was submitted.",
            content: {
              "application/json": {
                examples: {
                  providerUnavailable: {
                    summary: "Preflight could not be evaluated",
                    value: { code: "Unavailable", copyKey: "service.unavailable", retryable: true, requestId: "req-example", reason: "route_unavailable" }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/v1/migrations/quote": post(
      "Simulate a bounded partial cross-asset migration",
      common.extend({ sharesRaw: amountSchema }),
    ),
    "/v1/migrations/routes": {
      get: {
        summary: "Read-only list of supported migration routes",
        responses: {
          "200": {
            description:
              "Source and destination epochs with their share decimals; no transaction is prepared",
          },
        },
      },
    },
    "/v1/watches": {
      ...post(
        "Create a seven-day opt-in in-app watch",
        common.extend({
          kind: z.enum(["exit", "migration"]),
          sharesRaw: amountSchema,
          minimumRaw: amountSchema,
        }),
      ),
      parameters: headers.slice(1),
    },
    "/v1/watches/summary": {
      get: {
        summary: "Read-only aggregate watch status summary for operators",
        responses: {
          "200": {
            description:
              "Aggregate watch counts by status and last evaluation age without identifiers, amounts or capabilities",
          },
        },
      },
    },
    "/v1/watches/{id}": {
      get: {
        summary: "Read a watch and its notifications",
        parameters: headers,
        responses: {
          "200": {
            description: "Private watch state. A null observation means the watch has not yet been evaluated; it is not evidence that the condition is met.",
            content: {
              "application/json": {
                examples: {
                  unevaluated: {
                    summary: "Watch created but not yet evaluated",
                    value: {
                      watch: {
                        id: "00000000-0000-4000-8000-000000000001",
                        owner: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
                        epoch: "example-epoch",
                        kind: "exit",
                        shares_raw: "10000000",
                        minimum_raw: "9000000",
                        movement_bps: 50,
                        observation: null
                      },
                      notifications: [],
                      nextPollMs: 5000
                    }
                  },
                  evaluatedMet: {
                    summary: "A point-in-time condition observation",
                    value: {
                      watch: {
                        id: "00000000-0000-4000-8000-000000000001",
                        observation: {
                          state: "met",
                          checkedAt: "2026-12-18T12:00:00.000Z",
                          reason: "FullFlowTested",
                          ledger: 123456,
                          estimatedRaw: "9500000",
                          minimumRaw: "9000000"
                        }
                      },
                      notifications: [],
                      nextPollMs: 60000
                    }
                  }
                }
              }
            }
          },
          "404": { description: "Missing, expired or incorrect capability" },
        },
      },
    },
    "/v1/watches/{id}/remove": {
      post: {
        summary: "Delete watch and notifications",
        parameters: headers,
        responses: {
          "200": { description: "Removed" },
          "404": { description: "Missing or incorrect capability" },
        },
      },
    },
    "/v1/watches/{id}/rearm": {
      post: {
        summary: "Explicitly rearm a condition notification",
        parameters: headers,
        responses: {
          "200": { description: "Rearmed" },
          "409": { description: "Missing or currently leased" },
        },
      },
    },
    "/v1/watches/{id}/seen": {
      ...post(
        "Mark a watch notification read",
        z.object({ notification: z.uuid() }).strict(),
      ),
      parameters: headers,
    },
  };
}
export async function registerExitTools(
  app: FastifyInstance,
  providers: Providers,
  bundles: DeploymentBundle[],
  watches: WatchService,
) {
  function bundle(epoch: string) {
    const b = bundles.find((b) => b.epoch === epoch);
    assert(b, "UnsupportedDeployment", "route.unsupported");
    return b;
  }
  app.post(
    "/v1/withdrawals/readiness",
    { config: { rateLimit: { max: 12, timeWindow: "1 minute" } } },
    async (req) => {
      const d = common.parse(req.body),
        b = bundle(d.epoch);
      const result = await providers.run(b.environment, (s) =>
        withdrawalReadiness(b, s, d.owner, d.movementBps),
      );
      return withEvaluatedLedger(result);
    },
  );
  app.post(
    "/v1/withdrawals/plan",
    { config: { rateLimit: { max: 12, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const d = common.extend({ targetRaw: amountSchema }).parse(req.body),
        b = bundle(d.epoch);
      rawAmount(d.targetRaw);
      try {
        return await providers.run(b.environment, (s) =>
          planWithdrawal(b, s, d.owner, d.targetRaw, d.movementBps),
        );
      } catch (error) {
        const reason = planUnavailableReason(error);
        if (!reason) throw error;
        // Same status and code as the app error handler, plus the reason.
        const known = error instanceof MierkhatError ? error : undefined;
        const retryable = known ? known.retryable : true;
        return reply.code(retryable ? 503 : 422).send({
          code: known?.code ?? "Unavailable",
          copyKey: known?.copyKey ?? "service.unavailable",
          retryable,
          requestId: req.id,
          reason,
        });
      }
    },
  );
  app.get("/v1/migrations/routes", async () => ({
    routes: migrationRoutes(bundles),
  }));
  app.post(
    "/v1/migrations/quote",
    { config: { rateLimit: { max: 12, timeWindow: "1 minute" } } },
    async (req) => {
      const d = common.extend({ sharesRaw: amountSchema }).parse(req.body),
        b = bundle(d.epoch);
      rawAmount(d.sharesRaw);
      return providers.run(b.environment, (s) =>
        quoteMigration(b, s, d.owner, d.sharesRaw, d.movementBps),
      );
    },
  );
  app.post(
    "/v1/watches",
    { config: { rateLimit: { max: 10, timeWindow: "1 hour" } } },
    async (req) => {
      const d = common
        .extend({
          kind: z.enum(["exit", "migration"]),
          sharesRaw: amountSchema,
          minimumRaw: amountSchema,
        })
        .parse(req.body);
      rawAmount(d.sharesRaw);
      rawAmount(d.minimumRaw);
      return watches.create(d, capability.parse(req.headers["x-watch-key"]));
    },
  );
  const id = (req: { params: unknown }) =>
    z.object({ id: z.uuid() }).parse(req.params).id;
  const key = (req: { headers: Record<string, unknown> }) =>
    capability.parse(req.headers["x-watch-key"]);
  app.get("/v1/watches/summary", async () => watches.summary());
  app.get("/v1/watches/:id", async (req, reply) => {
    const result = await watches.read(id(req), key(req));
    return (
      result ??
      reply.code(404).send({ code: "NotFound", copyKey: "watch.not_found" })
    );
  });
  app.post("/v1/watches/:id/remove", async (req, reply) =>
    (await watches.remove(id(req), key(req)))
      ? { removed: true }
      : reply.code(404).send({ code: "NotFound" }),
  );
  app.post("/v1/watches/:id/rearm", async (req, reply) =>
    (await watches.rearm(id(req), key(req)))
      ? { rearmed: true }
      : reply.code(409).send({ code: "WatchBusy", copyKey: "watch.busy" }),
  );
  app.post("/v1/watches/:id/seen", async (req, reply) => {
    const body = z.object({ notification: z.uuid() }).strict().parse(req.body);
    return (await watches.seen(id(req), key(req), body.notification))
      ? { seen: true }
      : reply.code(404).send({ code: "NotFound" });
  });
}
