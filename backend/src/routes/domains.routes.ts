import { Router, Request, Response, NextFunction } from 'express';
import { addDomain, removeDomain, getDomainStatus, recheckDomain, dnsInstructions, getDomainHistory, DomainServiceError } from '../services/domains.service';
import { isAdminRole } from '../lib/examWindow';

const router = Router();

// Small per-process guardrail. The administrator-only routes still rely on the
// platform's shared auth/session controls; this limits accidental rapid retries.
const buckets = new Map<string, { count: number; reset: number }>();
const rateLimit = (max: number, windowMs: number) => (req: Request, res: Response, next: NextFunction) => {
    const key = `${req.tenantContext?.tenantId || req.ip}:${req.path}`;
    const now = Date.now();
    const bucket = buckets.get(key);
    if (!bucket || bucket.reset < now) {
        buckets.set(key, { count: 1, reset: now + windowMs });
        if (buckets.size > 5_000) for (const [storedKey, value] of buckets) if (value.reset <= now) buckets.delete(storedKey);
        return next();
    }
    if (bucket.count >= max) return res.status(429).json({ message: 'Too many requests. Please slow down.' });
    bucket.count++;
    return next();
};

const requireTenantAdmin = (req: Request, res: Response): string | null => {
    const tenantId = req.tenantContext?.tenantId;
    if (!tenantId) {
        res.status(400).json({ message: 'No school context. Open this from your school portal.' });
        return null;
    }
    const role = req.tenantContext?.user?.role;
    if (!role) {
        res.status(401).json({ message: 'Sign in with a school administrator account to manage domains.' });
        return null;
    }
    if (!isAdminRole(role)) {
        res.status(403).json({ message: 'Only school administrators can manage custom domains.' });
        return null;
    }
    return tenantId;
};

const ctxOf = (req: Request) => {
    const user = req.tenantContext?.user;
    const forwarded = req.headers['x-forwarded-for'];
    const ip = (typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : '') || req.ip || '';
    return { user: user?.name || user?.staffId || 'admin', ip };
};

const sendError = (res: Response, error: any) => {
    if (error instanceof DomainServiceError) return res.status(error.statusCode).json({ message: error.message });
    if (error?.name === 'CloudflareError') return res.status(502).json({ message: error.message || 'Cloudflare could not complete the domain request.' });
    console.error('[domains] Request failed:', error);
    return res.status(500).json({ message: 'The domain request could not be completed. Try again shortly.' });
};

router.get('/domains/status', async (req, res) => {
    const tenantId = requireTenantAdmin(req, res); if (!tenantId) return;
    try { return res.json(await getDomainStatus(tenantId)); }
    catch (error: any) { return sendError(res, error); }
});

router.get('/domains/dns-instructions', async (req, res) => {
    const tenantId = requireTenantAdmin(req, res); if (!tenantId) return;
    try { return res.json(await dnsInstructions(tenantId)); }
    catch (error: any) { return sendError(res, error); }
});

router.get('/domains/history', async (req, res) => {
    const tenantId = requireTenantAdmin(req, res); if (!tenantId) return;
    try { return res.json(await getDomainHistory(tenantId)); }
    catch (error: any) { return sendError(res, error); }
});

router.post('/domains/add', rateLimit(8, 60_000), async (req, res) => {
    const tenantId = requireTenantAdmin(req, res); if (!tenantId) return;
    const domain = req.body?.domain;
    if (!domain) return res.status(400).json({ message: 'A domain is required.' });
    try { return res.json(await addDomain(tenantId, domain, ctxOf(req))); }
    catch (error: any) { return sendError(res, error); }
});

router.post('/domains/remove', rateLimit(5, 60_000), async (req, res) => {
    const tenantId = requireTenantAdmin(req, res); if (!tenantId) return;
    try { return res.json(await removeDomain(tenantId, ctxOf(req))); }
    catch (error: any) { return sendError(res, error); }
});

router.post('/domains/recheck', rateLimit(12, 60_000), async (req, res) => {
    const tenantId = requireTenantAdmin(req, res); if (!tenantId) return;
    try { return res.json(await recheckDomain(tenantId, ctxOf(req))); }
    catch (error: any) { return sendError(res, error); }
});

export default router;
