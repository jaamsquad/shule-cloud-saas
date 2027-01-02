import { createHash } from 'crypto';
import { Db, ObjectId } from 'mongodb';
import { getCommSettings, sendWhatsApp } from '../communications.service';
import { normalizeWhatsAppPhone } from './inbox.service';
import { getMetaDb } from '../../lib/mongodb';
import { resolveWhatsAppMenuSelection } from './menu-selection';
import { initiateStkTopup, getPromptAccount, toConfig } from '../mpesaAccounts.service';
import { isMpesaConfigured, normalizeMsisdn } from '../mpesa.service';

type InboundWhatsAppAutomation = {
    db: Db;
    schoolId: string;
    phone: string;
    text: string;
    selectionId?: string;
    messageId?: string;
    accountProvider?: string | null;
    accountId?: string | null;
    chatJid?: string | null;
    chatJidAlt?: string | null;
    isGroup?: boolean;
};

const MAX_WHATSAPP_TEXT = 4096;
const MENU_BODY = [
    '*Welcome to ShuleCloud!*',
    '',
    'How can we assist you today?',
    '',
    '1. School Fees',
    '2. Student Performance',
    '3. Attendance',
    '4. Transport / Live Bus Tracking',
    '5. School Announcements',
    '6. School Calendar',
    '7. Contact School Administration',
    '8. Pay School Fees with M-PESA',
    '9. Admission',
].join('\n');
const MENU = [MENU_BODY, '', 'Reply with a number to choose. You can still send ADMISSION or STAFF.', 'Reply MENU any time, or STOP to pause automated replies.'].join('\n');

const INTERACTIVE_MENU = {
    title: 'Welcome to ShuleCloud!',
    body: `${MENU_BODY}\n\nTap "Choose a service" below, or reply with a number.`,
    buttonText: 'Choose a service',
    footer: 'Reply MENU to see services again',
    sections: [{
        title: 'School services',
        rows: [
            { id: 'school_fees', title: 'School Fees' },
            { id: 'student_performance', title: 'Student Performance' },
            { id: 'attendance', title: 'Attendance' },
            { id: 'transport', title: 'Transport', description: 'Live Bus Tracking' },
            { id: 'announcements', title: 'School Announcements' },
            { id: 'calendar', title: 'School Calendar' },
            { id: 'administration', title: 'School Admin Contact', description: 'Contact School Administration' },
            { id: 'pay_fees', title: 'Pay fees by M-PESA', description: 'Request a payment prompt' },
            { id: 'admission', title: 'Admission', description: 'Start an admission request' },
        ],
    }],
};

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const clean = (value: unknown, max = 160) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const money = (value: number) => `KES ${Number(value || 0).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const studentNameOf = (student: any) => String(student?.studentName || student?.name || `${student?.firstName || ''} ${student?.lastName || ''}`).trim() || 'Student';

async function sendReply(input: InboundWhatsAppAutomation, message: string): Promise<void> {
    const result = await sendWhatsApp(input.db, {
        to: [input.phone], message: message.slice(0, MAX_WHATSAPP_TEXT), schoolId: input.schoolId,
        audience: 'whatsapp_automation',
        ...(input.accountProvider ? { preferredProvider: input.accountProvider } : {}),
        ...(input.accountId ? { preferredAccountId: input.accountId } : {}),
        ...(input.chatJid ? { preferredRecipientAddress: input.chatJid } : {}),
        ...(input.chatJidAlt ? { preferredRecipientFallbackAddress: input.chatJidAlt } : {}),
    });
    if (!result.some(row => row.status === 'sent')) {
        throw new Error(result.find(row => row.error)?.error || 'WhatsApp automatic reply could not be sent');
    }
}

async function sendMenu(input: InboundWhatsAppAutomation): Promise<void> {
    await setSession(input.db, input.phone, 'menu', { draft: null, handoffReason: null, studentId: null, studentName: null });
    if (input.accountProvider === 'qr' && (!input.accountId || input.accountId === input.schoolId)) {
        try {
            const settings = await getCommSettings(input.db);
            if (settings.whatsappAccountMode !== 'platform') {
                const { whatsAppManager } = await import('./SessionManager');
                const recipient = input.chatJid || input.phone;
                const sent = await whatsAppManager.sendList(input.schoolId, recipient, INTERACTIVE_MENU, input.chatJidAlt || undefined, MENU);
                await input.db.collection<any>('whatsapp_logs').insertOne({
                    to: input.phone, message: MENU, status: 'sent', messageId: sent.id || null,
                    channel: 'whatsapp', provider: 'qr', audience: 'whatsapp_automation', createdAt: new Date(),
                }).catch(() => {});
                return;
            }
        } catch (error: any) {
            console.warn('[WhatsApp automation] native menu unavailable; using numbered text fallback', {
                schoolId: input.schoolId,
                reason: String(error?.message || error).slice(0, 240),
            });
        }
    }
    await sendReply(input, MENU);
}

async function setSession(db: Db, phone: string, state: string, fields: Record<string, unknown> = {}) {
    await db.collection<any>('whatsapp_automation_sessions').updateOne(
        { _id: phone },
        { $set: { state, updatedAt: new Date(), ...fields } },
        { upsert: true },
    );
}

async function getStudentByAdmissionNumber(db: Db, input: string) {
    const value = clean(input, 80);
    if (!value || value.length < 2) return null;
    const exact = new RegExp(`^${escapeRegex(value)}$`, 'i');
    return db.collection<any>('students').findOne({
        $or: [
            { registrationNo: exact }, { registrationNumber: exact }, { regNo: exact },
            { admNo: exact }, { admissionNo: exact }, { admissionNumber: exact }, { studentId: exact },
        ],
    });
}

async function senderCanSeeStudent(db: Db, phone: string, student: any): Promise<boolean> {
    const allowed = new Set<string>();
    for (const value of [
        student.phone, student.mobile, student.primaryPhone, student.parentPhone, student.fatherPhone,
        student.motherPhone, student.guardianPhone,
    ]) {
        for (const item of Array.isArray(value) ? value : [value]) {
            if (item) allowed.add(normalizeWhatsAppPhone(String(item)));
        }
    }
    const ids: any[] = [String(student._id)];
    if (ObjectId.isValid(String(student._id))) ids.push(new ObjectId(String(student._id)));
    const parents = await db.collection<any>('parents').find({
        $or: [
            { 'linkedStudents.studentId': { $in: ids } },
            { studentId: { $in: ids } },
            { studentIds: { $in: ids } },
        ],
    }, { projection: { primaryPhone: 1, secondaryPhone: 1, phone: 1, whatsappNumber: 1, mobile: 1, contactPhone: 1 } }).limit(100).toArray().catch(() => []);
    for (const parent of parents as any[]) {
        for (const value of [parent.primaryPhone, parent.secondaryPhone, parent.phone, parent.whatsappNumber, parent.mobile, parent.contactPhone]) {
            if (value) allowed.add(normalizeWhatsAppPhone(String(value)));
        }
    }
    return allowed.has(normalizeWhatsAppPhone(phone));
}

async function getFeeData(db: Db, student: any) {
    const idValues: any[] = [String(student._id)];
    if (ObjectId.isValid(String(student._id))) idValues.push(new ObjectId(String(student._id)));
    const match: any[] = [
        { studentId: { $in: idValues } }, { student_id: { $in: idValues } },
        { student: { $in: idValues } },
    ];
    for (const value of [student.registrationNo, student.registrationNumber, student.regNo, student.admNo, student.admissionNo, student.admissionNumber, student.studentId].filter(Boolean).map(String)) {
        match.push({ registrationNo: value }, { admNo: value }, { admissionNo: value }, { studentId: value });
    }
    const invoices = await db.collection<any>('invoices').find({ $or: match }).sort({ createdAt: -1 }).limit(100).toArray();
    let billed = 0, paid = 0, outstanding = 0;
    const details = invoices.filter((invoice: any) => !/^(voided|cancelled)$/i.test(String(invoice.status || ''))).map((invoice: any) => {
        const total = Number(invoice.total_due ?? invoice.total ?? invoice.amount) || 0;
        const status = String(invoice.status || '').toLowerCase();
        const invoicePaid = Number(invoice.amount_paid ?? invoice.paid_amount ?? invoice.amountPaid ?? (status === 'paid' ? total : 0)) || 0;
        const explicit = invoice.balance == null || invoice.balance === '' ? NaN : Number(invoice.balance);
        const balance = status === 'waived' ? 0 : Math.max(0, Number.isFinite(explicit) ? explicit : total - invoicePaid);
        billed += total; paid += invoicePaid; outstanding += balance;
        const lineItems = Array.isArray(invoice.line_items) ? invoice.line_items : Array.isArray(invoice.items) ? invoice.items : [];
        const description = clean(invoice.description || invoice.title || lineItems.map((item: any) => item.description || item.name || item.category).filter(Boolean).join(', '), 90);
        return {
            invoiceNo: String(invoice.invoice_no || invoice.invoiceNo || `INV-${String(invoice._id).slice(-6).toUpperCase()}`),
            description, total, paid: invoicePaid, balance, dueDate: invoice.due_date || invoice.dueDate || null,
            date: invoice.createdAt || invoice.invoiceDate || null,
        };
    });
    const credit = Math.max(0, Number(student.feeCredit) || 0);
    return {
        billed: Math.round(billed * 100) / 100,
        paid: Math.round(paid * 100) / 100,
        credit: Math.round(credit * 100) / 100,
        balance: Math.round(Math.max(0, outstanding - credit) * 100) / 100,
        details,
    };
}

async function sendFeeReply(input: InboundWhatsAppAutomation, student: any, wantStatement: boolean) {
    if (!(await senderCanSeeStudent(input.db, input.phone, student))) {
        await setSession(input.db, input.phone, 'menu');
        await sendReply(input, 'For privacy, this number is not saved as a contact for that student. Please contact the school office to verify the guardian contact details.');
        return;
    }
    const fees = await getFeeData(input.db, student);
    const commSettings = await getCommSettings(input.db);
    const paymentAccounts = await input.db.collection<any>('fee_accounts').find({}).limit(5).toArray().catch(() => []);
    const label = `${studentNameOf(student)}${student.registrationNo || student.regNo || student.admNo || student.admissionNo ? ` (${student.registrationNo || student.regNo || student.admNo || student.admissionNo})` : ''}`;
    const paymentLines = (paymentAccounts as any[]).filter(account => account && account.enabled !== false && account.isActive !== false)
        .map(account => [
            [clean(account.bankName, 80), clean(account.accountNumber || account.accountNo, 80) ? `Account ${clean(account.accountNumber || account.accountNo, 80)}` : ''].filter(Boolean).join(' - '),
            clean(account.branchAddress || account.branch, 100),
            clean(account.instructions, 180),
        ].filter(Boolean).join(' | ')).filter(Boolean).slice(0, 3);
    if (!wantStatement) {
        const lines = [
            'School fee balance',
            `Student: ${label}`,
            ...(student.studentClass || student.currentClass ? [`Class: ${student.studentClass || student.currentClass}`] : []),
            `Total billed: ${money(fees.billed)}`,
            `Payments recorded: ${money(fees.paid)}`,
            ...(fees.credit ? [`Available fee credit: ${money(fees.credit)}`] : []),
            `Outstanding balance: ${money(fees.balance)}`,
            '',
            'Payment information:',
            ...(paymentLines.length ? paymentLines : ['Use the payment instructions on the student invoice or contact school administration.']),
            'Please include the student admission number as the payment reference.',
            ...(commSettings.whatsappMpesaPaymentsEnabled === true ? ['Reply PAY FEES to request an M-PESA prompt.'] : []),
            'Reply STATEMENT for a detailed statement, or MENU to choose another service.',
        ];
        await setSession(input.db, input.phone, 'menu');
        await sendReply(input, lines.join('\n'));
        return;
    }
    const invoiceLines = fees.details.slice(0, 8).map((invoice: any) =>
        `${invoice.invoiceNo}${invoice.description ? ` · ${invoice.description}` : ''}\n  Billed ${money(invoice.total)} | Paid ${money(invoice.paid)} | Due ${money(invoice.balance)}`,
    );
    const text = [
        'School fee statement', `Student: ${label}`,
        ...(student.studentClass || student.currentClass ? [`Class: ${student.studentClass || student.currentClass}`] : []),
        `Total billed: ${money(fees.billed)} | Paid: ${money(fees.paid)} | Balance: ${money(fees.balance)}`,
        ...(paymentLines.length ? ['', 'Payment information:', ...paymentLines] : []),
        ...(fees.credit ? [`Available fee credit: ${money(fees.credit)}`] : []),
        '',
        ...(invoiceLines.length ? invoiceLines : ['No fee invoices were found.']),
        ...(fees.details.length > 8 ? ['', `Showing the latest 8 of ${fees.details.length} invoices. Contact the school office for the full statement.`] : []),
        '', 'Reply MENU to choose another service.',
    ].join('\n');
    await setSession(input.db, input.phone, 'menu');
    await sendReply(input, text);
}

async function saveWhatsAppAdmission(db: Db, phone: string, draft: any) {
    const existing = await db.collection<any>('admissions').findOne({
        source: 'whatsapp', contactPhone: phone, applicantName: draft.studentName,
        status: { $in: ['Pending', 'New'] },
    });
    if (existing) return { applicationNo: existing.applicationNo, studentId: existing.provisionalStudentId, duplicate: true };

    const now = new Date();
    const studentId = new ObjectId();
    const applicationId = new ObjectId();
    const applicationNo = `WA-${now.getFullYear()}-${applicationId.toHexString().slice(-6).toUpperCase()}`;
    const [firstName, ...lastParts] = String(draft.studentName).trim().split(/\s+/);
    const lastName = lastParts.join(' ');
    const student = {
        _id: studentId,
        studentName: draft.studentName,
        firstName,
        lastName,
        ...(draft.gender ? { gender: draft.gender } : {}),
        ...(draft.dob ? { dob: draft.dob } : {}),
        previousSchool: draft.previousSchool || '',
        parentName: draft.parentName,
        parentRelation: 'Parent/Guardian',
        parentPhone: phone,
        guardianName: draft.parentName,
        guardianRelation: 'Parent/Guardian',
        guardianPhone: phone,
        requestedClass: draft.classApplied || '',
        status: 'Pending Admission',
        admissionStatus: 'Pending',
        isActive: false,
        active: false,
        portalLoginEnabled: false,
        parentPortalLoginEnabled: false,
        source: 'whatsapp',
        whatsappApplicationNo: applicationNo,
        createdAt: now,
        updatedAt: now,
    };
    const application = {
        _id: applicationId,
        applicationNo,
        applicantName: draft.studentName,
        firstName,
        lastName,
        dob: draft.dob || '',
        gender: draft.gender || '',
        previousSchool: draft.previousSchool || '',
        parentName: draft.parentName,
        parentRelation: 'Parent/Guardian',
        parentPhone: phone,
        contactPhone: phone,
        classApplied: draft.classApplied || '',
        status: 'Pending',
        source: 'whatsapp',
        provisionalStudentId: String(studentId),
        notes: 'Started through WhatsApp. No class has been assigned and portal access is disabled until school admission staff reviews and enrols the applicant.',
        createdAt: now,
        applicationDate: now,
    };
    await db.collection<any>('students').insertOne(student);
    try {
        await db.collection<any>('admissions').insertOne(application);
    } catch (error) {
        await db.collection<any>('students').deleteOne({ _id: studentId }).catch(() => null);
        throw error;
    }
    return { applicationNo, studentId: String(studentId), duplicate: false };
}

function studentIdValues(student: any): any[] {
    const id = String(student?._id || '');
    return ObjectId.isValid(id) ? [id, new ObjectId(id)] : [id];
}

function studentLabel(student: any): string {
    const admission = student.registrationNo || student.registrationNumber || student.regNo || student.admNo || student.admissionNo || student.admissionNumber;
    return `${studentNameOf(student)}${admission ? ` (${admission})` : ''}`;
}

async function sendPerformanceReply(input: InboundWhatsAppAutomation, student: any): Promise<void> {
    const exams = await input.db.collection<any>('exams').find({}).sort({ createdAt: -1 }).limit(30).toArray().catch(() => []);
    const { resultSnapshot } = await import('../../lib/resultLink');
    const blocks: string[] = [];
    let length = 0;
    for (const exam of exams as any[]) {
        if (!ObjectId.isValid(String(exam?._id || ''))) continue;
        const snapshot = await resultSnapshot(input.db, String(exam._id), String(student._id)).catch(() => null);
        if (!snapshot) continue;
        const period = [snapshot.term, snapshot.year].filter(Boolean).join(' ');
        const subjects = snapshot.subjects.slice(0, 14).map((subject: any) =>
            `${clean(subject.name || 'Subject', 48)}: ${subject.marks}/${subject.outOf} (${subject.pct}%, ${subject.grade})`);
        const block = [
            `${clean(snapshot.examTitle || 'Exam', 100)}${period ? ` - ${clean(period, 40)}` : ''}`,
            `Mean: ${snapshot.meanPct}% (${snapshot.meanGrade})`,
            ...subjects,
            ...(snapshot.subjects.length > subjects.length ? [`${snapshot.subjects.length - subjects.length} more subjects in the school portal.`] : []),
        ].join('\n');
        if (length + block.length + 3 > 3_750) break;
        blocks.push(block);
        length += block.length + 3;
        if (blocks.length >= 8) break;
    }
    await setSession(input.db, input.phone, 'menu');
    if (!blocks.length) {
        await sendReply(input, `Student performance\nStudent: ${studentLabel(student)}\n\nNo published academic results are available yet. Reply MENU to choose another service.`);
        return;
    }
    const message = [
        'Student performance', `Student: ${studentLabel(student)}`, '', ...blocks,
        '', 'These are published school results. Reply MENU to choose another service.',
    ].join('\n\n').slice(0, MAX_WHATSAPP_TEXT);
    await sendReply(input, message);
}

async function sendAttendanceReply(input: InboundWhatsAppAutomation, student: any): Promise<void> {
    const ids = studentIdValues(student);
    const records = await input.db.collection<any>('student_attendance').find({
        $or: [{ studentId: { $in: ids } }, { student_id: { $in: ids } }],
    }).sort({ date: -1 }).limit(90).toArray().catch(() => []);
    const rows = records as any[];
    const present = rows.filter(row => /present/i.test(String(row.status || ''))).length;
    const absent = rows.filter(row => /absent/i.test(String(row.status || ''))).length;
    const rate = rows.length ? Math.round((present / rows.length) * 100) : 0;
    const recent = rows.slice(0, 10).map(row =>
        `${clean(row.date || 'Date not recorded', 24)}: ${clean(row.status || 'Present', 40)}${row.subject ? ` - ${clean(row.subject, 60)}` : ''}`);
    const message = [
        'Attendance summary', `Student: ${studentLabel(student)}`,
        `Records reviewed: ${rows.length}${rows.length === 90 ? ' (latest 90)' : ''}`,
        `Present: ${present} | Absent: ${absent} | Attendance rate: ${rate}%`,
        '', 'Recent attendance:', ...(recent.length ? recent : ['No attendance records were found.']),
        '', 'Reply MENU to choose another service.',
    ].join('\n');
    await setSession(input.db, input.phone, 'menu');
    await sendReply(input, message);
}

function validConfiguredUrl(value: unknown): string {
    const raw = clean(value, 500);
    if (!raw) return '';
    try {
        const url = new URL(raw);
        return ['https:', 'http:'].includes(url.protocol) ? url.toString() : '';
    } catch { return ''; }
}

async function sendTransportReply(input: InboundWhatsAppAutomation, student: any): Promise<void> {
    const settings = await input.db.collection<any>('transport_settings').findOne({}).catch(() => null);
    const zoneName = clean(student.transportZone || student.transportRoute || student.busRoute || '', 100);
    const zoneId = clean(student.transportZoneId || student.busId || '', 100);
    const zoneQuery: any[] = [];
    if (zoneId) {
        zoneQuery.push({ _id: ObjectId.isValid(zoneId) ? new ObjectId(zoneId) : zoneId });
        zoneQuery.push({ busId: zoneId });
    }
    if (zoneName) zoneQuery.push({ name: new RegExp(`^${escapeRegex(zoneName)}$`, 'i') }, { routeName: new RegExp(`^${escapeRegex(zoneName)}$`, 'i') });
    const zone = zoneQuery.length
        ? await input.db.collection<any>('transport_zones').findOne({ $or: zoneQuery }).catch(() => null)
        : null;
    const trackingUrl = [
        settings?.liveTrackingUrl, settings?.trackingUrl, settings?.liveTrackingLink, settings?.trackingLink,
        settings?.parentTrackingUrl, zone?.liveTrackingUrl, zone?.trackingUrl, zone?.liveTrackingLink, zone?.trackingLink,
    ].map(validConfiguredUrl).find(Boolean) || '';
    const lines = ['Transport / live bus tracking', `Student: ${studentLabel(student)}`];
    if (zoneName || zone?.name || zone?.routeName) lines.push(`Route: ${zone?.name || zone?.routeName || zoneName}`);
    if (trackingUrl) lines.push(`Tracking link: ${trackingUrl}`);
    else lines.push('No shareable tracking link is configured for this school. Open the ShuleCloud Parent app and choose Bus Tracking.');
    lines.push('', 'Reply MENU to choose another service.');
    await setSession(input.db, input.phone, 'menu');
    await sendReply(input, lines.join('\n'));
}

async function sendAnnouncementsReply(input: InboundWhatsAppAutomation): Promise<void> {
    const announcements = await input.db.collection<any>('announcements').find({
        audience: { $in: ['All', 'Parents', 'Guardians', 'Students', 'all', 'parents', 'guardians', 'students'] },
    }).sort({ isPinned: -1, createdAt: -1 }).limit(10).toArray().catch(() => []);
    const now = Date.now();
    const visible = (announcements as any[]).filter(item => {
        if (!item.expiryDate) return true;
        const expiry = new Date(item.expiryDate).getTime();
        return !Number.isFinite(expiry) || expiry >= now;
    }).slice(0, 5);
    const blocks = visible.map(item => [
        `${item.isPinned ? '[Pinned] ' : ''}${clean(item.title || 'Announcement', 120)}`,
        clean(item.message || item.body || item.text || 'No details provided.', 600),
        item.createdAt ? clean(new Date(item.createdAt).toLocaleDateString('en-KE'), 24) : '',
    ].filter(Boolean).join('\n'));
    await setSession(input.db, input.phone, 'menu');
    await sendReply(input, [
        'Recent school announcements', '', ...(blocks.length ? blocks : ['There are no recent announcements for parents or students.']),
        '', 'Reply MENU to choose another service.',
    ].join('\n\n').slice(0, MAX_WHATSAPP_TEXT));
}

async function sendCalendarReply(input: InboundWhatsAppAutomation): Promise<void> {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' }).format(new Date());
    const eventDate = (value: unknown) => {
        if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
        return clean(value, 10);
    };
    const events = await input.db.collection<any>('calendar_events').find({ deletedAt: { $exists: false } })
        .sort({ eventDate: 1, startTime: 1 }).limit(100).toArray().catch(() => []);
    const upcoming = (events as any[]).filter(event => {
        const date = eventDate(event.eventDate || event.date || event.startDate);
        const audience = String(event.audience || 'organization').toLowerCase();
        const visibility = String(event.visibility || 'organization').toLowerCase();
        return date >= today && !/cancel|reject|draft|pending/i.test(String(event.status || ''))
            && !/cancel|reject|draft|pending/i.test(String(event.approvalStatus || ''))
            && ['organization', 'all', 'parents', 'guardians', 'students'].includes(audience)
            && !['private', 'personal', 'staff'].includes(visibility)
            && !event.class && !event.stream;
    }).slice(0, 8);
    const blocks = upcoming.map(event => {
        const date = eventDate(event.eventDate || event.date || event.startDate);
        return `${date}: ${clean(event.title || event.name || 'School event', 120)}${event.startTime ? ` at ${clean(event.startTime, 24)}` : ''}${event.venue || event.location ? ` - ${clean(event.venue || event.location, 120)}` : ''}`;
    });
    await setSession(input.db, input.phone, 'menu');
    await sendReply(input, [
        'Upcoming school calendar', '', ...(blocks.length ? blocks : ['There are no upcoming school events on the calendar.']),
        '', 'Reply MENU to choose another service.',
    ].join('\n'));
}

async function sendAdministrationReply(input: InboundWhatsAppAutomation): Promise<void> {
    const profile = await input.db.collection<any>('school_profile').findOne({}).catch(() => null)
        || await input.db.collection<any>('tenant_profile').findOne({}).catch(() => null)
        || {};
    let tenant: any = null;
    if (ObjectId.isValid(input.schoolId)) {
        tenant = await getMetaDb().collection<any>('Tenant').findOne({ _id: new ObjectId(input.schoolId) }).catch(() => null);
    }
    const name = clean(profile.name || profile.schoolName || profile.instituteName || tenant?.instituteName || tenant?.name, 120);
    const phone = clean(profile.contactPhone || profile.phone || profile.mobile || profile.tel || tenant?.contactPhone || tenant?.phone || tenant?.adminPhone, 80);
    const email = clean(profile.contactEmail || profile.email || tenant?.contactEmail || tenant?.email || tenant?.adminEmail, 140);
    const address = clean(profile.address || profile.location || tenant?.address || tenant?.location, 180);
    const lines = [name || 'School administration contact', ...(phone ? [`Phone: ${phone}`] : []), ...(email ? [`Email: ${email}`] : []), ...(address ? [`Address: ${address}`] : [])];
    if (!phone && !email && !address) lines.push('The school has not configured public administration contact details. Send STAFF to leave a message in the school WhatsApp inbox.');
    lines.push('', 'Reply MENU to choose another service.');
    await setSession(input.db, input.phone, 'menu');
    await sendReply(input, lines.join('\n'));
}

async function startWhatsAppFeePayment(input: InboundWhatsAppAutomation): Promise<void> {
    const settings = await getCommSettings(input.db);
    if (settings.whatsappMpesaPaymentsEnabled !== true) {
        await setSession(input.db, input.phone, 'menu');
        await sendReply(input, 'Your school has not enabled M-PESA fee payments in WhatsApp yet. You can still use the school payment details on your invoice or contact administration.');
        return;
    }
    const account = await getPromptAccount(input.db, 'whatsapp');
    if (!account || account.enabled === false || !isMpesaConfigured(toConfig(account))) {
        await setSession(input.db, input.phone, 'menu');
        await sendReply(input, 'WhatsApp M-PESA payments are enabled, but the school does not have a ready M-PESA account. Please contact school administration.');
        return;
    }
    await setSession(input.db, input.phone, 'await_fee_payment_id', { draft: null, studentId: null, studentName: null, paymentAmount: null, checkoutRequestId: null });
    await sendReply(input, 'Please send the student admission number or registration number to check the balance and start an M-PESA fee payment.');
}

function studentAdmissionNumber(student: any): string {
    return String(student.registrationNo || student.registrationNumber || student.regNo || student.admNo || student.admissionNo || student.admissionNumber || student.studentId || '');
}

function storedStudentId(value: unknown): any[] {
    const id = String(value || '');
    return ObjectId.isValid(id) ? [id, new ObjectId(id)] : [id];
}

function maskPhone(phone: string): string {
    return phone.length >= 7 ? `${phone.slice(0, 3)}••••${phone.slice(-3)}` : phone;
}

async function processIncoming(input: InboundWhatsAppAutomation, current: any, text: string) {
    const state = String(current?.state || 'menu');

    if (/^(stop|unsubscribe|pause)$/i.test(text)) {
        await setSession(input.db, input.phone, 'paused', { pausedAt: new Date() });
        await sendReply(input, 'Automated replies are paused for this number. A staff member can still reply here. Send START to turn the assistant back on.');
        return;
    }
    if (/^(start|menu|0)[!.? ]*$/i.test(text) || state !== 'paused' && /^(hi|hello)[!.? ]*$/i.test(text)) {
        await sendMenu(input);
        return;
    }
    if (state === 'paused') return;
    if (state === 'handoff' || state === 'admission_submitted') return;

    if (state === 'await_menu_confirmation') {
        if (/^(yes|y|yeah|yep|sure|please)[!.? ]*$/i.test(text)) {
            await sendMenu(input);
            return;
        }
        if (/^(no|n|no thanks|not now)[!.? ]*$/i.test(text)) {
            await setSession(input.db, input.phone, 'menu');
            await sendReply(input, 'No problem. Message MENU any time if you need help.');
            return;
        }
        await sendReply(input, 'Would you like to see the menu? Reply YES or NO.');
        return;
    }
    if (/^(ok(?:ay)?|thanks?|thank\s+you|thankyou|thx)[!.? ]*$/i.test(text)) {
        await setSession(input.db, input.phone, 'await_menu_confirmation');
        const thanks = /^(thanks?|thank\s+you|thankyou|thx)/i.test(text);
        await sendReply(input, `${thanks ? 'You’re welcome!' : 'OK!'} Any other questions? Reply YES and I’ll show you the menu.`);
        return;
    }
    if (state === 'await_payment_confirmation') {
        await sendReply(input, 'I’m still waiting for M-PESA to confirm the payment. You can approve the prompt with your M-PESA PIN, or reply MENU to return to services.');
        return;
    }

    const awaitingStudentId = ['await_fee_id', 'await_statement_id', 'await_results_id', 'await_attendance_id', 'await_transport_id', 'await_fee_payment_id'].includes(state);
    const awaitingPaymentInput = ['await_fee_payment_amount', 'await_fee_payment_phone'].includes(state);
    const sessionUpdatedAt = current?.updatedAt ? new Date(current.updatedAt).getTime() : 0;
    if ((awaitingStudentId || awaitingPaymentInput) && sessionUpdatedAt > 0 && Date.now() - sessionUpdatedAt > 30 * 60_000) {
        await sendMenu(input);
        return;
    }

    if (awaitingStudentId) {
        const student = await getStudentByAdmissionNumber(input.db, text);
        if (!student) {
            await sendReply(input, 'I could not find a student with that admission or registration number. Check the number and send it again, or type MENU to go back.');
            return;
        }
        if (!(await senderCanSeeStudent(input.db, input.phone, student))) {
            await setSession(input.db, input.phone, 'menu');
            await sendReply(input, 'For privacy, this WhatsApp number is not saved for that student. Please contact the school office to verify the contact details.');
            return;
        }
        if (state === 'await_fee_id') return sendFeeReply(input, student, false);
        if (state === 'await_statement_id') return sendFeeReply(input, student, true);
        if (state === 'await_fee_payment_id') {
            const fees = await getFeeData(input.db, student);
            if (fees.balance < 1) {
                await setSession(input.db, input.phone, 'menu');
                await sendReply(input, `Student: ${studentLabel(student)}\nOutstanding balance: ${money(fees.balance)}. There is no amount due for an M-PESA payment.`);
                return;
            }
            const maxPayable = Math.floor(fees.balance);
            if (maxPayable < 1) {
                await setSession(input.db, input.phone, 'menu');
                await sendReply(input, `Student: ${studentLabel(student)}\nOutstanding balance: ${money(fees.balance)}. The balance is below KES 1, so an M-PESA payment prompt cannot be created.`);
                return;
            }
            await setSession(input.db, input.phone, 'await_fee_payment_amount', {
                studentId: String(student._id), studentName: studentNameOf(student),
                registrationNo: studentAdmissionNumber(student), feeBalance: fees.balance,
            });
            await sendReply(input, `Student: ${studentLabel(student)}\nOutstanding balance: ${money(fees.balance)}\n\nHow much would you like to pay now? Send a whole KES amount from 1 to ${maxPayable.toLocaleString('en-KE')}.`);
            return;
        }
        if (state === 'await_results_id') return sendPerformanceReply(input, student);
        if (state === 'await_attendance_id') return sendAttendanceReply(input, student);
        return sendTransportReply(input, student);
    }

    if (state === 'await_fee_payment_amount') {
        const amountText = text.trim().replace(/^KES\s*/i, '').replace(/,/g, '');
        const amount = Number(amountText);
        const maxPayable = Math.floor(Number(current?.feeBalance) || 0);
        if (!/^\d+(?:\.0{1,2})?$/.test(amountText) || !Number.isSafeInteger(amount) || amount < 1) {
            await sendReply(input, `Please send a whole KES amount from 1 to ${maxPayable.toLocaleString('en-KE')}, or type MENU to cancel.`);
            return;
        }
        if (amount > maxPayable) {
            await sendReply(input, `The amount cannot be more than the current balance of ${money(Number(current?.feeBalance) || 0)}. Please send a smaller whole KES amount, or type MENU to cancel.`);
            return;
        }
        await setSession(input.db, input.phone, 'await_fee_payment_phone', { paymentAmount: amount });
        await sendReply(input, `You chose ${money(amount)}. Which Kenyan M-PESA number should receive the payment prompt? For example, 0712 345 678.`);
        return;
    }

    if (state === 'await_fee_payment_phone') {
        const phone = normalizeMsisdn(text);
        if (!/^254(?:7|1)\d{8}$/.test(phone)) {
            await sendReply(input, 'Please send a valid Kenyan mobile number, such as 0712 345 678 or 254712345678, or type MENU to cancel.');
            return;
        }
        const student = await input.db.collection<any>('students').findOne({ _id: { $in: storedStudentId(current?.studentId) } });
        if (!student || !(await senderCanSeeStudent(input.db, input.phone, student))) {
            await setSession(input.db, input.phone, 'menu');
            await sendReply(input, 'For privacy, this WhatsApp number is no longer linked to that student. Please contact the school office to verify the guardian details.');
            return;
        }
        const amount = Number(current?.paymentAmount) || 0;
        const fees = await getFeeData(input.db, student);
        if (amount < 1 || amount > Math.floor(fees.balance)) {
            await setSession(input.db, input.phone, 'await_fee_payment_amount', { feeBalance: fees.balance });
            await sendReply(input, `The outstanding balance is now ${money(fees.balance)}. Please send a whole KES amount from 1 to ${Math.floor(fees.balance).toLocaleString('en-KE')}.`);
            return;
        }
        const settings = await getCommSettings(input.db);
        if (settings.whatsappMpesaPaymentsEnabled !== true) {
            await setSession(input.db, input.phone, 'menu');
            await sendReply(input, 'The school has disabled WhatsApp M-PESA payments. Please use the payment details on your invoice or contact administration.');
            return;
        }
        const locked = await input.db.collection<any>('whatsapp_automation_sessions').updateOne(
            { _id: input.phone, state: 'await_fee_payment_phone' },
            { $set: { state: 'payment_requesting', paymentPhone: phone, updatedAt: new Date() } },
        );
        if (!locked.modifiedCount) return;
        let initiated: { checkoutRequestId: string; message: string };
        try {
            initiated = await initiateStkTopup(input.db, {
                tenantDbName: input.db.databaseName, studentId: String(student._id), studentName: studentNameOf(student),
                registrationNo: studentAdmissionNumber(student), phone, amount, purpose: 'fees',
                accountRef: studentAdmissionNumber(student), channel: 'whatsapp',
                whatsapp: {
                    chatPhone: input.phone, schoolId: input.schoolId, provider: input.accountProvider,
                    accountId: input.accountId, chatJid: input.chatJid, chatJidAlt: input.chatJidAlt,
                },
            });
        } catch (error: any) {
            await setSession(input.db, input.phone, 'await_fee_payment_phone');
            console.error('[WhatsApp automation] M-PESA prompt could not start', { schoolId: input.schoolId, reason: clean(error?.message || error, 240) });
            await sendReply(input, 'I could not start the M-PESA prompt. Please try again later or contact the school. You can resend the number or type MENU.');
            return;
        }
        await setSession(input.db, input.phone, 'await_payment_confirmation', { checkoutRequestId: initiated.checkoutRequestId, paymentAmount: amount, paymentPhone: phone });
        await sendReply(input, `M-PESA prompt sent to ${maskPhone(phone)} for ${money(amount)} for ${studentNameOf(student)}. Enter your M-PESA PIN on that phone if the details are correct. I’ll message you after Safaricom confirms the result.`);
        return;
    }

    if (state === 'admission_name') {
        const studentName = clean(text, 100);
        if (studentName.length < 3) { await sendReply(input, 'Please send the student’s full name (at least 3 characters), or type MENU to cancel.'); return; }
        await setSession(input.db, input.phone, 'admission_dob', { draft: { ...(current?.draft || {}), studentName } });
        await sendReply(input, 'What is the student’s date of birth? Reply YYYY-MM-DD, or SKIP if you do not have it.');
        return;
    }
    if (state === 'admission_dob') {
        const dob = /^(skip|unknown|n\/a)$/i.test(text) ? '' : clean(text, 20);
        if (dob && (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || Number.isNaN(new Date(`${dob}T00:00:00Z`).getTime()) || new Date(`${dob}T00:00:00Z`).getTime() > Date.now())) {
            await sendReply(input, 'Please use YYYY-MM-DD for the date of birth, or reply SKIP.'); return;
        }
        await setSession(input.db, input.phone, 'admission_gender', { draft: { ...(current?.draft || {}), dob } });
        await sendReply(input, 'What is the student’s gender? Reply Male, Female, or SKIP.');
        return;
    }
    if (state === 'admission_gender') {
        const gender = /^(skip|prefer not to say|unknown)$/i.test(text) ? '' : /^(male|m)$/i.test(text) ? 'Male' : /^(female|f)$/i.test(text) ? 'Female' : null;
        if (gender === null) { await sendReply(input, 'Please reply Male, Female, or SKIP.'); return; }
        await setSession(input.db, input.phone, 'admission_guardian', { draft: { ...(current?.draft || {}), gender } });
        await sendReply(input, 'What is your name as the parent or guardian?');
        return;
    }
    if (state === 'admission_guardian') {
        const parentName = clean(text, 100);
        if (parentName.length < 2) { await sendReply(input, 'Please send the parent or guardian’s name, or type MENU to cancel.'); return; }
        await setSession(input.db, input.phone, 'admission_previous_school', { draft: { ...(current?.draft || {}), parentName } });
        await sendReply(input, 'What was the student’s previous school? Reply NONE if this is the first school.');
        return;
    }
    if (state === 'admission_previous_school') {
        const previousSchool = /^(none|skip|first school|n\/a)$/i.test(text) ? '' : clean(text, 140);
        const classes = await input.db.collection<any>('v2_classes').find({ deletedAt: { $exists: false } }).project({ name: 1, levelName: 1 }).sort({ level: 1, name: 1 }).toArray().catch(() => []);
        const legacyClasses = classes.length ? [] : await input.db.collection<any>('classes').find({}).project({ name: 1, levelName: 1 }).toArray().catch(() => []);
        const classNames = [...new Set([...classes, ...legacyClasses].map((item: any) => clean(item.name || item.levelName, 80)).filter(Boolean))] as string[];
        const draft = { ...(current?.draft || {}), previousSchool };
        await setSession(input.db, input.phone, 'admission_class', { draft });
        const options = classNames.length ? `\n\nAvailable classes:\n${classNames.slice(0, 18).map(name => `- ${name}`).join('\n')}${classNames.length > 18 ? '\nReply with another class name from the school catalogue.' : ''}` : '';
        await sendReply(input, `Which class is the student requesting to join? Reply with the class name.${options}`);
        return;
    }
    if (state === 'admission_class') {
        const requested = clean(text, 80);
        const classes = await input.db.collection<any>('v2_classes').find({ deletedAt: { $exists: false } }).project({ name: 1, levelName: 1 }).toArray().catch(() => []);
        const legacyClasses = classes.length ? [] : await input.db.collection<any>('classes').find({}).project({ name: 1, levelName: 1 }).toArray().catch(() => []);
        const classNames = [...new Set([...classes, ...legacyClasses].map((item: any) => clean(item.name || item.levelName, 80)).filter(Boolean))] as string[];
        const classApplied = classNames.length
            ? classNames.find(name => name.toLowerCase() === requested.toLowerCase())
            : requested;
        if (!classApplied) {
            const options = classNames.length ? ` Available classes: ${classNames.slice(0, 12).join(', ')}.` : '';
            await sendReply(input, `Please reply with a class name from the school list.${options}`);
            return;
        }
        const draft = { ...(current?.draft || {}), classApplied };
        const saved = await saveWhatsAppAdmission(input.db, input.phone, draft);
        await setSession(input.db, input.phone, 'admission_submitted', { draft: null, applicationNo: saved.applicationNo, studentId: saved.studentId, studentName: draft.studentName, handoffAt: new Date() });
        await sendReply(input, `Thank you, ${draft.parentName}. The school has received ${draft.studentName}’s admission request for ${classApplied}. Application reference: ${saved.applicationNo}. The request is pending school review; the requested class is recorded for review, but the student has not been assigned to a class or activated. The admissions team will contact you here. Type MENU for other services.`);
        return;
    }

    const selection = resolveWhatsAppMenuSelection(input.selectionId || text);
    if (selection === 'pay_fees') {
        await startWhatsAppFeePayment(input);
    } else if (selection === 'fee_balance') {
        await setSession(input.db, input.phone, 'await_fee_id');
        await sendReply(input, 'Please send the student admission number or registration number to check the fee balance and payment information.');
    } else if (selection === 'fee_statement') {
        await setSession(input.db, input.phone, 'await_statement_id');
        await sendReply(input, 'Please send the student admission number or registration number for the fee statement.');
    } else if (selection === 'results') {
        await setSession(input.db, input.phone, 'await_results_id');
        await sendReply(input, 'Please send the student admission number or registration number to view published academic results.');
    } else if (selection === 'attendance') {
        await setSession(input.db, input.phone, 'await_attendance_id');
        await sendReply(input, 'Please send the student admission number or registration number to view attendance information.');
    } else if (selection === 'transport') {
        await setSession(input.db, input.phone, 'await_transport_id');
        await sendReply(input, 'Please send the student admission number or registration number so I can find the correct bus tracking information.');
    } else if (selection === 'announcements') {
        await sendAnnouncementsReply(input);
    } else if (selection === 'calendar') {
        await sendCalendarReply(input);
    } else if (selection === 'administration') {
        await sendAdministrationReply(input);
    } else if (selection === 'admission') {
        await setSession(input.db, input.phone, 'admission_name', { draft: {} });
        await sendReply(input, 'I can start an admission request. The school will review it before the student is activated or assigned a class. What is the student full name?');
    } else if (selection === 'staff') {
        await setSession(input.db, input.phone, 'handoff', { handoffReason: 'staff_requested', handoffAt: new Date() });
        await sendReply(input, 'Your message is in the school WhatsApp inbox. A staff member will reply here. Type MENU if you need another service.');
    } else if (!current || state === 'menu') {
        await sendMenu(input);
    } else {
        await sendMenu(input);
    }
}

/** Process a saved inbound message exactly once; outbound and group chats are deliberately ignored. */
export async function handleIncomingWhatsAppAutomation(input: InboundWhatsAppAutomation): Promise<void> {
    const phone = normalizeWhatsAppPhone(input.phone);
    if (!phone || input.isGroup || !input.text || !input.schoolId) return;
    try {
        const settings = await getCommSettings(input.db);
        if (settings.whatsappAutomationEnabled !== true) return;
        const messageId = clean(input.messageId, 240) || createHash('sha256').update(`${phone}|${input.text}|${Date.now()}`).digest('hex');
        const eventId = createHash('sha256').update(`${phone}|${messageId}`).digest('hex');
        const claimed = await input.db.collection<any>('whatsapp_automation_events').updateOne(
            { _id: eventId },
            { $setOnInsert: { phone, messageId, receivedAt: new Date(), status: 'processing' } },
            { upsert: true },
        );
        if (!claimed.upsertedCount) return;
        const current = await input.db.collection<any>('whatsapp_automation_sessions').findOne({ _id: phone });
        await processIncoming({ ...input, phone }, current, clean(input.text, MAX_WHATSAPP_TEXT));
        await input.db.collection<any>('whatsapp_automation_events').updateOne({ _id: eventId }, { $set: { status: 'done', completedAt: new Date() } });
    } catch (error: any) {
        console.error('[WhatsApp automation] inbound handling failed', { schoolId: input.schoolId, phone, message: error?.message || String(error) });
    }
}

/** Send one WhatsApp result after Daraja confirms (or rejects) an STK request. */
export async function notifyWhatsAppPaymentResult(
    db: Db,
    txn: any,
    result: { status: 'completed' | 'failed'; receipt?: string | null; message?: string | null },
): Promise<void> {
    if (!txn?.whatsappSource || !txn.whatsappChatPhone || !txn?._id || !txn?.checkoutRequestId) return;
    const meta = getMetaDb();
    const claimAt = new Date();
    const claim = await meta.collection<any>('mpesa_transactions').updateOne(
        {
            _id: txn._id,
            whatsappStatusNotifiedAt: { $exists: false },
            $or: [
                { whatsappStatusNotifyClaimedAt: { $exists: false } },
                { whatsappStatusNotifyClaimedAt: { $lt: new Date(Date.now() - 5 * 60_000) } },
            ],
        },
        { $set: { whatsappStatusNotifyClaimedAt: claimAt } },
    );
    if (!claim.modifiedCount) return;

    const studentName = clean(txn.studentName || 'Student', 100);
    const amount = money(Number(txn.amount) || 0);
    const message = result.status === 'completed'
        ? `✅ M-PESA payment confirmed.\nStudent: ${studentName}\nAmount received: ${amount}${result.receipt ? `\nReceipt: ${clean(result.receipt, 40)}` : ''}\n\nReply MENU if you need another service.`
        : `M-PESA payment was not completed for ${studentName} (${amount}). If you already paid, contact the school before trying again. Reply MENU for other services.`;
    const input: InboundWhatsAppAutomation = {
        db,
        schoolId: String(txn.whatsappSchoolId || ''),
        phone: String(txn.whatsappChatPhone),
        text: '',
        accountProvider: txn.whatsappProvider || undefined,
        accountId: txn.whatsappAccountId || undefined,
        chatJid: txn.whatsappChatJid || undefined,
        chatJidAlt: txn.whatsappChatJidAlt || undefined,
    };
    try {
        await sendReply(input, message);
        await meta.collection<any>('mpesa_transactions').updateOne(
            { _id: txn._id, whatsappStatusNotifyClaimedAt: claimAt },
            { $set: { whatsappStatusNotifiedAt: new Date() }, $unset: { whatsappStatusNotifyClaimedAt: '' } },
        );
        await db.collection<any>('whatsapp_automation_sessions').updateOne(
            { _id: input.phone, checkoutRequestId: txn.checkoutRequestId },
            { $set: { state: 'menu', updatedAt: new Date() }, $unset: { checkoutRequestId: '', paymentAmount: '', paymentPhone: '' } },
        );
    } catch (error: any) {
        await meta.collection<any>('mpesa_transactions').updateOne(
            { _id: txn._id, whatsappStatusNotifyClaimedAt: claimAt },
            { $unset: { whatsappStatusNotifyClaimedAt: '' }, $set: { whatsappStatusNotifyError: clean(error?.message || error, 240) } },
        ).catch(() => {});
        console.error('[WhatsApp automation] M-PESA result could not be delivered', {
            schoolId: txn.whatsappSchoolId, checkoutRequestId: txn.checkoutRequestId,
            reason: clean(error?.message || error, 240),
        });
    }
}
