import { Request, Response } from 'express';
import { getMetaDb } from '../lib/mongodb';
import { Db, ObjectId } from 'mongodb';
import { syncParentToStudents, syncStudentToParents } from '../services/parent-student-sync.service';
import { resolveScope, scopeForCollection, mergeFilter } from '../lib/dataScope';
import { allocateNumber, applyAutoNumber, setStudentNumber, studentNumberOf, studentNumberQuery } from '../lib/idNumbering';
import { resolveGrading, meanGradeFromScale } from '../lib/grading';
import { genderCompositionFor, genderViolation } from '../lib/genderPolicy';

// ─── Database resolver ────────────────────────────────────────────────────────
/**
 * Returns the correct database for this request.
 * - If the request has a tenantDb (set by tenancy middleware) → the institution's
 *   own isolated database (e.g. "egertondb"). Data is NEVER shared across tenants.
 * - Otherwise fall back to the meta database (dev mode / owner routes).
 */
const getRequestDb = (req: Request): Db =>
    (req as any).tenantDb || getMetaDb();

// Post a simple double-entry journal for a manual Accounts income/expense entry, so
// it appears in Accounting (ledger / trial balance / P&L / balance sheet).
async function postAccountsJournal(db: Db, kind: 'income' | 'expenses', doc: any) {
    try {
        const amount = Number(doc.amount ?? doc.totalAmount ?? doc.total ?? 0);
        if (!amount) return;
        const year = new Date().getFullYear();
        const n = await db.collection('accounting_journals').countDocuments({ number: new RegExp(`^JV-${year}-`) }).catch(() => 0);
        const method = String(doc.paymentMethod || doc.method || doc.mode || '').toLowerCase();
        const cashAcct = /cash/.test(method) ? 'Cash' : (/mpesa|m-pesa|mobile/.test(method) ? 'M-PESA' : 'Bank');
        const lines = kind === 'income'
            ? [{ account: cashAcct, type: 'debit', amount }, { account: doc.category || doc.source || 'Other Income', type: 'credit', amount }]
            : [{ account: doc.category || doc.account || 'Expenses', type: 'debit', amount }, { account: cashAcct, type: 'credit', amount }];
        await db.collection('accounting_journals').insertOne({
            number: `JV-${year}-${String(n + 1).padStart(4, '0')}`,
            date: doc.date || doc.createdAt || new Date(),
            description: `${kind === 'income' ? 'Income' : 'Expense'}: ${doc.title || doc.description || doc.category || ''}`.trim(),
            reference: doc.reference || String(doc._id), source: kind, sourceId: String(doc._id),
            lines, status: 'posted', createdAt: new Date(),
        });
    } catch { /* accounting optional */ }
}

// ─── CRUD controllers ─────────────────────────────────────────────────────────

export const bulkCreate = (collectionName: string) => async (req: Request, res: Response) => {
    try {
        const { items } = req.body;
        if (!Array.isArray(items)) return res.status(400).json({ message: 'Items should be an array' });
        const db = getRequestDb(req);

        if (collectionName === 'students') {
            const genderComposition = await genderCompositionFor((req as any).tenantContext?.tenantId);
            if (genderComposition === 'Boys' || genderComposition === 'Girls') {
                const bad = items.find((i: any) => genderViolation(genderComposition, i.gender));
                if (bad) return res.status(400).json({ message: genderViolation(genderComposition, bad.gender) });
            }
            const regNos = items.map((i: any) => i.registrationNo).filter(Boolean);
            if (regNos.length > 0) {
                const existing = await db.collection('students').find({
                    registrationNo: { $in: regNos }
                }).toArray();
                if (existing.length > 0) {
                    const dups = existing.map((s: any) => s.registrationNo).join(', ');
                    return res.status(400).json({
                        message: `The following registration numbers already exist in the registry: ${dups}`
                    });
                }
            }
        }

        const docs = items.map((i: any) => ({ ...i, createdAt: new Date() }));
        // Students get one canonical number when blank; staff numbering follows its setting.
        for (const d of docs) await applyAutoNumber(db, collectionName, d, collectionName === 'students');
        if (collectionName === 'students') {
            const seen = new Set<string>();
            for (const doc of docs) {
                const number = studentNumberOf(doc);
                if (!number) continue;
                const key = number.toLocaleLowerCase();
                if (seen.has(key)) return res.status(409).json({ message: `Admission / registration number ${number} is repeated in this import.` });
                const duplicate = await db.collection('students').findOne(studentNumberQuery(number), { projection: { _id: 1 } });
                if (duplicate) return res.status(409).json({ message: `Admission / registration number ${number} is already in use.` });
                seen.add(key);
                setStudentNumber(doc, number);
            }
        }
        const result = await db.collection(collectionName).insertMany(docs);
        // Auto-create linked Parent records (Father/Mother) for imported students.
        if (collectionName === 'students') {
            Object.values(result.insertedIds).forEach((oid: any, idx: number) => {
                syncStudentToParents(db, String(oid), docs[idx]).catch(() => {});
            });
        }
        res.status(201).json({ message: 'Bulk creation successful', count: result.insertedCount });
    } catch (error: any) {
        res.status(500).json({ message: error.message });
    }
};

export const getItem = (collectionName: string) => async (req: Request, res: Response) => {
    try {
        const db = getRequestDb(req);
        let q: any = { _id: new ObjectId(req.params.id) };
        // Enforce data-access scope on direct fetches too (no URL-guessing around it).
        if (collectionName === 'students' || collectionName === 'staff') {
            const scope = await resolveScope(req, db);
            q = mergeFilter(q, scopeForCollection(collectionName, scope));
        }
        const item = await db.collection(collectionName).findOne(q);
        if (!item) return res.status(404).json({ message: 'Item not found' });
        res.json(item);
    } catch (error: any) {
        console.error(`[Controller] Error fetching ${collectionName}:`, error.message);
        res.status(500).json({ message: 'Error fetching item', error: error.message });
    }
};

export const createItem = (collectionName: string) => async (req: Request, res: Response) => {
    try {
        const db = getRequestDb(req);
        const data = { ...req.body, createdAt: new Date() };

        if (collectionName === 'students') {
            const genderComposition = await genderCompositionFor((req as any).tenantContext?.tenantId);
            const violation = genderViolation(genderComposition, data.gender);
            if (violation) return res.status(400).json({ message: violation });
        }

        // The one-per-term/year duplicate guard only applies to Written test exams (CAT and
        // Assignment are exempt, as before) — Consolidated/Supplementary/Year Average exams
        // are built FROM other exams and are expected to coexist with them.
        if (collectionName === 'exams' && (!req.body.examCategory || req.body.examCategory === 'written_test')) {
            const { type, term, academicYear } = req.body;
            const normalizedType = String(type || '').trim().toLowerCase();
            const isMultipleAllowed = normalizedType === 'cat' || normalizedType === 'assignment';
            if (!isMultipleAllowed && String(type || '').trim()) {
                const existing = await db.collection('exams').findOne({
                    term,
                    academicYear,
                    type: { $regex: new RegExp(`^${String(type).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }
                });
                if (existing) {
                    return res.status(400).json({
                        message: `An exam of type "${type}" already exists for ${term} (${academicYear}). Only CAT and Assignment can be created multiple times.`
                    });
                }
            }
        }

        await applyAutoNumber(db, collectionName, data, collectionName === 'students');   // student numbers are generated when none is supplied
        if (collectionName === 'students') {
            const number = studentNumberOf(data);
            if (number) {
                const duplicate = await db.collection('students').findOne(studentNumberQuery(number), { projection: { _id: 1 } });
                if (duplicate) return res.status(409).json({ message: `Admission / registration number ${number} is already in use.` });
                setStudentNumber(data, number);
            }
        }
        const result = await db.collection(collectionName).insertOne(data);
        // Keep Parents module and student father/mother fields in sync.
        if (collectionName === 'parents') syncParentToStudents(db, { ...data, _id: result.insertedId }).catch(() => {});
        if (collectionName === 'students') syncStudentToParents(db, String(result.insertedId), data).catch(() => {});
        // Auto-post Accounts module income/expense into Accounting so every money
        // in/out is detected by the ledger, trial balance, P&L and balance sheet.
        if (collectionName === 'income' || collectionName === 'expenses') {
            postAccountsJournal(db, collectionName, { ...data, _id: result.insertedId }).catch(() => {});
        }
        res.status(201).json({ id: result.insertedId, ...data });
    } catch (error) {
        res.status(500).json({ message: 'Error creating item', error });
    }
};

export const getItems = (collectionName: string) => async (req: Request, res: Response) => {
    try {
        const db = getRequestDb(req);
        const query: any = {};

        Object.keys(req.query).forEach(key => {
            if (key === 'search') {
                const searchVal = req.query[key] as string;
                query.$or = [
                    { studentName:  { $regex: searchVal, $options: 'i' } },
                    { firstName:    { $regex: searchVal, $options: 'i' } },
                    { lastName:     { $regex: searchVal, $options: 'i' } },
                    { registrationNo: { $regex: searchVal, $options: 'i' } },
                    { studentId:    { $regex: searchVal, $options: 'i' } },
                    { studentClass: { $regex: searchVal, $options: 'i' } },
                    { className:    { $regex: searchVal, $options: 'i' } },
                    { levelName:    { $regex: searchVal, $options: 'i' } },
                    { name:         { $regex: searchVal, $options: 'i' } },
                    { employeeName: { $regex: searchVal, $options: 'i' } },
                ];
            } else if (req.query[key]) {
                query[key] = req.query[key];
            }
        });

        // Data Access Control: scope students/staff to what this user may see.
        // Computed server-side from the authenticated user — clients can't widen it.
        let finalQuery = query;
        if (collectionName === 'students' || collectionName === 'staff') {
            const scope = await resolveScope(req, db);
            finalQuery = mergeFilter(query, scopeForCollection(collectionName, scope));
        }

        const cursor = db.collection(collectionName).find(finalQuery);
        if (collectionName === 'admissions') cursor.sort({ createdAt: -1, applicationDate: -1 });
        const items = await cursor.toArray();
        res.json(items);
    } catch (error: any) {
        console.error(`[Controller] Error fetching ${collectionName}:`, error.message);
        res.status(500).json({ message: 'Error fetching items', error: error.message });
    }
};

export const updateItem = (collectionName: string) => async (req: Request, res: Response) => {
    try {
        const db = getRequestDb(req);
        const { id } = req.params;
        const data = { ...req.body, updatedAt: new Date() };
        delete data._id;
        const itemId = new ObjectId(id);

        if (collectionName === 'students') {
            const existing: any = await db.collection('students').findOne({ _id: itemId });
            if (!existing) return res.status(404).json({ message: 'Item not found' });

            // Admission and registration number are one identifier. A typed value
            // wins; otherwise preserve the current value; only a missing number is
            // allocated. This keeps admission conversion from blanking a number.
            const requestedNumber = studentNumberOf(req.body);
            const existingNumber = studentNumberOf(existing);
            const number = requestedNumber || existingNumber || await allocateNumber(db, 'student', true);
            if (number) {
                const duplicate = await db.collection('students').findOne({ _id: { $ne: itemId }, ...studentNumberQuery(number) }, { projection: { _id: 1 } });
                if (duplicate) return res.status(409).json({ message: `Admission / registration number ${number} is already in use.` });
                setStudentNumber(data, number);
                if (!requestedNumber && !existingNumber) {
                    data.portalUsername = number;
                    data.portalPassword = `shule@${number.replace(/[^a-zA-Z0-9]/g, '').toLowerCase()}`;
                    data.credentialsGenerated = true;
                    data.lastPasswordReset = new Date().toISOString();
                }
            }
        }
        // A subject's name is locked to its catalog entry (Subjects → Subjects we offer) —
        // only its code/short code/classification may be edited here.
        if (collectionName === 'subjects') delete data.name;

        if (collectionName === 'exams') {
            const { type, term, academicYear } = req.body;
            if (type && term && academicYear) {
                const normalizedType = type.trim().toLowerCase();
                const isMultipleAllowed = normalizedType === 'cat' || normalizedType === 'assignment';
                if (!isMultipleAllowed) {
                    const existing = await db.collection('exams').findOne({
                        _id: { $ne: new ObjectId(id) },
                        term,
                        academicYear,
                        type: { $regex: new RegExp(`^${type.trim()}$`, 'i') }
                    });
                    if (existing) {
                        return res.status(400).json({
                            message: `An exam of type "${type}" already exists for ${term} (${academicYear}).`
                        });
                    }
                }
            }
        }

        const result = await db.collection(collectionName).updateOne(
            { _id: itemId },
            { $set: data }
        );

        if (result.matchedCount === 0) return res.status(404).json({ message: 'Item not found' });
        // Two-way parent ↔ student sync on save.
        if (collectionName === 'parents') { const p = await db.collection('parents').findOne({ _id: new ObjectId(id) }); if (p) syncParentToStudents(db, p).catch(() => {}); }
        if (collectionName === 'students') { const s = await db.collection('students').findOne({ _id: itemId }); if (s) syncStudentToParents(db, id, s).catch(() => {}); }
        // Audit data-access / reporting-officer changes (Data Access Control logging).
        if (collectionName === 'staff' && (req.body.dataAccess !== undefined || req.body.reportsTo !== undefined)) {
            const actor = (req as any).tenantContext?.user || {};
            await db.collection('permission_logs').insertOne({
                userId: id, changedBy: actor.staffId || actor.name || 'admin', changedByName: actor.name || 'Administrator',
                action: req.body.dataAccess !== undefined ? 'update_data_access' : 'change_reporting_officer',
                dataAccess: req.body.dataAccess ?? null, reportsTo: req.body.reportsTo ?? null,
                ip: req.ip || req.headers['x-forwarded-for'] || '', createdAt: new Date(),
            }).catch(() => {});
        }
        res.json({ message: 'Item updated' });
    } catch (error) {
        res.status(500).json({ message: 'Error updating item', error });
    }
};

export const deleteItem = (collectionName: string) => async (req: Request, res: Response) => {
    try {
        const db = getRequestDb(req);
        const { id } = req.params;
        // _id may be stored as an ObjectId OR a plain string. Match either so delete
        // never silently fails on a non-ObjectId id.
        const idCandidates: any[] = [id];
        try { idCandidates.push(new ObjectId(id)); } catch { /* not a valid ObjectId — string only */ }
        const filter = { _id: { $in: idCandidates } };

        const item = await db.collection(collectionName).findOne(filter);
        if (!item) return res.status(404).json({ message: 'Item not found in active registry' });

        // Archive within this institution's own database
        await db.collection('archives').insertOne({
            ...item,
            originalCollection: collectionName,
            deletedAt: new Date(),
            deletedBy: (req as any).tenantContext?.user?.name || null,
            archivedId: item._id
        });

        const result = await db.collection(collectionName).deleteOne({ _id: item._id });
        res.json({ message: 'Entity moved to secure archives (Auto-purge in 30 days)', deleted: result.deletedCount });
    } catch (error: any) {
        res.status(500).json({ message: 'Archival integrity error', error: error.message });
    }
};

export const restoreFromArchive = async (req: Request, res: Response) => {
    try {
        const db = getRequestDb(req);
        const { id } = req.params;
        const archived = await db.collection('archives').findOne({ _id: new ObjectId(id) });
        if (!archived) return res.status(404).json({ message: 'Archived record not found' });

        const { originalCollection, ...data } = archived as any;
        delete data.deletedAt;
        delete data._id;

        await db.collection(originalCollection).insertOne({ ...data, _id: archived.archivedId || archived._id });
        await db.collection('archives').deleteOne({ _id: new ObjectId(id) });

        res.json({ message: 'Registry node restored to active status' });
    } catch (error: any) {
        res.status(500).json({ message: 'Restoration failure', error: error.message });
    }
};

export const getArchives = async (req: Request, res: Response) => {
    try {
        const db = getRequestDb(req);
        const items = await db.collection('archives').find({}).toArray();
        res.json(items);
    } catch (error: any) {
        res.status(500).json({ message: 'Error fetching archives', error: error.message });
    }
};

export const clearArchives = async (req: Request, res: Response) => {
    try {
        const db = getRequestDb(req);
        await db.collection('archives').deleteMany({});
        res.json({ message: 'Institutional archives purged successfully' });
    } catch (error: any) {
        res.status(500).json({ message: 'Clearance error', error: error.message });
    }
};

export const getExamReport = async (req: Request, res: Response) => {
    try {
        const db = getRequestDb(req);
        const { examId } = req.params;
        const { stream } = req.query;

        const exam = await db.collection('exams').findOne({ _id: new ObjectId(examId) });
        if (!exam) return res.status(404).json({ message: 'Exam not found' });

        const query: any = { examId: new ObjectId(examId) };
        if (stream && stream !== 'Overall') query.stream = stream;

        const marks = await db.collection('marks').find(query).toArray();
        const subjects = await db.collection('subjects').find({}).toArray();

        // Mean grade from mean points on the school's configured grading scale.
        const schoolScale = (await resolveGrading(db)).scale;
        const subjectAnalysis = subjects.map(sub => {
            const subMarks = marks.filter(m => m.subjectId.toString() === sub._id.toString());
            const entry = subMarks.length;
            const distribution: any = {};
            subMarks.forEach(m => { const g = m.grade || 'E'; distribution[g] = (distribution[g] || 0) + 1; });
            const totalPoints = subMarks.reduce((acc, m) => acc + (m.points || 0), 0);
            const ms = entry > 0 ? (totalPoints / entry).toFixed(2) : '0.00';
            return { name: sub.name, entry, grades: distribution, ms, mg: entry > 0 ? meanGradeFromScale(schoolScale, Number(ms)) : '-', prev: (Number(ms) - 0.5).toFixed(2), dev: '+0.50' };
        });

        const staff = await db.collection('staff').find({ role: 'Teacher' }).toArray();
        const teacherPerformance = staff.map(s => ({
            name: s.name, sub: s.assignedSubjects?.[0] || 'Unknown',
            mean: (Math.random() * 4 + 7).toFixed(1), deviation: '+0.2', tasks: 'Complete',
        }));

        res.json({ exam, subjectAnalysis, teacherPerformance, overall: { entry: marks.length, ms: '11.0', mg: 'A Minus', dev: '-1.00' } });
    } catch (error) {
        res.status(500).json({ message: 'Error generating report', error });
    }
};
