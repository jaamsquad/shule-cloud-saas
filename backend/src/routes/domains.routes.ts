import { Router, Request, Response, NextFunction } from 'express';
import { randomBytes } from 'crypto';
import { ObjectId } from 'mongodb';
import { getMetaDb } from '../lib/mongodb';
import { addDomain, removeDomain, getDomainStatus, refreshDomainStatus, recheckDomain, dnsInstructions, getDomainHistory, DomainServiceError } from '../services/domains.service';
import { cloudflareAuthorizationUrl, configureCloudflareDns, exchangeCloudflareAuthorizationCode, isCloudflareDnsOAuthConfigured } from '../services/cloudflareDnsOAuth.service';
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
    try { return res.json(await refreshDomainStatus(tenantId)); }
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

router.post('/domains/cloudflare/connect', rateLimit(5, 60_000), async (req, res) => {
    const tenantId = requireTenantAdmin(req, res); if (!tenantId) return;
    if (!isCloudflareDnsOAuthConfigured()) return res.status(503).json({ message: 'Automatic Cloudflare DNS setup is not configured on this server yet.' });
    try {
        const tenant = await getMetaDb().collection('Tenant').findOne({ _id: new ObjectId(tenantId) });
        if (!tenant?.customDomain) return res.status(400).json({ message: 'Add a custom domain before connecting Cloudflare DNS.' });
        const state = randomBytes(32).toString('hex');
        const root = String(process.env.SAAS_ROOT_DOMAIN || 'shulecloud.com').trim().toLowerCase();
        const requestOrigin = String(req.headers.origin || '').trim();
        let returnOrigin = '';
        try {
            const parsed = new URL(requestOrigin);
            const host = parsed.hostname.toLowerCase();
            if (host === root || host.endsWith(`.${root}`) || host === String(tenant.customDomain).toLowerCase()) returnOrigin = parsed.origin;
        } catch { /* use a server-configured tenant URL below */ }
        if (!returnOrigin) {
            const configured = String(process.env.FRONTEND_URL || '').trim();
            returnOrigin = configured ? new URL(configured).origin : `https://${tenant.subdomain}.${root}`;
        }
        const stateCollection = getMetaDb().collection('cloudflare_dns_oauth_states');
        const now = new Date();
        await stateCollection.deleteMany({ expiresAt: { $lte: now } });
        await stateCollection.insertOne({
            state,
            tenantId,
            domain: String(tenant.customDomain).toLowerCase(),
            returnOrigin,
            user: ctxOf(req).user,
            ip: ctxOf(req).ip,
            createdAt: now,
            expiresAt: new Date(now.getTime() + 10 * 60 * 1000),
        });
        return res.json({ authorizationUrl: cloudflareAuthorizationUrl(state) });
    } catch (error: any) { return sendError(res, error); }
});

// Cloudflare returns here after the school admin approves DNS access. The state
// record binds the callback to the tenant and is deleted before any API work.
router.get('/domains/cloudflare/callback', async (req, res) => {
    const state = String(req.query.state || '').trim();
    if (!state) return res.status(400).send('Cloudflare authorization state is missing. Return to your school domain settings and try again.');
    let callbackReturnOrigin = String(process.env.FRONTEND_URL || 'https://shulecloud.com').trim();
    try {
        const stateCollection = getMetaDb().collection('cloudflare_dns_oauth_states');
        const pending = await stateCollection.findOne({ state, expiresAt: { $gt: new Date() } });
        if (!pending) return res.status(400).send('This Cloudflare authorization request expired. Return to your school domain settings and try again.');
        callbackReturnOrigin = String(pending.returnOrigin || callbackReturnOrigin);
        await stateCollection.deleteOne({ _id: pending._id });
        const returnToSettings = (result: string, message?: string) => {
            const url = new URL('/settings/domains', String(pending.returnOrigin));
            url.searchParams.set('cloudflare', result);
            if (message) url.searchParams.set('message', message.slice(0, 400));
            return res.redirect(url.toString());
        };
        if (req.query.error) return returnToSettings('error', String(req.query.error_description || req.query.error));
        const code = String(req.query.code || '').trim();
        if (!code) return returnToSettings('error', 'Cloudflare did not return an authorization code.');

        const accessToken = await exchangeCloudflareAuthorizationCode(code);
        const tenantId = String(pending.tenantId);
        const tenant = await getMetaDb().collection('Tenant').findOne({ _id: new ObjectId(tenantId) });
        if (!tenant || String(tenant.customDomain || '').toLowerCase() !== String(pending.domain).toLowerCase()) {
            return returnToSettings('error', 'This domain changed while Cloudflare was authorizing access. Start setup again.');
        }
        if (!String(tenant.cloudflareHostnameId || '')) return returnToSettings('error', 'The custom hostname is not registered with ShuleCloud. Remove and add the domain again first.');

        // Refresh Cloudflare's validation tokens, add/update the customer's DNS
        // records, then request a final DCV retry after those records are present.
        await recheckDomain(tenantId, { user: String(pending.user || 'admin'), ip: String(pending.ip || '') });
        let refreshedTenant = await getMetaDb().collection('Tenant').findOne({ _id: new ObjectId(tenantId) });
        const initialStatus = await getDomainStatus(tenantId);
        if (!initialStatus.cnameTarget) throw new Error('The ShuleCloud Cloudflare for SaaS CNAME target is not configured.');
        await configureCloudflareDns(accessToken, String(pending.domain), initialStatus.cnameTarget, refreshedTenant?.dnsRecords || []);
        await recheckDomain(tenantId, { user: String(pending.user || 'admin'), ip: String(pending.ip || '') });
        refreshedTenant = await getMetaDb().collection('Tenant').findOne({ _id: new ObjectId(tenantId) });
        const latestStatus = await getDomainStatus(tenantId);
        await configureCloudflareDns(accessToken, String(pending.domain), latestStatus.cnameTarget, refreshedTenant?.dnsRecords || []);
        return returnToSettings('ready');
    } catch (error: any) {
        console.error('[domains] Cloudflare DNS setup failed:', error?.message || error);
        const url = new URL('/settings/domains', callbackReturnOrigin);
        url.searchParams.set('cloudflare', 'error');
        url.searchParams.set('message', String(error?.message || 'Could not finish Cloudflare DNS setup.').slice(0, 400));
        return res.redirect(url.toString());
    }
});

export default router;
