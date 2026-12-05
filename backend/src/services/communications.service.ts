import nodemailer from 'nodemailer';
import { Db } from 'mongodb';
import { getMetaDb } from '../lib/mongodb';
import { resolveEmailRoute } from '../lib/emailRouting';
import { recordWhatsAppMessage } from './whatsapp/inbox.service';

// ─── Settings ─────────────────────────────────────────────────────────────────
// Config now lives on the Integrations page (integration_settings). We merge the
// relevant integration records into the legacy field names the senders expect,
// falling back to any old communication_settings doc for backward compatibility.
export const getCommSettings = async (db: Db): Promise<any> => {
    try {
        const legacy = (await db.collection('communication_settings').findOne({})) || {};
        const integ = await db.collection('integration_settings').find({}).toArray().catch(() => []);
        const byKey: Record<string, any> = {};
        integ.forEach((r: any) => { if (r.integration) byKey[r.integration] = r; });

        const smtp = byKey['smtp'];
        const sendgrid = byKey['sendgrid'];
        const mailgun = byKey['mailgun'];
        const wa = byKey['whatsapp'];

        const merged: any = { ...legacy };

        // Email — prefer a configured/enabled integration, else legacy.
        if (smtp && (smtp.enabled || smtp.host)) {
            merged.emailEnabled = smtp.enabled !== false;
            merged.smtpHost = smtp.host; merged.smtpPort = smtp.port;
            merged.smtpUser = smtp.username; merged.smtpPass = smtp.password;
            merged.emailFromAddress = smtp.fromEmail || merged.emailFromAddress;
            merged.emailFromName = smtp.fromName || merged.emailFromName;
        } else if (sendgrid && (sendgrid.enabled || sendgrid.apiKey)) {
            merged.emailEnabled = sendgrid.enabled !== false;
            merged.emailProvider = 'sendgrid'; merged.sendgridApiKey = sendgrid.apiKey;
            merged.emailFromAddress = sendgrid.fromEmail || merged.emailFromAddress;
            merged.emailFromName = sendgrid.fromName || merged.emailFromName;
        } else if (mailgun && (mailgun.enabled || mailgun.apiKey)) {
            merged.emailEnabled = mailgun.enabled !== false;
            merged.emailProvider = 'mailgun'; merged.mailgunApiKey = mailgun.apiKey; merged.mailgunDomain = mailgun.domain;
            merged.emailFromAddress = mailgun.fromEmail || merged.emailFromAddress;
        }

        // Per-school WhatsApp credentials and sender selection. A school may
        // use its own Meta account or request the platform's shared account.
        if (wa) {
            merged.whatsappEnabled = typeof wa.enabled === 'boolean' ? wa.enabled : merged.whatsappEnabled;
            merged.whatsappApiKey = wa.accessToken || merged.whatsappApiKey;
            merged.whatsappPhoneNumberId = wa.phoneNumberId || merged.whatsappPhoneNumberId;
            merged.whatsappBusinessId = wa.businessId || merged.whatsappBusinessId;
            merged.whatsappVerifyToken = wa.verifyToken || merged.whatsappVerifyToken;
            merged.whatsappAppSecret = wa.appSecret || merged.whatsappAppSecret;
            merged.whatsappAccountMode = wa.accountMode || merged.whatsappAccountMode;
        }

        return merged;
    } catch {
        try { return (await db.collection('communication_settings').findOne({})) || {}; } catch { return {}; }
    }
};

// ─── Recipient resolution ──────────────────────────────────────────────────────
type Audience = 'all' | 'students' | 'parents' | 'staff' | 'teachers';

const uniq = (arr: string[]) => Array.from(new Set(arr.map(s => String(s).trim()).filter(Boolean)));

/** Collect email addresses for an audience from the tenant DB. */
export const resolveEmails = async (db: Db, audience: Audience): Promise<string[]> => {
    const out: string[] = [];
    const want = (a: Audience) => audience === 'all' || audience === a;
    if (want('students')) {
        const s = await db.collection('students').find({}).toArray().catch(() => []);
        s.forEach((x: any) => out.push(x.studentEmail || x.email));
    }
    if (want('parents')) {
        const p = await db.collection('parents').find({}).toArray().catch(() => []);
        p.forEach((x: any) => out.push(x.email));
        const s = await db.collection('students').find({}).toArray().catch(() => []);
        s.forEach((x: any) => out.push(x.parentEmail || x.fatherEmail || x.motherEmail));
    }
    if (want('staff')) {
        const st = await db.collection('staff').find({}).toArray().catch(() => []);
        st.forEach((x: any) => out.push(x.email));
    }
    return uniq(out);
};

/** Normalise a phone number to international format (no +) for WhatsApp. */
export const normalizePhone = (raw: string, defaultCc = '254'): string => {
    let p = String(raw || '').replace(/[^\d]/g, '');
    if (!p) return '';
    if (p.startsWith('0')) p = defaultCc + p.slice(1);
    else if (p.length <= 9) p = defaultCc + p;
    return p;
};

/** Collect phone numbers for an audience from the tenant DB. */
export const resolvePhones = async (db: Db, audience: Audience): Promise<string[]> => {
    const out: string[] = [];
    const want = (a: Audience) => audience === 'all' || audience === a;
    if (want('students')) {
        const s = await db.collection('students').find({}).toArray().catch(() => []);
        s.forEach((x: any) => out.push(x.phone));
    }
    if (want('parents')) {
        const p = await db.collection('parents').find({}).toArray().catch(() => []);
        p.forEach((x: any) => out.push(x.whatsappNumber || x.primaryPhone));
        const s = await db.collection('students').find({}).toArray().catch(() => []);
        s.forEach((x: any) => out.push(x.parentPhone || x.fatherPhone || x.motherPhone || x.guardianPhone));
    }
    if (want('staff')) {
        const st = await db.collection('staff').find({}).toArray().catch(() => []);
        st.forEach((x: any) => out.push(x.phone));
    }
    if (want('teachers')) {
        const st = await db.collection('staff').find({}).toArray().catch(() => []);
        st.forEach((x: any) => {
            if (/teacher|tutor|lecturer/i.test(x.role || x.designation || '') || (x.subjects && x.subjects.length)) out.push(x.phone);
        });
    }
    return uniq(out.map(p => normalizePhone(p)));
};

// ─── Email ──────────────────────────────────────────────────────────────────────
const buildTransport = (s: any) => {
    const host = s.smtpHost || process.env.SMTP_HOST;
    const port = Number(s.smtpPort || process.env.SMTP_PORT || 587);
    const user = s.smtpUser || process.env.SMTP_USER;
    const pass = s.smtpPass || process.env.SMTP_PASS;
    if (!host || !user || !pass) {
        throw new Error('Email is not configured. Set SMTP host, user and password in Communications → Settings.');
    }
    return nodemailer.createTransport({ host, port, secure: port === 465, auth: { user, pass } });
};

const plainToHtml = (msg: string) =>
    `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1f2937;line-height:1.6">${String(msg).replace(/\n/g, '<br>')}</div>`;

export interface SendResult { to: string; status: 'sent' | 'failed'; error?: string | null; messageId?: string }

export type WhatsAppSender =
    | { kind: 'api'; provider: 'api' | 'platform_api'; token: string; phoneId: string }
    | { kind: 'qr'; provider: 'qr' | 'platform_qr'; sessionId: string };

/** Resolve a complete credential/session pair without mixing school and platform credentials. */
export const resolveWhatsAppSender = async (settings: any, schoolId?: string): Promise<WhatsAppSender | null> => {
    const { whatsAppManager } = await import('./whatsapp/SessionManager');
    const ownToken = String(settings.whatsappApiKey || '').trim();
    const ownPhoneId = String(settings.whatsappPhoneNumberId || '').trim();
    const ownApi = ownToken && ownPhoneId ? { token: ownToken, phoneId: ownPhoneId } : null;
    const platformToken = String(process.env.WHATSAPP_TOKEN || '').trim();
    const platformPhoneId = String(process.env.WHATSAPP_PHONE_ID || '').trim();
    const platformApi = platformToken && platformPhoneId ? { token: platformToken, phoneId: platformPhoneId } : null;

    // Keep credentials tenant-owned by default. A school must explicitly opt
    // into the platform account before any shared credentials can be selected.
    const mode = ['school', 'platform', 'auto'].includes(String(settings.whatsappAccountMode || ''))
        ? String(settings.whatsappAccountMode) : 'school';
    const legacyProvider = !settings.whatsappAccountMode ? String(settings.whatsappProvider || '') : '';
    const ownQrConnected = !!schoolId && (await whatsAppManager.getStatus(schoolId)).status === 'connected';

    if (legacyProvider === 'qr') {
        return ownQrConnected ? { kind: 'qr', provider: 'qr', sessionId: schoolId! } : null;
    }
    if (legacyProvider === 'api') {
        if (ownApi) return { kind: 'api', provider: 'api', ...ownApi };
        const credentials = mode === 'platform' ? platformApi : null;
        return credentials ? { kind: 'api', provider: 'platform_api', ...credentials } : null;
    }

    if (mode === 'school') {
        if (ownApi) return { kind: 'api', provider: 'api', ...ownApi };
        return ownQrConnected ? { kind: 'qr', provider: 'qr', sessionId: schoolId! } : null;
    }

    if (mode === 'platform') {
        if (platformApi) return { kind: 'api', provider: 'platform_api', ...platformApi };
        const platformQrConnected = (await whatsAppManager.getStatus('platform')).status === 'connected';
        return platformQrConnected ? { kind: 'qr', provider: 'platform_qr', sessionId: 'platform' } : null;
    }

    // Automatic mode chooses between this school's own QR and Meta connections.
    // The shared platform account is selected only by choosing platform mode.
    if (ownQrConnected) return { kind: 'qr', provider: 'qr', sessionId: schoolId! };
    if (ownApi) return { kind: 'api', provider: 'api', ...ownApi };
    return null;
};

export const sendEmail = async (
    db: Db,
    { to, subject, message, html, from, attachments }: { to: string[]; subject: string; message?: string; html?: string; from?: string; attachments?: { filename: string; content: Buffer; contentType?: string }[] },
): Promise<SendResult[]> => {
    const s = await getCommSettings(db);
    // the school's own account or ShuleCloud's, as the owner set for this school (lib/emailRouting)
    const route = await resolveEmailRoute(db, s);
    if (s.emailEnabled === false && route.mode !== 'platform') throw new Error('Email sending is disabled in Communications → Settings.');
    if (!route.smtp) throw new Error(route.reason || 'Email is not configured.');
    const transport = buildTransport({ smtpHost: route.smtp.host, smtpPort: route.smtp.port, smtpUser: route.smtp.user, smtpPass: route.smtp.pass });
    const fromAddr = route.via === 'platform' ? route.smtp.fromAddress : (from || route.smtp.fromAddress);
    const fromName = route.smtp.fromName || 'School';
    const replyTo = route.via === 'platform' ? (from || route.smtp.replyTo) : undefined;
    const recipients = uniq(to);
    const bodyHtml = html || (message ? plainToHtml(message) : '');

    const results: SendResult[] = [];
    for (const r of recipients) {
        let result: SendResult;
        try {
            const info = await transport.sendMail({
                from: `"${fromName}" <${fromAddr}>`, to: r, subject, ...(replyTo ? { replyTo } : {}),
                text: message || undefined, html: bodyHtml || undefined,
                attachments: attachments && attachments.length ? attachments : undefined,
            });
            result = { to: r, status: 'sent', messageId: info.messageId };
        } catch (e: any) {
            result = { to: r, status: 'failed', error: e.message };
        }
        results.push(result);
        db.collection('email_logs').insertOne({
            to: r, subject, status: result.status, error: result.error || null,
            channel: 'email', via: route.via, createdAt: new Date(),
        }).catch(() => {});
    }
    return results;
};

// ─── WhatsApp ─────────────────────────────────────────────────────────────────
// A school can send from its own Meta/QR account, or explicitly choose the
// platform admin's shared Meta/QR account. Automatic mode stays school-owned.
export const sendWhatsApp = async (
    db: Db,
    { to, message, schoolId, createdBy, audience, preferredProvider, preferredAccountId }: {
        to: string[]; message: string; schoolId?: string; createdBy?: string; audience?: string;
        preferredProvider?: string; preferredAccountId?: string;
    },
): Promise<SendResult[]> => {
    const s = await getCommSettings(db);
    let sender = await resolveWhatsAppSender(s, schoolId);
    if (preferredProvider) {
        const mode = ['school', 'platform', 'auto'].includes(String(s.whatsappAccountMode || ''))
            ? String(s.whatsappAccountMode) : 'school';
        const schoolAllowed = mode !== 'platform';
        const platformAllowed = mode === 'platform';
        const ownToken = String(s.whatsappApiKey || '').trim();
        const ownPhoneId = String(s.whatsappPhoneNumberId || '').trim();
        const platformToken = String(process.env.WHATSAPP_TOKEN || '').trim();
        const platformPhoneId = String(process.env.WHATSAPP_PHONE_ID || '').trim();
        const { whatsAppManager } = await import('./whatsapp/SessionManager');

        if (preferredProvider === 'api' && schoolAllowed && ownToken && ownPhoneId
            && (!preferredAccountId || preferredAccountId === ownPhoneId)) {
            sender = { kind: 'api', provider: 'api', token: ownToken, phoneId: ownPhoneId };
        } else if (preferredProvider === 'platform_api' && platformAllowed && platformToken && platformPhoneId
            && (!preferredAccountId || preferredAccountId === platformPhoneId)) {
            sender = { kind: 'api', provider: 'platform_api', token: platformToken, phoneId: platformPhoneId };
        } else if (preferredProvider === 'qr' && schoolAllowed && schoolId
            && (!preferredAccountId || preferredAccountId === schoolId)
            && (await whatsAppManager.getStatus(schoolId)).status === 'connected') {
            sender = { kind: 'qr', provider: 'qr', sessionId: schoolId };
        } else if (preferredProvider === 'platform_qr' && platformAllowed
            && (!preferredAccountId || preferredAccountId === 'platform')
            && (await whatsAppManager.getStatus('platform')).status === 'connected') {
            sender = { kind: 'qr', provider: 'platform_qr', sessionId: 'platform' };
        } else {
            throw new Error('The WhatsApp account for this conversation is no longer available or selected for this school. Check WhatsApp settings.');
        }
    }
    if (!sender) {
        throw new Error('WhatsApp is not ready. Configure this school’s Meta Phone Number ID and Access Token, choose the shared admin account, or connect the required WhatsApp QR session.');
    }
    const ownSchoolQr = sender.kind === 'qr' && sender.sessionId === schoolId;
    if (!ownSchoolQr && s.whatsappEnabled !== true) {
        throw new Error('WhatsApp sending is disabled for this school. Enable the WhatsApp integration in Integrations.');
    }

    const recipients = uniq(to.map(t => normalizePhone(t)));
    const results: SendResult[] = [];
    const log = (r: SendResult, via: string) => {
        results.push(r);
        db.collection('whatsapp_logs').insertOne({
            to: r.to, message, status: r.status, error: r.error || null, messageId: r.messageId || null,
            channel: 'whatsapp', provider: via, createdBy: createdBy || null, audience: audience || null, createdAt: new Date(),
        }).catch(() => {});
        recordWhatsAppMessage(db, {
            messageId: r.messageId,
            phone: r.to,
            text: message,
            direction: 'outbound',
            status: r.status,
            error: r.error || null,
            accountPhoneId: sender.kind === 'api' ? sender.phoneId : null,
            accountProvider: sender.provider,
            accountId: sender.kind === 'api' ? sender.phoneId : sender.sessionId,
        }).catch(() => {});
    };

    // ── WhatsApp Web session (school or shared platform account) ───────────────
    if (sender.kind === 'qr') {
        for (const r of recipients) {
            try {
                const { whatsAppManager } = await import('./whatsapp/SessionManager');
                const sent = await whatsAppManager.sendText(sender.sessionId, r, message);
                log({ to: r, status: 'sent', messageId: sent.id }, sender.provider);
            } catch (e: any) {
                log({ to: r, status: 'failed', error: e.message }, sender.provider);
            }
        }
        return results;
    }

    // ── Meta Cloud API ─────────────────────────────────────────────────────────
    for (const r of recipients) {
        try {
            const resp = await fetch(`https://graph.facebook.com/v19.0/${sender.phoneId}/messages`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${sender.token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ messaging_product: 'whatsapp', to: r, type: 'text', text: { preview_url: false, body: message } }),
            });
            const data: any = await resp.json().catch(() => ({}));
            const ok = resp.ok && Array.isArray(data?.messages);
            log({ to: r, status: ok ? 'sent' : 'failed', messageId: data?.messages?.[0]?.id, error: ok ? null : (data?.error?.message || `HTTP ${resp.status}`) }, sender.provider);
        } catch (e: any) {
            log({ to: r, status: 'failed', error: e.message }, sender.provider);
        }
    }
    return results;
};

export const dbFromReq = (req: any): Db => req.tenantDb || getMetaDb();
export const schoolIdFromReq = (req: any): string | undefined => req.tenantContext?.tenantId;
