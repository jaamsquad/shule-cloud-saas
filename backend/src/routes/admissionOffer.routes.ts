import { createHash, randomBytes } from 'crypto';
import { Router, Request, Response } from 'express';
import { ObjectId } from 'mongodb';
import { enforceCrud } from '../lib/permissions';
import { allocateNumber, setStudentNumber, studentNumberOf, studentNumberQuery } from '../lib/idNumbering';
import { publicAppUrl, readToken, schoolFromSlug, signToken } from '../lib/verifyDocs';
import { sendWhatsApp } from '../services/communications.service';
import { normalizeWhatsAppPhone } from '../services/whatsapp/inbox.service';

const router = Router();
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const clean = (value: unknown, max = 200) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const admittedStatuses = new Set(['approved', 'enrolled']);

router.post('/admissions/:id/offer-notification', enforceCrud('students', 'update'), async (req: Request, res: Response) => {
    try {
        const db = req.tenantDb;
        if (!db) return res.status(401).json({ message: 'School database is unavailable' });
        let id: ObjectId;
        try { id = new ObjectId(String(req.params.id)); } catch { return res.status(400).json({ message: 'Invalid admission record' }); }

        const admission: any = await db.collection('admissions').findOne({ _id: id });
        if (!admission) return res.status(404).json({ message: 'Admission application not found' });
        if (String(admission.source || '').toLowerCase() !== 'whatsapp') return res.status(400).json({ message: 'This offer notification is only for WhatsApp admission requests' });
        if (!admittedStatuses.has(String(admission.status || '').toLowerCase())) return res.status(409).json({ message: 'Approve the admission before sending its offer letter' });

        const context: any = req.tenantContext || {};
        const slug = String(context.tenantSubdomain || '').toLowerCase();
        const phone = normalizeWhatsAppPhone(String(admission.contactPhone || admission.parentPhone || ''));
        if (!slug || phone.length < 8) return res.status(409).json({ message: 'The school or applicant WhatsApp number is missing' });

        const schoolId = String(context.tenantId || context.schoolId || '');
        const existingExpiry = new Date(admission.offerAccessExpiresAt || 0).getTime();
        const expiresAt = existingExpiry > Date.now() ? existingExpiry : Date.now() + 365 * 24 * 60 * 60 * 1000;
        const nonce = existingExpiry > Date.now() && admission.offerAccessNonce
            ? String(admission.offerAccessNonce)
            : randomBytes(24).toString('hex');
        const token = signToken({
            kind: 'admission_offer',
            school: slug,
            admissionId: String(admission._id),
            nonce,
            exp: Math.floor(expiresAt / 1000),
        });
        const tokenHash = hashToken(token);
        const offerUrl = `${publicAppUrl()}/${slug}/admission-offer/${token}`;
        await db.collection('admissions').updateOne({ _id: id }, { $set: {
            offerAccessNonce: nonce,
            offerAccessExpiresAt: new Date(expiresAt),
            offerAccessTokenHash: tokenHash,
            offerAccessIssuedAt: admission.offerAccessIssuedAt || new Date(),
        } });

        const studentId = String(admission.studentId || admission.provisionalStudentId || '');
        const studentIds: any[] = [studentId];
        if (ObjectId.isValid(studentId)) studentIds.push(new ObjectId(studentId));
        const student: any = studentId ? await db.collection('students').findOne({ _id: { $in: studentIds } }).catch(() => null) : null;
        const manuallyEnteredNumber = clean(req.body?.admissionNumber, 80);
        let admissionNumber = manuallyEnteredNumber || clean(studentNumberOf(student) || admission.admissionNumber, 80);
        let generatedNumber = false;
        if (!admissionNumber) {
            admissionNumber = await allocateNumber(db, 'student', true) || '';
            generatedNumber = !!admissionNumber;
        }
        if (!admissionNumber) return res.status(503).json({ message: 'Could not allocate an admission number. Check the school numbering settings and retry.' });
        const duplicateFilter: any = studentNumberQuery(admissionNumber);
        if (student?._id) duplicateFilter._id = { $ne: student._id };
        const duplicate = await db.collection('students').findOne(duplicateFilter, { projection: { _id: 1 } });
        if (duplicate) return res.status(409).json({ message: `Admission / registration number ${admissionNumber} is already in use.` });
        const escapedAdmissionNumber = admissionNumber.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const duplicateAdmission = await db.collection('admissions').findOne({
            _id: { $ne: id }, admissionNumber: { $regex: `^${escapedAdmissionNumber}$`, $options: 'i' },
        }, { projection: { _id: 1 } });
        if (duplicateAdmission) return res.status(409).json({ message: `Admission / registration number ${admissionNumber} is already assigned to another admission.` });
        if (student) {
            const numberFields: any = {};
            setStudentNumber(numberFields, admissionNumber);
            if (generatedNumber) {
                numberFields.portalUsername = student.portalUsername || admissionNumber;
                numberFields.portalPassword = student.portalPassword || `shule@${admissionNumber.replace(/[^a-zA-Z0-9]/g, '').toLowerCase()}`;
                numberFields.credentialsGenerated = true;
                numberFields.lastPasswordReset = student.lastPasswordReset || new Date().toISOString();
            }
            await db.collection('students').updateOne({ _id: student._id }, { $set: { ...numberFields, updatedAt: new Date() } });
        }
        await db.collection('admissions').updateOne({ _id: id }, { $set: { admissionNumber } });
        const studentName = clean(admission.applicantName || admission.studentName || student?.studentName || student?.name, 100) || 'your child';
        const className = clean(admission.enrolledClass || admission.classApplied || student?.studentClass || student?.currentClass, 80);

        if (admission.offerMessageSentAt) {
            return res.json({ ok: true, sent: true, alreadySent: true, offerUrl, admissionNumber });
        }

        const schoolName = clean(context.tenantName || context.instituteName || slug, 100);
        const message = [
            `Congratulations! ${studentName} has been admitted to ${schoolName}${className ? ` for ${className}` : ''}.`,
            `Admission number: ${admissionNumber}.`,
            `Download the letter of offer: ${offerUrl}`,
        ].join('\n');

        try {
            const deliveries = await sendWhatsApp(db, {
                to: [phone], message, schoolId,
                audience: 'whatsapp_admission_offer',
            });
            const sent = deliveries.some(delivery => delivery.status === 'sent');
            const failure = deliveries.find(delivery => delivery.error)?.error || 'WhatsApp did not confirm delivery';
            await db.collection('admissions').updateOne({ _id: id }, { $set: {
                offerMessageStatus: sent ? 'sent' : 'failed',
                ...(sent ? { offerMessageSentAt: new Date(), offerMessageId: deliveries.find(delivery => delivery.status === 'sent')?.messageId || null } : { offerMessageError: failure }),
            } });
            return res.json({ ok: sent, sent, offerUrl, admissionNumber, ...(sent ? {} : { message: failure }) });
        } catch (error: any) {
            const failure = error?.message || 'WhatsApp could not send the admission message';
            await db.collection('admissions').updateOne({ _id: id }, { $set: { offerMessageStatus: 'failed', offerMessageError: failure } }).catch(() => null);
            return res.json({ ok: false, sent: false, offerUrl, admissionNumber, message: failure });
        }
    } catch (error: any) {
        return res.status(500).json({ message: error?.message || 'Could not send the admission offer' });
    }
});

router.get('/public/admission-offers/:school/:token', async (req: Request, res: Response) => {
    try {
        const claims: any = readToken(String(req.params.token || ''));
        const schoolSlug = String(req.params.school || '').toLowerCase();
        if (!claims || claims.kind !== 'admission_offer' || claims.school !== schoolSlug || Number(claims.exp || 0) <= Date.now() / 1000) {
            return res.status(404).json({ message: 'This admission offer link is invalid or has expired. Please contact the school.' });
        }
        if (!ObjectId.isValid(String(claims.admissionId || ''))) return res.status(404).json({ message: 'Admission offer not found' });
        const resolved = await schoolFromSlug(schoolSlug);
        if (!resolved) return res.status(404).json({ message: 'School not found' });
        const tokenHash = hashToken(String(req.params.token));
        const admission: any = await resolved.db.collection('admissions').findOne({
            _id: new ObjectId(String(claims.admissionId)),
            offerAccessTokenHash: tokenHash,
            status: { $in: ['Approved', 'approved', 'Enrolled', 'enrolled'] },
        });
        if (!admission || new Date(admission.offerAccessExpiresAt || 0).getTime() <= Date.now()) {
            return res.status(404).json({ message: 'This admission offer is no longer available. Please contact the school.' });
        }
        const profile: any = await resolved.db.collection('school_profile').findOne({}).catch(() => null)
            || await resolved.db.collection('tenant_profile').findOne({}).catch(() => null)
            || {};
        const studentId = String(admission.studentId || admission.provisionalStudentId || '');
        const studentIds: any[] = [studentId];
        if (ObjectId.isValid(studentId)) studentIds.push(new ObjectId(studentId));
        const student: any = studentId ? await resolved.db.collection('students').findOne({ _id: { $in: studentIds } }).catch(() => null) : null;
        res.setHeader('Cache-Control', 'no-store, private');
        return res.json({
            application: {
                applicantName: admission.applicantName || admission.studentName || '',
                firstName: admission.firstName || '',
                applicationNo: admission.applicationNo || '',
                admissionNumber: studentNumberOf(student) || admission.admissionNumber || '',
                dob: admission.dob || '',
                parentName: admission.parentName || '',
                className: admission.enrolledClass || admission.classApplied || '',
                approval: admission.approval || null,
                admittedAt: admission.enrolledAt || admission.approval?.signedAt || admission.applicationDate || admission.createdAt,
            },
            school: {
                name: profile.name || profile.instituteName || profile.schoolName || resolved.tenant.instituteName || resolved.tenant.name || schoolSlug,
                logo: profile.logo || profile.schoolLogo || profile.image || resolved.tenant.logo || resolved.tenant.schoolLogo || '',
                address: [profile.address || profile.location || resolved.tenant.address, profile.city || profile.county || resolved.tenant.city || resolved.tenant.county].filter(Boolean).join(', '),
                phone: profile.phone || profile.contactPhone || profile.mobile || resolved.tenant.phone || '',
                email: profile.email || profile.contactEmail || resolved.tenant.email || '',
                signature: profile.principalSignature || '',
                stamp: profile.schoolStamp || '',
                signerName: profile.principalName || admission.approval?.by || '',
                signerTitle: profile.principalTitle || admission.approval?.title || 'Principal',
            },
        });
    } catch (error: any) {
        return res.status(500).json({ message: error?.message || 'Could not load this admission offer' });
    }
});

export default router;
