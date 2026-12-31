/**
 * WhatsApp QR session API (per-school, multi-tenant).
 *
 * Every route derives schoolId from the authenticated tenant context populated
 * by the tenancy middleware (which already enforces the cross-tenant token
 * guard). A school can therefore only ever touch its OWN session.
 *
 *   GET    /whatsapp/status      → connection status
 *   GET    /whatsapp/qr          → create-if-needed + current QR (as data-URL)
 *   POST   /whatsapp/connect     → start a connection
 *   POST   /whatsapp/disconnect  → log out the linked device
 *   DELETE /whatsapp/session     → delete the session entirely
 *   GET    /whatsapp/info        → profile photo / name / phone / status
 *   POST   /whatsapp/send        → send a text (foundation for broadcasts)
 *
 * Admin (super_owner) overview:
 *   GET    /whatsapp/admin/sessions          → all schools' sessions
 *   POST   /whatsapp/admin/:schoolId/disconnect
 *   DELETE /whatsapp/admin/:schoolId/session
 */
import { Router, Request, Response, NextFunction } from 'express';
import { createHash, createHmac, timingSafeEqual } from 'crypto';
import jwt from 'jsonwebtoken';
import QRCode from 'qrcode';
import { ObjectId } from 'mongodb';
import { whatsAppManager } from '../services/whatsapp/SessionManager';
import { getMetaDb, getTenantDb, subdomainToDbName } from '../lib/mongodb';
import { logEvent } from '../services/whatsapp/logger';
import { getCommSettings, resolveWhatsAppSender } from '../services/communications.service';
import { findWhatsAppContactName, normalizeWhatsAppPhone, recordWhatsAppMessage, updateWhatsAppMessageStatus } from '../services/whatsapp/inbox.service';
import { permsToModules, resolveStaffPermissions } from '../lib/permissions';

const router = Router();

type WebhookRequest = Request & { rawBody?: Buffer };

function constantTimeStringEqual(left: string, right: string): boolean {
    const a = Buffer.from(left, 'utf8');
    const b = Buffer.from(right, 'utf8');
    return a.length === b.length && timingSafeEqual(a, b);
}

function hasValidMetaSignature(rawBody: Buffer | undefined, signature: string | undefined, appSecret: string): boolean {
    if (!rawBody || !signature) return false;
    const match = /^sha256=([a-f0-9]{64})$/i.exec(signature);
    if (!match) return false;

    const supplied = Buffer.from(match[1], 'hex');
    const expected = createHmac('sha256', appSecret).update(rawBody).digest();
    return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

function isMetaWebhookPayload(body: any): boolean {
    return !!body && typeof body === 'object'
        && body.object === 'whatsapp_business_account'
        && Array.isArray(body.entry)
        && body.entry.length > 0
        && body.entry.every((entry: any) => entry && typeof entry === 'object'
            && Array.isArray(entry.changes)
            && entry.changes.every((change: any) => change && typeof change === 'object'
                && typeof change.field === 'string'
                && change.value && typeof change.value === 'object'));
}

const messageTextOf = (message: any): { text: string; type: string } => {
    const type = String(message?.type || 'text');
    const text = message?.text?.body
        || message?.button?.text
        || message?.interactive?.button_reply?.title
        || message?.interactive?.list_reply?.title
        || message?.image?.caption
        || message?.video?.caption
        || message?.document?.caption
        || (type === 'location' ? `Location: ${message?.location?.latitude}, ${message?.location?.longitude}` : '');
    return { text: String(text || (type === 'text' ? '' : `[${type} message]`)), type };
};

async function tenantsUsingMetaPhone(phoneNumberId: string): Promise<Array<{ db: any; schoolId: string; provider: string }>> {
    const tenants = await getMetaDb().collection('Tenant').find({ status: 'active' }).project({ _id: 1, subdomain: 1, databaseName: 1 }).toArray();
    const ownMatches: Array<{ db: any; schoolId: string; provider: string }> = [];
    const platformMatches: Array<{ db: any; schoolId: string; provider: string }> = [];
    for (const tenant of tenants as any[]) {
        try {
            const schoolId = String(tenant._id);
            const dbName = tenant.databaseName || subdomainToDbName(String(tenant.subdomain || schoolId));
            const db = getTenantDb(dbName);
            const sender = await resolveWhatsAppSender(await getCommSettings(db), schoolId);
            if (sender?.kind === 'api' && sender.phoneId === phoneNumberId) {
                (sender.provider === 'platform_api' ? platformMatches : ownMatches).push({ db, schoolId, provider: sender.provider });
            }
        } catch { /* a broken tenant config should not block other schools' webhook events */ }
    }
    // A phone ID configured as an own-school account must have one clear owner.
    // If duplicated across tenants, drop it rather than expose one school's chat
    // history in another school's inbox. Shared platform senders are contact-mapped below.
    if (ownMatches.length === 1) return ownMatches;
    if (ownMatches.length > 1) return [];
    return platformMatches;
}

type WebhookSchool = { db: any; schoolId: string; settings: any };

async function resolveWebhookSchool(school: string): Promise<WebhookSchool | null> {
    const escaped = school.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const tenant = await getMetaDb().collection('Tenant').findOne({
        status: 'active', subdomain: { $regex: `^${escaped}$`, $options: 'i' },
    });
    if (!tenant) return null;
    const schoolId = String(tenant._id);
    const db = getTenantDb(tenant.databaseName || subdomainToDbName(String(tenant.subdomain || schoolId)));
    return { db, schoolId, settings: await getCommSettings(db) };
}

async function candidatesForWebhookPhone(phoneNumberId: string, school?: WebhookSchool): Promise<Array<{ db: any; schoolId: string; provider: string }>> {
    if (!school) return tenantsUsingMetaPhone(phoneNumberId);

    // Schools using their own Meta app get a tenant-specific callback URL. Accept
    // only the phone number ID saved in that school's settings and route events
    // into that database alone, even if another tenant has similar credentials.
    const mode = String(school.settings.whatsappAccountMode || 'school');
    if (mode !== 'platform'
        && String(school.settings.whatsappPhoneNumberId || '') === phoneNumberId
        && String(school.settings.whatsappApiKey || '')) {
        return [{ db: school.db, schoolId: school.schoolId, provider: 'api' }];
    }
    // A school-tagged callback must never fan shared admin events into other
    // tenant inboxes. Shared platform callbacks use the untagged base URL.
    return [];
}

async function processMetaWebhookEntries(entries: any[], webhookSchool?: WebhookSchool): Promise<void> {
    for (const entry of entries) {
        for (const change of entry.changes || []) {
            if (change.field !== 'messages') continue;
            const value = change.value || {};
            const phoneNumberId = String(value.metadata?.phone_number_id || '');
            if (!phoneNumberId) continue;
            const candidates = await candidatesForWebhookPhone(phoneNumberId, webhookSchool);
            const profiles = new Map<string, string>();
            for (const contact of value.contacts || []) if (contact.wa_id && contact.profile?.name) profiles.set(String(contact.wa_id), String(contact.profile.name));

            for (const message of value.messages || []) {
                const from = normalizeWhatsAppPhone(String(message.from || ''));
                if (!from) continue;
                for (const tenant of candidates) {
                    const matchedName = await findWhatsAppContactName(tenant.db, from);
                    // A shared ShuleCloud sender serves multiple schools. Route an
                    // inbound chat only to tenants that recognize the phone number.
                    if (tenant.provider === 'platform_api' && !matchedName) continue;
                    const name = matchedName || profiles.get(String(message.from)) || null;
                    const content = messageTextOf(message);
                    await recordWhatsAppMessage(tenant.db, {
                        messageId: String(message.id || ''), phone: from, text: content.text,
                        direction: 'inbound', status: 'received', messageType: content.type,
                        contactName: name || profiles.get(String(message.from)) || null,
                        timestamp: message.timestamp, accountPhoneId: phoneNumberId,
                        accountProvider: tenant.provider, accountId: phoneNumberId,
                    });
                    if (content.text && !String(message.from || '').endsWith('@g.us')) {
                        void import('../services/whatsapp/automation.service').then(({ handleIncomingWhatsAppAutomation }) =>
                            handleIncomingWhatsAppAutomation({
                                db: tenant.db, schoolId: tenant.schoolId, phone: from, text: content.text,
                                messageId: String(message.id || ''), accountProvider: tenant.provider, accountId: phoneNumberId,
                            }),
                        ).catch(error => console.error('[WhatsApp automation] could not start Meta inbound flow:', error?.message || error));
                    }
                }
            }

            for (const status of value.statuses || []) {
                if (!status.id || !status.status) continue;
                const error = status.errors?.[0]?.title || status.errors?.[0]?.message || null;
                for (const tenant of candidates) await updateWhatsAppMessageStatus(tenant.db, String(status.id), String(status.status), status.timestamp, error);
            }
        }
    }
}

// Meta's webhook verification handshake. Configure the same token in Meta's
// Webhooks settings and in the backend's WHATSAPP_VERIFY_TOKEN environment var.
router.get('/whatsapp/callback', async (req, res) => {
    let verifyToken: string | undefined;
    const schoolSlug = typeof req.query.school === 'string' ? req.query.school.trim() : '';
    if (schoolSlug) {
        try {
            const school = await resolveWebhookSchool(schoolSlug);
            if (!school) return res.status(404).type('text/plain').send('School webhook configuration was not found');
            verifyToken = school.settings.whatsappVerifyToken;
        } catch {
            return res.status(500).type('text/plain').send('Could not load school webhook configuration');
        }
    } else verifyToken = process.env.WHATSAPP_VERIFY_TOKEN;
    if (!verifyToken) return res.status(503).type('text/plain').send('Webhook verification is not configured');

    const mode = req.query['hub.mode'];
    const suppliedToken = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    if (mode !== 'subscribe' || typeof suppliedToken !== 'string' || typeof challenge !== 'string'
        || !constantTimeStringEqual(suppliedToken, verifyToken)) {
        return res.status(403).type('text/plain').send('Forbidden');
    }

    return res.status(200).type('text/plain').send(challenge);
});

// Authenticate Meta's POST deliveries against the raw request bytes, then
// durably record each payload before acknowledging it. The digest makes Meta
// retries idempotent while retaining the message/status events for processing.
router.post('/whatsapp/callback', async (req: WebhookRequest, res) => {
    const schoolSlug = typeof req.query.school === 'string' ? req.query.school.trim() : '';
    let webhookSchool: WebhookSchool | undefined;
    let appSecret: string | undefined;
    if (schoolSlug) {
        try {
            const found = await resolveWebhookSchool(schoolSlug);
            if (!found) return res.status(404).json({ message: 'School webhook configuration was not found' });
            webhookSchool = found;
            appSecret = found.settings.whatsappAppSecret;
        } catch {
            return res.status(500).json({ message: 'Could not load school webhook configuration' });
        }
    } else appSecret = process.env.WHATSAPP_APP_SECRET;
    if (!appSecret) return res.status(503).json({ message: 'Webhook signature verification is not configured' });

    if (!hasValidMetaSignature(req.rawBody, req.get('x-hub-signature-256'), appSecret)) {
        return res.status(401).json({ message: 'Invalid webhook signature' });
    }
    if (!isMetaWebhookPayload(req.body)) {
        return res.status(400).json({ message: 'Invalid WhatsApp webhook payload' });
    }

    const eventId = createHash('sha256').update(req.rawBody!).digest('hex');
    try {
        // Keep a school's signed callback payload in that school's own database.
        // Only the shared platform callback belongs in the metadata database.
        const eventDb = webhookSchool?.db || getMetaDb();
        await eventDb.collection('whatsapp_webhook_events').updateOne(
            { _id: eventId },
            { $setOnInsert: {
                object: req.body.object,
                entries: req.body.entry,
                receivedAt: new Date(),
            } },
            { upsert: true },
        );
        await processMetaWebhookEntries(req.body.entry, webhookSchool);
        return res.sendStatus(200);
    } catch (error) {
        // Do not ACK a delivery that could not be stored; Meta can retry it.
        console.error('[WhatsApp] Failed to persist verified webhook event:', error);
        return res.status(500).json({ message: 'Webhook event could not be processed' });
    }
});

// ── School scope ─────────────────────────────────────────────────────────────
function schoolIdOf(req: Request): string | null {
    return req.tenantContext?.tenantId || null;
}
function requireSchool(req: Request, res: Response): string | null {
    const id = schoolIdOf(req);
    if (!id || !req.tenantContext?.user) { res.status(401).json({ message: 'School authentication required' }); return null; }
    return id;
}

async function requireWhatsAppInboxAccess(req: Request, res: Response): Promise<boolean> {
    const user = req.tenantContext?.user;
    if (!user || !req.tenantDb) {
        res.status(401).json({ message: 'School staff authentication required' });
        return false;
    }
    const role = String(user.role || '').toLowerCase().replace(/[_-]+/g, ' ').trim();
    if (['school admin', 'super admin', 'admin', 'principal'].includes(role)) return true;
    if (!user.staffId) {
        res.status(403).json({ message: 'Only authorized school staff can access WhatsApp conversations' });
        return false;
    }

    try {
        if (!ObjectId.isValid(String(user.staffId))) {
            res.status(403).json({ message: 'Only authorized school staff can access WhatsApp conversations' });
            return false;
        }
        const staff = await req.tenantDb.collection('staff').findOne({ _id: new ObjectId(String(user.staffId)) });
        if (!staff) {
            res.status(403).json({ message: 'Only authorized school staff can access WhatsApp conversations' });
            return false;
        }
        const permissions = await resolveStaffPermissions(req.tenantDb, staff, { teacherFallback: false });
        if (permissions.includes('*') || permissions.includes('communications.send')) return true;
    } catch { /* fail closed below */ }

    res.status(403).json({ message: 'WhatsApp inbox access requires communications permission' });
    return false;
}

async function requireWhatsAppFeeBalanceAccess(req: Request, res: Response): Promise<boolean> {
    const user = req.tenantContext?.user;
    const role = String(user?.role || '').toLowerCase().replace(/[_-]+/g, ' ').trim();
    if (['school admin', 'super admin', 'admin', 'principal'].includes(role)) return true;
    if (!user?.staffId || !req.tenantDb || !ObjectId.isValid(String(user.staffId))) {
        res.status(403).json({ message: 'Fee balance messaging requires school finance permission.' });
        return false;
    }
    try {
        const staff = await req.tenantDb.collection('staff').findOne({ _id: new ObjectId(String(user.staffId)) });
        if (!staff) {
            res.status(403).json({ message: 'Fee balance messaging requires school finance permission.' });
            return false;
        }
        const titles = [staff.designation, ...(Array.isArray(staff.roles) ? staff.roles : [])].filter(Boolean).join(' ');
        const permissions = await resolveStaffPermissions(req.tenantDb, staff, { teacherFallback: false });
        if (/head\s*-?\s*teacher|head\s*master|head\s*mistress|principal/i.test(titles)
            || permissions.includes('*') || permsToModules(permissions).includes('fees')) return true;
    } catch { /* fail closed below */ }
    res.status(403).json({ message: 'Fee balance messaging requires school finance permission.' });
    return false;
}

async function buildWhatsAppFeeBalance(db: any, studentId: string) {
    const ids: any[] = [studentId];
    if (ObjectId.isValid(studentId)) ids.push(new ObjectId(studentId));
    const student = await db.collection('students').findOne({ _id: { $in: ids } });
    if (!student) return null;
    const stringIds = [...new Set([studentId, String(student._id)])];
    const registrationNumbers = [...new Set([student.registrationNo, student.admNo, student.studentId].filter(Boolean).map(String))];
    const match: any[] = [
        { studentId: { $in: [...ids, ...stringIds] } },
        { student_id: { $in: [...ids, ...stringIds] } },
        { student: { $in: [...ids, ...stringIds] } },
    ];
    for (const registrationNo of registrationNumbers) match.push({ registrationNo }, { admNo: registrationNo });
    const invoices = await db.collection('invoices').find({ $or: match }).toArray();
    let billed = 0, paid = 0, outstanding = 0, outstandingInvoices = 0;
    for (const invoice of invoices) {
        const status = String(invoice.status || '').trim().toLowerCase();
        if (status === 'voided') continue;
        const total = Number(invoice.total_due ?? invoice.total ?? invoice.amount) || 0;
        const isPaid = status === 'paid';
        const invoicePaid = Number(invoice.amount_paid ?? invoice.paid_amount ?? invoice.amountPaid ?? (isPaid ? total : 0)) || 0;
        const explicitBalance = invoice.balance == null || invoice.balance === '' ? NaN : Number(invoice.balance);
        const invoiceBalance = status === 'waived' ? 0 : Math.max(0, Number.isFinite(explicitBalance) ? explicitBalance : total - invoicePaid);
        billed += total;
        paid += invoicePaid;
        outstanding += invoiceBalance;
        if (invoiceBalance > 0) outstandingInvoices++;
    }
    const feeCredit = Math.max(0, Number(student.feeCredit) || 0);
    return {
        studentId: String(student._id),
        studentName: student.studentName || student.name || `${student.firstName || ''} ${student.lastName || ''}`.trim() || 'Student',
        admissionNo: student.registrationNo || student.admNo || '',
        className: student.studentClass || student.currentClass || '',
        billed: Math.round(billed * 100) / 100,
        paid: Math.round(paid * 100) / 100,
        feeCredit: Math.round(feeCredit * 100) / 100,
        balance: Math.round(Math.max(0, outstanding - feeCredit) * 100) / 100,
        outstandingInvoices,
        guardianPhones: [student.parentPhone, student.fatherPhone, student.motherPhone, student.guardianPhone, student.phone, student.mobile, student.primaryPhone]
            .flatMap(value => Array.isArray(value) ? value : [value]).filter(Boolean).map((value: any) => normalizeWhatsAppPhone(String(value))),
    };
}

async function loadInboxFeeBalanceContext(req: Request, res: Response) {
    const schoolId = requireSchool(req, res);
    if (!schoolId) return null;
    if (!(await requireWhatsAppInboxAccess(req, res)) || !(await requireWhatsAppFeeBalanceAccess(req, res))) return null;
    const db = req.tenantDb;
    if (!db) { res.status(401).json({ message: 'School database is unavailable' }); return null; }
    const phone = normalizeWhatsAppPhone(String(req.params.phone || ''));
    if (phone.length < 8 || phone.length > 15) { res.status(400).json({ message: 'Fee balances can only be sent to a one-to-one WhatsApp chat.' }); return null; }
    const conversation = await db.collection<any>('whatsapp_conversations').findOne({ _id: phone });
    if (!conversation) { res.status(404).json({ message: 'WhatsApp conversation was not found for this school' }); return null; }
    if (conversation.isGroup || String(conversation.chatJid || '').endsWith('@g.us')) {
        res.status(400).json({ message: 'Fee balances can only be sent in a one-to-one chat.' }); return null;
    }
    const studentId = String(req.method === 'GET' ? req.query.studentId || '' : req.body?.studentId || '');
    if (!ObjectId.isValid(studentId)) { res.status(400).json({ message: 'Choose a student first.' }); return null; }
    const summary = await buildWhatsAppFeeBalance(db, studentId);
    if (!summary) { res.status(404).json({ message: 'The selected student was not found in this school.' }); return null; }

    const idValues: any[] = [summary.studentId];
    if (ObjectId.isValid(summary.studentId)) idValues.push(new ObjectId(summary.studentId));
    const linkedParents = await db.collection('parents').find({
        $or: [
            { 'linkedStudents.studentId': { $in: idValues } },
            { studentId: { $in: idValues } },
            { studentIds: { $in: idValues } },
        ],
    }, { projection: { primaryPhone: 1, phone: 1, whatsappNumber: 1, mobile: 1, contactPhone: 1 } }).toArray().catch(() => []);
    const guardianPhones = new Set<string>(summary.guardianPhones);
    for (const parent of linkedParents as any[]) {
        for (const value of [parent.primaryPhone, parent.phone, parent.whatsappNumber, parent.mobile, parent.contactPhone]) {
            if (value) guardianPhones.add(normalizeWhatsAppPhone(String(value)));
        }
    }
    const recipientPhones = [phone, normalizeWhatsAppPhone(String(conversation.chatJidAlt || ''))];
    if (!recipientPhones.some(value => value && guardianPhones.has(value))) {
        res.status(403).json({ message: 'This chat number does not match a parent or student phone saved for the selected student. Update the student or parent contact before sending a fee balance.' });
        return null;
    }
    return { db, schoolId, phone, conversation, summary };
}

// ── Lightweight in-memory rate limiter for connection endpoints ───────────────
const hits = new Map<string, { count: number; resetAt: number }>();
function rateLimit(max: number, windowMs: number) {
    return (req: Request, res: Response, next: NextFunction) => {
        const key = `${schoolIdOf(req) || req.ip}:${req.path}`;
        const now = Date.now();
        const rec = hits.get(key);
        if (!rec || rec.resetAt < now) { hits.set(key, { count: 1, resetAt: now + windowMs }); return next(); }
        if (rec.count >= max) {
            const retry = Math.ceil((rec.resetAt - now) / 1000);
            return res.status(429).json({ message: `Too many requests. Try again in ${retry}s.` });
        }
        rec.count += 1; next();
    };
}
const connLimiter = rateLimit(10, 60_000);   // 10 conn-attempts / school / minute
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ── Routes ───────────────────────────────────────────────────────────────────
router.get('/whatsapp/status', async (req, res) => {
    const schoolId = requireSchool(req, res); if (!schoolId) return;
    try {
        const s = await whatsAppManager.getStatus(schoolId);
        res.json({
            connected: s.status === 'connected',
            status: s.status,
            phoneNumber: s.phoneNumber,
            profileName: s.profileName,
            lastSeen: s.lastSeen,
            connectedAt: s.connectedAt,
        });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
});

router.get('/whatsapp/qr', connLimiter, async (req, res) => {
    const schoolId = requireSchool(req, res); if (!schoolId) return;
    try {
        const { qr, expiresAt, status } = await whatsAppManager.getQR(schoolId);
        if (status === 'connected') return res.json({ qr: null, connected: true, status });
        const dataUrl = qr ? await QRCode.toDataURL(qr, { margin: 1, width: 320 }) : null;
        res.json({ qr: dataUrl, raw: qr, expiresAt, status, connected: false });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
});

router.post('/whatsapp/connect', connLimiter, async (req, res) => {
    const schoolId = requireSchool(req, res); if (!schoolId) return;
    try {
        const meta = await whatsAppManager.connect(schoolId);
        res.json({ message: 'Connecting', status: meta.status });
    } catch (e: any) {
        // Log the full stack so the VPS logs reveal the real cause of a 500.
        console.error('[WhatsApp] connect failed:', e?.stack || e?.message || e);
        res.status(500).json({ message: e?.message || 'WhatsApp connect failed', error: String(e?.message || e) });
    }
});

router.post('/whatsapp/disconnect', connLimiter, async (req, res) => {
    const schoolId = requireSchool(req, res); if (!schoolId) return;
    try {
        await whatsAppManager.disconnect(schoolId);
        res.json({ message: 'Disconnected' });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
});

router.delete('/whatsapp/session', connLimiter, async (req, res) => {
    const schoolId = requireSchool(req, res); if (!schoolId) return;
    try {
        await whatsAppManager.deleteSession(schoolId);
        res.json({ message: 'Session deleted' });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
});

router.get('/whatsapp/info', async (req, res) => {
    const schoolId = requireSchool(req, res); if (!schoolId) return;
    try { res.json(await whatsAppManager.getInfo(schoolId)); }
    catch (e: any) { res.status(500).json({ message: e.message }); }
});

// School-scoped WhatsApp Web style inbox. The tenant middleware binds every
// request to this school's database before these queries run.
router.get('/whatsapp/inbox', async (req, res) => {
    const schoolId = requireSchool(req, res); if (!schoolId) return;
    if (!(await requireWhatsAppInboxAccess(req, res))) return;
    try {
        const db = req.tenantDb;
        if (!db) return res.status(401).json({ message: 'School database is unavailable' });
        const q = String(req.query.q || '').trim();
        const filter: any = {};
        if (q) {
            const digits = q.replace(/\D/g, '');
            filter.$or = [
                ...(digits ? [{ phone: { $regex: escapeRegex(digits) } }] : []),
                { contactName: { $regex: escapeRegex(q), $options: 'i' } },
            ];
        }
        const rows = await db.collection('whatsapp_conversations').find(filter).sort({ updatedAt: -1 }).limit(250).toArray();
        res.json(rows.map((row: any) => ({
            id: String(row._id), phone: row.phone || String(row._id), contactName: row.contactName || null,
            lastMessage: row.lastMessage || '', lastMessageAt: row.lastMessageAt || row.updatedAt,
            lastDirection: row.lastDirection || null, unreadCount: Number(row.unreadCount || 0),
            accountProvider: row.accountProvider || null,
            isGroup: row.isGroup === true, groupName: row.groupName || null,
            chatJid: row.chatJid || null, chatJidAlt: row.chatJidAlt || null,
        })));
    } catch (e: any) { res.status(500).json({ message: e.message }); }
});

router.get('/whatsapp/inbox/:phone/messages', async (req, res) => {
    const schoolId = requireSchool(req, res); if (!schoolId) return;
    if (!(await requireWhatsAppInboxAccess(req, res))) return;
    try {
        const db = req.tenantDb;
        if (!db) return res.status(401).json({ message: 'School database is unavailable' });
        const phone = normalizeWhatsAppPhone(String(req.params.phone || ''));
        if (phone.length < 8 || phone.length > 30) return res.status(400).json({ message: 'Invalid conversation address' });
        await db.collection<any>('whatsapp_conversations').updateOne({ _id: phone }, { $set: { unreadCount: 0 } });
        await db.collection('whatsapp_messages').updateMany({ conversationId: phone, direction: 'inbound', readAt: { $exists: false } }, { $set: { readAt: new Date() } });
        const limit = Math.max(1, Math.min(250, Number(req.query.limit) || 150));
        const rows = await db.collection('whatsapp_messages').find({ conversationId: phone }).sort({ timestamp: -1 }).limit(limit).toArray();
        res.json(rows.reverse().map((row: any) => ({
            id: String(row._id), messageId: row.messageId || String(row._id), phone: row.phone,
            text: row.text || '', direction: row.direction, status: row.status || 'sent',
            messageType: row.messageType || 'text', error: row.error || null,
            senderJid: row.senderJid || null, senderJidAlt: row.senderJidAlt || null, senderName: row.senderName || null,
            accountProvider: row.accountProvider || null, accountId: row.accountId || null,
            timestamp: row.timestamp || row.createdAt,
        })));
    } catch (e: any) { res.status(500).json({ message: e.message }); }
});

router.get('/whatsapp/inbox/:phone/fee-balance', async (req, res) => {
    try {
        const context = await loadInboxFeeBalanceContext(req, res);
        if (!context) return;
        const { guardianPhones: _guardianPhones, ...summary } = context.summary;
        res.json(summary);
    } catch (e: any) { res.status(500).json({ message: e?.message || 'Could not load the student fee balance' }); }
});

router.post('/whatsapp/inbox/:phone/fee-balance', rateLimit(15, 60_000), async (req, res) => {
    try {
        const context = await loadInboxFeeBalanceContext(req, res);
        if (!context) return;
        const { db, schoolId, phone, conversation, summary } = context;
        const money = (amount: number) => `KES ${Number(amount || 0).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
        const studentLabel = `${summary.studentName}${summary.admissionNo ? ` (${summary.admissionNo})` : ''}`;
        const message = [
            'School fee balance',
            `Student: ${studentLabel}${summary.className ? ` · ${summary.className}` : ''}`,
            `Total billed: ${money(summary.billed)}`,
            `Payments recorded: ${money(summary.paid)}`,
            ...(summary.feeCredit > 0 ? [`Available fee credit: ${money(summary.feeCredit)}`] : []),
            `Outstanding balance: ${money(summary.balance)}`,
            `Outstanding invoices: ${summary.outstandingInvoices}`,
            'Please contact the school office if you need a detailed statement.',
        ].join('\n');
        const actor = req.tenantContext?.user;
        const results = await (await import('../services/communications.service')).sendWhatsApp(db, {
            to: [phone], message, schoolId, createdBy: actor?.staffId || undefined, audience: 'whatsapp_inbox_fee_balance',
            preferredProvider: conversation.accountProvider || undefined,
            preferredAccountId: conversation.accountId || conversation.accountPhoneId || undefined,
            preferredRecipientAddress: conversation.chatJid || undefined,
            preferredRecipientFallbackAddress: conversation.chatJidAlt || undefined,
        });
        if (!results.some(result => result.status === 'sent')) {
            const reason = results.find(result => result.error)?.error || 'WhatsApp could not send the fee balance.';
            logEvent(schoolId, 'error', { operation: 'inbox_fee_balance', provider: conversation.accountProvider || 'auto', reason });
            return res.status(502).json({ message: reason, results });
        }
        res.json({ ok: true, studentName: summary.studentName, balance: summary.balance, results });
    } catch (e: any) { res.status(400).json({ message: e?.message || 'Could not send the student fee balance' }); }
});

// Sync the groups currently joined by this school's linked QR account.
router.get('/whatsapp/inbox/groups', async (req, res) => {
    const schoolId = requireSchool(req, res); if (!schoolId) return;
    if (!(await requireWhatsAppInboxAccess(req, res))) return;
    try {
        const db = req.tenantDb;
        if (!db) return res.status(401).json({ message: 'School database is unavailable' });
        const groups = await whatsAppManager.getGroups(schoolId);
        const now = new Date();
        const rows = await Promise.all(groups.map(async group => {
            const phone = normalizeWhatsAppPhone(group.jid);
            if (!phone) return null;
            await db.collection<any>('whatsapp_conversations').updateOne(
                { _id: phone },
                { $set: { phone, chatJid: group.jid, isGroup: true, groupName: group.name, accountProvider: 'qr', accountId: schoolId, updatedAt: now }, $setOnInsert: { lastMessage: '', lastMessageAt: now, lastDirection: null, unreadCount: 0, createdAt: now } },
                { upsert: true },
            );
            return { id: phone, phone, contactName: group.name, groupName: group.name, isGroup: true, lastMessage: '', lastMessageAt: now, lastDirection: null, unreadCount: 0, accountProvider: 'qr', chatJid: group.jid, participants: group.participants };
        }));
        res.json(rows.filter(Boolean));
    } catch (e: any) { res.status(503).json({ message: e?.message || 'Could not load groups from the connected WhatsApp account' }); }
});

router.post('/whatsapp/inbox/:phone/contact', rateLimit(30, 60_000), async (req, res) => {
    const schoolId = requireSchool(req, res); if (!schoolId) return;
    if (!(await requireWhatsAppInboxAccess(req, res))) return;
    try {
        const db = req.tenantDb;
        if (!db) return res.status(401).json({ message: 'School database is unavailable' });
        const phone = normalizeWhatsAppPhone(String(req.params.phone || ''));
        const name = String(req.body?.name || '').trim().slice(0, 120);
        if (phone.length < 8 || phone.length > 15) return res.status(400).json({ message: 'Enter a valid phone number before saving this contact' });
        if (!name) return res.status(400).json({ message: 'Contact name is required' });
        const now = new Date();
        await db.collection<any>('whatsapp_contacts').updateOne(
            { _id: phone },
            { $set: { phone, name, updatedAt: now }, $setOnInsert: { createdAt: now, createdBy: req.tenantContext?.user?.staffId || null } },
            { upsert: true },
        );
        await db.collection<any>('whatsapp_conversations').updateOne({ _id: phone }, { $set: { contactName: name, updatedAt: now } });
        res.json({ ok: true, phone, name });
    } catch (e: any) { res.status(500).json({ message: e?.message || 'Could not save contact' }); }
});

router.get('/whatsapp/inbox/:phone/results', async (req, res) => {
    const schoolId = requireSchool(req, res); if (!schoolId) return;
    if (!(await requireWhatsAppInboxAccess(req, res))) return;
    try {
        const db = req.tenantDb;
        if (!db) return res.status(401).json({ message: 'School database is unavailable' });
        const phone = normalizeWhatsAppPhone(String(req.params.phone || ''));
        const studentId = String(req.query.studentId || '');
        if (phone.length < 8 || phone.length > 15) return res.status(400).json({ message: 'Student results can only be sent to a one-to-one WhatsApp chat.' });
        const conversation = await db.collection<any>('whatsapp_conversations').findOne({ _id: phone });
        if (!conversation) return res.status(404).json({ message: 'WhatsApp conversation was not found for this school' });
        if (conversation.isGroup || String(conversation.chatJid || '').endsWith('@g.us')) return res.status(400).json({ message: 'Student results can only be sent in a one-to-one chat.' });
        if (!ObjectId.isValid(studentId)) return res.status(400).json({ message: 'Choose a student first.' });
        const student = await db.collection<any>('students').findOne({ _id: { $in: [studentId, new ObjectId(studentId)] } });
        if (!student) return res.status(404).json({ message: 'The selected student was not found in this school.' });
        const studentIds: any[] = [String(student._id), student._id];
        const markRows = await db.collection('exam_marks').find({
            $or: [{ studentId: { $in: studentIds } }, { student_id: { $in: studentIds } }],
        }).toArray();
        const { onlyPublished } = await import('../lib/examPublish');
        const published = await onlyPublished(db, markRows);
        const examIds = [...new Set(published.map((mark: any) => String(mark.examId ?? mark.exam_id ?? '')).filter(Boolean))];
        if (!examIds.length) return res.json({ studentName: student.studentName || student.name || '', registrationNo: student.registrationNo || student.regNo || student.admNo || student.admissionNo || '', exams: [] });
        const examIdValues: any[] = examIds.flatMap(id => ObjectId.isValid(id) ? [id, new ObjectId(id)] : [id]);
        const examDocs = await db.collection('exams').find({ _id: { $in: examIdValues } }).toArray();
        const examById = new Map(examDocs.map((exam: any) => [String(exam._id), exam]));
        const { resultSnapshot } = await import('../lib/resultLink');
        const exams: any[] = [];
        for (const examId of examIds) {
            if (!examById.has(examId)) continue;
            const snapshot = await resultSnapshot(db, examId, String(student._id));
            if (!snapshot) continue;
            const exam: any = examById.get(examId);
            const examMarks = published.filter((mark: any) => String(mark.examId ?? mark.exam_id ?? '') === examId);
            const historicalClass = examMarks.find((mark: any) => mark.classAtTime || mark.className || mark.currentClass);
            exams.push({
                examId,
                examTitle: snapshot.examTitle || exam.examName || exam.name || 'Exam',
                className: historicalClass?.classAtTime || historicalClass?.className || historicalClass?.currentClass || exam.className || exam.classLevel || snapshot.className || 'Class not recorded',
                term: snapshot.term || exam.term || exam.termName || '',
                year: snapshot.year || exam.academicYear || exam.year || '',
                total: snapshot.total,
                totalMax: snapshot.totalMax,
                meanPercent: snapshot.meanPct,
                meanGrade: snapshot.meanGrade,
                subjectCount: snapshot.subjects.length,
            });
        }
        exams.sort((a, b) => String(b.year).localeCompare(String(a.year)) || String(a.className).localeCompare(String(b.className)) || String(b.term).localeCompare(String(a.term)) || String(a.examTitle).localeCompare(String(b.examTitle)));
        res.json({
            studentName: student.studentName || student.name || `${student.firstName || ''} ${student.lastName || ''}`.trim(),
            registrationNo: student.registrationNo || student.regNo || student.admNo || student.admissionNo || '',
            exams,
        });
    } catch (e: any) { res.status(500).json({ message: e?.message || 'Could not load this student’s published exam records' }); }
});

router.post('/whatsapp/inbox/:phone/results', rateLimit(10, 60_000), async (req, res) => {
    const schoolId = requireSchool(req, res); if (!schoolId) return;
    if (!(await requireWhatsAppInboxAccess(req, res))) return;
    try {
        const db = req.tenantDb;
        if (!db) return res.status(401).json({ message: 'School database is unavailable' });
        const phone = normalizeWhatsAppPhone(String(req.params.phone || ''));
        if (phone.length < 8 || phone.length > 15) return res.status(400).json({ message: 'Student results can only be sent to a one-to-one WhatsApp chat.' });
        const conversation = await db.collection<any>('whatsapp_conversations').findOne({ _id: phone });
        if (!conversation) return res.status(404).json({ message: 'WhatsApp conversation was not found for this school' });
        if (conversation.isGroup || String(conversation.chatJid || '').endsWith('@g.us')) return res.status(400).json({ message: 'Student results can only be sent in a one-to-one chat.' });
        const studentId = String(req.body?.studentId || '');
        const examIds: string[] = [...new Set<string>((Array.isArray(req.body?.examIds) ? req.body.examIds : []).map((id: unknown) => String(id)))].slice(0, 100);
        if (!ObjectId.isValid(studentId) || !examIds.length || examIds.some(id => !ObjectId.isValid(id))) return res.status(400).json({ message: 'Choose at least one exam record to send.' });
        const { resultSnapshot, resultText } = await import('../lib/resultLink');
        const snapshots: any[] = [];
        for (const examId of examIds) {
            const snapshot = await resultSnapshot(db, examId, studentId);
            if (!snapshot) return res.status(409).json({ message: 'One or more selected exam records are not published or do not belong to this student.' });
            snapshots.push(snapshot);
        }
        const schoolName = String(req.tenantContext?.tenantSubdomain || 'School');
        const header = `${schoolName} · Student exam records`;
        const chunks: string[] = [];
        let chunk = header;
        for (const snapshot of snapshots) {
            const block = resultText(snapshot);
            if (header.length + block.length + 2 > 4096) return res.status(413).json({ message: `${snapshot.examTitle} is too long to send in one WhatsApp message.` });
            if (chunk.length + block.length + 2 > 4096) {
                chunks.push(chunk);
                chunk = header;
            }
            chunk += `\n\n${block}`;
        }
        if (chunk.length > header.length) chunks.push(chunk);
        const actor = req.tenantContext?.user;
        const allResults: any[] = [];
        for (const message of chunks) {
            const delivery = await (await import('../services/communications.service')).sendWhatsApp(db, {
                to: [phone], message, schoolId, createdBy: actor?.staffId || undefined, audience: 'whatsapp_inbox_results',
                preferredProvider: conversation.accountProvider || undefined,
                preferredAccountId: conversation.accountId || conversation.accountPhoneId || undefined,
                preferredRecipientAddress: conversation.chatJid || undefined,
                preferredRecipientFallbackAddress: conversation.chatJidAlt || undefined,
            });
            allResults.push(...delivery);
        }
        const sent = allResults.filter(result => result.status === 'sent').length;
        const failed = allResults.length - sent;
        if (!sent) {
            const reason = allResults.find(result => result.error)?.error || 'WhatsApp could not send the selected exam records.';
            return res.status(502).json({ message: reason, sent, failed, total: chunks.length, results: allResults });
        }
        res.json({ ok: true, studentName: snapshots[0].studentName, sent, failed, total: chunks.length, records: snapshots.length, results: allResults });
    } catch (e: any) { res.status(400).json({ message: e?.message || 'Could not send the selected exam records' }); }
});

router.post('/whatsapp/inbox/:phone/result', rateLimit(15, 60_000), async (req, res) => {
    const schoolId = requireSchool(req, res); if (!schoolId) return;
    if (!(await requireWhatsAppInboxAccess(req, res))) return;
    try {
        const db = req.tenantDb;
        if (!db) return res.status(401).json({ message: 'School database is unavailable' });
        const phone = normalizeWhatsAppPhone(String(req.params.phone || ''));
        if (phone.length < 8 || phone.length > 30) return res.status(400).json({ message: 'Invalid conversation address' });
        const conversation = await db.collection<any>('whatsapp_conversations').findOne({ _id: phone });
        if (!conversation) return res.status(404).json({ message: 'WhatsApp conversation was not found for this school' });
        if (conversation.isGroup || String(conversation.chatJid || '').endsWith('@g.us')) {
            return res.status(400).json({ message: 'Student results can only be sent in a one-to-one chat.' });
        }
        const studentId = String(req.body?.studentId || '');
        const examId = String(req.body?.examId || '');
        if (!ObjectId.isValid(studentId) || !ObjectId.isValid(examId)) return res.status(400).json({ message: 'Choose a student and exam.' });
        const exam = await db.collection('exams').findOne({ _id: new ObjectId(examId) });
        if (!exam) return res.status(404).json({ message: 'The selected exam was not found.' });
        const requestedYear = String(req.body?.year || '').trim();
        const requestedTerm = String(req.body?.term || '').trim();
        const examYear = String(exam.academicYear || exam.year || '').trim();
        const examTerm = String(exam.term || exam.termName || '').trim();
        if (requestedYear && examYear !== requestedYear) return res.status(400).json({ message: 'The selected exam does not belong to that academic year.' });
        if (requestedTerm && examTerm.toLowerCase() !== requestedTerm.toLowerCase()) return res.status(400).json({ message: 'The selected exam does not belong to that term.' });
        const { resultSnapshot, resultText } = await import('../lib/resultLink');
        const snapshot = await resultSnapshot(db, examId, studentId);
        if (!snapshot) return res.status(409).json({ message: 'Published results for this student and exam are not available.' });
        const schoolName = String(req.tenantContext?.tenantSubdomain || 'School');
        const message = `${schoolName}\n${resultText(snapshot)}`;
        if (message.length > 4096) return res.status(413).json({ message: 'This result is too long for one WhatsApp message. Send a shorter result summary.' });
        const actor = req.tenantContext?.user;
        const results = await (await import('../services/communications.service')).sendWhatsApp(db, {
            to: [phone], message, schoolId, createdBy: actor?.staffId || undefined, audience: 'whatsapp_inbox_result',
            preferredProvider: conversation.accountProvider || undefined,
            preferredAccountId: conversation.accountId || conversation.accountPhoneId || undefined,
            preferredRecipientAddress: conversation.chatJid || undefined,
            preferredRecipientFallbackAddress: conversation.chatJidAlt || undefined,
        });
        const sent = results.some(result => result.status === 'sent');
        if (!sent) {
            const message = results.find(result => result.error)?.error || 'WhatsApp could not send this result.';
            logEvent(schoolId, 'error', { operation: 'inbox_result', provider: conversation.accountProvider || 'auto', reason: message });
            return res.status(502).json({ message, results });
        }
        res.json({ ok: true, studentName: snapshot.studentName, examTitle: snapshot.examTitle, results });
    } catch (e: any) { res.status(400).json({ message: e?.message || 'Could not send the selected result' }); }
});

router.post('/whatsapp/inbox/:phone/reply', rateLimit(30, 60_000), async (req, res) => {
    const schoolId = requireSchool(req, res); if (!schoolId) return;
    if (!(await requireWhatsAppInboxAccess(req, res))) return;
    try {
        const db = req.tenantDb;
        if (!db) return res.status(401).json({ message: 'School database is unavailable' });
        const phone = normalizeWhatsAppPhone(String(req.params.phone || ''));
        const text = String(req.body?.message || '').trim();
        if (phone.length < 8 || phone.length > 30) return res.status(400).json({ message: 'Invalid conversation address' });
        if (!text) return res.status(400).json({ message: 'Message is required' });
        if (text.length > 4096) return res.status(400).json({ message: 'WhatsApp messages are limited to 4096 characters' });
        const conversation = await db.collection<any>('whatsapp_conversations').findOne({ _id: phone });
        if (!conversation) return res.status(404).json({ message: 'WhatsApp conversation was not found for this school' });
        // Older inbox rows predate chatJid storage. Recover the most recent
        // original WhatsApp address from the message history where available.
        const latestAddress = conversation.chatJid && conversation.chatJidAlt ? null : await db.collection<any>('whatsapp_messages').findOne(
            { conversationId: phone, chatJid: { $type: 'string', $ne: '' } },
            { sort: { timestamp: -1 }, projection: { chatJid: 1, chatJidAlt: 1 } },
        );
        const actor = req.tenantContext?.user;
        const results = await (await import('../services/communications.service')).sendWhatsApp(db, {
            to: [phone], message: text, schoolId,
            createdBy: actor?.staffId || undefined,
            audience: 'whatsapp_inbox_reply',
            preferredProvider: conversation.accountProvider || undefined,
            preferredAccountId: conversation.accountId || conversation.accountPhoneId || undefined,
            // Keep the inbound JID for QR replies. Newer WhatsApp sessions may
            // identify a chat with an @lid address that cannot be rebuilt from digits.
            preferredRecipientAddress: conversation.chatJid || latestAddress?.chatJid || undefined,
            preferredRecipientFallbackAddress: conversation.chatJidAlt || latestAddress?.chatJidAlt || undefined,
        });
        const sent = results.filter(result => result.status === 'sent').length;
        const failed = results.filter(result => result.status !== 'sent').length;
        if (!sent) {
            const message = results.find(result => result.error)?.error || 'WhatsApp reply failed';
            logEvent(schoolId, 'error', { operation: 'inbox_reply', provider: conversation.accountProvider || 'auto', reason: message });
            return res.status(502).json({ message, sent, failed });
        }
        res.json({ ok: true, sent, failed });
    } catch (e: any) { res.status(400).json({ message: e.message }); }
});

router.post('/whatsapp/send', rateLimit(60, 60_000), async (req, res) => {
    const schoolId = requireSchool(req, res); if (!schoolId) return;
    try {
        const { to, message } = req.body || {};
        if (!to || !message) return res.status(400).json({ message: 'to and message are required' });
        const result = await whatsAppManager.sendText(schoolId, String(to), String(message));
        res.json({ message: 'Sent', id: result.id });
    } catch (e: any) { res.status(400).json({ message: e.message }); }
});


// ── Super-owner admin overview ────────────────────────────────────────────────
function requireSuperOwner(req: Request, res: Response): boolean {
    const auth = req.headers.authorization;
    if (!auth?.startsWith('Bearer ')) { res.status(401).json({ message: 'Owner authentication required' }); return false; }
    try {
        const decoded: any = jwt.verify(auth.split(' ')[1], process.env.OWNER_JWT_SECRET || 'owner_secret');
        const role = String(decoded.role || '').toLowerCase();
        if (role !== 'super_owner') { res.status(403).json({ message: 'Super Owner only' }); return false; }
        return true;
    } catch { res.status(401).json({ message: 'Invalid owner token' }); return false; }
}

router.get('/whatsapp/admin/sessions', async (req, res) => {
    if (!requireSuperOwner(req, res)) return;
    try {
        const meta = getMetaDb();
        const tenants = await meta.collection('Tenant').find({ status: 'active' }).project({ _id: 1, name: 1, subdomain: 1, databaseName: 1 }).toArray();
        const rows = await Promise.all(tenants.map(async (t: any) => {
            const dbName = t.databaseName || subdomainToDbName(t.subdomain || String(t._id));
            const db = getTenantDb(dbName);
            const s = await db.collection('whatsapp_sessions').findOne({ schoolId: t._id.toString() }).catch(() => null);
            return {
                schoolId: t._id.toString(), name: t.name || t.subdomain, subdomain: t.subdomain,
                status: s?.status || 'disconnected', live: whatsAppManager.isLive(t._id.toString()),
                phoneNumber: s?.phoneNumber || null, profileName: s?.profileName || null,
                connectedAt: s?.connectedAt || null, lastSeen: s?.lastSeen || null,
            };
        }));
        res.json(rows);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
});

router.post('/whatsapp/admin/:schoolId/disconnect', async (req, res) => {
    if (!requireSuperOwner(req, res)) return;
    try { await whatsAppManager.disconnect(req.params.schoolId); logEvent(req.params.schoolId, 'admin_force_disconnect'); res.json({ message: 'Disconnected' }); }
    catch (e: any) { res.status(500).json({ message: e.message }); }
});

router.delete('/whatsapp/admin/:schoolId/session', async (req, res) => {
    if (!requireSuperOwner(req, res)) return;
    try { await whatsAppManager.deleteSession(req.params.schoolId); logEvent(req.params.schoolId, 'admin_delete_session'); res.json({ message: 'Session deleted' }); }
    catch (e: any) { res.status(500).json({ message: e.message }); }
});

// ── Platform (owner/company) WhatsApp session — key 'platform' in the meta DB ──
// Powers owner login OTPs, owner broadcasts, and new-user credential delivery.
const PLATFORM = 'platform';
router.get('/whatsapp/platform/status', async (req, res) => {
    if (!requireSuperOwner(req, res)) return;
    try {
        const s = await whatsAppManager.getStatus(PLATFORM);
        res.json({ connected: s.status === 'connected', status: s.status, phoneNumber: s.phoneNumber, profileName: s.profileName, lastSeen: s.lastSeen, connectedAt: s.connectedAt });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
});

router.get('/whatsapp/platform/qr', async (req, res) => {
    if (!requireSuperOwner(req, res)) return;
    try {
        const { qr, expiresAt, status } = await whatsAppManager.getQR(PLATFORM);
        if (status === 'connected') return res.json({ qr: null, connected: true, status });
        const dataUrl = qr ? await QRCode.toDataURL(qr, { margin: 1, width: 320 }) : null;
        res.json({ qr: dataUrl, raw: qr, expiresAt, status, connected: false });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
});

router.post('/whatsapp/platform/connect', async (req, res) => {
    if (!requireSuperOwner(req, res)) return;
    try { const meta = await whatsAppManager.connect(PLATFORM); res.json({ message: 'Connecting', status: meta.status }); }
    catch (e: any) { console.error('[WhatsApp] platform connect failed:', e?.stack || e); res.status(500).json({ message: e?.message || 'Connect failed' }); }
});

router.post('/whatsapp/platform/disconnect', async (req, res) => {
    if (!requireSuperOwner(req, res)) return;
    try { await whatsAppManager.disconnect(PLATFORM); res.json({ message: 'Disconnected' }); }
    catch (e: any) { res.status(500).json({ message: e.message }); }
});

router.delete('/whatsapp/platform/session', async (req, res) => {
    if (!requireSuperOwner(req, res)) return;
    try { await whatsAppManager.deleteSession(PLATFORM); res.json({ message: 'Session deleted' }); }
    catch (e: any) { res.status(500).json({ message: e.message }); }
});

router.get('/whatsapp/platform/info', async (req, res) => {
    if (!requireSuperOwner(req, res)) return;
    try { res.json(await whatsAppManager.getInfo(PLATFORM)); }
    catch (e: any) { res.status(500).json({ message: e.message }); }
});

router.post('/whatsapp/platform/send', rateLimit(30, 60_000), async (req, res) => {
    const auth = req.headers.authorization;
    if (!auth?.startsWith('Bearer ')) return res.status(401).json({ message: 'Owner authentication required' });
    try {
        const decoded: any = jwt.verify(auth.split(' ')[1], process.env.OWNER_JWT_SECRET || 'owner_secret');
        const role = String(decoded.role || '').toLowerCase();
        if (!['super_owner', 'owner', 'support', 'sales'].includes(role)) return res.status(403).json({ message: 'Your owner role cannot send customer WhatsApp messages.' });
    } catch { return res.status(401).json({ message: 'Invalid owner token' }); }
    const to = normalizeWhatsAppPhone(String(req.body?.to || ''));
    const message = String(req.body?.message || '').trim();
    if (to.length < 8 || to.length > 15) return res.status(400).json({ message: 'Enter a valid phone number, including its country code.' });
    if (!message) return res.status(400).json({ message: 'Write a message first.' });
    if (message.length > 4096) return res.status(400).json({ message: 'WhatsApp messages are limited to 4096 characters.' });
    try {
        // sendText can restore a saved owner session or wait for an in-progress
        // reconnect. A persisted "connected" label alone is not a live socket.
        const result = await whatsAppManager.sendText(PLATFORM, to, message);
        return res.json({ ok: true, id: result.id });
    } catch (e: any) {
        console.error('[WhatsApp] platform send failed:', e?.stack || e);
        return res.status(502).json({ message: e?.message || 'WhatsApp message could not be sent.' });
    }
});

export default router;
