import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import path from 'path';
import { appGate } from './middleware/appGate';
import { tenancyMiddleware } from './middleware/tenancy';
import onboardRoutes from './routes/onboard.routes';
import authRoutes from './routes/auth.routes';
import schoolSecurityRoutes from './routes/schoolSecurity.routes';
import ownerAuthRoutes from './routes/owner-auth.routes';
import publicChatRoutes from './routes/publicChat.routes';
import surveyRoutes from './routes/surveys.routes';
import ownerRoutes from './routes/owner.routes';
import { ownerBusinessRouter, publicDocsRouter } from './routes/business.routes';
import ownerLibraryRoutes from './routes/ownerLibrary.routes';
import academicsRoutes from './routes/academics.routes';
import admissionOfferRoutes from './routes/admissionOffer.routes';
import organizationRoutes from './routes/organization.routes';
import analyticsRoutes from './routes/analytics.routes';
import examPublishRoutes from './routes/examPublish.routes';
import studentAnalysisRoutes from './routes/studentAnalysis.routes';
import examPrintoutsRoutes from './routes/examPrintouts.routes';
import curriculumCatalogRoutes from './routes/curriculumCatalog.routes';
import classCatalogRoutes from './routes/classCatalog.routes';
import dashboardsRoutes from './routes/dashboards.routes';
import messagingRoutes from './routes/messaging.routes';
import attendanceRoutes from './routes/attendance.routes';
import reportsRoutes from './routes/reports.routes';
import feesRoutes from './routes/fees.routes';
import feeAidRoutes from './routes/feeAid.routes';
import feesOverviewRoutes from './routes/feesOverview.routes';
import questionImportRoutes from './modules/questionImport/questionImport.routes';
import questionBankRoutes from './modules/questionBank/questionBank.routes';
import questionPapersRoutes from './routes/questionPapers.routes';
import onlineExamRoutes from './modules/onlineExam/onlineExam.routes';
import examGeneratorRoutes from './modules/examGenerator/examGenerator.routes';
import certificatesRoutes from './modules/certificates/certificates.routes';
import { studentCertRouter, publicVerifyRouter } from './modules/certificates/studentCerts.routes';
import skillsRoutes from './modules/skills/skills.routes';
import classTestsRoutes from './modules/classTests/classTests.routes';
import behaviourRoutes from './modules/behaviour/behaviour.routes';
import salaryRoutes from './routes/salary.routes';
import posRoutes from './routes/pos.routes';
import academicsV2Routes from './routes/academics-v2.routes';
import promotionScheduleRoutes from './routes/promotionSchedule.routes';
import communicationsRoutes from './routes/communications.routes';
import meetingsRoutes from './routes/meetings.routes';
import walletRoutes from './routes/wallet.routes';
import domainsRoutes from './routes/domains.routes';
import mpesaRoutes from './routes/mpesa.routes';
import mpesaOpsRoutes from './routes/mpesaOps.routes';
import integrationsRoutes from './routes/integrations.routes';
import kraRoutes from './routes/kra.routes';
import departmentsRoutes from './routes/departments.routes';
import markApprovalsRoutes from './routes/markApprovals.routes';
import assistantRoutes from './routes/assistant.routes';
import afeyRoutes from './routes/afey.routes';
import curriculumRoutes from './routes/curriculum.routes';
import gradingTemplatesRoutes from './routes/gradingTemplates.routes';
import cafeteriaRoutes from './routes/cafeteria.routes';
import studentIdRoutes from './routes/studentId.routes';
import modulesRoutes from './routes/modules.routes';
import whatsappRoutes from './routes/whatsapp.routes';
import nemisRoutes from './modules/nemis/nemis.routes';
import computedReportRoutes from './modules/reports/computed.routes';
import tscRoutes from './modules/tsc/tsc.routes';
import expenseRoutes from './modules/expense/expense.routes';
import cbcRoutes from './modules/cbc/cbc.routes';
import procurementRoutes from './modules/procurement/procurement.routes';
import accountingRoutes from './modules/accounting/accounting.routes';
import requestsRoutes from './modules/requests/requests.routes';
import blogRoutes from './routes/blog.routes';
import smsRoutes from './routes/sms.routes';
import smsWalletRoutes from './routes/smsWallet.routes';
import liveClassRoutes from './modules/liveclass/liveclass.routes';
import calendarRoutes from './routes/calendar.routes';
import driverRoutes from './routes/driver.routes';
import { getMetaDb } from './lib/mongodb';

console.log('[App] Bootstrapping institutional backend system...');
const app = express();

// Middleware
// CORS — allow the platform, local development, and exact tenant custom domains.
const SAAS_ROOT_DOMAIN = String(process.env.SAAS_ROOT_DOMAIN || 'shulecloud.com').trim().toLowerCase();
const customOriginCache = new Map<string, { allowed: boolean; expiresAt: number }>();
const isAllowedOrigin = async (origin?: string): Promise<boolean> => {
    if (!origin) return true; // same-origin / server-to-server / curl
    try {
        const parsed = new URL(origin);
        const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
        if (host === 'localhost' || host.endsWith('.localhost')) return true;
        if (host === SAAS_ROOT_DOMAIN || host.endsWith(`.${SAAS_ROOT_DOMAIN}`)) return true;
        if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:') return false;
        const cacheKey = `${parsed.protocol}//${host}`;
        const cached = customOriginCache.get(cacheKey);
        if (cached && cached.expiresAt > Date.now()) return cached.allowed;
        const tenant = await getMetaDb().collection('Tenant').findOne(
            { customDomain: host, status: 'active', verificationStatus: 'active', sslStatus: 'active' },
            { projection: { _id: 1 } },
        );
        const allowed = !!tenant;
        // Keep removals and newly verified domains responsive while avoiding a
        // MongoDB lookup on every browser preflight request.
        customOriginCache.set(cacheKey, { allowed, expiresAt: Date.now() + (allowed ? 15_000 : 3_000) });
        if (customOriginCache.size > 2_000) {
            for (const [key, value] of customOriginCache) if (value.expiresAt <= Date.now()) customOriginCache.delete(key);
            while (customOriginCache.size > 2_000) customOriginCache.delete(customOriginCache.keys().next().value!);
        }
        return allowed;
    } catch { return false; }
};
app.use(cors({
    origin: (origin, cb) => { void isAllowedOrigin(origin).then(allowed => cb(null, allowed)).catch(() => cb(null, false)); },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-tenant-subdomain', 'x-tenant-domain', 'x-school-id', 'x-student-id', 'x-device-token', 'x-chat-token'],
}));
app.use(morgan('dev'));
app.use(express.json({
    limit: '10mb',
    // Meta signs the exact JSON bytes, so retain the callback body before
    // express.json parses it. Avoid keeping duplicate raw bodies for other APIs.
    verify: (req, _res, buffer) => {
        const requestUrl = (req as any).originalUrl || (req as any).url || '';
        if (requestUrl.split('?')[0] === '/api/v1/whatsapp/callback') {
            (req as any).rawBody = Buffer.from(buffer);
        }
    },
}));

// Serve uploaded files (blog images, etc.) statically.
app.use('/uploads', express.static(path.join(__dirname, '..', 'uploads')));

// ── Public school search (no auth) — used by bare localhost login page ─────────
app.get('/api/v1/onboard/search-schools', async (req, res) => {
    try {
        const { getMetaDb } = await import('./lib/mongodb');
        const metaDb = getMetaDb();
        const q = String(req.query.q || "").trim();
        if (!q || q.length < 3) return res.json([]);
        const schools = await metaDb.collection('Tenant').find({
            status: 'active',
            $or: [
                { name:       { $regex: q, $options: 'i' } },
                { subdomain:  { $regex: q, $options: 'i' } },
                { instituteName: { $regex: q, $options: 'i' } },
            ]
        }).project({ name: 1, subdomain: 1, logo: 1, instituteName: 1 }).limit(8).toArray();
        res.json(schools.map((s: any) => ({
            name: s.name || s.instituteName || s.subdomain,
            subdomain: s.subdomain,
            logo: s.logo || null,
        })));
    } catch (e: any) { res.status(500).json({ message: e.message }); }
});

// ── Public school-info endpoint (no auth, no tenant middleware) ────────────────
// Used by the login page to show school branding when on a subdomain.
app.get('/api/v1/public/school/:subdomain', async (req, res) => {
    try {
        const { getMetaDb } = await import('./lib/mongodb');
        const metaDb = getMetaDb();
        const sub = req.params.subdomain.toLowerCase().trim();
        const esc = sub.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        // The mobile app looks schools up by ShuleCloud School ID (A482917M).
        const { isSchoolId, normalizeSchoolId } = await import('./lib/schoolId');
        const byId = isSchoolId(sub) ? await metaDb.collection('Tenant').findOne({ shulecloudId: normalizeSchoolId(sub) }) : null;
        // Case/space-insensitive match — stored subdomain may be "Egerton" etc.
        const tenant = byId || await metaDb.collection('Tenant').findOne({ subdomain: { $regex: `^\\s*${esc}\\s*$`, $options: 'i' } });
        if (!tenant) return res.status(404).json({ message: isSchoolId(sub) ? `No school has the ID ${normalizeSchoolId(sub)}. Check it with your school.` : 'School not found' });

        // If this school belongs to an organization, show the ORGANISATION's
        // logo + name on the login page; otherwise the school's own branding.
        let name = tenant.instituteName || tenant.name || sub;
        let logo = tenant.logo || tenant.schoolLogo || null;
        let tagline = tenant.tagline || null;
        let organization: any = null;
        if (tenant.organizationId) {
            const org = await metaDb.collection('Organization').findOne({ _id: (await import('mongodb')).ObjectId.createFromHexString(String(tenant.organizationId)) }).catch(() => null);
            if (org) {
                organization = { id: String(org._id), name: org.name };
                if (org.name) name = org.name;
                if (org.branding?.logo) logo = org.branding.logo;
                if (org.branding?.motto) tagline = org.branding.motto;
            }
        }
        res.json({
            name, logo, tagline,
            address:    tenant.address || null,
            subdomain:  tenant.subdomain,
            schoolId:   tenant.shulecloudId || null,
            status:     tenant.status || null,
            organization,
        });
    } catch (e: any) {
        res.status(500).json({ message: e.message });
    }
});

// ── Public student application (no auth) — subdomain.shulecloud.com/application ─
app.get('/api/v1/public/apply/:subdomain', async (req, res) => {
    // Returns school branding + the classes a public applicant can choose.
    try {
        const { getMetaDb, getTenantDb, subdomainToDbName } = await import('./lib/mongodb');
        const sub = req.params.subdomain.toLowerCase().trim();
        const esc = sub.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const tenant = await getMetaDb().collection('Tenant').findOne({ subdomain: { $regex: `^\\s*${esc}\\s*$`, $options: 'i' } });
        if (!tenant) return res.status(404).json({ message: 'School not found' });
        const db = getTenantDb(tenant.databaseName || subdomainToDbName(tenant.subdomain));
        // Public applicants choose a class only. Streams are an internal
        // placement decision after admission, so expose the V2 class catalog.
        let classes = await db.collection('v2_classes').find({ deletedAt: { $exists: false } })
            .project({ name: 1 }).sort({ level: 1, name: 1 }).toArray().catch(() => [] as any[]);
        if (!classes.length) classes = await db.collection('classes').find({}).project({ name: 1, levelName: 1 }).toArray().catch(() => [] as any[]);
        res.json({
            name: tenant.instituteName || tenant.name || sub,
            logo: tenant.logo || tenant.schoolLogo || null,
            subdomain: tenant.subdomain,
            tagline: tenant.tagline || null,
            schoolType: tenant.schoolType || tenant.school_type || 'Mixed',
            classes: [...new Set(classes.map((c: any) => String(c.name || c.levelName || '').trim()).filter(Boolean))],
        });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
});

app.post('/api/v1/public/apply/:subdomain', async (req, res) => {
    try {
        const { getMetaDb, getTenantDb, subdomainToDbName } = await import('./lib/mongodb');
        const sub = req.params.subdomain.toLowerCase().trim();
        const esc = sub.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const tenant = await getMetaDb().collection('Tenant').findOne({ subdomain: { $regex: `^\\s*${esc}\\s*$`, $options: 'i' } });
        if (!tenant) return res.status(404).json({ message: 'School not found' });
        const db = getTenantDb(tenant.databaseName || subdomainToDbName(tenant.subdomain));
        const b = req.body || {};
        if (!String(b.applicantName || '').trim() || !String(b.classApplied || '').trim() || !String(b.parentName || '').trim() || !String(b.contactPhone || '').trim()) {
            return res.status(400).json({ message: 'Student name, class, parent or guardian name, and contact phone are required' });
        }
        const appNo = `APP-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
        const doc = {
            applicationNo: appNo,
            applicantName: b.applicantName, dob: b.dob || '', gender: b.gender || '',
            classApplied: b.classApplied || '', boarding: b.boarding || '',
            studentPhone: b.studentPhone || '', studentEmail: b.studentEmail || '',
            birthCertNo: b.birthCertNo || '', upi: b.upi || '', shaNumber: b.shaNumber || '', placeOfBirth: b.placeOfBirth || '',
            nationality: b.nationality || '', religion: b.religion || '', bloodGroup: b.bloodGroup || '',
            orphanStatus: b.orphanStatus || '', identificationMark: b.identificationMark || '', totalSiblings: b.totalSiblings || '', cast: b.cast || '', osc: b.osc || '',
            indexNumber: b.indexNumber || '', kcpeIndex: b.kcpeIndex || '', kcpeScore: b.kcpeScore || '', kcpeYear: b.kcpeYear || '', previousBoardRollNo: b.previousBoardRollNo || '',
            previousSchool: b.previousSchool || '', previousSchoolAddress: b.previousSchoolAddress || '',
            previousSchoolClass: b.previousSchoolClass || '', previousSchoolYear: b.previousSchoolYear || '',
            county: b.county || '', address: b.address || '', transportZone: b.transportZone || '', disease: b.disease || '',
            parentName: b.parentName || '', parentRelation: b.parentRelation || '', parentNationalId: b.parentNationalId || '', parentOccupation: b.parentOccupation || '',
            contactPhone: b.contactPhone, contactEmail: b.contactEmail || '',
            fatherName: b.fatherName || '', fatherNationalId: b.fatherNationalId || '', fatherPhone: b.fatherPhone || '', fatherEmail: b.fatherEmail || '', fatherOccupation: b.fatherOccupation || '', fatherEducation: b.fatherEducation || '', fatherProfession: b.fatherProfession || '', fatherIncome: b.fatherIncome || '',
            motherName: b.motherName || '', motherNationalId: b.motherNationalId || '', motherPhone: b.motherPhone || '', motherEmail: b.motherEmail || '', motherOccupation: b.motherOccupation || '', motherEducation: b.motherEducation || '', motherProfession: b.motherProfession || '', motherIncome: b.motherIncome || '',
            guardianName: b.guardianName || '', guardianRelation: b.guardianRelation || '', guardianNationalId: b.guardianNationalId || '', guardianPhone: b.guardianPhone || '', guardianEmail: b.guardianEmail || '', guardianOccupation: b.guardianOccupation || '',
            parents: Array.isArray(b.parents) ? b.parents : [],
            notes: b.notes || '',
            photoName: b.photoName || '', avatar: b.photo || '',
            documentName: b.documentName || '', document: b.document || '', // base64 image/pdf
            status: 'Pending', source: 'public', createdAt: new Date(),
        };
        const r = await db.collection('admissions').insertOne(doc);
        res.status(201).json({ id: r.insertedId, applicationNo: appNo, message: 'Application submitted' });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
});

// ── Integration test connection endpoints (no heavy auth required) ────────────
app.post('/api/v1/integrations/test/:type', async (req, res) => {
    const { type } = req.params;
    const body = req.body || {};
    try {
        switch (type) {
            case 'talksasa': {
                if (!body.apiToken) return res.status(400).json({ message: 'API Token is required' });
                const { talksasaTest } = await import('./services/talksasa.service');
                await talksasaTest({ apiToken: body.apiToken });
                return res.json({ message: 'Talksasa connection successful! Token is valid.' });
            }
            case 'mpesa': {
                // Test Daraja API by getting access token
                if (!body.consumerKey || !body.consumerSecret) return res.status(400).json({ message: 'Consumer Key and Secret are required' });
                const cred = Buffer.from(`${body.consumerKey}:${body.consumerSecret}`).toString('base64');
                const r = await fetch('https://sandbox.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials', {
                    headers: { Authorization: `Basic ${cred}` }
                });
                if (r.ok) return res.json({ message: 'M-PESA Daraja connection successful! Access token obtained.' });
                return res.status(400).json({ message: 'Invalid Daraja credentials. Check Consumer Key and Secret.' });
            }
            case 'payhero': {
                if (!body.username || !body.password) return res.status(400).json({ message: 'Username and Password are required' });
                const cred = Buffer.from(`${body.username}:${body.password}`).toString('base64');
                const r = await fetch('https://backend.payhero.co.ke/api/v2/channels', {
                    headers: { Authorization: `Basic ${cred}` }
                });
                if (r.ok) return res.json({ message: 'PayHero connection successful!' });
                return res.status(400).json({ message: 'Invalid PayHero credentials.' });
            }
            // KRA PIN Checker moved to the Owner Portal (platform-wide, shared by every school) —
            // see owner.controller.ts testPlatformKra / POST /owner/kra-settings/test.
            case 'stripe': {
                if (!body.secretKey) return res.status(400).json({ message: 'Secret Key is required' });
                const r = await fetch('https://api.stripe.com/v1/balance', {
                    headers: { Authorization: `Bearer ${body.secretKey}` }
                });
                if (r.ok) return res.json({ message: 'Stripe connection successful! Balance retrieved.' });
                return res.status(400).json({ message: 'Invalid Stripe Secret Key.' });
            }
            case 'sendgrid': {
                if (!body.apiKey) return res.status(400).json({ message: 'API Key is required' });
                const to = body.testEmail || body.fromEmail;
                if (!to) return res.status(400).json({ message: 'Provide a test email address' });
                const r = await fetch('https://api.sendgrid.com/v3/mail/send', {
                    method: 'POST',
                    headers: { 'Authorization': `Bearer ${body.apiKey}`, 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        personalizations: [{ to: [{ email: to }] }],
                        from: { email: body.fromEmail || 'noreply@shulecloud.com', name: body.fromName || 'ShuleCloud' },
                        subject: 'ShuleCloud — Integration Test',
                        content: [{ type: 'text/plain', value: 'This is a test email from ShuleCloud Integration. Your SendGrid is working!' }]
                    })
                });
                if (r.status === 202) return res.json({ message: `Test email sent to ${to} via SendGrid!` });
                return res.status(400).json({ message: 'SendGrid send failed. Check API key.' });
            }
            case 'at': { // Africa's Talking
                if (!body.apiKey || (!body.username && !/sandbox/i.test(body.environment || ''))) return res.status(400).json({ message: 'Username and API Key are required' });
                const { atBalance, atSendSms, isSandbox } = await import('./services/africasTalking.service');
                const cfg = { username: body.username, apiKey: body.apiKey, senderId: body.senderId, environment: body.environment };
                // 1) credentials + environment: read the account balance
                let balance = '';
                try { balance = (await atBalance(cfg)).balance; } catch (e: any) { return res.status(400).json({ message: e.message }); }
                const where = isSandbox(cfg) ? 'sandbox' : 'live';
                // 2) optional: send one real message and report exactly what Africa's Talking said about it
                if (body.testPhone) {
                    const { normalizePhone } = await import('./services/smsGateway.service');
                    const to = '+' + normalizePhone(body.testPhone);
                    const out = await atSendSms(cfg, [to], 'ShuleCloud test - Africa\'s Talking is connected and sending.');
                    const r0 = out.recipients[0];
                    if (out.requestError) return res.status(400).json({ message: out.requestError.message });
                    if (!r0?.ok) return res.status(400).json({ message: r0?.error || 'Africa\'s Talking did not accept the test message.' });
                    return res.json({ message: `Connected (${where}, balance ${balance}). Test SMS to ${to}: ${r0.status}${r0.cost ? `, cost ${r0.cost}` : ''}${r0.messageId ? `, id ${r0.messageId}` : ''}.${out.senderIdDropped ? ` Note: sender ID "${cfg.senderId}" is not registered on your account, so it was sent from the default sender.` : ''}${isSandbox(cfg) ? ' (Sandbox messages only show in the Africa\'s Talking simulator, not on a real phone.)' : ''}` });
                }
                return res.json({ message: `Africa's Talking connection successful (${where}). Balance: ${balance}.` });
            }
            case 'twilio': {
                if (!body.accountSid || !body.authToken) return res.status(400).json({ message: 'Account SID and Auth Token are required' });
                const cred = Buffer.from(`${body.accountSid}:${body.authToken}`).toString('base64');
                const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${body.accountSid}.json`, {
                    headers: { Authorization: `Basic ${cred}` }
                });
                if (r.ok) return res.json({ message: 'Twilio connection successful!' });
                return res.status(400).json({ message: 'Invalid Twilio credentials.' });
            }
            case 'smtp': {
                // Just validate fields are present — real SMTP test requires nodemailer
                if (!body.host || !body.username || !body.password) return res.status(400).json({ message: 'SMTP Host, Username and Password are required' });
                return res.json({ message: `SMTP configuration saved. Email will be sent from ${body.fromEmail || body.username} via ${body.host}:${body.port || 587}` });
            }
            case 'google': {
                if (!body.clientId || !body.clientSecret) return res.status(400).json({ message: 'Client ID and Secret are required' });
                return res.json({ message: 'Google credentials format valid. Complete OAuth flow to activate.' });
            }
            case 'zoom': {
                if (!body.accountId || !body.clientId || !body.clientSecret) return res.status(400).json({ message: 'Account ID, Client ID and Secret are required' });
                return res.json({ message: 'Zoom credentials saved. Meetings will use Server-to-Server OAuth.' });
            }
            case 'teams': {
                if (!body.tenantId || !body.clientId || !body.clientSecret) return res.status(400).json({ message: 'Tenant ID, Client ID and Secret are required' });
                return res.json({ message: 'Microsoft Teams credentials saved.' });
            }
            case 'whatsapp': {
                if (!body.phoneNumberId || !body.accessToken) return res.status(400).json({ message: 'Phone Number ID and Access Token are required' });
                const r = await fetch(`https://graph.facebook.com/v18.0/${body.phoneNumberId}`, {
                    headers: { Authorization: `Bearer ${body.accessToken}` }
                });
                if (r.ok) return res.json({ message: 'WhatsApp Business API connection successful!' });
                return res.status(400).json({ message: 'Invalid WhatsApp Business credentials.' });
            }
            case 'flutterwave': {
                if (!body.secretKey) return res.status(400).json({ message: 'Secret Key is required' });
                const r = await fetch('https://api.flutterwave.com/v3/banks/KE', {
                    headers: { Authorization: `Bearer ${body.secretKey}` }
                });
                if (r.ok) return res.json({ message: 'Flutterwave connection successful!' });
                return res.status(400).json({ message: 'Invalid Flutterwave Secret Key.' });
            }
            default:
                return res.status(400).json({ message: `No test available for "${type}"` });
        }
    } catch (e: any) {
        res.status(500).json({ message: `Connection test failed: ${e.message}` });
    }
});

// ─── Organization (multi-branch) routes — mounted BEFORE tenancy ──────────────
// Org-level auth/aggregation is not scoped to a single tenant DB; it groups
// branches in the meta DB and fans out itself. (Transfer routes that need a
// tenant DB resolve branch DBs explicitly via the organization service.)
app.use('/api/v1', organizationRoutes);

// Global Tenancy Middleware
app.use(tenancyMiddleware);
app.use('/api/v1', appGate);   // apps the owner switched off for a school

// API Routes
app.use('/api/v1', academicsRoutes);
app.use('/api/v1', admissionOfferRoutes);
app.use('/api/v1', analyticsRoutes);
app.use('/api/v1', dashboardsRoutes);   // dashboard switcher: 8-4-4 exam overview, teacher subject classes
app.use('/api/v1', curriculumCatalogRoutes);   // Subjects we offer, CBE pathways, CBC learning areas
app.use('/api/v1', classCatalogRoutes);   // Classes we offer: built-in grade/level catalog
app.use('/api/v1', examPrintoutsRoutes);   // Exams → Printouts: merit list, analysis, transcripts
app.use('/api/v1', examPublishRoutes);   // Exams → Manage Exams: publish / unpublish results
app.use('/api/v1', studentAnalysisRoutes); // Student profile → Analysis (published results) + targets
app.use('/api/v1', messagingRoutes);
app.use('/api/v1', attendanceRoutes);
app.use('/api/v1', reportsRoutes);
app.use('/api/v1', feesOverviewRoutes);         // Fees dashboard (overview, overdue, records, M-PESA in process…)
app.use('/api/v1', feesRoutes);
app.use('/api/v1', feeAidRoutes);
app.use('/api/v1', questionPapersRoutes);          // Question Paper: import → bank → generate → papers
app.use('/api/v1', questionImportRoutes);
app.use('/api/v1', questionBankRoutes);
app.use('/api/v1', onlineExamRoutes);
app.use('/api/v1', examGeneratorRoutes);
app.use('/api/v1', skillsRoutes);               // skill-based reports (skills per subject, rated per term)
app.use('/api/v1', studentCertRouter);           // certificates issued to students (+ QR verification links)
app.use('/api/v1/public/verify', publicVerifyRouter);   // public: scan a QR → is this certificate / report card genuine?
app.use('/api/v1', certificatesRoutes);
app.use('/api/v1', classTestsRoutes);
app.use('/api/v1', behaviourRoutes);
app.use('/api/v1', salaryRoutes);
app.use('/api/v1', posRoutes);
app.use('/api/v1', promotionScheduleRoutes);   // scheduled automatic promotion
app.use('/api/v1', academicsV2Routes);
app.use('/api/v1', communicationsRoutes);
app.use('/api/v1', meetingsRoutes);
app.use('/api/v1/secretary', meetingsRoutes);    // Secretary → Meeting Management (same meetings, under the Secretary/Front Desk app)              // Communication → meetings calendar + SMS/email templates
app.use('/api/v1', walletRoutes);
app.use('/api/v1', domainsRoutes);
app.use('/api/v1', mpesaRoutes);          // public callbacks (exempt from tenancy)
app.use('/api', mpesaRoutes);             // also served at /api/mpesa/callback (configured URL)
app.use('/api/v1', integrationsRoutes);   // tenancy-aware M-PESA settings
app.use('/api/v1', mpesaOpsRoutes);       // tenant-admin reversal/B2C/status-query + super-admin monitoring
app.use('/api/v1', kraRoutes);              // KRA PIN Checker lookup (Add Employee)
app.use('/api/v1', departmentsRoutes);    // department management
app.use('/api/v1', markApprovalsRoutes);  // HOD marks approval & moderation
app.use('/api/v1', assistantRoutes);      // Smart Assistant (logic-based insights)
app.use('/api/v1', afeyRoutes);           // Afey: top-bar AI helper (approve-before-send actions)
app.use('/api/v1', curriculumRoutes);     // Curriculum engine (class → behavior config)
app.use('/api/v1', gradingTemplatesRoutes); // Named grading-scale templates
app.use('/api/v1', cafeteriaRoutes);      // kitchen meal service + canteen quick sale
app.use('/api/v1', studentIdRoutes);      // student ID card: QR + barcode + print-ready PDF
app.use('/api', studentIdRoutes);         // also at /api/student-id (per the spec)
app.use('/api/v1', modulesRoutes);        // Sports, Trips, Front Desk, Secretary modules
app.use('/api/v1', whatsappRoutes);       // WhatsApp QR session management (Baileys)
app.use('/api/v1', nemisRoutes);          // NEMIS Assistant (validate / export / import / transfers)
app.use('/api/v1', computedReportRoutes); // Computed reports (exam analysis, finance statements, trends)
app.use('/api/v1', tscRoutes);            // Teacher Service Commission (TSC) management
app.use('/api/v1', expenseRoutes);        // Expense Management
app.use('/api/v1', cbcRoutes);            // CBC Assessment
app.use('/api/v1', procurementRoutes);    // Procurement (shares suppliers/PR/PO with Expense)
app.use('/api/v1', accountingRoutes);     // Accounting / General Ledger
app.use('/api/v1', requestsRoutes);       // Request Management & Approval Workflow
app.use('/api/v1', blogRoutes);           // Blog (super-owner admin + public)
app.use('/api/v1', smsRoutes);            // SMS gateway (school admin + Android app)
app.use('/api/v1', smsWalletRoutes);      // SMS credit wallet (balance, ratio, M-PESA top-up)
app.use('/api/v1', liveClassRoutes);      // Live Classes (Jitsi + BigBlueButton)
app.use('/api/v1', calendarRoutes);       // School calendar module
app.use('/api/v1', driverRoutes);         // ShuleCloud Driver app (transport/GPS)
app.use('/api/v1', surveyRoutes);         // Tenant surveys, public forms, and feedback responses
app.use('/api/v1/onboard', onboardRoutes);
app.use('/api/v1/public/chat', publicChatRoutes);
app.use('/api/v1/auth', schoolSecurityRoutes);   // 2FA codes + Continue with Google
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/owner/business', ownerBusinessRouter);   // quotations / invoices / contracts (owner portal)
app.use('/api/v1/public/docs', publicDocsRouter);         // their shareable, printable links (+ pay / accept / sign)
app.use('/api/v1/owner/auth', ownerAuthRoutes);
app.use('/api/v1/owner', ownerLibraryRoutes);   // owner-uploaded shared question bank + teaching resources
app.use('/api/v1/owner', ownerRoutes);

// Root path
app.get('/', (req, res) => {
    res.json({ message: 'ShuleCloud Express API v1.0.0' });
});

// 404 handler
app.use((req, res, next) => {
    console.log(`[App] Fallback 404 reached for: ${req.method} ${req.url}`);
    next();
});
app.use((req, res) => {
    res.status(404).json({ message: 'Endpoint not found' });
});

export default app;

// touch: reload env (MPESA_CALLBACK_URL)
