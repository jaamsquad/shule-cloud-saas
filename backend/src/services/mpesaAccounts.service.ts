import { Db, ObjectId } from 'mongodb';
import { getMetaDb } from '../lib/mongodb';
import { encrypt, decrypt } from '../lib/crypto';
import {
    MpesaConfig, isMpesaConfigured, platformCallbackBase, platformCallbackBaseV1,
    stkPush, stkQuery, normalizeMsisdn,
} from './mpesa.service';
import { creditWallet } from './wallet.service';
import { classifyStkQuery } from './mpesaStkSafety.service';
import { completeStkPayment, failStkPayment } from './mpesaStkCompletion.service';

// ─── M-PESA — multiple accounts per school ──────────────────────────────────────
// A school can register more than one Paybill/Till (e.g. one for tuition, one for
// transport/uniform) in the `mpesa_accounts` collection — each a full, independent
// set of Daraja credentials. Exactly one is the DEFAULT, used wherever an action
// doesn't ask the operator to pick an account explicitly (parent/student portal
// top-ups, background jobs, the "Verify" ping on a manually-recorded Till payment).

const baseFor = (env: string) => env === 'production' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke';
const trim = (v: any) => String(v || '').trim();
const COLLECTION = 'mpesa_accounts';
const SECRET_PREFIX = 'shulecloud-mpesa:v1:';
const SECRET_FIELDS = ['consumerKey', 'consumerSecret', 'passkey', 'c2bConsumerKey', 'c2bConsumerSecret', 'securityCredential'] as const;

function assertSecretEncryptionKey() {
    const key = process.env.ENCRYPTION_KEY || '';
    if (Buffer.byteLength(key, 'utf8') !== 32) {
        throw new Error('M-PESA credential storage is unavailable. Configure a private 32-byte ENCRYPTION_KEY on the server, then save the account again.');
    }
}

function sealSecret(value: any): string {
    const raw = trim(value);
    if (!raw) return raw;
    assertSecretEncryptionKey();
    return SECRET_PREFIX + encrypt(raw);
}

function openSecret(value: any): string {
    const raw = trim(value);
    if (!raw.startsWith(SECRET_PREFIX)) return raw; // Existing plaintext accounts remain readable during migration.
    assertSecretEncryptionKey();
    try { return decrypt(raw.slice(SECRET_PREFIX.length)); }
    catch { throw new Error('Could not decrypt this school M-PESA account. Confirm the server ENCRYPTION_KEY matches the key used when the credentials were saved.'); }
}

function hydrateAccount<T extends Record<string, any>>(account: T): T {
    const hydrated: any = { ...account };
    for (const field of SECRET_FIELDS) hydrated[field] = openSecret(account[field]);
    return hydrated;
}

async function loadAndMigrateAccount(db: Db, account: MpesaAccount): Promise<MpesaAccount> {
    const updates: Record<string, string> = {};
    const keyConfigured = Buffer.byteLength(process.env.ENCRYPTION_KEY || '', 'utf8') === 32;
    if (keyConfigured) {
        for (const field of SECRET_FIELDS) {
            const value = trim((account as any)[field]);
            if (value && !value.startsWith(SECRET_PREFIX)) updates[field] = sealSecret(value);
        }
    }
    if (Object.keys(updates).length) {
        await db.collection(COLLECTION).updateOne({ _id: account._id }, { $set: updates });
    }
    return hydrateAccount({ ...account, ...updates });
}

export interface MpesaAccount {
    _id: ObjectId;
    name: string;
    env: 'sandbox' | 'production';
    shortcode: string;
    tillNumber?: string;
    stkBusinessShortcode?: string;
    stkPartyB?: string;
    passkey: string;
    txType: string;
    consumerKey: string;
    consumerSecret: string;
    c2bConsumerKey?: string;
    c2bConsumerSecret?: string;
    initiator?: string;
    securityCredential?: string;
    enabled: boolean;
    isDefault: boolean;
    urlsRegistered?: boolean;
    registeredShortCode?: string;
    registeredAt?: Date;
    pullRegistered?: boolean;
    pullNominatedNumber?: string;
    pullRegisteredAt?: Date;
    createdAt: Date;
    updatedAt: Date;
}

/** Build the Daraja-ready config for one account. */
export function toConfig(a: MpesaAccount): MpesaConfig {
    const env = (a.env === 'production' ? 'production' : 'sandbox') as 'sandbox' | 'production';
    const txType = trim(a.txType) || 'CustomerPayBillOnline';
    const isTill = txType === 'CustomerBuyGoodsOnline';
    return {
        env, base: baseFor(env),
        key: trim(a.consumerKey), secret: trim(a.consumerSecret),
        shortcode: trim(a.shortcode), tillNumber: trim(a.tillNumber),
        stkBusinessShortcode: trim(a.stkBusinessShortcode) || (isTill ? trim(a.tillNumber) || trim(a.shortcode) : trim(a.shortcode)),
        stkPartyB: trim(a.stkPartyB) || (isTill ? trim(a.shortcode) : trim(a.tillNumber) || trim(a.shortcode)),
        passkey: trim(a.passkey), txType,
        initiator: trim(a.initiator), securityCredential: trim(a.securityCredential),
        callbackBase: platformCallbackBase(), enabled: a.enabled !== false,
        c2bKey: trim(a.c2bConsumerKey), c2bSecret: trim(a.c2bConsumerSecret),
    };
}

export async function listAccounts(db: Db): Promise<MpesaAccount[]> {
    const rows = await db.collection<MpesaAccount>(COLLECTION).find({}).sort({ createdAt: 1 }).toArray();
    return Promise.all(rows.map(row => loadAndMigrateAccount(db, row)));
}

export async function getAccount(db: Db, id: string): Promise<MpesaAccount | null> {
    let objectId: ObjectId;
    try { objectId = new ObjectId(id); } catch { return null; }
    const account = await db.collection<MpesaAccount>(COLLECTION).findOne({ _id: objectId });
    return account ? loadAndMigrateAccount(db, account) : null;
}

/** The account used when nothing explicitly picks one. */
export async function getDefaultAccount(db: Db): Promise<MpesaAccount | null> {
    const all = await listAccounts(db);
    if (!all.length) return null;
    return all.find(a => a.isDefault && a.enabled !== false) || all.find(a => a.enabled !== false) || all[0];
}

export type MpesaPromptChannel = 'parentPortal' | 'studentPortal' | 'whatsapp';

/** Resolve the tenant admin's account choice for one customer-facing prompt channel. */
export async function getPromptAccount(db: Db, channel: MpesaPromptChannel): Promise<MpesaAccount | null> {
    const routing = await db.collection<any>('mpesa_prompt_routing').findOne({ _id: 'channels' }).catch(() => null);
    const configuredId = String(routing?.[`${channel}AccountId`] || '').trim();
    if (configuredId) {
        const selected = await getAccount(db, configuredId);
        return selected && selected.enabled !== false && isMpesaConfigured(toConfig(selected)) ? selected : null;
    }
    const fallback = await getDefaultAccount(db);
    return fallback && fallback.enabled !== false ? fallback : null;
}

export async function createAccount(db: Db, body: any): Promise<MpesaAccount> {
    const now = new Date();
    const existing = await listAccounts(db);
    const doc: any = {
        name: trim(body.name) || `M-PESA Account ${existing.length + 1}`,
        env: body.env === 'production' ? 'production' : 'sandbox',
        shortcode: trim(body.shortcode), tillNumber: trim(body.tillNumber),
        stkBusinessShortcode: trim(body.stkBusinessShortcode), stkPartyB: trim(body.stkPartyB),
        passkey: sealSecret(body.passkey), txType: trim(body.txType) || 'CustomerPayBillOnline',
        consumerKey: sealSecret(body.consumerKey), consumerSecret: sealSecret(body.consumerSecret),
        c2bConsumerKey: sealSecret(body.c2bConsumerKey), c2bConsumerSecret: sealSecret(body.c2bConsumerSecret),
        initiator: trim(body.initiator), securityCredential: sealSecret(body.securityCredential),
        enabled: body.enabled !== false,
        isDefault: !existing.length || !!body.isDefault,   // the first account is always the default
        createdAt: now, updatedAt: now,
    };
    const r = await db.collection(COLLECTION).insertOne(doc);
    if (doc.isDefault) await db.collection(COLLECTION).updateMany({ _id: { $ne: r.insertedId } }, { $set: { isDefault: false } });
    return hydrateAccount({ ...doc, _id: r.insertedId });
}

export async function updateAccount(db: Db, id: string, body: any): Promise<MpesaAccount | null> {
    const oid = new ObjectId(id);
    const $set: any = { updatedAt: new Date() };
    ['name', 'env', 'shortcode', 'tillNumber', 'stkBusinessShortcode', 'stkPartyB', 'txType', 'initiator'].forEach(k => { if (body[k] !== undefined) $set[k] = typeof body[k] === 'string' ? trim(body[k]) : body[k]; });
    if (body.enabled !== undefined) $set.enabled = !!body.enabled;
    // Secrets: only overwrite when a non-empty value is provided (avoid wiping on save).
    ['consumerKey', 'consumerSecret', 'c2bConsumerKey', 'c2bConsumerSecret', 'securityCredential'].forEach(k => {
        if (typeof body[k] === 'string' && body[k].trim()) $set[k] = sealSecret(body[k]);
    });
    if (typeof body.passkey === 'string' && body.passkey.trim()) $set.passkey = sealSecret(body.passkey);
    await db.collection(COLLECTION).updateOne({ _id: oid }, { $set });
    if (body.isDefault) await setDefaultAccount(db, id);
    return getAccount(db, id);
}

export async function deleteAccount(db: Db, id: string): Promise<void> {
    const oid = new ObjectId(id);
    const acc = await getAccount(db, id);
    await db.collection(COLLECTION).deleteOne({ _id: oid });
    if (acc) {
        const routing = await db.collection<any>('mpesa_prompt_routing').findOne({ _id: 'channels' }).catch(() => null);
        if (routing) {
            const unset: any = {};
            for (const channel of ['parentPortal', 'studentPortal', 'whatsapp']) {
                const field = `${channel}AccountId`;
                if (String(routing[field] || '') === String(acc._id)) unset[field] = '';
            }
            if (Object.keys(unset).length) await db.collection<any>('mpesa_prompt_routing').updateOne({ _id: 'channels' }, { $set: unset });
        }
    }
    // Promote another enabled account to default so the school always has one
    // while any accounts remain — nothing silently becomes unreachable.
    if (acc?.isDefault) {
        const next = await db.collection<MpesaAccount>(COLLECTION).findOne({ enabled: { $ne: false } }, { sort: { createdAt: 1 } });
        if (next) await db.collection(COLLECTION).updateOne({ _id: next._id }, { $set: { isDefault: true } });
    }
}

export async function setDefaultAccount(db: Db, id: string): Promise<void> {
    const oid = new ObjectId(id);
    await db.collection(COLLECTION).updateMany({}, { $set: { isDefault: false } });
    await db.collection(COLLECTION).updateOne({ _id: oid }, { $set: { isDefault: true, updatedAt: new Date() } });
}

const last4 = (s?: string) => (s ? `••••${String(s).slice(-4)}` : '');

/** Safe shape for the frontend — never the raw secrets, only masked hints. */
export function maskAccount(a: MpesaAccount) {
    return {
        _id: String(a._id), name: a.name, env: a.env, shortcode: a.shortcode, tillNumber: a.tillNumber || '',
        stkBusinessShortcode: toConfig(a).stkBusinessShortcode || '', stkPartyB: toConfig(a).stkPartyB || '',
        txType: a.txType, initiator: a.initiator || '', enabled: a.enabled !== false, isDefault: !!a.isDefault,
        consumerKeyMask: last4(a.consumerKey), consumerSecretSet: !!a.consumerSecret, passkeySet: !!a.passkey,
        c2bConsumerKeyMask: last4(a.c2bConsumerKey), c2bConsumerSecretSet: !!a.c2bConsumerSecret,
        securityCredentialSet: !!a.securityCredential,
        configured: isMpesaConfigured(toConfig(a)),
        callbackBase: platformCallbackBaseV1(),
        registered: !!a.urlsRegistered, registeredShortCode: a.registeredShortCode || '',
        pullRegistered: !!a.pullRegistered, pullNominatedNumber: a.pullNominatedNumber || '',
        reconciliationReady: !!(a.initiator && a.securityCredential),
    };
}

/** Every shortcode/till/registered number this school's accounts are known by —
 * used to match an incoming C2B confirmation or a Pull query to an account. */
export function accountCodes(a: MpesaAccount): string[] {
    return [...new Set([a.shortcode, a.tillNumber, a.registeredShortCode].map(v => trim(v)).filter(Boolean))];
}

// ─── STK top-ups (wallet / student portal) — account-aware ─────────────────────
// mpesa_transactions (meta DB, matches the existing STK callback lookup in
// mpesa.routes.ts) now carries accountId so a later status poll queries the SAME
// account's Daraja app that the push was sent from.

export async function initiateStkTopup(db: Db, opts: { tenantDbName: string; studentId: string; phone: string; amount: number; purpose?: 'wallet' | 'fees'; accountRef?: string; studentName?: string; registrationNo?: string; invoiceId?: string; accountId?: string; channel?: MpesaPromptChannel; whatsapp?: { chatPhone: string; schoolId: string; provider?: string | null; accountId?: string | null; chatJid?: string | null; chatJidAlt?: string | null } }) {
    if (opts.tenantDbName && String(opts.tenantDbName) !== String(db.databaseName || '')) throw new Error('M-PESA transaction school did not match the active school.');
    const tenantDbName = String(db.databaseName || '');
    if (!tenantDbName) throw new Error('School database could not be verified for this M-PESA request.');
    const amount = Number(opts.amount);
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Enter a positive whole KES amount.');
    const studentId = String(opts.studentId || '').trim();
    let studentObjectId: ObjectId | null = null;
    try { studentObjectId = new ObjectId(studentId); } catch { /* query legacy string IDs below */ }
        const student = await db.collection<any>('students').findOne({ $or: [{ _id: studentObjectId || studentId }, { _id: studentId }] });
    if (!student) throw new Error('The selected student could not be verified in this school.');

    if (opts.invoiceId) {
        let invoiceId: ObjectId | string = opts.invoiceId;
        try { invoiceId = new ObjectId(opts.invoiceId); } catch { /* legacy string invoice ID */ }
        const invoice = await db.collection<any>('invoices').findOne({ $or: [{ _id: invoiceId }, { _id: opts.invoiceId }] });
        if (!invoice) throw new Error('The selected invoice could not be found in this school.');
        const invoiceStudentId = String(invoice.studentId || invoice.student_id || '');
        if (invoiceStudentId && invoiceStudentId !== studentId) throw new Error('The selected invoice belongs to a different student.');
        const total = Number(invoice.total_due ?? invoice.amount ?? invoice.totalAmount);
        const paid = Number(invoice.paid_amount ?? invoice.amount_paid ?? invoice.amountPaid ?? 0);
        const balance = Number.isFinite(Number(invoice.balance)) ? Math.max(0, Number(invoice.balance))
            : Number.isFinite(total) && total > 0 ? Math.max(0, total - (Number.isFinite(paid) ? paid : 0)) : null;
        if (balance !== null && amount > balance) throw new Error(`Amount is higher than the invoice balance of KES ${balance.toLocaleString('en-KE')}.`);
        if (balance === 0) throw new Error('This invoice has no outstanding balance.');
    }

    const account = opts.channel
        ? await getPromptAccount(db, opts.channel)
        : opts.accountId ? await getAccount(db, opts.accountId) : await getDefaultAccount(db);
    if (!account) throw new Error('M-PESA is not configured for this school.');
    if (account.enabled === false) throw new Error('There is no enabled M-PESA account for this school.');
    const cfg = toConfig(account);
    if (!isMpesaConfigured(cfg)) throw new Error('M-PESA is not configured for this school.');
    if (!cfg.callbackBase) throw new Error('M-PESA callback URL is not configured.');
    const purpose = opts.purpose || 'wallet';
    const phone = normalizeMsisdn(opts.phone);
    const recent = await getMetaDb().collection('mpesa_transactions').findOne({
        tenantDbName, studentId, phone, amount, purpose,
        status: { $in: ['pending', 'initiated', 'processing'] },
        createdAt: { $gte: new Date(Date.now() - 45_000) },
    });
    if (recent?.checkoutRequestId) return { checkoutRequestId: recent.checkoutRequestId, message: 'An M-PESA prompt for this amount is already pending.' };
    const r = await stkPush(cfg, {
        phone, amount,
        accountRef: opts.accountRef || opts.registrationNo || 'Wallet',
        description: purpose === 'wallet' ? 'Wallet top-up' : 'School fees',
        callbackUrl: `${platformCallbackBaseV1()}/mpesa/callback`,
    });
    await getMetaDb().collection('mpesa_transactions').insertOne({
        checkoutRequestId: r.checkoutRequestId, merchantRequestId: r.merchantRequestId, purpose,
        tenantDbName, studentId, studentName: opts.studentName || student.studentName,
        registrationNo: opts.registrationNo || student.registrationNo || student.admNo, invoiceId: opts.invoiceId || null, amount, phone,
        accountId: String(account._id),
        ...(opts.whatsapp ? {
            whatsappSource: true,
            whatsappChatPhone: opts.whatsapp.chatPhone,
            whatsappSchoolId: opts.whatsapp.schoolId,
            whatsappProvider: opts.whatsapp.provider || null,
            whatsappAccountId: opts.whatsapp.accountId || null,
            whatsappChatJid: opts.whatsapp.chatJid || null,
            whatsappChatJidAlt: opts.whatsapp.chatJidAlt || null,
        } : {}),
        status: 'pending', applied: false, queryCount: 0, createdAt: new Date(),
    });
    return { checkoutRequestId: r.checkoutRequestId, message: r.customerMessage || 'Enter your M-PESA PIN on the phone to complete.' };
}

export async function initiateStkConfigTest(db: Db, accountId: string, rawPhone: string) {
    if (!db.databaseName) throw new Error('School database could not be verified for this M-PESA test.');
    const phone = normalizeMsisdn(rawPhone);
    const account = await getAccount(db, accountId);
    if (!account) throw new Error('M-PESA account not found for this school.');
    if (account.enabled === false) throw new Error('Enable this M-PESA account before running an STK test.');
    const cfg = toConfig(account);
    if (!isMpesaConfigured(cfg)) throw new Error('This M-PESA account is missing its Consumer Key, Consumer Secret, Business Shortcode, or Passkey.');
    const callbackBase = platformCallbackBaseV1();
    if (!callbackBase) throw new Error('The platform M-PESA callback URL is not configured.');
    const recent = await getMetaDb().collection('mpesa_transactions').findOne({
        tenantDbName: db.databaseName, accountId: String(account._id), phone, purpose: 'configuration_test',
        status: { $in: ['pending', 'initiated', 'processing'] }, createdAt: { $gte: new Date(Date.now() - 60_000) },
    });
    if (recent?.checkoutRequestId) return { checkoutRequestId: recent.checkoutRequestId, message: 'An STK test prompt is already pending for this number.' };

    const result = await stkPush(cfg, {
        phone, amount: 1, accountRef: 'SCHTEST', description: 'ShuleCloud STK test',
        callbackUrl: `${callbackBase}/mpesa/callback`,
    });
    await getMetaDb().collection('mpesa_transactions').insertOne({
        checkoutRequestId: result.checkoutRequestId, merchantRequestId: result.merchantRequestId,
        purpose: 'configuration_test', tenantDbName: db.databaseName, accountId: String(account._id),
        amount: 1, phone, status: 'pending', applied: false, queryCount: 0, createdAt: new Date(),
    });
    return { checkoutRequestId: result.checkoutRequestId, message: result.customerMessage || 'KSh 1 STK test prompt sent. Enter the PIN to complete the test.' };
}

export async function checkStkAndComplete(db: Db, checkoutRequestId: string) {
    const meta = getMetaDb();
    const txn = await meta.collection('mpesa_transactions').findOne({ checkoutRequestId });
    if (!txn) return { status: 'unknown' as const };
    if (!txn.tenantDbName || String(txn.tenantDbName) !== String(db.databaseName || '')) return { status: 'unknown' as const };
    if (txn.status === 'completed') return { status: 'completed' as const, receipt: txn.mpesaReceipt || null, receiptPending: !!txn.receiptPending };
    if (txn.status === 'failed') return { status: 'failed' as const, message: txn.resultDesc };
    if (txn.status === 'review') return { status: 'review' as const };
    if (txn.status === 'verification_pending') return { status: 'verification_pending' as const, message: 'Safaricom has not confirmed the result yet. Do not send another prompt; the callback can still update this payment.' };
    const tries = Number(txn.queryCount || 0);
    if (tries >= 30) {
        await meta.collection('mpesa_transactions').updateOne(
            { _id: txn._id, applied: { $ne: true }, status: { $in: ['pending', 'initiated'] } },
            { $set: { status: 'verification_pending', resultDesc: 'Safaricom did not return a terminal STK Query result within the retry limit.' } },
        );
        return { status: 'verification_pending' as const, message: 'Safaricom has not confirmed the result yet. Do not send another prompt; the callback can still update this payment.' };
    }
    const now = Date.now();
    if (txn.status === 'processing' && now - new Date(txn.completionStartedAt || 0).getTime() < 120_000) return { status: 'pending' as const };
    if (txn.status === 'processing') {
        await meta.collection('mpesa_transactions').updateOne(
            { _id: txn._id, status: 'processing', applied: { $ne: true } }, { $set: { status: 'pending' } },
        );
    }
    const lastQuery = txn.lastQueriedAt ? new Date(txn.lastQueriedAt).getTime() : 0;
    if (lastQuery && now - lastQuery < 10_000) return { status: 'pending' as const };
    try {
        const account = txn.accountId ? await getAccount(db, String(txn.accountId)) : await getDefaultAccount(db);
        if (!account || (txn.accountId && String(account._id) !== String(txn.accountId))) return { status: 'pending' as const };
        const cfg = toConfig(account);
        const queryClaim = await meta.collection('mpesa_transactions').updateOne(
            { _id: txn._id, applied: { $ne: true }, $and: [
                { $or: [{ status: { $in: ['pending', 'initiated'] } }, { status: 'processing', completionStartedAt: { $lte: new Date(now - 120_000) } }] },
                { $or: [{ queryCount: { $exists: false } }, { queryCount: { $lt: 30 } }] },
                { $or: [{ lastQueriedAt: { $exists: false } }, { lastQueriedAt: { $lte: new Date(now - 10_000) } }] },
            ] },
            { $set: { lastQueriedAt: new Date(now) }, $inc: { queryCount: 1 } },
        );
        if (!queryClaim.modifiedCount) return { status: 'pending' as const };
        const result: any = await stkQuery(cfg, checkoutRequestId);
        const classification = classifyStkQuery(result);
        if (classification === 'success') {
            return completeStkPayment(checkoutRequestId, {
                source: 'query', tenantDbName: db.databaseName, amount: result?.Amount,
                receipt: result?.MpesaReceiptNumber, resultCode: result?.ResultCode, resultDesc: result?.ResultDesc,
            });
        }
        if (classification === 'failed') {
            return failStkPayment(checkoutRequestId, { tenantDbName: db.databaseName, resultCode: result?.ResultCode, resultDesc: result?.ResultDesc });
        }
    } catch (error: any) {
        await meta.collection('mpesa_transactions').updateOne(
            { _id: txn._id }, { $set: { lastQueryError: String(error?.message || 'query failed').slice(0, 180) } },
        ).catch(() => undefined);
    }
    return { status: 'pending' as const };
}
