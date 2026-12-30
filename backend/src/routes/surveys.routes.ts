import { Router, Request, Response } from 'express';
import { ObjectId, Db } from 'mongodb';
import { z } from 'zod';
import { getMetaDb, getTenantDb, subdomainToDbName } from '../lib/mongodb';
import { isAdminRole } from '../lib/examWindow';

const router = Router();
const indexReady = new Set<string>();
const surveyCollection = (db: Db) => db.collection('surveys');
const responseCollection = (db: Db) => db.collection('survey_responses');
const questionTypes = ['short_text', 'long_text', 'single_choice', 'multiple_choice', 'rating', 'yes_no'] as const;

const questionSchema = z.object({
    id: z.string().min(1).max(80).regex(/^[a-zA-Z0-9_-]+$/, 'Question ID contains unsupported characters.'),
    label: z.string().trim().min(1).max(300),
    type: z.enum(questionTypes),
    required: z.boolean().default(false),
    options: z.array(z.string().trim().min(1).max(120)).max(30).default([]),
    page: z.number().int().min(0).max(19).default(0),
}).superRefine((question, ctx) => {
    if (['single_choice', 'multiple_choice'].includes(question.type) && question.options.length < 2) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['options'], message: 'Add at least two choices.' });
    }
});

const surveySchema = z.object({
    title: z.string().trim().min(3).max(140),
    description: z.string().trim().max(1000).default(''),
    kind: z.enum(['survey', 'feedback']).default('survey'),
    questions: z.array(questionSchema).min(1).max(40),
    pagesEnabled: z.boolean().default(false),
}).superRefine((survey, ctx) => {
    const ids = survey.questions.map(question => question.id);
    if (new Set(ids).size !== ids.length) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['questions'], message: 'Question IDs must be unique.' });
});

const tenantDb = (req: Request) => req.tenantDb || null;
const requireTenantAdmin = (req: Request, res: Response): Db | null => {
    const db = tenantDb(req);
    if (!db) { res.status(400).json({ message: 'School context is missing. Sign in through your school portal.' }); return null; }
    const role = req.tenantContext?.user?.role;
    if (!role) { res.status(401).json({ message: 'Sign in to manage surveys.' }); return null; }
    if (!isAdminRole(role)) { res.status(403).json({ message: 'Only school administrators can manage surveys.' }); return null; }
    return db;
};

const ensureIndexes = async (db: Db) => {
    const key = db.databaseName;
    if (indexReady.has(key)) return;
    await Promise.all([
        surveyCollection(db).createIndex({ status: 1, updatedAt: -1 }),
        responseCollection(db).createIndex({ surveyId: 1, submittedAt: -1 }),
    ]);
    indexReady.add(key);
};

const objectId = (value: string) => ObjectId.isValid(value) ? new ObjectId(value) : null;
const publicSurvey = (survey: any) => ({
    id: String(survey._id), title: survey.title, description: survey.description || '',
    kind: survey.kind === 'feedback' ? 'feedback' : 'survey',
    questions: (survey.questions || []).map((question: any) => ({ ...question, page: Number.isInteger(question.page) ? question.page : 0 })),
    pagesEnabled: survey.pagesEnabled === true, status: survey.status || 'active',
    createdAt: survey.createdAt, updatedAt: survey.updatedAt,
});

router.get('/surveys', async (req: Request, res: Response) => {
    const db = requireTenantAdmin(req, res); if (!db) return;
    try {
        await ensureIndexes(db);
        const rows = await surveyCollection(db).find({ status: { $ne: 'deleted' } }).sort({ updatedAt: -1 }).limit(200).toArray();
        const ids = rows.map(row => row._id);
        const countRows = ids.length ? await responseCollection(db).aggregate([
            { $match: { surveyId: { $in: ids } } },
            { $group: { _id: '$surveyId', count: { $sum: 1 } } },
        ]).toArray() : [];
        const counts = new Map(countRows.map((row: any) => [String(row._id), Number(row.count) || 0] as const));
        const surveys = rows.map(row => ({ ...publicSurvey(row), responseCount: counts.get(String(row._id)) || 0 }));
        return res.json(surveys);
    } catch (error: any) { return res.status(500).json({ message: error.message || 'Could not load surveys.' }); }
});

router.post('/surveys', async (req: Request, res: Response) => {
    const db = requireTenantAdmin(req, res); if (!db) return;
    const parsed = surveySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Check the survey details.' });
    try {
        await ensureIndexes(db);
        const now = new Date();
        const doc = { ...parsed.data, status: 'active', createdAt: now, updatedAt: now, createdBy: req.tenantContext?.user?.staffId || req.tenantContext?.user?.name || 'admin' };
        const result = await surveyCollection(db).insertOne(doc);
        return res.status(201).json({ ...publicSurvey({ ...doc, _id: result.insertedId }), responseCount: 0 });
    } catch (error: any) { return res.status(500).json({ message: error.message || 'Could not save the survey.' }); }
});

router.patch('/surveys/:id', async (req: Request, res: Response) => {
    const db = requireTenantAdmin(req, res); if (!db) return;
    const id = objectId(req.params.id);
    if (!id) return res.status(400).json({ message: 'Survey ID is invalid.' });
    if (req.body?.status && ['active', 'paused', 'archived'].includes(String(req.body.status)) && Object.keys(req.body).length === 1) {
        try {
            const result = await surveyCollection(db).findOneAndUpdate(
                { _id: id, status: { $ne: 'deleted' } },
                { $set: { status: req.body.status, updatedAt: new Date() } },
                { returnDocument: 'after' },
            );
            if (!result) return res.status(404).json({ message: 'Survey not found.' });
            return res.json(publicSurvey(result));
        } catch (error: any) { return res.status(500).json({ message: error.message || 'Could not update survey status.' }); }
    }
    const parsed = surveySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Check the survey details.' });
    try {
        const result = await surveyCollection(db).findOneAndUpdate(
            { _id: id, status: { $ne: 'deleted' } },
            { $set: { ...parsed.data, updatedAt: new Date() } },
            { returnDocument: 'after' },
        );
        if (!result) return res.status(404).json({ message: 'Survey not found.' });
        return res.json(publicSurvey(result));
    } catch (error: any) { return res.status(500).json({ message: error.message || 'Could not update the survey.' }); }
});

router.delete('/surveys/:id', async (req: Request, res: Response) => {
    const db = requireTenantAdmin(req, res); if (!db) return;
    const id = objectId(req.params.id);
    if (!id) return res.status(400).json({ message: 'Survey ID is invalid.' });
    try {
        const result = await surveyCollection(db).updateOne({ _id: id, status: { $ne: 'deleted' } }, { $set: { status: 'deleted', updatedAt: new Date() } });
        if (!result.matchedCount) return res.status(404).json({ message: 'Survey not found.' });
        return res.json({ ok: true });
    } catch (error: any) { return res.status(500).json({ message: error.message || 'Could not archive survey.' }); }
});

router.get('/surveys/:id/responses', async (req: Request, res: Response) => {
    const db = requireTenantAdmin(req, res); if (!db) return;
    const id = objectId(req.params.id);
    if (!id) return res.status(400).json({ message: 'Survey ID is invalid.' });
    try {
        const survey = await surveyCollection(db).findOne({ _id: id, status: { $ne: 'deleted' } });
        if (!survey) return res.status(404).json({ message: 'Survey not found.' });
        const rows = await responseCollection(db).find({ surveyId: id }).sort({ submittedAt: -1 }).limit(1000).toArray();
        return res.json({ survey: publicSurvey(survey), responses: rows.map(row => ({
            id: String(row._id), respondentName: row.respondentName || '', respondentEmail: row.respondentEmail || '',
            answers: row.answers || {}, submittedAt: row.submittedAt,
        })) });
    } catch (error: any) { return res.status(500).json({ message: error.message || 'Could not load responses.' }); }
});

const resolvePublicSurvey = async (subdomain: string, id: ObjectId) => {
    const sub = subdomain.trim().toLowerCase();
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(sub)) return null;
    const meta = getMetaDb();
    const tenant: any = await meta.collection('Tenant').findOne({ subdomain: { $regex: `^${sub.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' }, status: 'active' });
    if (!tenant) return null;
    const dbName = String(tenant.databaseName || subdomainToDbName(String(tenant.subdomain || sub)));
    const db = getTenantDb(dbName);
    await ensureIndexes(db);
    const survey = await surveyCollection(db).findOne({ _id: id, status: 'active' });
    return survey ? { db, survey, school: { name: tenant.instituteName || tenant.name || 'School', logo: tenant.logo || tenant.schoolLogo || null } } : null;
};

router.get('/public/surveys/:subdomain/:surveyId', async (req: Request, res: Response) => {
    const id = objectId(req.params.surveyId);
    if (!id) return res.status(404).json({ message: 'Survey not found.' });
    try {
        const resolved = await resolvePublicSurvey(req.params.subdomain, id);
        if (!resolved) return res.status(404).json({ message: 'This survey is no longer available.' });
        return res.json({ survey: publicSurvey(resolved.survey), school: resolved.school });
    } catch (error: any) { return res.status(500).json({ message: error.message || 'Could not load survey.' }); }
});

router.post('/public/surveys/:subdomain/:surveyId/responses', async (req: Request, res: Response) => {
    const id = objectId(req.params.surveyId);
    if (!id) return res.status(404).json({ message: 'Survey not found.' });
    const name = String(req.body?.respondentName || '').trim().slice(0, 120);
    const email = String(req.body?.respondentEmail || '').trim().toLowerCase().slice(0, 254);
    const rawAnswers = req.body?.answers;
    if (JSON.stringify(req.body || {}).length > 100_000) return res.status(413).json({ message: 'This response is too large to submit.' });
    if (!rawAnswers || typeof rawAnswers !== 'object' || Array.isArray(rawAnswers) || Object.keys(rawAnswers).length > 40) return res.status(400).json({ message: 'Please answer the survey questions.' });
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ message: 'Enter a valid email address.' });
    try {
        const resolved = await resolvePublicSurvey(req.params.subdomain, id);
        if (!resolved) return res.status(404).json({ message: 'This survey is no longer available.' });
        const answers: Record<string, string | string[] | number | boolean> = {};
        for (const question of resolved.survey.questions || []) {
            const raw = rawAnswers[question.id];
            const empty = raw === undefined || raw === null || raw === '' || (Array.isArray(raw) && raw.length === 0);
            if (question.required && empty) return res.status(400).json({ message: `Please answer “${question.label}”.` });
            if (empty) continue;
            if (question.type === 'short_text' || question.type === 'long_text') {
                if (typeof raw !== 'string') return res.status(400).json({ message: `Check your answer for “${question.label}”.` });
                answers[question.id] = raw.trim().slice(0, question.type === 'short_text' ? 500 : 4000);
            } else if (question.type === 'single_choice') {
                if (typeof raw !== 'string' || !question.options?.includes(raw)) return res.status(400).json({ message: `Choose one of the options for “${question.label}”.` });
                answers[question.id] = raw;
            } else if (question.type === 'multiple_choice') {
                if (!Array.isArray(raw) || raw.length > 30 || raw.some(value => !question.options?.includes(value))) return res.status(400).json({ message: `Check your selections for “${question.label}”.` });
                answers[question.id] = [...new Set(raw)].slice(0, 30);
            } else if (question.type === 'rating') {
                const rating = Number(raw);
                if (!Number.isInteger(rating) || rating < 1 || rating > 5) return res.status(400).json({ message: `Choose a rating for “${question.label}”.` });
                answers[question.id] = rating;
            } else if (question.type === 'yes_no') {
                if (raw !== true && raw !== false) return res.status(400).json({ message: `Answer yes or no for “${question.label}”.` });
                answers[question.id] = raw;
            }
        }
        await responseCollection(resolved.db).insertOne({ surveyId: id, respondentName: name, respondentEmail: email, answers, submittedAt: new Date() });
        return res.status(201).json({ ok: true });
    } catch (error: any) { return res.status(500).json({ message: error.message || 'Could not submit your response.' }); }
});

export default router;
