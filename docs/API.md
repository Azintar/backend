# HTTP API and SDK

The service uses strict JSON/Zod validation under `/v1`. `/v1/openapi.json` is generated from actual validators. A committed [snapshot](openapi.json) is included; the running service remains authoritative. `pnpm test` fails with a line diff when a validator changes without a snapshot update. Regenerate it with `UPDATE_OPENAPI=1 pnpm exec vitest run src/openapi-snapshot.test.ts`.

Before and after: the previous snapshot was missing `/v1/watches/summary`, which the app already served. That entry was added by hand from `src/tools.ts`, and the check has not been run yet, so regenerate if it reports other differences.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/v1/openapi.json` | Live OpenAPI 3.1.0 schema generated from validators |
| GET | `/v1/health` | Database readiness |
| GET | `/v1/live` | Process liveness; never touches the database or a provider |
| GET | `/v1/network` | Current testnet network state |
| GET | `/v1/accounts/{owner}` | Account, share and token balances for an optional `epoch` query |
| GET | `/v1/accounts/{owner}/positions` | Actual positive share balances grouped once per supported vault |
| GET | `/v1/environments` | Enabled deployment bundles, with `X-Config-Revision` |
| GET | `/v1/profiles/{profileHash}` | Pinned profile |
| POST | `/v1/testnet/fund` | Real Friendbot native funding |
| POST | `/v1/testnet/faucet` | Real configured issuer payments |
| POST | `/v1/setup/prepare` | Typed trustline, deposit or restoration preparation |
| POST | `/v1/setup/submit` | Verify and durably accept signed setup bytes |
| GET | `/v1/setup/transactions/{hash}` | Setup observation |
| POST | `/v1/exit/quote` | Share withdrawal and conversion quote |
| POST | `/v1/exit/prepare` | Guard intent and unsigned review |
| POST | `/v1/exit/submit` | Verify and durably accept signed guard bytes |
| GET | `/v1/reviews/{reviewId}` | Stored review |
| GET | `/v1/transactions/{hash}` | Guard transaction observation |
| POST | `/v1/withdrawals/readiness` | Complete withdrawal preflight readiness ([fields](#withdrawal-planning-migration-quote-and-watch-fields)) |
| POST | `/v1/withdrawals/plan` | Tested share spend for a receiving target ([fields](#withdrawal-planning-migration-quote-and-watch-fields)) |
| POST | `/v1/migrations/quote` | Bounded partial cross-asset migration simulation ([fields](#withdrawal-planning-migration-quote-and-watch-fields)) |
| POST | `/v1/watches` | Create a 7-day opt-in condition watch ([fields](#withdrawal-planning-migration-quote-and-watch-fields)) |
| GET | `/v1/watches/{id}` | Read a watch and its notifications ([fields](#withdrawal-planning-migration-quote-and-watch-fields)) |
| POST | `/v1/watches/{id}/remove` | Delete a watch and cascading notifications ([fields](#withdrawal-planning-migration-quote-and-watch-fields)) |
| POST | `/v1/watches/{id}/rearm` | Explicitly rearm a condition notification ([fields](#withdrawal-planning-migration-quote-and-watch-fields)) |
| POST | `/v1/watches/{id}/seen` | Mark a watch notification as read ([fields](#withdrawal-planning-migration-quote-and-watch-fields)) |

## Response headers

Every response carries `X-Request-Id`, the same value as `requestId` in an error body, so support can correlate a successful call too. A cached public response repeats the ID of the request that filled the cache.

`Retry-After` (seconds) is sent when a retry window can be estimated: `30` on a `503` caused by unavailable Stellar providers, matching their cooldown, and the remaining rate-limit window on a `429`. Validation and other permanent failures do not carry it.

## Caching

`GET /v1/environments` and a found `GET /v1/profiles/{profileHash}` describe public deployments and are sent with `Cache-Control: public, max-age=60`. Every other response, including errors, accounts, reviews and transaction recovery, is `no-store`.

## Verifying setup, exit and migration hashes

Use the tracking endpoint that matches the submitted action:

| Action | Submit path | Tracking path | Expected public evidence |
| --- | --- | --- | --- |
| Setup (`trustlines`, `deposit`, `restore`) | `POST /v1/setup/submit` | `GET /v1/setup/transactions/{hash}` | `Observation` (`state`, `txHash`, `rawStatus`, `ledger`) from `SetupService.status`; encrypted `signed_xdr` is never returned. |
| Guarded exit (`execute_exit`) | `POST /v1/exit/submit` | `GET /v1/transactions/{hash}?environment={environment}` | `Observation` with `state`, `rawStatus` (such as `SUCCESS_AWAITING_RECEIPT` before RPC metadata arrives) and decoded exit `receipt` (`shares`, output amounts, `profileHash`) when available. |
| Migration (`execute_migration`) | `POST /v1/exit/submit` | `GET /v1/transactions/{hash}?environment={environment}` | `Observation` with `state`, `rawStatus` and decoded `receipt.migration` (destination shares, deposits, conversions and refunds) bound to `execute_migration`. |

`GET /v1/transactions/{hash}` requires an `environment` query parameter (`testnet` or `local`, see `src/app.ts`). If `environment=testnet` is queried for a hash recorded in `setup_jobs`, `GET /v1/transactions/{hash}?environment=testnet` delegates to `SetupService.status`. `GET /v1/setup/transactions/{hash}` takes no `environment` query and observes testnet setup transactions directly.

Consult the schema for required query/body fields. Exit submissions bind environment, deployment epoch, signed XDR, claimed hash and optional review ID. Idempotency uses `Idempotency-Key`. Conflicting or unsupported envelopes are rejected, never silently rewritten.

## Withdrawal planning, migration quote and watch fields

All eight tool routes are registered in [src/tools.ts](../src/tools.ts), backed by [sdk/src/planning.ts](../sdk/src/planning.ts) and [src/watches.ts](../src/watches.ts) (see also [exit tools](EXIT_TOOLS.md)).

- **`POST /v1/withdrawals/readiness`**
  - Request ([`common`](../src/tools.ts#L15-L21)): `owner`, `epoch`, optional `movementBps` (integer `1..500`, default `50`).
  - Response ([`WithdrawalReadiness`](../sdk/src/planning.ts#L59-L74)): `owner`, `epoch`, `status` (`"full" | "partial" | "blocked" | "setup" | "empty" | "unknown"`), `observedLedger`, `observedAt`, `checkedAt`, `reason`, `testedCandidates`, and optional `holdingsRaw`, `testedSharesRaw`, `estimatedReceiveRaw`, `minimumReceiveRaw`, `feeMaximumStroops`, `quote`.
- **`POST /v1/withdrawals/plan`**
  - Request ([`src/tools.ts`](../src/tools.ts#L144-L154)): `owner`, `epoch`, `targetRaw` (positive integer string), optional `movementBps`.
  - Response ([`WithdrawalPlan`](../sdk/src/planning.ts#L146-L153)): `quote`, `draft`, `review`, `targetRaw`, `testedCandidates`, `holdingsRaw`.
- **`POST /v1/migrations/quote`**
  - Request ([`src/tools.ts`](../src/tools.ts#L156-L166)): `owner`, `epoch`, `sharesRaw` (positive integer string), optional `movementBps`.
  - Response ([`MigrationQuote`](../sdk/src/planning.ts#L224-L232)): `draft`, `review`, `settlementRaw`, `destinationSharesRaw`, `depositedRaw`, `refundAssets`, `refundsRaw`.
- **`POST /v1/watches`**
  - Header ([`capability`](../src/tools.ts#L22)): `X-Watch-Key` (64 lowercase hex characters).
  - Request ([`src/tools.ts`](../src/tools.ts#L168-L183)): `owner`, `epoch`, `kind` (`"exit" | "migration"`), `sharesRaw`, `minimumRaw`, optional `movementBps`.
  - Response ([`WatchService.create`](../src/watches.ts#L36-L71)): `id` (UUID), `expiresAt`.
- **`GET /v1/watches/{id}`**
  - Path & header ([`src/tools.ts`](../src/tools.ts#L184-L194)): `id` (UUID), `X-Watch-Key`.
  - Response ([`WatchService.read`](../src/watches.ts#L72-L88)): `watch` (`id`, `owner`, `epoch`, `kind`, `shares_raw`, `minimum_raw`, `movement_bps`, `created_at`, `expires_at`, `observation`) and `notifications` (`id`, `observation`, `created_at`, `seen_at`); `404` `{ code: "NotFound", copyKey: "watch.not_found" }` when missing, expired, or wrong capability.
- **`POST /v1/watches/{id}/remove`**
  - Path & header: `id` (UUID), `X-Watch-Key`.
  - Response ([`src/tools.ts`](../src/tools.ts#L195-L199)): `{ removed: true }`; `404` `{ code: "NotFound" }` when missing or wrong capability.
- **`POST /v1/watches/{id}/rearm`**
  - Path & header: `id` (UUID), `X-Watch-Key`.
  - Response ([`src/tools.ts`](../src/tools.ts#L200-L204)): `{ rearmed: true }`; `409` `{ code: "WatchBusy", copyKey: "watch.busy" }` when missing or currently leased.
- **`POST /v1/watches/{id}/seen`**
  - Path & header: `id` (UUID), `X-Watch-Key`.
  - Request ([`src/tools.ts`](../src/tools.ts#L205-L210)): `notification` (UUID).
  - Response: `{ seen: true }`; `404` `{ code: "NotFound" }` when missing or wrong capability.

## Status and retry matrix

Errors are `{ code, copyKey, retryable, requestId }`. `retryable` says whether the same request may be sent again. It never means a new transaction should be prepared.

| Status | `code` | `retryable` | Retry the same request | Prepare a new transaction |
| --- | --- | --- | --- | --- |
| `400` | `InvalidRequest` | `false` | No, fix the request | No |
| `409` | `Conflict` | `false` | No, see below | Only after the recorded hash has a terminal result |
| `409` | `WatchBusy` (watch rearm, no `retryable` field) | absent | Yes, once the lease ends, if the watch still exists | Not applicable |
| `422` | specific, such as `Zero`, `ReviewMismatch`, `FaucetBusy` | `false` | Only after the named cause is gone | Yes, if the cause is in the transaction itself |
| `429` | `RateLimited` | `true` | Yes, after `retry-after` | No |
| `503` | `Unavailable` or a specific code (health returns `{ "status": "unavailable" }`) | `true` | Yes, with backoff | No |

Retrying an idempotent submit: send the identical `signedXdr` again with the same `Idempotency-Key`. `POST /v1/exit/submit` records before it sends, so after a `429`, `503` or lost response the record may already exist. `POST /v1/setup/submit` is idempotent on the transaction hash and signed envelope.

On a submit `409`, first read `GET /v1/transactions/{hash}?environment={environment}` (setup: `GET /v1/setup/transactions/{hash}`). If that hash is recorded, keep tracking it. If it is not, the key was used for different bytes, so send these bytes with a new key.

Preparing a new transaction: do this only when the old one cannot succeed (it was rejected with `422` before being recorded, its tracked result is `failed`, or it expired unrecorded). It needs a new review, signature and `Idempotency-Key`. While the old result is unknown, a second transaction can spend twice.

[`src/api-status.test.ts`](../src/api-status.test.ts) reproduces `400`, `409`, `422`, `429` and `503` through the error handler with a stubbed service. It has not been run. The submit guidance was read from `src/store.ts` and `src/setup.ts` and has not been reproduced against a database or testnet.

## Account not funded, asset unavailable and true zero

`GET /v1/accounts/{owner}` (SDK `accountState`) keeps these cases apart. Check them in this order, and do not decide from `balanceRaw` alone.

| Case | Response | Client action |
| --- | --- | --- |
| Account not funded | `200` with `funded: false`, empty `tokens`, no `nativeBalanceRaw` or `sharesRaw` | Fund the account before anything else |
| Trustline missing | `funded: true`, token has `trusted: false` and `balanceRaw: "0"` | Add the trustline (`/v1/setup/prepare` with `kind: "trustlines"`) |
| True zero | `funded: true`, token has `trusted: true` and `balanceRaw: "0"` | Show zero; no setup needed |
| Balance unknown | `503` | Show unknown, not zero, and retry the read |

`GET /v1/accounts/{owner}/positions` returns empty `positions` for an unfunded account too, so read the account first if the difference matters.

```json
{ "funded": false, "tokens": [] }
{ "funded": true, "tokens": [{ "trusted": false, "balanceRaw": "0" }] }
{ "funded": true, "tokens": [{ "trusted": true, "balanceRaw": "0" }] }
```

The fragments are abridged. [`sdk/src/account-state.test.ts`](../sdk/src/account-state.test.ts) reproduces the cases with stubbed Horizon and RPC reads. It has not been run, and none of this was reproduced against live testnet.

## Vault and output selection

A position is a live share balance in one configured vault. Multiple deposits and multiple output profiles do not create duplicate positions. `GET /v1/accounts/{owner}/positions` returns `owner`, `ledger` and `positions`; each position contains `vault`, `vaultName`, `shareDecimals`, `sharesRaw` and the available `routeEpochs`. A failed balance read fails the request rather than returning an invented zero. This discovers holdings across the supported registry, not arbitrary Stellar contracts.

Accounts accept an optional `epoch` query. Quote and setup preparation accept an optional `epoch` body field; omission retains the original default route for existing clients. Unknown and disabled routes fail before provider access with `422`: an epoch that is not registered returns `UnsupportedDeployment` (`route.unsupported`), and a registered epoch that is switched off returns `DisabledDeployment` (`route.disabled`). A disabled epoch stays readable through `GET /v1/transactions/{hash}`. Exit preparation/submission already bind the epoch and exact profile in the intent. Setup verification selects the registered bundle by the review's epoch, rather than the first network bundle.

The faucet accepts an optional `epoch`, grants that route's supported tokens, and tracks the actual asset IDs issued per account over twenty-four hours. Changing routes cannot grant the same token again. Older whole-token grants remain recognized. Public grant metadata contains asset IDs; exact payment bytes remain encrypted.

For a tracked exit, receipt decoding uses its stored epoch. For an untracked hash or direct browser fallback, `decodeKnownReceipt` selects a trusted bundle by the actual guard invocation and independently verifies the receipt. The interface resolves token metadata from that verified receipt's profile hash.

## Quote to receipt

One guarded exit on the `integration-fixture-v1` deployment. Every amount is a raw integer string; `shares` here is above 2^53, so it must never pass through a JavaScript number. The owner is the all-zero placeholder address and the hashes are placeholders.

**1. Quote.** `POST /v1/exit/quote`

```json quote-request
{
  "owner": "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
  "epoch": "integration-fixture-v1",
  "shares": "9007199254740993"
}
```

```json quote-response
{
  "sharesRaw": "9007199254740993",
  "withdrawnRaw": [
    "4503599627370496",
    "4503599627370497"
  ],
  "swappedRaw": [
    "4400000000000000",
    "4400000000000001"
  ],
  "receiveRaw": "8800000000000001",
  "ledger": 1000000,
  "timestamp": "1893455880"
}
```

**2. Prepare.** `POST /v1/exit/prepare`. The minimums are each quoted amount times 99, divided by 100, rounded down. Use `0` in `min_swap` for an asset that is already the settlement asset. Take `valid_before_ledger` and `valid_before_time` from the current ledger (`GET /v1/network`): at most 64 ledgers and 300 seconds ahead.

```json prepare-request
{
  "environment": "testnet",
  "epoch": "integration-fixture-v1",
  "revision": 1,
  "intent": {
    "schema": 1,
    "network_id": "cee0302d59844d32bdca915c8203dd44b33fbb7edc19051ea37abedf28ecd472",
    "guard": "CA42L7LDVJMI2BXBNRURXF6K6MVCTBZGND6RP5NYFEGIGWR3HTLNTT74",
    "profile_hash": "34e6e0678f5f12715481a18137d811a7b4c58f65509de2bfeeeb284e1c2217ce",
    "intent_id": "1111111111111111111111111111111111111111111111111111111111111111",
    "owner": "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
    "recipient": "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
    "shares": "9007199254740993",
    "min_withdraw": [
      "4458563631096791",
      "4458563631096792"
    ],
    "min_swap": [
      "4356000000000000",
      "4356000000000000"
    ],
    "min_receive": "8712000000000000",
    "valid_before_time": "1893456000",
    "valid_before_ledger": 1000024
  }
}
```

The response is the review: `reviewId`, `intentHash`, `envelopeDigest`, `transactionXdr` and the other fields of `Review` in [sdk/src/model.ts](../sdk/src/model.ts).

**3. Sign and submit.** Check the review with the SDK's `verifyReview`, then sign `transactionXdr` in the wallet. `claimedHash` is the hash of the reviewed transaction, which signing does not change:

```ts
const claimedHash = TransactionBuilder.fromXDR(review.transactionXdr, networkPassphrase)
  .hash()
  .toString("hex");
```

`POST /v1/exit/submit` with an `Idempotency-Key` header of 16 to 200 characters. Keep the same `epoch` and the `reviewId` from step 2.

```json submit-request
{
  "environment": "testnet",
  "epoch": "integration-fixture-v1",
  "reviewId": "00000000-0000-4000-8000-000000000000",
  "claimedHash": "2222222222222222222222222222222222222222222222222222222222222222",
  "signedXdr": "<base64 of the signed envelope>"
}
```

The `202` response means recorded, not executed:

```json submit-response
{
  "hash": "2222222222222222222222222222222222222222222222222222222222222222",
  "state": "recorded",
  "statusUrl": "/v1/transactions/2222222222222222222222222222222222222222222222222222222222222222?environment=testnet"
}
```

**4. Track.** `GET` the `statusUrl` until `state` is `succeeded` or `failed`.

```json tracking-response
{
  "state": "succeeded",
  "hash": "2222222222222222222222222222222222222222222222222222222222222222",
  "ledger": 1000003,
  "observedAt": "2030-01-01T00:00:00.000Z",
  "receipt": {
    "intentId": "1111111111111111111111111111111111111111111111111111111111111111",
    "intentHash": "3333333333333333333333333333333333333333333333333333333333333333",
    "profileHash": "34e6e0678f5f12715481a18137d811a7b4c58f65509de2bfeeeb284e1c2217ce",
    "owner": "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
    "sharesSpent": "9007199254740993",
    "received": "8800000000000001",
    "withdrawn": [
      "4503599627370496",
      "4503599627370497"
    ],
    "swappedOut": [
      "4400000000000000",
      "4400000000000001"
    ],
    "ledger": 1000003,
    "timestamp": "1893455895"
  }
}
```

[src/api-examples.test.ts](../src/api-examples.test.ts) checks the quote, prepare and tracking examples against the routes with synthetic responses. Not reproduced: signing, the submit call, the response values and any run against live testnet.

## Amounts and SDK

Raw quantities are integer strings, not floating-point JSON numbers. Token metadata controls display conversion; shares, assets, settlement and fee stroops are distinct units. A quote estimate is not the signed minimum. Intent hash, transaction hash and signed-envelope digest serve different purposes; see [architecture](ARCHITECTURE.md). `parseAmount` enforces strictly positive values for signing flows, while `parseDisplayAmount` allows zero for read-only display conversion.

Amount fields in the OpenAPI document carry string `examples`, including the i128 maximum. Keep them as strings and parse with `BigInt`, never `Number`. The schema pattern accepts `"0"` everywhere, but the SDK also requires most amounts to be positive. Zero is allowed in `minimumsRaw`, `min_swap`, `convert_inputs` and in `expectedSharesRaw` for non-deposit setup reviews. This split was read from `sdk/src` and has not been reproduced against a live deployment.

`sdk/src/index.ts` exports amount conversion, generated ABI types, deployment validation, network/account reads, quotes, preparation, independent review/signature verification, signing, submission, receipt decoding and recovery. `ExitController` invalidates stale reviews and wallet prompts when identity/epoch changes.

Build with `pnpm --filter @mierkhat/sdk build`. Pack with `pnpm --filter @mierkhat/sdk pack --pack-destination <destination>`, record checksum/source commit and update both frontend/embed archive references together. Packing does not publish to npm.

A recent known-guard success reported by Horizon while RPC still lacks return metadata is exposed as `pending` with `rawStatus: SUCCESS_AWAITING_RECEIPT`. This represents receipt verification in progress; workers do not resend bytes already confirmed there. Historical confirmation without return metadata remains a confirmation without invented receipt amounts. A tracked, receipt-less terminal success can later gain an independently verified receipt through a single compare-and-set enrichment; its confirmed state cannot be downgraded or an existing receipt replaced.
