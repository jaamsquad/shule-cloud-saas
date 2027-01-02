# Safaricom Daraja M-PESA integration

## Stage 1 audit and change plan

This section records the existing payment architecture before source changes. The repair work will be limited to tenant M-PESA account handling, STK requests/callbacks/status reconciliation, the Collect Fees STK flow, tests, and this documentation. No C2B callback, C2B URL registration, C2B request/response shape, reconciliation collection, or unrelated payment method is in scope.

### Existing C2B architecture (preserve as-is)

| Responsibility | Existing location | Behavior and storage |
| --- | --- | --- |
| C2B validation callback | `backend/src/routes/mpesa.routes.ts` → `validateC2B` in `backend/src/services/c2bInbox.service.ts` | Routes `/mpesa/c2b/validation` and `/pesa/c2b/validation`. Validates shortcode/positive amount and resolves a school using its configured M-PESA account codes. It accepts an unmatched bill reference for manual reconciliation. |
| C2B confirmation callback | `backend/src/routes/mpesa.routes.ts` → `ingestC2B` | Routes `/mpesa/c2b/confirmation` and `/pesa/c2b/confirmation`. Acknowledges Safaricom promptly, then records and reconciles the callback. |
| C2B URL registration | `backend/src/routes/integrations.routes.ts` → `registerC2BUrls` in `backend/src/services/mpesa.service.ts` | Registers `/pesa/c2b/validation` and `/pesa/c2b/confirmation`; records `urlsRegistered`, `registeredAt`, and `registeredShortCode` on the school's account. This registration path and its URLs are out of scope. |
| C2B inbox, matching, allocation | `backend/src/services/c2bInbox.service.ts` | Resolves the receiving school by shortcode/till/registered shortcode, matches the bill reference, invoice number, and payer phone against that tenant's students, and allows manual allocation when a unique match is unavailable. |
| C2B and legacy transaction data | Meta DB collections `c2b_inbox` and `mpesa_c2b_payments` | `c2b_inbox` stores the full callback, tenant resolution, duplicate count, and reconciliation status. `mpesa_c2b_payments` remains the legacy mirror used by Till Transactions, Pull sync, and other readers. |
| Applied fee payment | Tenant DB collections `payments`, `invoices`, and optionally `accounting_journals` | `allocate` calls `applyMpesaPayment` in `mpesa.service.ts`; the same helper inserts the payment and reduces the specified invoice or allocates oldest-first. This shared helper is used by C2B and will not be changed without a separately documented reason and regression coverage. |
| C2B Pull and reconciliation readers | `backend/src/routes/fees.routes.ts`, `backend/src/services/autoSync.service.ts`, and `backend/src/lib/assistantQueries.ts` | Read or mirror C2B transaction rows and use existing payment matching. These paths are not part of the STK repair. |

### Existing STK architecture

- `backend/src/services/mpesa.service.ts` is the Daraja client. It builds the OAuth Basic header, requests a Bearer token, creates the STK password as `Base64(Shortcode + Passkey + Timestamp)`, sends STK Push and STK Query requests, parses callbacks, and exposes the shared fee-payment helper.
- `backend/src/services/mpesaAccounts.service.ts` stores school accounts in each tenant's `mpesa_accounts` collection. An account contains environment, business shortcode, optional Till number, transaction type, Consumer Key/Secret, passkey, optional separate C2B credentials, and C2B registration metadata. `toConfig` supplies the selected account to the Daraja client. `maskAccount` omits credential values from API responses.
- Per-channel prompt routing is stored in the tenant's `mpesa_prompt_routing` collection. `getPromptAccount` selects the configured school account for the parent portal, student portal, or WhatsApp.
- Student and parent portal prompt endpoints live in `backend/src/routes/auth.routes.ts`; WhatsApp uses `initiateStkTopup` from `backend/src/services/whatsapp/automation.service.ts`; staff Collect Fees uses `POST /schools/:sid/payments/stk` in `backend/src/routes/fees.routes.ts`.
- School STK attempts are saved in the Meta DB `mpesa_transactions` collection with checkout/merchant request IDs, tenant DB name, student/invoice, amount, phone, account ID, status, and an `applied` guard. Platform subscription, business-invoice, and SMS/wallet payments also use this collection with a `purpose` discriminator.
- The dedicated STK callback is `/mpesa/callback` (alias `/mpesa/stk-callback`) in `backend/src/routes/mpesa.routes.ts`. The route is mounted under both `/api` and `/api/v1`; the STK endpoint is separate from the C2B endpoints. It finds the transaction by `CheckoutRequestID`, then uses its saved tenant DB and purpose to apply fees or credit the relevant wallet.
- `checkStkAndComplete` in `mpesaAccounts.service.ts` is used by portal and Collect Fees status endpoints. `backend/src/routes/mpesaOps.routes.ts` contains an admin query path and `sweepPendingStk`, scheduled every two minutes for recent pending requests. Each currently has its own completion logic.

### Audit findings that drive the STK-only repair

1. **Tenant ownership is not checked in every status path.** `checkStkAndComplete` looks up a globally stored checkout ID but does not require its saved `tenantDbName` to equal the tenant DB supplied by the caller before querying or applying it. The admin status-query path also finds a global checkout ID and can reconcile it using the current request's tenant. This needs regression tests and a narrow STK-only tenant guard before changing either shared status path.
2. **The success paths do not verify callback amount against the requested amount.** The callback currently applies `callback amount || stored amount`, so a mismatching successful callback can be accepted. STK completion should verify the callback's payment amount and student/invoice tenant before applying it.
3. **The query/sweep can invent receipt numbers.** When a successful query has no receipt in its response, current code makes a synthetic `S...` receipt. A generated placeholder is not an M-PESA receipt and must not be presented as one. A verified query may reconcile the stored amount, while the receipt remains pending until Safaricom supplies it.
4. **STK completion logic is duplicated.** Callback, portal polling, admin query, and scheduled sweep independently set `applied` and call fee/wallet reconciliation. Consolidating only the STK completion decision reduces disagreement and keeps the existing C2B allocator unchanged.
5. **School credential fields are stored as plaintext today.** The existing `backend/src/lib/crypto.ts` encryption helper is used by other integration settings, but `mpesaAccounts.service.ts` currently stores Daraja credentials directly. The helper has a default fallback key when `ENCRYPTION_KEY` is not configured. The repair plan is to use a versioned encrypted representation for account secrets, decrypt only inside server-side account loading, return only masks, and retain a legacy plaintext read path for migration compatibility. Deployment configuration must provide a private `ENCRYPTION_KEY`; the repository fallback is not suitable for production protection.
6. **Merchant eligibility cannot be inferred from code or OAuth alone.** The current request uses `CustomerPayBillOnline` by default and uses `CustomerBuyGoodsOnline` with the separate Till as Party B when configured. The exact “Merchant does not exist” cause depends on Safaricom approval and the shortcode/passkey/credential/environment pairing. No credential or approval status can be fabricated from source inspection. The repair will validate request composition and expose safe field-level diagnostics; actual eligibility requires a real approved sandbox or production Daraja account.
7. **The project has no M-PESA automated test suite yet.** The only current backend automated test file is `backend/tests/whatsapp-menu.test.cjs`; it runs on Node's built-in test runner after TypeScript build. STK mocked tests and tenant-scope/C2B-preservation regression checks will be added before modifying the shared STK status completion path.

### Planned STK-only changes

1. Keep the existing C2B routes, URL registration, collections, response contracts, matching, and reconciliation untouched.
2. Add a small STK-focused test harness using mocked Daraja fetch responses for OAuth, password and PayBill/Till request composition, validation/errors, callback parsing, idempotency, and tenant isolation. First add failing tests for cross-tenant completion and amount mismatch.
3. Encrypt tenant Daraja credential fields on create/update and decrypt them only when building server-side configs. Preserve `mpesa_accounts` field names and continue to mask values in responses. Existing plaintext records remain readable and can be migrated safely when saved.
4. Validate amount, phone, account configuration, and Till/PayBill mapping before sending an STK request. Persist the correct tenant database name and selected account for every school STK attempt.
5. Route callback, query, and sweep results through one idempotent STK completion path. Verify checkout ownership and callback amount before touching a tenant payment; use only actual Safaricom receipt values and do not fabricate receipt IDs. Keep STK and C2B distinct while reusing the existing `applyMpesaPayment` allocator after verification.
6. Preserve the Collect Fees UI and existing manual receipt/C2B workflows. Improve only its STK prompt/pending/success/failure status behavior if the API response needs it.
7. Add `docs/integrations/MPESA-STK-TEST-REPORT.md` with actual automated test results. Sandbox/live Daraja tests will be marked unavailable unless this workspace has approved credentials and can reach Safaricom; production will not be changed or deployed.

## Daraja protocol reference

Safaricom's [Daraja Developer Portal](https://developer.safaricom.co.ke/) is the primary source for API products, environment-specific endpoint availability, application credentials, and Go-Live approval. The implementation's endpoint and payload details must be checked against the relevant Daraja 3.0 API page in the merchant's portal because Safaricom enables products and merchant shortcodes per approved application. The following endpoint values are the documented ShuleCloud configuration targets:

| Operation | Sandbox | Production |
| --- | --- | --- |
| OAuth | `https://sandbox.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials` | `https://api.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials` |
| STK Push | `https://sandbox.safaricom.co.ke/mpesa/stkpush/v1/processrequest` | `https://api.safaricom.co.ke/mpesa/stkpush/v1/processrequest` |
| STK Query | `https://sandbox.safaricom.co.ke/mpesa/stkpushquery/v1/query` | `https://api.safaricom.co.ke/mpesa/stkpushquery/v1/query` |

The sandbox/production hosts, request fields, approval requirements, and callback formats are Safaricom-controlled. Per-school account storage, tenant selection, idempotency guards, error presentation, invoice allocation, and retry policy are ShuleCloud implementation decisions.

## Implemented ShuleCloud flow

The Stage 1 audit above is the pre-change snapshot. The work below was completed against that plan. It changes the STK paths while keeping C2B route paths, callback response contracts, URL registration, inbox storage, matching, and payment allocation in place.

### Tenant account and channel selection

School accounts are stored in the school tenant's `mpesa_accounts` collection. `mpesa_prompt_routing` selects the enabled account independently for the parent portal, student portal, and WhatsApp. Staff Collect Fees uses the account selected by its existing account-selection flow. The selected tenant account is passed to the same Daraja client; ShuleCloud's own platform wallet/subscription settings remain a separate configuration path.

PayBill and Till STK values are explicit:

| STK setting | PayBill | Buy Goods / Till |
| --- | --- | --- |
| `stkBusinessShortcode` | PayBill shortcode | Head-office/store shortcode used for the STK password |
| `stkPartyB` | The PayBill shortcode | The actual receiving Till number |
| `txType` | `CustomerPayBillOnline` | `CustomerBuyGoodsOnline` |

The older `shortcode` and `tillNumber` values remain available with their existing meanings for C2B and legacy readers. For accounts entered through the old Till form, ShuleCloud derives STK Business Shortcode from the former Store/Head Office value (`tillNumber`) and STK Party B from the former Till value (`shortcode`). The integration page now makes the two STK values explicit and translates them back to the legacy fields on save; no C2B callback fields are rewritten by this mapping.

The admin integration page has separate OAuth and STK checks. The STK check sends a real KSh 1 prompt to a number supplied by an admin and displays the callback/query status. This is a real charge if confirmed on the handset. The endpoint is admin-only: `POST /integrations/mpesa/accounts/:id/stk-test`, with status polling at `GET /integrations/mpesa/accounts/:id/stk-test-status?checkoutRequestId=...`.

### Credential storage

New or updated account credentials (`consumerKey`, `consumerSecret`, `passkey`, optional C2B credentials, and `securityCredential`) are encrypted at rest with the existing AES-256-CBC helper and stored with the `shulecloud-mpesa:v1:` envelope. The API returns masks only. Server-side account reads decrypt these values before building a Daraja config. Legacy plaintext account documents remain readable; when the server has a valid encryption key, reading a legacy document also migrates its secret fields to the encrypted envelope. Credential field names used by C2B remain unchanged.

Set a private, stable, exactly 32-byte UTF-8 `ENCRYPTION_KEY` in every backend instance before saving credentials. All instances that read the same database must use the same key. Losing or changing the key makes encrypted secrets unreadable. `backend/.env.example` documents the variable, but no real key is included. The general crypto helper has a legacy fallback; M-PESA account writes deliberately reject a missing or invalid key instead of using that shared fallback.

### Prompt request

The client requests a Daraja access token with Basic authentication using the selected account's Consumer Key and Secret. The token cache key includes a fingerprint of both credentials, so rotating the secret cannot reuse a token cached for the previous pair. Sensitive values and OAuth headers are never written to logs.

For each STK request, ShuleCloud:

1. Normalizes the phone to `2547XXXXXXXX` or `2541XXXXXXXX`, checks a positive whole-KES amount, transaction type, numeric shortcode/Till, and an HTTPS callback URL.
2. Uses the Africa/Nairobi wall-clock timestamp in `YYYYMMDDHHmmss` form and creates `Base64(BusinessShortCode + Passkey + Timestamp)`.
3. Sends the existing Daraja `processrequest` payload. PayBill uses its shortcode for `PartyB`; Buy Goods uses the configured Till as `PartyB` and the Business Shortcode in `BusinessShortCode` and the password.
4. Requires both `MerchantRequestID` and `CheckoutRequestID` before treating Daraja as having accepted the request.
5. Saves the checkout in meta `mpesa_transactions` with the account ID, tenant database name, student/invoice, channel, requested amount, and `applied: false` before status reconciliation.

The top-up path checks that the student and optional invoice belong to the current tenant and that the requested amount does not exceed the invoice balance. It prevents a duplicate prompt for the same student, phone, and amount during the short in-flight window. Parent, student, WhatsApp, and staff flows retain their account/channel selection and pass their selected tenant account to this request path.

### Completion, callbacks, and query recovery

`POST /mpesa/callback` (also mounted as `/mpesa/stk-callback`, under existing `/api` and `/api/v1` mounts) parses Safaricom's STK callback and routes it to `mpesaStkCompletion.service.ts`. The saved checkout record, not caller-supplied tenant input, determines the tenant database. Portal and staff status requests must also match the saved tenant and selected account before querying Daraja. Admin status requests are scoped to their tenant. Scheduled pending-query recovery uses the same completion path.

On success, completion verifies the saved tenant, exact requested amount, student, invoice ownership, and invoice balance before applying a fee. It atomically claims an unapplied checkout and calls the existing `applyMpesaPayment` allocator once. Callback/query races and repeated callbacks therefore cannot intentionally apply the same checkout twice. Wallet and SMS purposes use their existing credit functions; a configuration test completes without creating a student payment. C2B continues using its existing `applyMpesaPayment` call and confirmation processing.

An actual callback receipt is stored and propagated to the payment. If a successful Daraja query has no receipt, the payment is marked `receiptPending` and the internal checkout is used as the idempotency reference; a made-up M-PESA receipt is not shown. A later callback fills the actual receipt. Amount mismatch, tenant mismatch, student/invoice mismatch, or conflicting existing payment is held for review. Pending/network-timeout query results remain pending; a query failure is not treated as a payment failure. Query calls are throttled to one per 10 seconds and capped at 30 per transaction, with the existing scheduler continuing reconciliation. A delayed completion can be recovered after a two-minute processing timeout.

### C2B preservation boundary

The C2B validation/confirmation paths, registered URL values, `c2b_inbox` and `mpesa_c2b_payments` schema, matching logic, and C2B response bodies were not changed. The shared `applyMpesaPayment` implementation was not changed. Account credentials are encrypted while retaining the same property names, and the old Till fields are preserved so C2B configuration remains readable. `tests/mpesa-stk.test.cjs` includes C2B confirmation and duplicate-transaction regression checks.

## Local configuration and deployment checklist

1. Generate and securely distribute a stable 32-byte key; set `ENCRYPTION_KEY` on every backend instance before an administrator creates or updates a school M-PESA account.
2. In the correct school tenant, enter credentials from one Daraja app/environment and configure PayBill or Till STK values. Do not mix sandbox keys with production shortcodes, or a passkey from a different shortcode.
3. Set a public HTTPS `MPESA_CALLBACK_URL` that reaches the ShuleCloud callback route. Confirm reverse proxy and firewall access from Safaricom.
4. Use the OAuth check to verify app credentials. Use the KSh 1 STK test with an authorized handset and confirm the callback/status before enabling parent, student, or WhatsApp routing.
5. Select the intended enabled M-PESA account separately for parent portal, student portal, and WhatsApp prompt routing. Verify the school and account shown in the admin page.
6. Confirm the merchant shortcode, passkey, transaction type, and environment are approved together by Safaricom. OAuth success alone does not grant STK merchant eligibility.
7. Keep C2B URL registration and a real C2B confirmation as separate regression checks; STK approval does not replace C2B registration.

No production deployment, production account update, live Daraja prompt, or live GPS/WhatsApp check was performed as part of this source change. The live merchant error can only be considered resolved after the school's approved settings are exercised through a real handset prompt and the resulting callback is confirmed.

## Verification

Local automated results are recorded in [MPESA-STK-TEST-REPORT.md](./MPESA-STK-TEST-REPORT.md). The tests mock Safaricom and MongoDB boundaries; they verify application behavior but do not certify credentials, Safaricom merchant provisioning, callback reachability, or a real handset prompt.
