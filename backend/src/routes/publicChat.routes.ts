import { Router, Request, Response } from 'express';
import { ObjectId } from 'mongodb';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { getMetaDb } from '../lib/mongodb';
import { normalizeWhatsAppPhone } from '../services/whatsapp/inbox.service';

const router = Router();
const collection = () => getMetaDb().collection('public_chat_conversations');
const tokenHash = (token: string) => crypto.createHash('sha256').update(token).digest('hex');
const ownerClaims = (req: Request): any => {
    try {
        const header = String(req.headers.authorization || '');
        if (!header.startsWith('Bearer ')) return null;
        return jwt.verify(header.slice(7), process.env.OWNER_JWT_SECRET || 'owner_secret');
    } catch { return null; }
};
const visitorHasAccess = (req: Request, storedHash: string) => {
    const token = String(req.headers['x-chat-token'] || '');
    if (!token || token.length > 200 || !/^[a-f0-9]{64}$/i.test(storedHash || '')) return false;
    const supplied = Buffer.from(tokenHash(token), 'hex');
    const expected = Buffer.from(storedHash, 'hex');
    return crypto.timingSafeEqual(expected, supplied);
};
const chatId = (value: string) => ObjectId.isValid(value) ? new ObjectId(value) : null;
const publicConversation = (row: any) => ({
    id: String(row._id),
    name: row.name,
    email: row.email,
    phone: row.phoneDisplay || row.phone || '',
    school: row.school || '',
    status: row.status || 'open',
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    messages: (Array.isArray(row.messages) ? row.messages : []).map((m: any) => ({
        role: m.role === 'owner' ? 'owner' : 'visitor',
        senderName: String(m.senderName || (m.role === 'owner' ? 'ShuleCloud team' : row.name)),
        text: String(m.text || ''),
        createdAt: m.createdAt,
    })),
});

// Create a visitor-owned conversation. The raw access token is returned once;
// only its hash is stored in the database.
router.post('/conversations', async (req: Request, res: Response) => {
    try {
        const name = String(req.body?.name || '').trim().slice(0, 120);
        const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 254);
        const phoneDisplay = String(req.body?.phone || '').trim().slice(0, 40);
        const phone = normalizeWhatsAppPhone(phoneDisplay);
        const school = String(req.body?.school || '').trim().slice(0, 160);
        const text = String(req.body?.message || '').trim().slice(0, 2000);
        if (!name || !email || !phoneDisplay || !text) return res.status(400).json({ message: 'Name, email, phone number and a message are required.' });
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ message: 'Enter a valid email address.' });
        if (phone.length < 8 || phone.length > 15) return res.status(400).json({ message: 'Enter a valid phone number, including its country code.' });
        const accessToken = crypto.randomBytes(32).toString('hex');
        const now = new Date();
        const doc = {
            name, email, phone, phoneDisplay, school, visitorTokenHash: tokenHash(accessToken),
            status: 'open', unreadForOwner: 1,
            messages: [{ role: 'visitor', senderName: name, text, createdAt: now }],
            createdAt: now, updatedAt: now,
        };
        const result = await collection().insertOne(doc);
        return res.status(201).json({ id: String(result.insertedId), accessToken });
    } catch (e: any) { return res.status(500).json({ message: e.message || 'Could not start the conversation.' }); }
});

// Visitor reads only their conversation by presenting the private access token.
router.get('/conversations/:id', async (req: Request, res: Response) => {
    try {
        const id = chatId(req.params.id);
        if (!id) return res.status(404).json({ message: 'Conversation not found.' });
        const row: any = await collection().findOne({ _id: id });
        if (!row || !visitorHasAccess(req, row.visitorTokenHash)) return res.status(404).json({ message: 'Conversation not found.' });
        return res.json(publicConversation(row));
    } catch (e: any) { return res.status(500).json({ message: e.message || 'Could not load the conversation.' }); }
});

router.post('/conversations/:id/messages', async (req: Request, res: Response) => {
    try {
        const id = chatId(req.params.id);
        const text = String(req.body?.message || '').trim().slice(0, 2000);
        if (!id) return res.status(404).json({ message: 'Conversation not found.' });
        if (!text) return res.status(400).json({ message: 'Write a message first.' });
        const row: any = await collection().findOne({ _id: id }, { projection: { visitorTokenHash: 1, name: 1 } });
        if (!row || !visitorHasAccess(req, row.visitorTokenHash)) return res.status(404).json({ message: 'Conversation not found.' });
        const now = new Date();
        await collection().updateOne({ _id: id }, {
            $push: { messages: { role: 'visitor', senderName: row.name, text, createdAt: now } } as any,
            $set: { updatedAt: now, status: 'open' },
            $inc: { unreadForOwner: 1 },
        });
        return res.json({ ok: true });
    } catch (e: any) { return res.status(500).json({ message: e.message || 'Could not send the message.' }); }
});

// Owner inbox, newest activity first.
router.get('/owner/conversations', async (req: Request, res: Response) => {
    if (!ownerClaims(req)) return res.status(401).json({ message: 'Unauthorized' });
    try {
        const rows = await collection().find({}, { projection: { visitorTokenHash: 0 } }).sort({ updatedAt: -1 }).limit(100).toArray();
        return res.json(rows.map((row: any) => ({
            id: String(row._id), name: row.name, email: row.email, phone: row.phoneDisplay || row.phone || '', school: row.school || '',
            status: row.status || 'open', unread: Number(row.unreadForOwner || 0),
            createdAt: row.createdAt, updatedAt: row.updatedAt,
            lastMessage: row.messages?.[row.messages.length - 1]?.text || '',
            lastRole: row.messages?.[row.messages.length - 1]?.role || 'visitor',
        })));
    } catch (e: any) { return res.status(500).json({ message: e.message || 'Could not load customer chats.' }); }
});

router.get('/owner/conversations/:id', async (req: Request, res: Response) => {
    if (!ownerClaims(req)) return res.status(401).json({ message: 'Unauthorized' });
    try {
        const id = chatId(req.params.id);
        if (!id) return res.status(404).json({ message: 'Conversation not found.' });
        const row: any = await collection().findOne({ _id: id }, { projection: { visitorTokenHash: 0 } });
        if (!row) return res.status(404).json({ message: 'Conversation not found.' });
        await collection().updateOne({ _id: id }, { $set: { unreadForOwner: 0 } });
        return res.json(publicConversation(row));
    } catch (e: any) { return res.status(500).json({ message: e.message || 'Could not load the conversation.' }); }
});

router.post('/owner/conversations/:id/messages', async (req: Request, res: Response) => {
    const claims = ownerClaims(req);
    if (!claims) return res.status(401).json({ message: 'Unauthorized' });
    try {
        const id = chatId(req.params.id);
        const text = String(req.body?.message || '').trim().slice(0, 2000);
        if (!id) return res.status(404).json({ message: 'Conversation not found.' });
        if (!text) return res.status(400).json({ message: 'Write a reply first.' });
        const now = new Date();
        const senderName = String(claims.name || claims.email || 'ShuleCloud team').slice(0, 120);
        const result = await collection().updateOne({ _id: id }, {
            $push: { messages: { role: 'owner', senderName, text, createdAt: now } } as any,
            $set: { updatedAt: now, status: 'open' },
        });
        if (!result.matchedCount) return res.status(404).json({ message: 'Conversation not found.' });
        return res.json({ ok: true });
    } catch (e: any) { return res.status(500).json({ message: e.message || 'Could not send the reply.' }); }
});

export default router;
