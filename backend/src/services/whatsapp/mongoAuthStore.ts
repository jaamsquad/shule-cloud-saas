/**
 * Mongo-backed Baileys auth store (replaces useMultiFileAuthState).
 *
 * Every school keeps its WhatsApp credentials inside ITS OWN tenant database, so
 * sessions are fully isolated and survive backend restarts / horizontal scaling
 * (no files on disk). Credentials are AES-encrypted at rest.
 *
 * Collection: `whatsapp_auth`
 *   { _id: "creds" | "<keyType>-<id>", data: <encrypted-json>, updatedAt }
 */
import { Db } from 'mongodb';
import type { AuthenticationState, SignalDataTypeMap } from '@whiskeysockets/baileys';
import { encrypt, decrypt } from '../../lib/crypto';
import { loadBaileys } from './baileysLoader';

const COLL = 'whatsapp_auth';

const serialize = (value: any, bufferJSON: any): string => encrypt(JSON.stringify(value, bufferJSON.replacer));
const deserialize = (raw: string, bufferJSON: any): any => JSON.parse(decrypt(raw), bufferJSON.reviver);

async function readDoc(db: Db, id: string, bufferJSON: any): Promise<any | null> {
    const doc = await db.collection(COLL).findOne({ _id: id as any });
    if (!doc || !doc.data) return null;
    try { return deserialize(doc.data, bufferJSON); } catch { return null; }
}

async function writeDoc(db: Db, id: string, value: any, bufferJSON: any): Promise<void> {
    await db.collection(COLL).updateOne(
        { _id: id as any },
        { $set: { data: serialize(value, bufferJSON), updatedAt: new Date() } },
        { upsert: true },
    );
}

async function removeDoc(db: Db, id: string): Promise<void> {
    await db.collection(COLL).deleteOne({ _id: id as any }).catch(() => {});
}

export interface MongoAuthState {
    state: AuthenticationState;
    saveCreds: () => Promise<void>;
    /** Wipe every auth document for this tenant (full logout / delete session). */
    clear: () => Promise<void>;
}

/**
 * Build a Baileys AuthenticationState persisted in the given tenant DB.
 */
export async function useMongoAuthState(db: Db): Promise<MongoAuthState> {
    const { initAuthCreds, BufferJSON, proto } = await loadBaileys() as any;
    const creds = (await readDoc(db, 'creds', BufferJSON)) || initAuthCreds();

    return {
        state: {
            creds,
            keys: {
                get: async (type, ids) => {
                    const result: { [id: string]: SignalDataTypeMap[typeof type] } = {};
                    await Promise.all(ids.map(async (id) => {
                        let value = await readDoc(db, `${type}-${id}`, BufferJSON);
                        if (type === 'app-state-sync-key' && value) {
                            value = proto.Message.AppStateSyncKeyData.fromObject(value);
                        }
                        if (value) result[id] = value;
                    }));
                    return result;
                },
                set: async (data) => {
                    const ops: Promise<void>[] = [];
                    for (const type in data) {
                        for (const id in (data as any)[type]) {
                            const value = (data as any)[type][id];
                            const docId = `${type}-${id}`;
                            ops.push(value ? writeDoc(db, docId, value, BufferJSON) : removeDoc(db, docId));
                        }
                    }
                    await Promise.all(ops);
                },
            },
        },
        saveCreds: async () => { await writeDoc(db, 'creds', creds, BufferJSON); },
        clear: async () => { await db.collection(COLL).deleteMany({}).catch(() => {}); },
    };
}
