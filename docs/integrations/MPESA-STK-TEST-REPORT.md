# M-PESA STK repair test report

## Scope

Local verification for the Daraja STK request, tenant completion safety, account handling, C2B regression boundary, and WhatsApp menu Admission option. No production deployment, live merchant update, or production payment was performed.

## Automated results

| Check | Result | Coverage |
| --- | --- | --- |
| Backend TypeScript build | Passed | `npm run build` |
| STK and C2B tests | 20 passed, 0 failed | `backend/tests/mpesa-stk.test.cjs` |
| WhatsApp menu tests | 11 passed, 0 failed | `backend/tests/whatsapp-menu.test.cjs` |
| Frontend production build | Passed | `npm run build` in `frontend`; existing Vite chunk/import and stale Browserslist warnings only |
| `git diff --check` | Passed | No whitespace errors |

The STK suite uses mocked Daraja and MongoDB boundaries. It checks Nairobi timestamp formatting, PayBill/Till payload values, legacy Till-field mapping, input validation, OAuth and STK request flow, safe failure diagnostics, cross-tenant and amount-mismatch rejection, query classification, idempotent completion, actual receipt handling, configuration-test behavior, encrypted account storage/masking, callback parsing, and C2B confirmation/duplicate contracts.

The menu suite checks each numbered selection and native row ID from 1 through 9, including option 8 for M-PESA and option 9 for Admission, plus the existing statement, admission, staff, and M-PESA text commands.

## Live Safaricom verification

Not performed. This workspace does not have a configured Daraja environment/key pair or an approved test handset/merchant account available for a real prompt. The tests cannot verify that a school's shortcode, passkey, Consumer Key/Secret, environment, and Safaricom product approval belong together, nor can they verify public callback reachability. A successful OAuth check alone does not confirm STK merchant provisioning.

Before enabling production prompts, set the private 32-byte `ENCRYPTION_KEY` on every backend instance, save and verify the correct school's approved account values, run the admin KSh 1 STK check with an authorized handset, and confirm its Safaricom callback/status. This KSh 1 check can charge the handset if accepted. No production account settings were edited here.

## Result

The source-level payload, tenancy, completion, credential-handling, and C2B regression checks pass. Production readiness and the historical `Merchant does not exist` response remain unverified until the school's live approved configuration is exercised through Safaricom.
