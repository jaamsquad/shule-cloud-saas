import { createHash } from 'crypto';
import { Db, ObjectId } from 'mongodb';
import { getCommSettings, sendWhatsApp } from '../communications.service';
import { normalizeWhatsAppPhone } from './inbox.service';

type InboundWhatsAppAutomation = {
    db: Db;
    schoolId: string;
    phone: string;
    text: string;
    messageId?: string;
    accountProvider?: string | null;
    accountId?: string | null;
    chatJid?: string | null;
    chatJidAlt?: string | null;
    isGroup?: boolean;
};

const MAX_WHATSAPP_TEXT = 4096;
const MENU = [
    'Hello, welcome to the school WhatsApp assistant. Reply with a number:',
    '1. Fee balance',
    '2. Fee statement',
    '3. Exam results (a staff member will follow up)',
    '4. Apply for admission',
    '5. Talk to school staff',
    '',
    'Type MENU at any time to see these options again, or STOP to pause automated replies.',
].join('\n');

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
    const label = `${studentNameOf(student)}${student.registrationNo || student.regNo || student.admNo || student.admissionNo ? ` (${student.registrationNo || student.regNo || student.admNo || student.admissionNo})` : ''}`;
    if (!wantStatement) {
        const lines = [
            'School fee balance',
            `Student: ${label}`,
            ...(student.studentClass || student.currentClass ? [`Class: ${student.studentClass || student.currentClass}`] : []),
            `Total billed: ${money(fees.billed)}`,
            `Payments recorded: ${money(fees.paid)}`,
            ...(fees.credit ? [`Available fee credit: ${money(fees.credit)}`] : []),
            `Outstanding balance: ${money(fees.balance)}`,
            'Reply MENU to request a statement or speak with school staff.',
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

async function processIncoming(input: InboundWhatsAppAutomation, current: any, text: string) {
    const normalized = text.toLowerCase();
    const state = String(current?.state || 'menu');

    if (/^(stop|unsubscribe|pause)$/i.test(text)) {
        await setSession(input.db, input.phone, 'paused', { pausedAt: new Date() });
        await sendReply(input, 'Automated replies are paused for this number. A staff member can still reply here. Send START to turn the assistant back on.');
        return;
    }
    if (/^(start|menu|0)$/i.test(text) || state === 'paused' && /^(start|menu)$/i.test(text)) {
        await setSession(input.db, input.phone, 'menu', { draft: null, handoffReason: null, studentId: null, studentName: null });
        await sendReply(input, MENU);
        return;
    }
    if (state === 'paused') return;
    if (state === 'handoff' || state === 'admission_submitted') return;

    const choose = (value: string) => {
        if (/^(1|fee balance|balance)$/i.test(value)) return 'fee_balance';
        if (/^(2|fee statement|statement)$/i.test(value)) return 'fee_statement';
        if (/^(3|results?|exam results?)$/i.test(value)) return 'results';
        if (/^(4|admission|admit|enrol|enroll)$/i.test(value)) return 'admission';
        if (/^(5|staff|person|agent|human|talk to (a )?person)$/i.test(value)) return 'staff';
        return '';
    };

    if (state === 'await_fee_id' || state === 'await_statement_id' || state === 'await_results_id') {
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
        await setSession(input.db, input.phone, 'handoff', { handoffReason: 'exam_results', studentId: String(student._id), studentName: studentNameOf(student), handoffAt: new Date() });
        await sendReply(input, `Thank you. I have passed the exam result request for ${studentNameOf(student)} (${text}) to the school team. A staff member will follow up in this chat. Type MENU if you need another service.`);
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

    const selection = choose(text);
    if (selection === 'fee_balance') {
        await setSession(input.db, input.phone, 'await_fee_id');
        await sendReply(input, 'Please send the student’s admission number or registration number to check the fee balance.');
    } else if (selection === 'fee_statement') {
        await setSession(input.db, input.phone, 'await_statement_id');
        await sendReply(input, 'Please send the student’s admission number or registration number for the fee statement.');
    } else if (selection === 'results') {
        await setSession(input.db, input.phone, 'await_results_id');
        await sendReply(input, 'Please send the student’s admission number or registration number. A school staff member will review the result request and reply here.');
    } else if (selection === 'admission') {
        await setSession(input.db, input.phone, 'admission_name', { draft: {} });
        await sendReply(input, 'I can start an admission request. The school will review it before the student is activated or assigned a class. What is the student’s full name?');
    } else if (selection === 'staff') {
        await setSession(input.db, input.phone, 'handoff', { handoffReason: 'staff_requested', handoffAt: new Date() });
        await sendReply(input, 'Your message is in the school WhatsApp inbox. A staff member will reply here. Type MENU if you need another service.');
    } else if (!current || state === 'menu') {
        await setSession(input.db, input.phone, 'menu');
        await sendReply(input, MENU);
    } else {
        await setSession(input.db, input.phone, 'menu');
        await sendReply(input, `I did not understand that selection.\n\n${MENU}`);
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
