/**
 * Automatic sequential numbers — student registration numbers and employee numbers.
 *
 * The school admin sets a rule per kind in General Settings → Registration Numbers:
 *   prefix + (year) + zero-padded sequence, joined by a separator   e.g.  KHS/2026/0001
 * Rules live in `id_numbering` (one doc per kind, _id = 'student' | 'staff'). `next` is the
 * number the next new record will take; it is advanced atomically so two people
 * registering at once never get the same number.
 *
 * A supplied student number is always preserved. Student admissions also require
 * a number, so an atomic per-school counter is used when that field is blank.
 */
import { Db } from 'mongodb';

export type NumberKind = 'student' | 'staff';

export const STUDENT_NUMBER_FIELDS = ['registrationNo', 'registrationNumber', 'regNo', 'admNo', 'admissionNo'] as const;

export function studentNumberOf(value: any): string {
    for (const field of STUDENT_NUMBER_FIELDS) {
        const number = String(value?.[field] ?? '').trim();
        if (number) return number;
    }
    return '';
}

export function setStudentNumber(value: any, number: string): void {
    for (const field of STUDENT_NUMBER_FIELDS) value[field] = number;
}

export function studentNumberQuery(number: string): Record<string, any> {
    const escaped = number.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return { $or: STUDENT_NUMBER_FIELDS.map((field) => ({ [field]: { $regex: `^${escaped}$`, $options: 'i' } })) };
}

export interface NumberingRule {
    enabled: boolean;
    prefix: string;       // "KHS"
    separator: string;    // "" | "-" | "/" | "_"
    useYear: boolean;     // put the current year after the prefix
    padding: number;      // digits in the sequence: 4 → 0007
    next: number;         // the next sequence number to hand out
}

// Where each kind's number is stored.
const TARGET: Record<NumberKind, { collection: string; field: string }> = {
    student: { collection: 'students', field: 'registrationNo' },
    staff: { collection: 'staff', field: 'staffNo' },
};
const DEFAULTS: Record<NumberKind, NumberingRule> = {
    student: { enabled: true, prefix: 'ADM', separator: '-', useYear: true, padding: 4, next: 1 },
    staff: { enabled: false, prefix: 'EMP', separator: '-', useYear: false, padding: 4, next: 1 },
};
const SEPARATORS = ['', '-', '/', '_'];

export const kindForCollection = (collection: string): NumberKind | null =>
    collection === 'students' ? 'student' : collection === 'staff' ? 'staff' : null;

export function formatNumber(rule: NumberingRule, n: number, year = new Date().getFullYear()): string {
    return [rule.prefix, rule.useYear ? String(year) : '', String(n).padStart(rule.padding, '0')].filter(Boolean).join(rule.separator);
}

// Clean up whatever the browser sent, keeping current values for anything missing.
export function cleanRule(input: any, base: NumberingRule): NumberingRule {
    const int = (v: any, lo: number, hi: number, fallback: number) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback; };
    return {
        enabled: input?.enabled === undefined ? base.enabled : !!input.enabled,
        prefix: input?.prefix === undefined ? base.prefix : String(input.prefix).replace(/[^A-Za-z0-9]/g, '').slice(0, 12).toUpperCase(),
        separator: input?.separator === undefined ? base.separator : (SEPARATORS.includes(input.separator) ? input.separator : base.separator),
        useYear: input?.useYear === undefined ? base.useYear : !!input.useYear,
        padding: int(input?.padding, 1, 8, base.padding),
        next: int(input?.next, 1, 999_999_999, base.next),
    };
}

export async function getRule(db: Db, kind: NumberKind): Promise<NumberingRule> {
    const saved: any = await db.collection('id_numbering').findOne({ _id: kind as any }).catch(() => null);
    return cleanRule(saved || {}, DEFAULTS[kind]);
}

export async function saveRule(db: Db, kind: NumberKind, input: any): Promise<NumberingRule> {
    const rule = cleanRule(input, await getRule(db, kind));
    await db.collection('id_numbering').updateOne({ _id: kind as any }, { $set: { ...rule, updatedAt: new Date() } }, { upsert: true });
    return rule;
}

// The next number the school will hand out (for previews; not reserved).
export const previewNext = (rule: NumberingRule) => formatNumber(rule, rule.next);

// Take the next free number, or null when this kind isn't set to automatic.
export async function allocateNumber(db: Db, kind: NumberKind, force = false): Promise<string | null> {
    const { collection, field } = TARGET[kind];
    if (force) {
        // Initialize a per-school counter even when the school has not opened the
        // numbering settings page yet. Existing custom rules remain untouched.
        await db.collection('id_numbering').updateOne(
            { _id: kind as any },
            { $setOnInsert: { ...DEFAULTS[kind] } },
            { upsert: true },
        );
    }
    for (let i = 0; i < 200; i++) {
        // Advance the counter atomically; `before` is the value this caller now owns.
        const filter: any = force ? { _id: kind as any } : { _id: kind as any, enabled: true };
        const before: any = await db.collection('id_numbering').findOneAndUpdate(filter, { $inc: { next: 1 } }, { returnDocument: 'before' });
        if (!before) return null;
        const value = formatNumber(cleanRule(before, DEFAULTS[kind]), Number(before.next) || 1);
        // Skip numbers already taken (e.g. typed in by hand before automatic numbering was switched on).
        const numberQuery = kind === 'student'
            ? studentNumberQuery(value)
            : { [field]: value };
        if (!(await db.collection(collection).findOne(numberQuery, { projection: { _id: 1 } }))) return value;
    }
    throw new Error('Could not find a free registration number — check the number format and next number in settings.');
}

// Give `doc` its number if it hasn't got one and automatic numbering is on for its kind.
// Students pass force=true from admission/student creation because a blank student
// number must always be filled; staff numbering continues to honor its setting.
// A new student also gets portal login details derived from the number (username = number).
export async function applyAutoNumber(db: Db, collection: string, doc: any, force = false): Promise<void> {
    const kind = kindForCollection(collection);
    if (!kind) return;
    const { field } = TARGET[kind];
    if (kind === 'student') {
        const provided = studentNumberOf(doc);
        if (provided) {
            setStudentNumber(doc, provided);
            return;
        }
    } else if (String(doc[field] ?? '').trim()) return;
    const value = await allocateNumber(db, kind, force);
    if (!value) return;
    doc[field] = value;
    if (kind === 'student') {
        setStudentNumber(doc, value);
        doc.portalUsername = value;
        doc.portalPassword = `shule@${value.replace(/[^a-zA-Z0-9]/g, '').toLowerCase()}`;
        doc.credentialsGenerated = true;
        doc.lastPasswordReset = new Date().toISOString();
    }
}
