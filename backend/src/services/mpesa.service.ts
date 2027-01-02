import { Db, ObjectId } from 'mongodb';
import { createHash } from 'crypto';

// ─── Safaricom Daraja (M-PESA) integration ──────────────────────────────────────
// Pure Daraja API client functions (stkPush, registerC2BUrls, pullTransactions…)
// — config-agnostic, taking a built MpesaConfig. Tenant/school M-PESA accounts
// live in mpesaAccounts.service.ts (mpesa_accounts, supports multiple accounts
// per school); resolveMpesaConfig below is the PLATFORM's own M-PESA (ShuleCloud's
// own Paybill, used to collect subscription payments and SMS-wallet purchases),
// stored as a singleton in the meta DB — not touched by the multi-account change.

export interface MpesaConfig {
    env: 'sandbox' | 'production';
    base: string;
    key: string;
    secret: string;
    shortcode: string;              // Paybill number, OR a Till's Head Office/Store number
    tillNumber?: string;            // Till/Buy Goods only: the actual till number (PartyB)
    stkBusinessShortcode?: string;  // Explicit STK fields; legacy C2B account fields keep their existing meaning.
    stkPartyB?: string;
    passkey: string;
    txType: string;                 // CustomerPayBillOnline | CustomerBuyGoodsOnline
    initiator?: string;             // for Transaction Status / B2C
    securityCredential?: string;    // pre-encrypted (school generates from cert)
    callbackBase: string;           // platform-level
    enabled?: boolean;
    // Safaricom sometimes issues a SEPARATE Daraja app (its own Consumer Key/Secret)
    // just for the C2B product, distinct from the one approved for STK Push. When
    // set, C2B operations (registering URLs) sign with these instead of key/secret.
    c2bKey?: string;
    c2bSecret?: string;
}

const baseFor = (env: string) => env === 'production' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke';

export const platformCallbackBase = () => (process.env.MPESA_CALLBACK_URL || '').replace(/\/$/, '');

// ALL Safaricom callbacks (STK, C2B, transaction-status, pull) are registered
// under the /v1/ mount — the canonical path. Idempotent: strips any /v1 the
// operator already put in MPESA_CALLBACK_URL so we never produce /v1/v1/.
// Callbacks Safaricom already stored against the old bare-/api paths keep
// working because mpesaRoutes stays mounted at both /api and /api/v1.
export const platformCallbackBaseV1 = () => {
    const b = platformCallbackBase().replace(/\/v1$/, '');
    return b ? `${b}/v1` : '';
};

/**
 * Resolve a tenant's M-PESA config. Sources (in priority order):
 *   1. mpesa_settings (the dedicated M-PESA Integration page)
 *   2. integration_settings { integration: 'daraja' } (the generic Integrations page)
 *   3. environment variables (platform default)
 */
export const resolveMpesaConfig = async (db: Db): Promise<MpesaConfig> => {
    let s: any = {};
    try { s = (await db.collection('mpesa_settings').findOne({})) || {}; } catch { /* ignore */ }
    let ig: any = {};
    try { ig = (await db.collection('integration_settings').findOne({ integration: 'daraja' })) || {}; } catch { /* ignore */ }

    const env = String(s.env || ig.environment || ig.env || process.env.MPESA_ENV || 'sandbox').toLowerCase() as 'sandbox' | 'production';
    // Trim every credential — a pasted Consumer Key/Secret with a trailing
    // space or newline (very easy to pick up from a browser page, PDF, or
    // email) silently breaks the Base64 Basic-Auth header and Safaricom
    // rejects it with an opaque, CONSISTENT (not intermittent) HTTP 400 with
    // an empty body — indistinguishable from a rate limit unless you trim.
    const trim = (v: any) => String(v || '').trim();
    return {
        env,
        base: baseFor(env),
        key: trim(s.consumerKey || ig.consumerKey || process.env.MPESA_CONSUMER_KEY),
        secret: trim(s.consumerSecret || ig.consumerSecret || process.env.MPESA_CONSUMER_SECRET),
        shortcode: trim(s.shortcode || ig.shortCode || ig.shortcode || process.env.MPESA_SHORTCODE),
        tillNumber: trim(s.tillNumber || ig.tillNumber || process.env.MPESA_TILL_NUMBER),
        passkey: trim(s.passkey || ig.passkey || process.env.MPESA_PASSKEY),
        txType: trim(s.txType || ig.txType || process.env.MPESA_TX_TYPE || 'CustomerPayBillOnline'),
        initiator: trim(s.initiator || ig.initiator || process.env.MPESA_INITIATOR),
        securityCredential: trim(s.securityCredential || ig.securityCredential || process.env.MPESA_SECURITY_CREDENTIAL),
        callbackBase: platformCallbackBase(),
        enabled: s.enabled !== false && ig.enabled !== false,
        c2bKey: trim(s.c2bConsumerKey || ig.c2bConsumerKey),
        c2bSecret: trim(s.c2bConsumerSecret || ig.c2bConsumerSecret),
    };
};

export const isMpesaConfigured = (c: MpesaConfig): boolean => !!(c.key && c.secret && (c.stkBusinessShortcode || c.shortcode) && c.passkey);

/** Normalise a Kenyan phone number to 2547XXXXXXXX. */
export const normalizeMsisdn = (raw: string): string => {
    let p = String(raw || '').replace(/[^\d]/g, '');
    if (p.startsWith('0')) p = '254' + p.slice(1);
    else if (p.startsWith('7') || p.startsWith('1')) p = '254' + p;
    return p;
};

export function formatDarajaTimestamp(date = new Date()): string {
    const parts = new Map(new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Africa/Nairobi', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).formatToParts(date).map(part => [part.type, part.value]));
    return `${parts.get('year')}${parts.get('month')}${parts.get('day')}${parts.get('hour')}${parts.get('minute')}${parts.get('second')}`;
}
const timestamp = () => formatDarajaTimestamp();
const b64 = (s: string) => Buffer.from(s).toString('base64');

// ─── OAuth token (cached per consumer key) ──────────────────────────────────────
const tokenCache = new Map<string, { token: string; expires: number }>();

async function requestNewToken(c: MpesaConfig): Promise<{ ok: boolean; status: number; data: any }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    let resp: Response;
    try {
        resp = await fetch(`${c.base}/oauth/v1/generate?grant_type=client_credentials`, {
            headers: { Authorization: `Basic ${b64(`${c.key}:${c.secret}`)}`, Accept: 'application/json' },
            signal: controller.signal,
        });
    } finally {
        clearTimeout(timer);
    }
    const raw = await resp.text().catch(() => '');
    let data: any = {};
    try { data = raw ? JSON.parse(raw) : {}; } catch { data = {}; }
    return { ok: resp.ok && !!data.access_token, status: resp.status, data };
}

// Consumer Key/Secret should be plain alphanumeric tokens. A stray space,
// newline, or invisible character (easy to pick up copy-pasting from a
// browser/PDF/email) produces a HARD, CONSISTENT failure — not a rate limit —
// and Safaricom's error for it is an opaque empty-body HTTP 400 either way.
// Catch it here so the real cause is obvious instead of looking identical to
// sandbox throttling.
const looksMalformed = (v: string) => /\s/.test(v) || /[^\x20-\x7E]/.test(v);

/** Obtains a token for an explicit key/secret pair — used both by getAccessToken
 * (the school's main app) and by C2B operations when a separate C2B app was given. */
async function getAccessTokenFor(c: Pick<MpesaConfig, 'base' | 'env'>, key: string, secret: string): Promise<string> {
    if (!key || !secret) throw new Error('M-PESA is not configured for this school.');
    if (looksMalformed(key) || looksMalformed(secret)) {
        throw new Error('Your Consumer Key or Consumer Secret contains whitespace or an invalid character (often from copy-pasting) — re-copy them from your Daraja app and re-save.');
    }
    const secretFingerprint = createHash('sha256').update(secret).digest('hex').slice(0, 16);
    const cacheKey = `${c.env}:${key}:${secretFingerprint}`;
    const cached = tokenCache.get(cacheKey);
    if (cached && cached.expires > Date.now() + 60_000) return cached.token;

    // Retry transient network, timeout, throttle, and server failures. Fail fast
    // for stable 4xx responses such as the production HTTP 400 in the server
    // logs: repeated requests cannot repair rejected app credentials/config.
    const delays = [1200, 2500, 4000];
    let ok = false, status = 0, data: any = {}, networkError = '';
    for (let attempt = 0; attempt <= delays.length; attempt++) {
        networkError = '';
        try {
            ({ ok, status, data } = await requestNewToken({ ...c, key, secret } as MpesaConfig));
        } catch (error: any) {
            status = 0;
            networkError = error?.name === 'AbortError' ? 'Safaricom OAuth request timed out' : String(error?.message || 'Network request failed');
        }
        if (ok) break;
        console.error(`[M-PESA] OAuth token request failed (attempt ${attempt + 1}/${delays.length + 1}):`, JSON.stringify({
            status, base: c.base, env: c.env, networkError: networkError || undefined,
        }));
        if (status >= 400 && status < 500 && status !== 408 && status !== 425 && status !== 429) break;
        if (attempt < delays.length) await new Promise(r => setTimeout(r, delays[attempt]));
    }
    if (!ok) {
        // Surface Safaricom's actual reason (bad key/secret, IP not whitelisted for
        // production, etc.) instead of a generic "HTTP 400" that hides the cause.
        const reason = data?.errorMessage || data?.error_description || data?.error
            || (Object.keys(data || {}).length === 0
                ? status === 400
                    ? `Safaricom returned HTTP 400 for the ${c.env} OAuth endpoint. Confirm the Consumer Key and Secret belong to the same Daraja app, that the app is approved for ${c.env}, and that these are not sandbox credentials. The configured key/secret cannot be validated from this server.`
                    : networkError || `HTTP ${status} with an empty response`
                : `HTTP ${status}`);
        throw new Error(`Failed to obtain M-PESA token: ${reason}`);
    }
    tokenCache.set(cacheKey, { token: data.access_token, expires: Date.now() + Number(data.expires_in || 3599) * 1000 });
    return data.access_token;
}

export async function getAccessToken(c: MpesaConfig): Promise<string> {
    return getAccessTokenFor(c, c.key, c.secret);
}

async function daraja(c: MpesaConfig, path: string, body: any, part: 'main' | 'c2b' = 'main') {
    // The C2B product may have its own Daraja app; without one it uses the main app.
    const useC2B = part === 'c2b' && c.c2bKey && c.c2bSecret;
    const token = useC2B ? await getAccessTokenFor(c, c.c2bKey!, c.c2bSecret!) : await getAccessToken(c);
    const resp = await fetch(`${c.base}${path}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
    const data: any = await resp.json().catch(() => ({}));
    return { ok: resp.ok, status: resp.status, data };
}

// ─── STK Push ───────────────────────────────────────────────────────────────────
export interface StkPushParams { phone: string; amount: number; accountRef: string; description?: string; callbackUrl: string }

export function buildStkPushPayload(c: MpesaConfig, { phone, amount, accountRef, description, callbackUrl }: StkPushParams, ts: string) {
    if (!isMpesaConfigured(c)) throw new Error('M-PESA is not configured for this school.');
    const businessShortcode = String(c.stkBusinessShortcode || c.shortcode || '').trim();
    const msisdn = normalizeMsisdn(phone);
    if (!/^254(7|1)\d{8}$/.test(msisdn)) {
        throw new Error(`Invalid M-PESA phone number "${phone}". Use a Safaricom number like 07XXXXXXXX.`);
    }
    const txType = (c.txType || 'CustomerPayBillOnline').trim();
    if (!['CustomerPayBillOnline', 'CustomerBuyGoodsOnline'].includes(txType)) {
        throw new Error('M-PESA Transaction Type must be CustomerPayBillOnline for a PayBill or CustomerBuyGoodsOnline for a Till.');
    }
    const parsedAmount = Number(amount);
    if (!Number.isSafeInteger(parsedAmount) || parsedAmount <= 0) throw new Error('M-PESA amount must be a positive whole number of Kenyan shillings.');
    if (!/^\d+$/.test(businessShortcode)) throw new Error('M-PESA Business Shortcode must contain digits only.');
    let callback: URL;
    try { callback = new URL(callbackUrl); } catch { throw new Error('M-PESA callback URL must be a valid public HTTPS address.'); }
    if (callback.protocol !== 'https:') throw new Error('M-PESA callback URL must use HTTPS.');

    const isBuyGoods = txType === 'CustomerBuyGoodsOnline';
    const partyB = isBuyGoods ? String(c.stkPartyB || c.tillNumber || '').trim() : businessShortcode;
    if (isBuyGoods && !/^\d+$/.test(partyB)) throw new Error('A numeric Till Number is required for CustomerBuyGoodsOnline.');
    const password = b64(`${businessShortcode}${c.passkey}${ts}`);
    return {
        BusinessShortCode: businessShortcode, Password: password, Timestamp: ts, TransactionType: txType,
        Amount: parsedAmount, PartyA: msisdn,
        PartyB: partyB, PhoneNumber: msisdn,
        CallBackURL: callbackUrl, AccountReference: String(accountRef || 'Fees').slice(0, 12), TransactionDesc: (description || 'Fees payment').slice(0, 20),
    };
}

export async function stkPush(c: MpesaConfig, params: StkPushParams) {
    const ts = timestamp();
    const payload = buildStkPushPayload(c, params, ts);
    const txType = payload.TransactionType;
    const { ok, status, data } = await daraja(c, '/mpesa/stkpush/v1/processrequest', payload);
    if (!ok || data?.ResponseCode !== '0') {
        // Record only non-secret request metadata and the safe Daraja result.
        console.error('[mpesa] STK push rejected:', JSON.stringify({
            status, responseCode: data?.ResponseCode, responseDescription: data?.ResponseDescription || data?.errorMessage,
            sent: { shortcode: c.shortcode, txType, env: c.env, partyB: payload.PartyB },
        }));
        const reason = data?.errorMessage || data?.ResponseDescription || `STK push failed (HTTP ${status})`;
        // Add a hint for the most common, otherwise-opaque Daraja error.
        const hint = /unresolved reason type/i.test(String(reason))
            ? ' — check that your M-PESA Shortcode, Passkey and Transaction Type match (Paybill vs Till) in Settings, and belong to the same shortcode.'
            : '';
        throw new Error(reason + hint);
    }
    if (!data?.MerchantRequestID || !data?.CheckoutRequestID) throw new Error('Safaricom accepted the STK request without returning its request identifiers. Check the account status before retrying.');
    return { merchantRequestId: data.MerchantRequestID as string, checkoutRequestId: data.CheckoutRequestID as string, customerMessage: data.CustomerMessage as string };
}

export async function stkQuery(c: MpesaConfig, checkoutRequestId: string) {
    const ts = timestamp();
    const businessShortcode = String(c.stkBusinessShortcode || c.shortcode).trim();
    const password = b64(`${businessShortcode}${c.passkey}${ts}`);
    const { ok, status, data } = await daraja(c, '/mpesa/stkpushquery/v1/query', { BusinessShortCode: businessShortcode, Password: password, Timestamp: ts, CheckoutRequestID: checkoutRequestId });
    if (!ok) throw new Error(data?.errorMessage || data?.ResponseDescription || `STK Query failed (HTTP ${status}).`);
    return data;
}

// ─── Transaction Status (secondary reconciliation) ─────────────────────────────
export async function transactionStatus(c: MpesaConfig, opts: { transactionId: string; resultUrl: string; queueUrl: string; remarks?: string }) {
    if (!c.initiator || !c.securityCredential) throw new Error('Transaction Status requires an Initiator and SecurityCredential in M-PESA settings.');
    const { ok, status, data } = await daraja(c, '/mpesa/transactionstatus/v1/query', {
        Initiator: c.initiator, SecurityCredential: c.securityCredential, CommandID: 'TransactionStatusQuery',
        TransactionID: opts.transactionId, PartyA: c.shortcode, IdentifierType: '4',
        ResultURL: opts.resultUrl, QueueTimeOutURL: opts.queueUrl, Remarks: opts.remarks || 'Status', Occasion: 'OK',
    });
    if (!ok) throw new Error(data?.errorMessage || `Transaction status failed (HTTP ${status})`);
    return data;
}

export async function registerC2BUrls(c: MpesaConfig, validationUrl: string, confirmationUrl: string, responseType: 'Completed' | 'Cancelled' = 'Completed', shortCode?: string) {
    // C2B URLs must register to the STORE number (e.g. a Till's store/till number),
    // NOT the Head Office number. Safaricom rejects/ignores registration on the HO.
    // Caller passes the store number explicitly; default to the config shortcode.
    const registerShortCode = String(shortCode || c.shortcode).trim();
    const { ok, status, data } = await daraja(c, '/mpesa/c2b/v2/registerurl', { ShortCode: registerShortCode, ResponseType: responseType, ConfirmationURL: confirmationUrl, ValidationURL: validationUrl }, 'c2b');
    if (!ok) throw new Error(explainC2BError({ status, body: data }, c.env));
    return { ...data, registeredShortCode: registerShortCode };
}

/** Words Safaricom refuses in callback URLs (any case), e.g. "mpesa", "safaricom", "exe", "cmd", "sql", "query". */
export const DARAJA_BLOCKED_URL_WORDS = /m-?pesa|safaricom|exe|cmd|sql|query/i;

/** Reasons Safaricom would refuse (or never reach) a callback URL; empty when it looks fine. */
export function callbackUrlProblems(url: string, environment: 'sandbox' | 'production'): string[] {
    const problems: string[] = [];
    let u: URL;
    try { u = new URL(url); } catch { return [`"${url}" is not a valid address. Ask the platform operator to set MPESA_CALLBACK_URL to this server's public address.`]; }
    const host = u.hostname.toLowerCase();
    if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.lan')
        || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.)/.test(host) || host === '::1' || !host.includes('.')) {
        problems.push(`${u.origin} is a private address that Safaricom cannot reach. Ask the platform operator to set MPESA_CALLBACK_URL to a public HTTPS address, then try again.`);
    }
    if (u.protocol !== 'https:') {
        problems.push(environment === 'production'
            ? 'Live M-PESA only calls HTTPS addresses. The platform operator must put this server behind HTTPS and set MPESA_CALLBACK_URL to an https:// address.'
            : 'Use an HTTPS address: Safaricom may refuse plain http:// callback URLs.');
    }
    const word = url.match(DARAJA_BLOCKED_URL_WORDS)?.[0];
    if (word) problems.push(`The address contains "${word}", which Safaricom refuses in callback URLs. Ask the platform operator to use a domain without it.`);
    return problems;
}

/** Plain-language reasons for the errors Safaricom returns when registering C2B URLs. */
export function explainC2BError(err: { status?: number; body?: any; message?: string }, environment: 'sandbox' | 'production'): string {
    const body = err.body ?? {};
    const code = String(body.errorCode ?? body.ResponseCode ?? '');
    const msg = String(body.errorMessage ?? body.ResponseDescription ?? err.message ?? 'Registration failed');
    const status = err.status;
    if (/already registered|duplicate/i.test(msg) || code === '500.003.1001') {
        // The caller (registerC2BUrls' route) decides what this means: if the
        // short code being targeted is the one already on record, it's a genuine
        // no-op; if it's a DIFFERENT one, Safaricom refused to move the
        // registration and the old number is still what's live. Keep this generic
        // so that distinction is made where the "previously registered" state is
        // actually known.
        return `Safaricom says this short code already has C2B URLs registered (${msg}).`;
    }
    if (status === 401 || /access token|unauthori[sz]ed|401/i.test(`${code} ${msg}`)) return `Safaricom refused the API keys (${msg}). Check the Consumer Key and Secret (the C2B ones if you set them, else the main ones), and that the Daraja app has the C2B product${environment === 'production' ? ' for this short code' : ''}.`;
    if (/shortcode|short code/i.test(msg)) return `Safaricom refused the short code (${msg}). Use your Paybill number, or for Buy Goods the store (head office) number. Sandbox uses its test short code, e.g. 600xxx.`;
    if (/url/i.test(msg)) return `Safaricom refused the callback URLs (${msg}). They must be public HTTPS addresses without words like "mpesa", "safaricom", "exe", "cmd", "sql" or "query".`;
    if (/network error|timeout/i.test(msg)) return `Safaricom could not be reached: ${msg}`;
    return `Safaricom: ${msg}${code ? ` (code ${code})` : ''}`;
}

// ─── Pull Transactions API ─────────────────────────────────────────────────────
// Lets a merchant retrieve the list of completed payments to their shortcode for
// a date range — the proper way to reconcile till/paybill payments that did not
// arrive via the C2B callback. Must be registered once before querying.

/** One-time registration of the shortcode for the Pull API. */
export async function registerPullUrl(c: MpesaConfig, callbackUrl: string, nominatedNumber: string) {
    const { ok, status, data } = await daraja(c, '/pulltransactions/v1/register', {
        ShortCode: c.shortcode, RequestType: 'Pull', NominatedNumber: nominatedNumber, CallBackURL: callbackUrl,
    });
    // "already registered" is a success state.
    if (!ok && !/already.*register/i.test(JSON.stringify(data || ''))) throw new Error(data?.errorMessage || data?.ResponseDescription || `Pull register failed (HTTP ${status})`);
    return data;
}

/** Query transactions to a shortcode between two dates (YYYY-MM-DD HH:mm:ss).
 * Pass `shortCode` to query a specific number (e.g. a Till's PartyB); defaults
 * to the config shortcode. */
export async function pullTransactions(c: MpesaConfig, startDate: string, endDate: string, offset = 0, shortCode?: string) {
    const { ok, status, data } = await daraja(c, '/pulltransactions/v1/query', {
        ShortCode: shortCode || c.shortcode, StartDate: startDate, EndDate: endDate, OffSetValue: String(offset),
    });
    if (!ok) throw new Error(data?.errorMessage || data?.ResponseDescription || `Pull query failed (HTTP ${status})`);
    // Response shape: { ResponseCode, ResponseMessage, Response: [ [ {transactionId, trxDate, msisdn, amount, ...} ] ] }
    return data;
}

// ─── Reversal (TransactionReversal) ────────────────────────────────────────────
// Asks Safaricom to reverse a confirmed payment. Requires the configured M-PESA
// product to include "Reversal" and an operator with the Reversal role whose
// cert-encrypted password is in c.securityCredential. Note: ReceiverParty is
// usually the shortcode the money sits on; RecieverIdentifierType is "11" for a
// shortcode (Daraja's spelling, kept as-is).
export async function reverseTransaction(c: MpesaConfig, opts: { transactionId: string; amount: number; resultUrl: string; queueUrl: string; remarks?: string; occasion?: string }) {
    if (!c.initiator || !c.securityCredential) throw new Error('Reversal requires an Initiator and SecurityCredential in M-PESA settings.');
    const { ok, status, data } = await daraja(c, '/mpesa/reversal/v1/request', {
        Initiator: c.initiator, SecurityCredential: c.securityCredential, CommandID: 'TransactionReversal',
        TransactionID: opts.transactionId, Amount: Math.max(1, Math.round(opts.amount)),
        ReceiverParty: c.shortcode, RecieverIdentifierType: '11',
        ResultURL: opts.resultUrl, QueueTimeOutURL: opts.queueUrl,
        Remarks: (opts.remarks || 'Fee reversal').slice(0, 100), Occasion: (opts.occasion || 'OK').slice(0, 100),
    });
    if (!ok || (data?.ResponseCode && data.ResponseCode !== '0')) {
        throw new Error(data?.errorMessage || data?.ResponseDescription || `Reversal request failed (HTTP ${status})`);
    }
    return data;
}

// ─── B2C (BusinessPayment / SalaryPayment / PromotionPayment) ──────────────────
// Outgoing M-PESA — refunds and authorized disbursements. Separate Daraja product
// with its own operator credentials; keep OFF behind a feature flag per tenant.
export async function b2cPayment(c: MpesaConfig, opts: { phone: string; amount: number; commandId?: 'BusinessPayment' | 'SalaryPayment' | 'PromotionPayment'; resultUrl: string; queueUrl: string; remarks?: string; occasion?: string }) {
    if (!c.initiator || !c.securityCredential) throw new Error('B2C requires an Initiator and SecurityCredential in M-PESA settings.');
    const msisdn = normalizeMsisdn(opts.phone);
    if (!/^254(7|1)\d{8}$/.test(msisdn)) throw new Error(`Invalid recipient phone "${opts.phone}".`);
    const { ok, status, data } = await daraja(c, '/mpesa/b2c/v3/paymentrequest', {
        OriginatorConversationID: `b2c-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
        InitiatorName: c.initiator, SecurityCredential: c.securityCredential,
        CommandID: opts.commandId || 'BusinessPayment',
        Amount: Math.max(1, Math.round(opts.amount)),
        PartyA: c.shortcode, PartyB: msisdn,
        Remarks: (opts.remarks || 'Payment').slice(0, 100),
        QueueTimeOutURL: opts.queueUrl, ResultURL: opts.resultUrl,
        Occasion: (opts.occasion || '').slice(0, 100),
    });
    if (!ok || (data?.ResponseCode && data.ResponseCode !== '0')) {
        throw new Error(data?.errorMessage || data?.ResponseDescription || `B2C request failed (HTTP ${status})`);
    }
    return data;
}

// NOTE: initiateStkTopup/checkStkAndComplete moved to mpesaAccounts.service.ts,
// which resolves the right M-PESA ACCOUNT (not the old singleton config) to use.

export const parseStkCallback = (stk: any) => {
    const items: any[] = stk?.CallbackMetadata?.Item || [];
    const m: Record<string, any> = {};
    items.forEach((i: any) => { m[i.Name] = i.Value; });
    return { amount: m.Amount, mpesaReceiptNumber: m.MpesaReceiptNumber, phoneNumber: m.PhoneNumber, transactionDate: m.TransactionDate };
};

/** Turn a Daraja STK ResultCode/Desc into a clear, actionable message. */
export const stkResultMessage = (code: number | string, desc?: string): string => {
    const detail = String(desc || '').trim();
    if (/merchant does not exist/i.test(detail)) {
        return 'Safaricom could not find this school’s M-PESA merchant. In M-PESA settings, use the exact Business Shortcode approved for Go-Live in this Daraja environment. For a Till, Business Shortcode must be its Go-Live store/head-office number and Party B must be the Till number. Confirm the account’s environment, Consumer Key/Secret, Passkey, and transaction type all belong together.';
    }
    if (/wrong credentials|passkey|password.*mismatch/i.test(detail)) {
        return 'Safaricom rejected the M-PESA credentials. Check that this account’s Passkey, Business Shortcode, Consumer Key/Secret, and Sandbox/Production environment belong to the same Daraja app.';
    }
    if (/still under processing|being processed|transaction is still processing/i.test(detail)) {
        return 'Safaricom is still processing this payment. Wait for the result before starting another prompt.';
    }
    switch (Number(code)) {
        case 0: return 'Payment successful.';
        case 1: return 'Payment failed: insufficient M-PESA balance.';
        case 1032: return 'Payment cancelled by the user.';
        case 1037: return 'No response — the user didn\'t enter their PIN in time, or the phone was unreachable.';
        case 1019: return 'Transaction expired. Please try again.';
        case 2029: return 'M-PESA rejected the request (code 2029). This usually means the Passkey doesn\'t match the Shortcode, or the Transaction Type (Paybill vs Till) is wrong. Verify them in Settings → M-PESA Integration against your Daraja app.';
        default: return desc || `Payment failed (code ${code}).`;
    }
};

const reduceInvoice = (inv: any, pay: number) => {
    const total = Number(inv.total_due || inv.amount || 0);
    const newPaid = Number(inv.paid_amount || inv.amount_paid || 0) + pay;
    const newBal = Math.max(0, total - newPaid);
    return { paid_amount: newPaid, amount_paid: newPaid, balance: newBal, status: newBal <= 0 ? 'PAID' : 'PARTIAL', updatedAt: new Date() };
};

/**
 * Record a confirmed M-PESA payment and reduce the student's balance. With an
 * invoiceId it pays that invoice; otherwise the amount is allocated across the
 * student's outstanding invoices, oldest first. The M-PESA transaction code is
 * stored on the payment record.
 */
export async function applyMpesaPayment(db: Db, opts: { studentId?: string; studentName?: string; registrationNo?: string; invoiceId?: string; amount: number; receipt: string; phone?: string; method?: string }) {
    const amount = Number(opts.amount) || 0;
    const method = opts.method || 'MPESA';
    const receiptNo = opts.receipt ? `${method === 'WALLET' ? 'WL' : 'MP'}${opts.receipt}` : `MP${Date.now().toString().slice(-8)}`;

    await db.collection('payments').insertOne({
        receipt_no: receiptNo, student_id: opts.studentId, studentId: opts.studentId, studentName: opts.studentName,
        registrationNo: opts.registrationNo, amount, method, payment_mode: method === 'WALLET' ? 'Wallet' : 'M-PESA',
        reference: opts.receipt, transactionId: opts.receipt, mpesaCode: method === 'WALLET' ? undefined : opts.receipt,
        phone: opts.phone, invoice_id: opts.invoiceId, status: 'Completed', createdAt: new Date(),
    }).catch(() => {});

    // Auto-post to Accounting (Dr M-PESA/Wallet, Cr Fee Income) so money-in is detected.
    try {
        const year = new Date().getFullYear();
        const n = await db.collection('accounting_journals').countDocuments({ number: new RegExp(`^JV-${year}-`) }).catch(() => 0);
        await db.collection('accounting_journals').insertOne({
            number: `JV-${year}-${String(n + 1).padStart(4, '0')}`, date: new Date(),
            description: `Fee payment ${receiptNo}${opts.studentName ? ' — ' + opts.studentName : ''}`,
            reference: receiptNo, source: 'fees',
            lines: [
                { account: method === 'WALLET' ? 'Wallet' : 'M-PESA', type: 'debit', amount },
                { account: 'Fee Income', type: 'credit', amount },
            ],
            status: 'posted', createdAt: new Date(),
        });
    } catch { /* accounting optional */ }

    try {
        if (opts.invoiceId) {
            const inv = await db.collection('invoices').findOne({ _id: new ObjectId(opts.invoiceId) });
            if (inv) await db.collection('invoices').updateOne({ _id: inv._id }, { $set: reduceInvoice(inv, amount) });
            return;
        }
        // Allocate across the student's outstanding invoices (oldest first).
        const sid = opts.studentId;
        const match: any = { $or: [{ studentId: sid }, { student_id: sid }, ...(opts.registrationNo ? [{ registrationNo: opts.registrationNo }] : [])] };
        const invoices = await db.collection('invoices').find(match).sort({ createdAt: 1 }).toArray();
        let remaining = amount;
        for (const inv of invoices) {
            if (remaining <= 0) break;
            const bal = Math.max(0, Number(inv.total_due || inv.amount || 0) - Number(inv.paid_amount || inv.amount_paid || 0));
            if (bal <= 0) continue;
            const pay = Math.min(bal, remaining);
            await db.collection('invoices').updateOne({ _id: inv._id }, { $set: reduceInvoice(inv, pay) });
            remaining -= pay;
        }
        // Anything left over is an OVERPAYMENT → store as a carry-forward credit
        // (a negative balance) that auto-applies to the next invoice.
        if (remaining > 0) {
            const { addCredit } = await import('./feeCredit.service');
            await addCredit(db, { studentId: opts.studentId, studentName: opts.studentName, registrationNo: opts.registrationNo, amount: remaining, reason: 'Overpayment', receipt: opts.receipt });
        }
    } catch { /* ignore */ }
}
