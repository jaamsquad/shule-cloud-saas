import { Db, ObjectId } from 'mongodb';

export type WhatsAppDirection = 'inbound' | 'outbound';

export interface WhatsAppMessageInput {
    messageId?: string;
    phone: string;
    /** Original WhatsApp JID. Keep @lid addresses intact so QR replies can target them. */
    chatJid?: string | null;
    /** Phone-number alias for an LID, or the participant id for group messages. */
    chatJidAlt?: string | null;
    isGroup?: boolean;
    groupName?: string | null;
    /** Participant who authored a group message. */
    senderJid?: string | null;
    senderJidAlt?: string | null;
    senderName?: string | null;
    text: string;
    direction: WhatsAppDirection;
    status?: string;
    messageType?: string;
    contactName?: string | null;
    timestamp?: Date | number | string;
    accountPhoneId?: string | null;
    accountProvider?: string | null;
    accountId?: string | null;
    error?: string | null;
}

export const normalizeWhatsAppPhone = (raw: string): string => {
    // LIDs and device JIDs can contain a device suffix (user:device@server).
    // It is part of the address, not part of the contact number.
    let phone = String(raw || '').split('@')[0].split(':')[0].replace(/\D/g, '');
    if (phone.startsWith('00')) phone = phone.slice(2);
    else if (phone.startsWith('0')) phone = `254${phone.slice(1)}`;
    else if (phone.length === 9 && /^[71]/.test(phone)) phone = `254${phone}`;
    return phone;
};

const asDate = (value: WhatsAppMessageInput['timestamp']): Date => {
    if (value instanceof Date) return value;
    if (typeof value === 'number') return new Date(value < 1e12 ? value * 1000 : value);
    if (typeof value === 'string' && /^\d+$/.test(value)) {
        const number = Number(value);
        return new Date(number < 1e12 ? number * 1000 : number);
    }
    const date = value ? new Date(value) : new Date();
    return Number.isNaN(date.getTime()) ? new Date() : date;
};

const indexedDbs = new WeakSet<Db>();
async function ensureInboxIndexes(db: Db): Promise<void> {
    if (indexedDbs.has(db)) return;
    await Promise.all([
        db.collection('whatsapp_messages').createIndex({ conversationId: 1, timestamp: 1 }),
        db.collection('whatsapp_conversations').createIndex({ updatedAt: -1 }),
    ]);
    indexedDbs.add(db);
}

/** Store inbound and outbound messages in a school-scoped, idempotent inbox. */
export async function recordWhatsAppMessage(db: Db, input: WhatsAppMessageInput): Promise<void> {
    const phone = normalizeWhatsAppPhone(input.phone);
    if (!phone) return;
    await ensureInboxIndexes(db);

    const timestamp = asDate(input.timestamp);
    const messageId = String(input.messageId || new ObjectId().toHexString());
    const savedContact = await db.collection<any>('whatsapp_contacts').findOne({ _id: phone }, { projection: { name: 1 } }).catch(() => null) as any;
    const contactName = savedContact?.name || input.contactName || null;
    const message = {
        _id: messageId,
        messageId,
        conversationId: phone,
        phone,
        chatJid: input.chatJid || null,
        chatJidAlt: input.chatJidAlt || null,
        isGroup: input.isGroup === true,
        groupName: input.groupName || null,
        senderJid: input.senderJid || null,
        senderJidAlt: input.senderJidAlt || null,
        senderName: input.senderName || null,
        text: String(input.text || ''),
        direction: input.direction,
        status: input.status || (input.direction === 'inbound' ? 'received' : 'sent'),
        messageType: input.messageType || 'text',
        contactName,
        accountPhoneId: input.accountPhoneId || null,
        accountProvider: input.accountProvider || null,
        accountId: input.accountId || null,
        error: input.error || null,
        timestamp,
        createdAt: new Date(),
    };
    const inserted = await db.collection<any>('whatsapp_messages').updateOne(
        { _id: messageId },
        { $setOnInsert: message },
        { upsert: true },
    );
    // Meta retries webhook deliveries. Do not let an old duplicate move the
    // conversation's preview back to an earlier message or increment unread.
    if (inserted.upsertedCount === 0) return;

    const update: any = {
        $set: {
            phone,
            ...(input.chatJid ? { chatJid: input.chatJid } : {}),
            ...(input.chatJidAlt ? { chatJidAlt: input.chatJidAlt } : {}),
            ...(input.isGroup ? { isGroup: true } : {}),
            ...(input.groupName ? { groupName: input.groupName } : {}),
            ...(input.senderJid ? { senderJid: input.senderJid } : {}),
            ...(input.senderJidAlt ? { senderJidAlt: input.senderJidAlt } : {}),
            ...(input.senderName ? { senderName: input.senderName } : {}),
            lastMessage: message.text,
            lastMessageAt: timestamp,
            lastDirection: input.direction,
            updatedAt: new Date(),
            ...(contactName ? { contactName } : {}),
            ...(input.accountPhoneId ? { accountPhoneId: input.accountPhoneId } : {}),
            ...(input.accountProvider ? { accountProvider: input.accountProvider } : {}),
            ...(input.accountId ? { accountId: input.accountId } : {}),
        },
    };
    if (input.direction === 'inbound' && inserted.upsertedCount > 0) update.$inc = { unreadCount: 1 };
    await db.collection<any>('whatsapp_conversations').updateOne({ _id: phone }, update, { upsert: true });
}

export async function updateWhatsAppMessageStatus(
    db: Db,
    messageId: string,
    status: string,
    timestamp?: Date | number | string,
    error?: string | null,
): Promise<void> {
    const at = asDate(timestamp);
    await Promise.all([
        db.collection<any>('whatsapp_messages').updateOne(
            { _id: String(messageId) },
            { $set: { status, statusAt: at, error: error || null } },
        ),
        db.collection('whatsapp_logs').updateMany(
            { messageId: String(messageId) },
            { $set: { status, statusAt: at, error: error || null } },
        ),
    ]);
}

/** Resolve a school contact's display name for an incoming WhatsApp number. */
export async function findWhatsAppContactName(db: Db, rawPhone: string): Promise<string | null> {
    const phone = normalizeWhatsAppPhone(rawPhone);
    if (!phone) return null;
    const variants = [phone];
    if (phone.startsWith('254')) variants.push(phone.slice(3), `0${phone.slice(3)}`);
    const phoneMatch = { $regex: variants.map(value => value.split('').join('\\D*')).join('|') };

    const saved = await db.collection<any>('whatsapp_contacts').findOne({
        $or: [{ _id: phone }, { phone: phoneMatch }],
    }, { projection: { name: 1 } }).catch(() => null) as any;
    if (saved?.name) return String(saved.name);

    const student = await db.collection('students').findOne({
        $or: [
            { parentPhone: phoneMatch }, { fatherPhone: phoneMatch }, { motherPhone: phoneMatch },
            { guardianPhone: phoneMatch }, { phone: phoneMatch },
        ],
    }, { projection: { studentName: 1, name: 1, parentName: 1, fatherName: 1, motherName: 1 } }).catch(() => null);
    if (student) return student.parentName || student.fatherName || student.motherName || `Parent of ${student.studentName || student.name || 'student'}`;

    const parent = await db.collection('parents').findOne({
        $or: [{ whatsappNumber: phoneMatch }, { primaryPhone: phoneMatch }, { phone: phoneMatch }],
    }, { projection: { name: 1, fullName: 1, firstName: 1, lastName: 1 } }).catch(() => null);
    if (parent) return parent.name || parent.fullName || `${parent.firstName || ''} ${parent.lastName || ''}`.trim() || 'Parent';

    const staff = await db.collection('staff').findOne({ phone: phoneMatch }, { projection: { name: 1, employeeName: 1 } }).catch(() => null);
    return staff ? (staff.employeeName || staff.name || 'Staff') : null;
}

/** Copy shared admin QR inbox messages into each school that owns the contact. */
export async function recordPlatformWhatsAppMessage(input: WhatsAppMessageInput): Promise<void> {
    if (input.direction !== 'inbound') return;
    const [{ getMetaDb, getTenantDb, subdomainToDbName }, { getCommSettings, resolveWhatsAppSender }] = await Promise.all([
        import('../../lib/mongodb'),
        import('../communications.service'),
    ]);
    const tenants = await getMetaDb().collection('Tenant').find({ status: 'active' })
        .project({ _id: 1, subdomain: 1, databaseName: 1 }).toArray();
    for (const tenant of tenants as any[]) {
        try {
            const schoolId = String(tenant._id);
            const db = getTenantDb(tenant.databaseName || subdomainToDbName(String(tenant.subdomain || schoolId)));
            const sender = await resolveWhatsAppSender(await getCommSettings(db), schoolId);
            if (sender?.kind !== 'qr' || sender.provider !== 'platform_qr') continue;
            const contactName = await findWhatsAppContactName(db, input.phone);
            if (!contactName) continue;
            await recordWhatsAppMessage(db, { ...input, contactName });
            void import('./automation.service').then(({ handleIncomingWhatsAppAutomation }) =>
                handleIncomingWhatsAppAutomation({
                    db, schoolId, phone: input.phone, text: input.text, messageId: input.messageId,
                    accountProvider: input.accountProvider, accountId: input.accountId,
                    chatJid: input.chatJid, chatJidAlt: input.chatJidAlt, isGroup: input.isGroup,
                }),
            ).catch(error => console.error('[WhatsApp automation] could not start platform QR inbound flow:', error?.message || error));
        } catch { /* one school with invalid configuration must not block the rest */ }
    }
}
