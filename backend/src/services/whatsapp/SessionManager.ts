/**
 * WhatsAppSessionManager — one isolated WhatsApp Web (Baileys) session per school.
 *
 *  • Multi-tenant: keyed by schoolId (the tenant _id). A session NEVER crosses tenants.
 *  • Persistent: auth creds live in the tenant DB (see mongoAuthStore) so sessions
 *    are restored automatically after a backend restart — no re-scan needed.
 *  • Event-driven: emits 'qr', 'connected', 'disconnected', 'reconnecting',
 *    'authenticated', 'logout', 'session_expired', 'message_received',
 *    'message_sent'. The Socket.IO layer relays these to the browser.
 *  • Self-healing: auto-reconnects on transient drops; surfaces logout/expiry.
 *
 * Designed to hold thousands of concurrent sessions: sockets are created lazily,
 * torn down on logout, and metadata is the single source of truth for status.
 */
import { EventEmitter } from 'events';
import { Db } from 'mongodb';
import { Boom } from '@hapi/boom';
import { getMetaDb, getTenantDb, subdomainToDbName } from '../../lib/mongodb';
import { useMongoAuthState, MongoAuthState } from './mongoAuthStore';
import { loadBaileys } from './baileysLoader';
import { logEvent, makeSilentLogger } from './logger';
import { recordPlatformWhatsAppMessage, recordWhatsAppMessage } from './inbox.service';

const QR_TTL_MS = 20_000;             // WhatsApp QR validity window (~20s)
const MAX_RECONNECT_ATTEMPTS = 5;
const SESSIONS_COLL = 'whatsapp_sessions';

export type SessionStatus =
    | 'disconnected' | 'qr' | 'connecting' | 'authenticated'
    | 'connected' | 'reconnecting' | 'logged_out';

export interface SessionMeta {
    schoolId: string;
    status: SessionStatus;
    sessionId: string;
    phoneNumber: string | null;
    profileName: string | null;
    qr: string | null;            // current QR string (raw), null when connected/expired
    qrExpiresAt: Date | null;
    connectedAt: Date | null;
    lastSeen: Date | null;
    updatedAt: Date;
}

interface LiveSession {
    schoolId: string;
    subdomain: string;
    db: Db;
    sock: any;
    auth: MongoAuthState;
    status: SessionStatus;
    qr: string | null;
    qrExpiresAt: Date | null;
    qrTimer?: NodeJS.Timeout;
    reconnectAttempts: number;
    connecting: boolean;
    phoneNumber: string | null;
    profileName: string | null;
    connectedAt: Date | null;
    lastSeen?: Date | null;
    decryptFails?: number;
    retryCache: SimpleCache;
}

/** Minimal in-memory CacheStore for Baileys' msgRetryCounterCache. */
class SimpleCache {
    private m = new Map<string, any>();
    get<T>(k: string): T | undefined { return this.m.get(k); }
    set(k: string, v: any) { this.m.set(k, v); }
    del(k: string) { this.m.delete(k); }
    flushAll() { this.m.clear(); }
}

class WhatsAppSessionManager extends EventEmitter {
    private sessions = new Map<string, LiveSession>();

    /** Resolve a school's tenant DB + subdomain from the meta registry.
     *  The reserved id 'platform' is the OWNER/company session → stored in meta DB. */
    private async resolveTenant(schoolId: string): Promise<{ db: Db; subdomain: string } | null> {
        if (schoolId === 'platform') return { db: getMetaDb(), subdomain: 'platform' };
        try {
            const { ObjectId } = await import('mongodb');
            const meta = getMetaDb();
            const t = await meta.collection('Tenant').findOne({ _id: new ObjectId(schoolId) });
            if (!t) return null;
            const dbName = t.databaseName || subdomainToDbName(t.subdomain || schoolId);
            return { db: getTenantDb(dbName), subdomain: String(t.subdomain || schoolId) };
        } catch { return null; }
    }

    private metaDoc(s: LiveSession): SessionMeta {
        return {
            schoolId: s.schoolId, status: s.status, sessionId: s.schoolId,
            phoneNumber: s.phoneNumber, profileName: s.profileName,
            qr: s.qr, qrExpiresAt: s.qrExpiresAt, connectedAt: s.connectedAt,
            lastSeen: new Date(), updatedAt: new Date(),
        };
    }

    /** Persist the latest session metadata to the tenant DB. */
    private async persist(s: LiveSession) {
        try {
            await s.db.collection(SESSIONS_COLL).updateOne(
                { schoolId: s.schoolId },
                {
                    $set: {
                        schoolId: s.schoolId, status: s.status, sessionId: s.schoolId,
                        phoneNumber: s.phoneNumber, profileName: s.profileName,
                        qrExpiresAt: s.qrExpiresAt, connectedAt: s.connectedAt,
                        lastSeen: new Date(), updatedAt: new Date(),
                    },
                    $setOnInsert: { createdAt: new Date() },
                },
                { upsert: true },
            );
        } catch { /* metadata best-effort */ }
    }

    private setStatus(s: LiveSession, status: SessionStatus) {
        s.status = status;
        this.persist(s);
    }

    private emitTo(schoolId: string, event: string, payload?: any) {
        this.emit(`${schoolId}:${event}`, payload);
        this.emit(event, { schoolId, ...payload });   // global listeners (admin overview)
    }

    /** Public status for the REST layer (live session or last-known DB metadata). */
    async getStatus(schoolId: string): Promise<SessionMeta> {
        const live = this.sessions.get(schoolId);
        if (live) return this.metaDoc(live);
        const tenant = await this.resolveTenant(schoolId);
        const stored = tenant && await tenant.db.collection(SESSIONS_COLL).findOne({ schoolId });
        return {
            schoolId, status: (stored?.status as SessionStatus) || 'disconnected', sessionId: schoolId,
            phoneNumber: stored?.phoneNumber ?? null, profileName: stored?.profileName ?? null,
            qr: null, qrExpiresAt: stored?.qrExpiresAt ?? null,
            connectedAt: stored?.connectedAt ?? null, lastSeen: stored?.lastSeen ?? null,
            updatedAt: stored?.updatedAt ?? new Date(),
        };
    }

    /** Returns the current QR for a school, creating the session if needed. */
    async getQR(schoolId: string): Promise<{ qr: string | null; expiresAt: Date | null; status: SessionStatus }> {
        const live = this.sessions.get(schoolId);
        if (live?.status === 'connected') return { qr: null, expiresAt: null, status: 'connected' };
        if (live?.qr && live.qrExpiresAt && live.qrExpiresAt > new Date()) {
            return { qr: live.qr, expiresAt: live.qrExpiresAt, status: live.status };
        }
        await this.connect(schoolId);
        // Wait briefly for the first QR (or connection) to arrive.
        const cur = this.sessions.get(schoolId);
        if (cur?.qr) return { qr: cur.qr, expiresAt: cur.qrExpiresAt, status: cur.status };
        const qr = await this.waitForQR(schoolId, 12_000);
        const after = this.sessions.get(schoolId);
        return { qr, expiresAt: after?.qrExpiresAt ?? null, status: after?.status ?? 'connecting' };
    }

    private waitForQR(schoolId: string, timeoutMs: number): Promise<string | null> {
        return new Promise((resolve) => {
            const onQr = (p: any) => { cleanup(); resolve(p?.qr ?? null); };
            const onConn = () => { cleanup(); resolve(null); };
            const timer = setTimeout(() => { cleanup(); resolve(this.sessions.get(schoolId)?.qr ?? null); }, timeoutMs);
            const cleanup = () => {
                clearTimeout(timer);
                this.off(`${schoolId}:qr`, onQr);
                this.off(`${schoolId}:connected`, onConn);
            };
            this.once(`${schoolId}:qr`, onQr);
            this.once(`${schoolId}:connected`, onConn);
        });
    }

    /** Create (or reuse) a school's WhatsApp socket and begin connecting. */
    async connect(schoolId: string): Promise<SessionMeta> {
        const existing = this.sessions.get(schoolId);
        if (existing && (existing.connecting || (existing.status === 'connected' && existing.sock))) {
            return this.metaDoc(existing);
        }

        const tenant = await this.resolveTenant(schoolId);
        if (!tenant) throw new Error('School not found');

        const baileys = await loadBaileys();
        const makeWASocket = (baileys as any).default || (baileys as any).makeWASocket;
        const { fetchLatestBaileysVersion, makeCacheableSignalKeyStore } = baileys as any;

        // Fail loudly (and clearly) if the Baileys helpers didn't resolve — this is
        // the symptom behind "initAuthCreds is not a function" on a stale build.
        if (typeof makeWASocket !== 'function') {
            throw new Error('Baileys makeWASocket unavailable — reinstall @whiskeysockets/baileys on the server (npm install) and rebuild.');
        }

        const auth = await useMongoAuthState(tenant.db);

        // The version lookup makes an outbound HTTPS call; if the host blocks egress
        // or it times out, fall back to a known-good version instead of crashing.
        let version: number[] | undefined;
        try {
            const res = await fetchLatestBaileysVersion();
            version = res?.version;
        } catch (e: any) {
            logEvent(schoolId, 'version_fetch_failed', { error: e?.message });
            version = [2, 3000, 1015901307];   // safe fallback
        }

        const session: LiveSession = existing || {
            schoolId, subdomain: tenant.subdomain, db: tenant.db,
            sock: null, auth, status: 'connecting', qr: null, qrExpiresAt: null,
            reconnectAttempts: 0, connecting: false, phoneNumber: null,
            profileName: null, connectedAt: null, retryCache: new SimpleCache(),
        };
        session.db = tenant.db; session.auth = auth; session.connecting = true;
        this.sessions.set(schoolId, session);
        this.setStatus(session, 'connecting');

        const waLogger = makeSilentLogger();
        const sock = makeWASocket({
            version,
            logger: waLogger,                 // silence Baileys' internal pino logs
            auth: {
                creds: auth.state.creds,
                keys: makeCacheableSignalKeyStore(auth.state.keys, waLogger),
            },
            printQRInTerminal: false,
            browser: ['ShuleCloud', 'Chrome', '1.0.0'],
            markOnlineOnConnect: true,        // present as online so the phone delivers messages live
            syncFullHistory: false,
            // Restore text messages for Baileys' retry path. Returning undefined
            // for every key breaks legitimate resend requests after reconnects.
            getMessage: async (key: any) => {
                if (!key?.id) return undefined;
                const stored = await session.db.collection<any>('whatsapp_messages').findOne(
                    { _id: String(key.id) },
                    { projection: { text: 1, messageType: 1, direction: 1 } },
                ).catch(() => null);
                if (!stored || stored.messageType !== 'text' || !stored.text) return undefined;
                if ((stored.direction === 'outbound') !== !!key.fromMe) return undefined;
                return { conversation: String(stored.text) };
            },
            msgRetryCounterCache: session.retryCache,
        });
        session.sock = sock;

        sock.ev.on('creds.update', auth.saveCreds);
        sock.ev.on('connection.update', (u: any) => this.onConnectionUpdate(schoolId, u));
        sock.ev.on('messages.upsert', (m: any) => {
            if (m?.type === 'notify') {
                for (const msg of m.messages || []) {
                    const fromMe = msg?.key?.fromMe;
                    const remoteJid: string = msg?.key?.remoteJid || '';
                    const remoteJidAlt: string = msg?.key?.remoteJidAlt || '';
                    if (!remoteJid) continue;
                    const isGroup = remoteJid.endsWith('@g.us');
                    const senderJid: string | null = isGroup ? String(msg?.key?.participant || '') || null : null;
                    const senderJidAlt: string | null = isGroup ? String(msg?.key?.participantAlt || '') || null : null;
                    const content = msg?.message || {};
                    const interactiveReply = (baileys as any).getInteractiveResponse?.(msg);
                    const text = content.conversation || content.extendedTextMessage?.text || content.imageMessage?.caption || content.videoMessage?.caption || content.documentMessage?.caption || content.buttonsResponseMessage?.selectedDisplayText || content.listResponseMessage?.title || interactiveReply?.text || '';
                    const messageType = Object.keys(content)[0]?.replace(/Message$/, '') || 'text';

                    // A message we received but couldn't decrypt arrives with no
                    // `message` body. Count these — a burst means corrupted Signal
                    // keys, so we self-heal by clearing creds and re-linking.
                    if (!fromMe && remoteJid.endsWith('@s.whatsapp.net') && !msg?.message) {
                        this.noteDecryptFailure(schoolId);
                        continue;
                    }

                    // WhatsApp is send-only; we still surface inbound events (for
                    // the dashboard) but do NOT auto-reply to them.
                    this.emitTo(schoolId, fromMe ? 'message_sent' : 'message_received', { id: msg?.key?.id, from: remoteJid, text });
                    const inboxMessage = {
                        messageId: msg?.key?.id,
                        // Use WhatsApp's phone-number alias for display and lookup
                        // when it provides one, while retaining remoteJid for replies.
                        phone: /@s\.whatsapp\.net$/i.test(remoteJidAlt) ? remoteJidAlt : remoteJid,
                        // WhatsApp now addresses some contacts with anonymous LIDs.
                        // Persist the exact JID; stripping it to digits and rebuilding
                        // an @s.whatsapp.net JID makes those replies fail as bad-request.
                        chatJid: remoteJid,
                        chatJidAlt: /@s\.whatsapp\.net$/i.test(remoteJidAlt) ? remoteJidAlt : null,
                        isGroup,
                        senderJid,
                        senderJidAlt,
                        senderName: isGroup ? String(msg?.pushName || '').trim() || null : null,
                        text: text || `[${messageType} message]`,
                        direction: fromMe ? 'outbound' : 'inbound',
                        status: fromMe ? 'sent' : 'received',
                        messageType,
                        contactName: msg?.pushName || null,
                        timestamp: msg?.messageTimestamp == null ? undefined : Number(msg.messageTimestamp),
                        accountProvider: schoolId === 'platform' ? 'platform_qr' : 'qr',
                        accountId: schoolId,
                    } as const;
                    void (async () => {
                        if (isGroup) {
                            const metadata = await session.sock.groupMetadata(remoteJid).catch(() => null);
                            (inboxMessage as any).groupName = metadata?.subject || null;
                        }
                        await recordWhatsAppMessage(session.db, inboxMessage);
                        if (schoolId !== 'platform' && !fromMe && !isGroup) {
                            void import('./automation.service').then(({ handleIncomingWhatsAppAutomation }) =>
                                handleIncomingWhatsAppAutomation({
                                    db: session.db, schoolId,
                                    phone: String(inboxMessage.phone), text: String(inboxMessage.text),
                                    messageId: String(inboxMessage.messageId || ''),
                                    selectionId: interactiveReply?.id ? String(interactiveReply.id) : undefined,
                                    accountProvider: inboxMessage.accountProvider,
                                    accountId: inboxMessage.accountId,
                                    chatJid: inboxMessage.chatJid,
                                    chatJidAlt: inboxMessage.chatJidAlt,
                                }),
                            ).catch(error => logEvent(schoolId, 'error', { operation: 'whatsapp_automation', message: error?.message || String(error) }));
                        }
                        if (schoolId === 'platform' && !fromMe) await recordPlatformWhatsAppMessage(inboxMessage);
                    })().catch((error: any) => logEvent(schoolId, 'error', { operation: 'persist_inbox_message', message: error?.message || String(error) }));
                    session.lastSeen = new Date();
                    if (text) session.decryptFails = 0;   // a readable message → keys are healthy
                }
            }
        });

        logEvent(schoolId, 'connect_initiated', { subdomain: tenant.subdomain });
        return this.metaDoc(session);
    }

    private async onConnectionUpdate(schoolId: string, update: any) {
        const s = this.sessions.get(schoolId);
        if (!s) return;
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
            s.qr = qr;
            s.qrExpiresAt = new Date(Date.now() + QR_TTL_MS);
            this.setStatus(s, 'qr');
            if (s.qrTimer) clearTimeout(s.qrTimer);
            // When the QR lapses, mark it expired so the UI can request a fresh one.
            s.qrTimer = setTimeout(() => {
                const cur = this.sessions.get(schoolId);
                if (cur && cur.status === 'qr') {
                    cur.qr = null; cur.qrExpiresAt = null;
                    this.emitTo(schoolId, 'session_expired', {});
                }
            }, QR_TTL_MS);
            this.emitTo(schoolId, 'qr', { qr, expiresAt: s.qrExpiresAt });
            logEvent(schoolId, 'qr_generated');
        }

        if (connection === 'connecting') {
            this.setStatus(s, s.reconnectAttempts > 0 ? 'reconnecting' : 'connecting');
            if (s.reconnectAttempts > 0) this.emitTo(schoolId, 'reconnecting', {});
        }

        if (connection === 'open') {
            s.connecting = false;
            s.reconnectAttempts = 0;
            s.qr = null; s.qrExpiresAt = null;
            if (s.qrTimer) clearTimeout(s.qrTimer);
            const me = s.sock?.user;
            s.phoneNumber = me?.id ? String(me.id).split(':')[0].split('@')[0] : null;
            s.profileName = me?.name || me?.verifiedName || null;
            s.connectedAt = new Date();
            this.setStatus(s, 'connected');
            this.emitTo(schoolId, 'authenticated', {});
            this.emitTo(schoolId, 'connected', { phoneNumber: s.phoneNumber, profileName: s.profileName, connectedAt: s.connectedAt });
            logEvent(schoolId, 'connected', { phoneNumber: s.phoneNumber });
        }

        if (connection === 'close') {
            s.connecting = false;
            const statusCode = (lastDisconnect?.error as Boom)?.output?.statusCode;
            const { DisconnectReason } = await loadBaileys();
            const loggedOut = statusCode === DisconnectReason.loggedOut;

            if (loggedOut) {
                // The phone unlinked this device — wipe creds, require a fresh scan.
                this.setStatus(s, 'logged_out');
                await s.auth.clear().catch(() => {});
                this.emitTo(schoolId, 'logout', { reason: 'logged_out' });
                logEvent(schoolId, 'logout', { reason: 'phone_unlinked' });
                this.sessions.delete(schoolId);
                return;
            }

            // Transient drop — retry with backoff up to the cap.
            if (s.reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
                s.reconnectAttempts += 1;
                this.setStatus(s, 'reconnecting');
                this.emitTo(schoolId, 'reconnecting', { attempt: s.reconnectAttempts });
                logEvent(schoolId, 'reconnecting', { attempt: s.reconnectAttempts, statusCode });
                const delay = Math.min(2000 * s.reconnectAttempts, 15000);
                setTimeout(() => this.connect(schoolId).catch(() => {}), delay);
            } else {
                this.setStatus(s, 'disconnected');
                this.emitTo(schoolId, 'disconnected', { reason: 'max_retries', statusCode });
                logEvent(schoolId, 'disconnected', { reason: 'max_retries' });
            }
        }
    }

    /** Log out the device (clears creds) but keep the session record. */
    async disconnect(schoolId: string): Promise<void> {
        const s = this.sessions.get(schoolId);
        if (s?.sock) { try { await s.sock.logout(); } catch { /* may already be gone */ } }
        if (s) {
            await s.auth.clear().catch(() => {});
            if (s.qrTimer) clearTimeout(s.qrTimer);
            this.setStatus(s, 'logged_out');
            s.phoneNumber = null; s.profileName = null; s.connectedAt = null;
            this.emitTo(schoolId, 'logout', { reason: 'manual' });
            this.sessions.delete(schoolId);
        } else {
            const tenant = await this.resolveTenant(schoolId);
            if (tenant) {
                await tenant.db.collection('whatsapp_auth').deleteMany({}).catch(() => {});
                await tenant.db.collection(SESSIONS_COLL).updateOne(
                    { schoolId }, { $set: { status: 'logged_out', phoneNumber: null, profileName: null, connectedAt: null, updatedAt: new Date() } },
                ).catch(() => {});
            }
        }
        logEvent(schoolId, 'disconnect');
    }

    /** Fully delete a session: end socket, wipe creds AND the metadata record. */
    async deleteSession(schoolId: string): Promise<void> {
        const s = this.sessions.get(schoolId);
        if (s?.sock) { try { s.sock.end(undefined); } catch {} }
        if (s?.qrTimer) clearTimeout(s.qrTimer);
        this.sessions.delete(schoolId);
        const tenant = await this.resolveTenant(schoolId);
        if (tenant) {
            await tenant.db.collection('whatsapp_auth').deleteMany({}).catch(() => {});
            await tenant.db.collection(SESSIONS_COLL).deleteMany({ schoolId }).catch(() => {});
        }
        this.emitTo(schoolId, 'disconnected', { reason: 'deleted' });
        logEvent(schoolId, 'session_deleted');
    }

    /** Rich profile info for the "Connected as" card. */
    async getInfo(schoolId: string): Promise<any> {
        const status = await this.getStatus(schoolId);
        const s = this.sessions.get(schoolId);
        let profilePicUrl: string | null = null;
        if (s?.sock && status.status === 'connected' && s.sock.user?.id) {
            try { profilePicUrl = await s.sock.profilePictureUrl(s.sock.user.id, 'image'); } catch { /* none */ }
        }
        return {
            connected: status.status === 'connected',
            status: status.status,
            phoneNumber: status.phoneNumber,
            profileName: status.profileName,
            profilePicUrl,
            connectedAt: status.connectedAt,
            lastSeen: status.lastSeen,
        };
    }

    /** Fetch the groups joined by this connected WhatsApp account. */
    async getGroups(schoolId: string): Promise<Array<{ jid: string; name: string; participants: number }>> {
        const session = this.sessions.get(schoolId);
        if (!session || session.status !== 'connected' || !session.sock) {
            throw new Error('WhatsApp is not connected. Reconnect the QR account, then load its groups.');
        }
        const groups = await session.sock.groupFetchAllParticipating();
        return Object.entries(groups || {}).map(([jid, value]: [string, any]) => ({
            jid,
            name: String(value?.subject || value?.name || jid),
            participants: Array.isArray(value?.participants) ? value.participants.length : 0,
        })).sort((a, b) => a.name.localeCompare(b.name));
    }

    /** Send a text message, retrying the stored phone alias if WhatsApp rejects an LID. */
    async sendText(schoolId: string, toPhone: string, text: string, fallbackAddress?: string): Promise<{ id?: string }> {
        let s = this.sessions.get(schoolId);

        // The stored record may say connected while this process has no live
        // socket (for example immediately after a restart). Reconnect and wait
        // for the socket before attempting to send. Also repair a stale in-memory
        // session that has a connected status but no socket.
        if (!s || s.status !== 'connected' || !s.sock) {
            const stored = await this.getStatus(schoolId);
            const canReconnect = stored.status === 'connected' || s?.connecting || s?.status === 'reconnecting';
            if (canReconnect) {
                if (!s?.connecting) await this.connect(schoolId);
                await this.waitForConnected(schoolId, 12_000);
                s = this.sessions.get(schoolId);
            }
        }

        if (!s || s.status !== 'connected' || !s.sock) {
            throw new Error(schoolId === 'platform'
                ? 'The owner WhatsApp session is not live. Open Owner → WhatsApp settings, reconnect the account, then try again.'
                : 'WhatsApp is not connected. Open Communications → WhatsApp Integration and scan the QR code.');
        }
        const toJid = (address: string) => /^(?:[\d-]+)(?::\d+)?@(s\.whatsapp\.net|lid|g\.us)$/i.test(address)
            ? address
            : `${address.replace(/[^\d]/g, '')}@s.whatsapp.net`;
        const jid = toJid(String(toPhone || '').trim());
        if (!/^\d[\d:-]*@(s\.whatsapp\.net|lid|g\.us)$/i.test(jid)) throw new Error('WhatsApp recipient address is invalid.');
        let sent: any;
        try {
            sent = await s.sock.sendMessage(jid, { text });
        } catch (primaryError: any) {
            const alternate = fallbackAddress ? toJid(String(fallbackAddress).trim()) : '';
            if (!alternate || alternate === jid || !/@lid$/i.test(jid)) throw primaryError;
            logEvent(schoolId, 'send_retry', { reason: primaryError?.message || 'primary address rejected', addressType: 'lid_to_phone_alias' });
            try {
                sent = await s.sock.sendMessage(alternate, { text });
            } catch (fallbackError: any) {
                throw new Error(`WhatsApp rejected both the chat address and its phone alias: ${fallbackError?.message || primaryError?.message || 'send failed'}`);
            }
        }
        this.emitTo(schoolId, 'message_sent', { to: jid, text });
        recordWhatsAppMessage(s.db, {
            messageId: sent?.key?.id, phone: jid, chatJid: jid, text, direction: 'outbound', status: 'sent',
            accountProvider: schoolId === 'platform' ? 'platform_qr' : 'qr', accountId: schoolId,
        }).catch(() => {});
        return { id: sent?.key?.id };
    }

    /** Send a native WhatsApp single-select list through the school's existing QR session. */
    async sendList(
        schoolId: string,
        toPhone: string,
        list: {
            title?: string;
            body: string;
            buttonText: string;
            footer?: string;
            sections: Array<{ title?: string; rows: Array<{ id: string; title: string; description?: string }> }>;
        },
        fallbackAddress?: string,
        inboxText = list.body,
    ): Promise<{ id?: string }> {
        let s = this.sessions.get(schoolId);
        if (!s || s.status !== 'connected' || !s.sock) {
            const stored = await this.getStatus(schoolId);
            const canReconnect = stored.status === 'connected' || s?.connecting || s?.status === 'reconnecting';
            if (canReconnect) {
                if (!s?.connecting) await this.connect(schoolId);
                await this.waitForConnected(schoolId, 12_000);
                s = this.sessions.get(schoolId);
            }
        }
        if (!s || s.status !== 'connected' || !s.sock) {
            throw new Error('WhatsApp QR session is not connected. Reconnect the school account, then try again.');
        }

        const toJid = (address: string) => /^(?:[\d-]+)(?::\d+)?@(s\.whatsapp\.net|lid|g\.us)$/i.test(address)
            ? address
            : `${address.replace(/[^\d]/g, '')}@s.whatsapp.net`;
        const jid = toJid(String(toPhone || '').trim());
        if (!/^\d[\d:-]*@(s\.whatsapp\.net|lid)$/i.test(jid)) {
            throw new Error('WhatsApp list menus can only be sent to a one-to-one chat.');
        }

        let sent: any;
        try {
            sent = await s.sock.sendMessage(jid, { list });
        } catch (primaryError: any) {
            const alternate = fallbackAddress ? toJid(String(fallbackAddress).trim()) : '';
            if (!alternate || alternate === jid || !/@lid$/i.test(jid)) throw primaryError;
            logEvent(schoolId, 'send_retry', { reason: primaryError?.message || 'primary address rejected', addressType: 'lid_to_phone_alias' });
            try {
                sent = await s.sock.sendMessage(alternate, { list });
            } catch (fallbackError: any) {
                throw new Error(`WhatsApp rejected both the chat address and its phone alias: ${fallbackError?.message || primaryError?.message || 'send failed'}`);
            }
        }

        this.emitTo(schoolId, 'message_sent', { to: jid, text: inboxText, messageType: 'list' });
        recordWhatsAppMessage(s.db, {
            messageId: sent?.key?.id, phone: jid, chatJid: jid, text: inboxText, direction: 'outbound', status: 'sent',
            messageType: 'list', accountProvider: schoolId === 'platform' ? 'platform_qr' : 'qr', accountId: schoolId,
        }).catch(() => {});
        return { id: sent?.key?.id };
    }

    /** Resolve once the school's socket reports 'open' (or timeout). */
    private waitForConnected(schoolId: string, timeoutMs: number): Promise<boolean> {
        if (this.sessions.get(schoolId)?.status === 'connected') return Promise.resolve(true);
        return new Promise((resolve) => {
            const done = (val: boolean) => { cleanup(); resolve(val); };
            const onConn = () => done(true);
            const timer = setTimeout(() => done(this.sessions.get(schoolId)?.status === 'connected'), timeoutMs);
            const cleanup = () => { clearTimeout(timer); this.off(`${schoolId}:connected`, onConn); };
            this.once(`${schoolId}:connected`, onConn);
        });
    }

    /**
     * Track undecryptable inbound messages. A short burst usually means the
     * Signal session is corrupted (often after re-linking the same number). We
     * surface it loudly; recovery is a re-scan (delete + connect). We avoid
     * auto-wiping creds here to not unlink a session that's merely catching up on
     * a few old offline messages.
     */
    private decryptWarned = new Map<string, number>();
    private noteDecryptFailure(schoolId: string): void {
        const s = this.sessions.get(schoolId);
        if (s) s.decryptFails = (s.decryptFails || 0) + 1;
        const n = (s?.decryptFails || 0);
        // Warn once per 10 failures so logs stay readable.
        if (n === 1 || n % 10 === 0) {
            logEvent(schoolId, 'decrypt_failure', { count: n, hint: 'If new messages also fail, delete the WhatsApp session and re-scan the QR.' });
        }
    }

    // ── Background maintenance ────────────────────────────────────────────────
    isLive(schoolId: string): boolean { return this.sessions.has(schoolId); }
    liveSchoolIds(): string[] { return [...this.sessions.keys()]; }

    /**
     * Restore previously-connected sessions on boot, and reconnect any that have
     * gone stale. Called by the heartbeat job.
     */
    async restoreAll(): Promise<void> {
        try {
            const { ObjectId } = await import('mongodb');
            const meta = getMetaDb();
            // The owner/platform linked account is stored in the meta database,
            // not in a tenant database. Restore it too so its persisted status
            // cannot appear connected while the process has no usable socket.
            const platformStored = await meta.collection(SESSIONS_COLL)
                .findOne({ schoolId: 'platform', status: 'connected' }).catch(() => null);
            const platformCreds = platformStored && await meta.collection('whatsapp_auth')
                .findOne({ _id: 'creds' as any }).catch(() => null);
            if (platformStored && platformCreds && !this.sessions.has('platform')) {
                this.connect('platform').catch((e: any) =>
                    logEvent('platform', 'restore_error', { error: e?.message || String(e) })
                );
                logEvent('platform', 'restore_on_boot');
            }

            const tenants = await meta.collection('Tenant').find({ status: 'active' }).project({ _id: 1, subdomain: 1, databaseName: 1 }).toArray();
            for (const t of tenants) {
                const schoolId = t._id.toString();
                if (this.sessions.has(schoolId)) continue;
                const dbName = t.databaseName || subdomainToDbName(t.subdomain || schoolId);
                const db = getTenantDb(dbName);
                const stored = await db.collection(SESSIONS_COLL).findOne({ schoolId, status: 'connected' }).catch(() => null);
                const hasCreds = stored && await db.collection('whatsapp_auth').findOne({ _id: 'creds' as any }).catch(() => null);
                if (stored && hasCreds) {
                    this.connect(schoolId).catch(() => {});
                    logEvent(schoolId, 'restore_on_boot');
                }
            }
            void ObjectId;
        } catch (e: any) { logEvent('system', 'restore_error', { error: e.message }); }
    }

    /** Heartbeat: reconnect connected-but-dropped sessions; clean expired QRs. */
    async heartbeat(): Promise<void> {
        for (const [schoolId, s] of this.sessions) {
            if (s.status === 'qr' && s.qrExpiresAt && s.qrExpiresAt < new Date()) {
                s.qr = null; s.qrExpiresAt = null;
            }
            if (s.status === 'disconnected' && s.reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
                this.connect(schoolId).catch(() => {});
            }
        }
    }
}

export const whatsAppManager = new WhatsAppSessionManager();
