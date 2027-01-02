import { Router } from 'express';
import { getMetaDb } from '../lib/mongodb';
import { getAccessToken, registerC2BUrls, registerPullUrl, platformCallbackBaseV1, callbackUrlProblems, isMpesaConfigured } from '../services/mpesa.service';
import {
    listAccounts, getAccount, createAccount, updateAccount, deleteAccount, setDefaultAccount,
    maskAccount, toConfig, initiateStkConfigTest, checkStkAndComplete,
} from '../services/mpesaAccounts.service';

const router = Router();
const tdb = (req: any) => req.tenantDb || getMetaDb();

// ─── M-PESA accounts (per school, supports more than one Paybill/Till) ──────────
router.get('/integrations/mpesa/accounts', async (req, res) => {
    try { res.json((await listAccounts(tdb(req))).map(maskAccount)); }
    catch (e: any) { res.status(500).json({ message: e.message }); }
});

const promptChannels = ['parentPortal', 'studentPortal', 'whatsapp'] as const;
const promptRoutingShape = (doc: any) => ({
    parentPortalAccountId: doc?.parentPortalAccountId || '',
    studentPortalAccountId: doc?.studentPortalAccountId || '',
    whatsappAccountId: doc?.whatsappAccountId || '',
});

router.get('/integrations/mpesa/prompt-routing', async (req, res) => {
    try {
        if (!req.tenantDb) return res.status(403).json({ message: 'School account required.' });
        const routing = await tdb(req).collection('mpesa_prompt_routing').findOne({ _id: 'channels' });
        res.json(promptRoutingShape(routing));
    } catch (e: any) { res.status(500).json({ message: e.message }); }
});

router.put('/integrations/mpesa/prompt-routing', async (req, res) => {
    try {
        const role = String(req.tenantContext?.user?.role || '').toLowerCase().replace(/[_-]+/g, ' ').trim();
        if (!req.tenantDb || !['school admin', 'super admin', 'admin'].includes(role)) {
            return res.status(403).json({ message: 'Only a school administrator can configure M-PESA prompt accounts.' });
        }
        const db = tdb(req);
        const previous = await db.collection('mpesa_prompt_routing').findOne({ _id: 'channels' });
        const next: any = {};
        for (const channel of promptChannels) {
            const field = `${channel}AccountId`;
            const supplied = req.body?.[field];
            const id = supplied === undefined ? String(previous?.[field] || '') : String(supplied || '').trim();
            if (!id) { next[field] = ''; continue; }
            const account = await getAccount(db, id);
            if (!account || account.enabled === false || !isMpesaConfigured(toConfig(account))) {
                return res.status(400).json({ message: 'Choose an enabled, configured M-PESA account for each selected channel.' });
            }
            next[field] = String(account._id);
        }
        await db.collection('mpesa_prompt_routing').updateOne(
            { _id: 'channels' }, { $set: { ...next, updatedAt: new Date() } }, { upsert: true },
        );
        res.json(promptRoutingShape(next));
    } catch (e: any) { res.status(400).json({ message: e.message || 'Could not save M-PESA prompt accounts.' }); }
});

router.post('/integrations/mpesa/accounts', async (req, res) => {
    try {
        if (!String(req.body?.shortcode || '').trim()) return res.status(400).json({ message: 'Enter a Business Shortcode (Paybill number, or the Store/Head Office number for a Till).' });
        const acc = await createAccount(tdb(req), req.body || {});
        res.status(201).json(maskAccount(acc));
    } catch (e: any) { res.status(400).json({ message: e.message }); }
});

router.put('/integrations/mpesa/accounts/:id', async (req, res) => {
    try {
        const acc = await updateAccount(tdb(req), req.params.id, req.body || {});
        if (!acc) return res.status(404).json({ message: 'M-PESA account not found.' });
        res.json(maskAccount(acc));
    } catch (e: any) { res.status(400).json({ message: e.message }); }
});

router.delete('/integrations/mpesa/accounts/:id', async (req, res) => {
    try { await deleteAccount(tdb(req), req.params.id); res.json({ message: 'M-PESA account removed.' }); }
    catch (e: any) { res.status(400).json({ message: e.message }); }
});

router.post('/integrations/mpesa/accounts/:id/set-default', async (req, res) => {
    try { await setDefaultAccount(tdb(req), req.params.id); res.json({ message: 'Default M-PESA account updated.' }); }
    catch (e: any) { res.status(400).json({ message: e.message }); }
});

// Test connectivity (obtains an OAuth token with the account's credentials).
router.post('/integrations/mpesa/accounts/:id/test', async (req, res) => {
    try {
        const acc = await getAccount(tdb(req), req.params.id);
        if (!acc) return res.status(404).json({ message: 'M-PESA account not found.' });
        await getAccessToken(toConfig(acc));
        res.json({ ok: true, message: 'Daraja app authentication passed. This test does not verify that the shortcode is Go-Live enabled for STK Push.' });
    } catch (e: any) { res.status(400).json({ ok: false, message: e.message }); }
});

router.post('/integrations/mpesa/accounts/:id/stk-test', async (req, res) => {
    try {
        const role = String(req.tenantContext?.user?.role || '').toLowerCase().replace(/[_-]+/g, ' ').trim();
        if (!req.tenantDb || !['school admin', 'super admin', 'admin', 'owner'].includes(role)) {
            return res.status(403).json({ message: 'Only a school administrator can send an STK test prompt.' });
        }
        const phone = String(req.body?.phone || '').trim();
        if (!phone) return res.status(400).json({ message: 'Enter the phone number that should receive the KSh 1 test prompt.' });
        const result = await initiateStkConfigTest(tdb(req), req.params.id, phone);
        return res.json({ ok: true, status: 'pending', amount: 1, ...result });
    } catch (e: any) { return res.status(400).json({ ok: false, message: e.message }); }
});

router.get('/integrations/mpesa/accounts/:id/stk-test-status', async (req, res) => {
    try {
        const role = String(req.tenantContext?.user?.role || '').toLowerCase().replace(/[_-]+/g, ' ').trim();
        if (!req.tenantDb || !['school admin', 'super admin', 'admin', 'owner'].includes(role)) {
            return res.status(403).json({ message: 'Only a school administrator can check an STK test.' });
        }
        const account = await getAccount(tdb(req), req.params.id);
        if (!account) return res.status(404).json({ message: 'M-PESA account not found.' });
        const checkoutRequestId = String(req.query.checkoutRequestId || '').trim();
        if (!checkoutRequestId) return res.status(400).json({ message: 'checkoutRequestId is required.' });
        const meta = getMetaDb();
        const txn = await meta.collection('mpesa_transactions').findOne({ checkoutRequestId, tenantDbName: tdb(req).databaseName, accountId: String(account._id), purpose: 'configuration_test' });
        if (!txn) return res.status(404).json({ message: 'STK test transaction was not found for this school.' });
        const result = await checkStkAndComplete(tdb(req), checkoutRequestId);
        return res.json({ ok: true, data: result });
    } catch (e: any) { return res.status(400).json({ ok: false, message: e.message }); }
});

// Register C2B validation/confirmation URLs with Safaricom for one account.
router.post('/integrations/mpesa/accounts/:id/register-urls', async (req, res) => {
    let storeNumber = '';
    try {
        const d = tdb(req);
        const acc = await getAccount(d, req.params.id);
        if (!acc) return res.status(404).json({ message: 'M-PESA account not found.' });
        const cfg = toConfig(acc);
        if (!cfg.callbackBase) return res.status(400).json({ message: 'Platform callback URL (MPESA_CALLBACK_URL) is not set by the operator.' });
        if (!cfg.key || !cfg.secret || !cfg.shortcode) return res.status(400).json({ message: 'Fill in the Consumer Key, Secret and Shortcode for this account first.' });
        // Safaricom rejects any C2B URL containing the word "mpesa". Our endpoints are
        // also served under /pesa/... for exactly this reason — use that, and strip any
        // stray "mpesa" from the operator's callback base just in case. All callbacks
        // are registered on the canonical /v1/ mount (platformCallbackBaseV1).
        const safeBase = platformCallbackBaseV1().replace(/mpesa/gi, 'pesa');
        const validationUrl = `${safeBase}/pesa/c2b/validation`;
        const confirmationUrl = `${safeBase}/pesa/c2b/confirmation`;
        // Catch an unreachable/blocked callback URL before ever calling Safaricom,
        // with a plain-language reason instead of a confusing Daraja rejection.
        const problems = [...new Set([...callbackUrlProblems(validationUrl, cfg.env), ...callbackUrlProblems(confirmationUrl, cfg.env)])];
        if (problems.length) return res.status(400).json({ message: problems.join(' ') });
        storeNumber = String(req.body?.storeNumber || acc.tillNumber || acc.shortcode).trim();
        const result = await registerC2BUrls(cfg, validationUrl, confirmationUrl, 'Completed', storeNumber);
        await d.collection('mpesa_accounts').updateOne({ _id: acc._id }, { $set: { urlsRegistered: true, registeredAt: new Date(), registeredShortCode: storeNumber } });
        res.json({ ok: true, result, registeredShortCode: storeNumber });
    } catch (e: any) {
        // Safaricom's "duplicate registration" response means this attempt was
        // REJECTED — it does NOT mean the new number took effect. If the admin just
        // changed the Till/Store number and is re-registering to point C2B at it,
        // Safaricom's answer here tells us whether that actually happened:
        //   - targeting the SAME number that's already registered → genuinely a
        //     no-op, nothing to report as a problem.
        //   - targeting a DIFFERENT number → Safaricom refused to move it; the OLD
        //     number is still what's live, and only Safaricom support can change it.
        //     Saying "success" here would be lying about what's actually registered.
        if (/already/i.test(e.message || '') && /register/i.test(e.message || '')) {
            const d = tdb(req);
            const acc = await getAccount(d, req.params.id).catch(() => null);
            const previousShortCode = String(acc?.registeredShortCode || '').trim();
            const sameTarget = !!storeNumber && storeNumber === previousShortCode;
            if (sameTarget) {
                if (acc) await d.collection('mpesa_accounts').updateOne({ _id: acc._id }, { $set: { urlsRegistered: true } });
                return res.json({ ok: true, alreadyRegistered: true, registeredShortCode: storeNumber, message: `C2B URLs are already registered for ${storeNumber} — direct payments are being captured.` });
            }
            return res.status(409).json({
                ok: false, alreadyRegistered: true, registeredShortCode: previousShortCode || undefined, attemptedShortCode: storeNumber,
                message: previousShortCode
                    ? `Safaricom refused to move the registration from ${previousShortCode} to ${storeNumber} — it still has ${previousShortCode} registered, not the new number. Safaricom's API doesn't let a shortcode's C2B URLs change once set; ask apisupport@safaricom.co.ke to remove the old registration (or point your Till Number back to ${previousShortCode} if that's the one actually meant to receive payments).`
                    : `Safaricom says ${storeNumber} already has C2B URLs registered (from before this account was added here), and refused this registration. Ask apisupport@safaricom.co.ke to confirm or remove the existing registration if it's not pointed at this system.`,
            });
        }
        if (/failed to obtain m-pesa token/i.test(e.message || '')) {
            // getAccessToken already retried 4x with backoff — a persistent failure
            // here is Safaricom's real reason (bad/expired Consumer Key-Secret,
            // wrong environment, IP not whitelisted for production, etc.), not a
            // transient rate limit. Show it directly instead of a generic retry hint.
            return res.status(400).json({ ok: false, message: `Could not authenticate with Safaricom: ${e.message.replace(/^failed to obtain m-pesa token:\s*/i, '')}. Double-check this account's Consumer Key/Secret and Environment (sandbox vs production).` });
        }
        res.status(400).json({ ok: false, message: e.message });
    }
});

// One-time Pull API registration for one account's shortcode.
router.post('/integrations/mpesa/accounts/:id/register-pull', async (req, res) => {
    try {
        const d = tdb(req);
        const acc = await getAccount(d, req.params.id);
        if (!acc) return res.status(404).json({ message: 'M-PESA account not found.' });
        const cfg = toConfig(acc);
        if (!cfg.key || !cfg.secret || !cfg.shortcode) return res.status(400).json({ message: 'Fill in the Consumer Key, Secret and Shortcode for this account first.' });
        const nominated = String(req.body?.nominatedNumber || '').replace(/\D/g, '');
        if (!/^2547\d{8}$/.test(nominated) && !/^07\d{8}$/.test(nominated)) return res.status(400).json({ message: 'Provide the nominated phone number registered on the M-PESA org portal (e.g. 0712345678).' });
        const base = platformCallbackBaseV1().replace(/mpesa/gi, 'pesa');
        await registerPullUrl(cfg, `${base}/pesa/pull/result`, nominated.startsWith('07') ? '254' + nominated.slice(1) : nominated);
        await d.collection('mpesa_accounts').updateOne({ _id: acc._id }, { $set: { pullRegistered: true, pullRegisteredAt: new Date(), pullNominatedNumber: nominated } });
        res.json({ ok: true, message: 'Pull API registered — you can now Sync transactions from Safaricom.' });
    } catch (e: any) { res.status(400).json({ message: e.message }); }
});

export default router;
