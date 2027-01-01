import { ObjectId } from 'mongodb';
import { getMetaDb, getTenantDb } from '../lib/mongodb';
import { createCustomHostname, findCustomHostname, getCustomHostname, requestCustomHostnameValidation, deleteCustomHostname, isCloudflareApiConfigured, isCloudflareConfigured, cfConfig } from './cloudflare.service';
import { isCloudflareDnsOAuthConfigured } from './cloudflareDnsOAuth.service';
import { sendEmail, sendWhatsApp } from './communications.service';
import { DnsRecord, VerificationStatus, SslStatus, DomainAuditLog } from '../types/tenant';

const SAAS_ROOT = String(process.env.SAAS_ROOT_DOMAIN || 'shulecloud.com').trim().toLowerCase();

// ─── Validation ─────────────────────────────────────────────────────────────────
const DOMAIN_RE = /^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;

export class DomainServiceError extends Error {
    constructor(message: string, public statusCode = 400) { super(message); this.name = 'DomainServiceError'; }
}

export function normalizeDomain(input: string): string {
    const raw = String(input || '').trim();
    if (!raw) return '';
    let hostname = raw;
    if (/^https?:\/\//i.test(raw)) {
        try {
            const parsed = new URL(raw);
            if (parsed.username || parsed.password || parsed.search || parsed.hash || (parsed.pathname && parsed.pathname !== '/')) return '';
            hostname = parsed.hostname;
        } catch { return ''; }
    } else if (/[\s/@?#]/.test(raw)) {
        return '';
    }
    return hostname.toLowerCase().replace(/\.$/, '');
}

export function validateDomain(input: string): string {
    const d = normalizeDomain(input);
    const labels = d.split('.');
    if (!DOMAIN_RE.test(d) || d.length > 253 || labels.some(label => label.length > 63) || (labels[labels.length - 1] || '').length < 2) {
        throw new DomainServiceError('Enter a valid domain name, such as portal.yourschool.ac.ke.');
    }
    if (d === SAAS_ROOT || d.endsWith('.' + SAAS_ROOT)) {
        throw new DomainServiceError('That is the platform domain. Add only a domain you own.');
    }
    return d;
}

// ─── Cloudflare status mapping ──────────────────────────────────────────────────
const mapVerification = (s?: string): VerificationStatus => {
    const v = (s || '').toLowerCase();
    if (v === 'active' || v === 'active_redeploying') return 'active';
    if (v.includes('fail') || v.includes('blocked') || v.includes('moved') || v === 'deleted' || v === 'pending_deletion') return 'failed';
    return 'pending';
};
const mapSsl = (s?: string): SslStatus => {
    const v = (s || '').toLowerCase();
    if (v === 'active') return 'active';
    if (v.includes('timed_out') || v.includes('fail') || v.includes('error') || v.includes('expired') || v.includes('deleted') || v === 'inactive' || v === 'deactivating') return 'failed';
    if (v.includes('issuance') || v.includes('deployment') || v.includes('staging') || v.includes('holding')) return 'pending_issuance';
    if (v.includes('validation') || v === 'initializing' || !v) return 'pending_validation';
    return 'pending_validation';
};

const hostnameErrors = (hostname: any): string[] => {
    const verificationErrors = Array.isArray(hostname?.verification_errors) ? hostname.verification_errors.map(String) : [];
    const sslErrors = Array.isArray(hostname?.ssl?.validation_errors)
        ? hostname.ssl.validation_errors.map((error: any) => String(error?.message || '')).filter(Boolean)
        : [];
    return [...new Set([...verificationErrors, ...sslErrors])].slice(0, 20);
};

const cnameTarget = () => {
    const config = cfConfig();
    return process.env.NODE_ENV === 'production' && !config.hasExplicitTarget ? '' : (config.target || `cname.${SAAS_ROOT}`);
};

const baseDnsRecords = (domain: string, status: DnsRecord['status'] = 'pending'): DnsRecord[] => {
    const target = cnameTarget();
    return target ? [{ type: 'CNAME', host: domain, target, purpose: 'Domain connection', status }] : [];
};

const dnsRecordsFromHostname = (domain: string, hostname: any, previous: DnsRecord[] = []): DnsRecord[] => {
    const verificationStatus = mapVerification(hostname?.status);
    const sslStatus = mapSsl(hostname?.ssl?.status);
    const records = baseDnsRecords(domain, verificationStatus);
    const oldRecord = (purpose: string) => previous.find(record => record.purpose === purpose);
    const ownership = hostname?.ownership_verification;
    if (ownership?.name && ownership?.value) {
        records.push({ type: 'TXT', host: ownership.name, target: ownership.value, purpose: 'Ownership verification', status: verificationStatus });
    } else if (oldRecord('Ownership verification')) {
        records.push({ ...oldRecord('Ownership verification')!, status: verificationStatus });
    }
    const validations = Array.isArray(hostname?.ssl?.validation_records) ? hostname.ssl.validation_records : [];
    const sslRecords = validations
        .filter((record: any) => record?.txt_name && record?.txt_value)
        .map((record: any): DnsRecord => ({ type: 'TXT', host: record.txt_name, target: record.txt_value, purpose: 'SSL validation', status: sslStatus }));
    if (!sslRecords.length && hostname?.ssl?.txt_name && hostname?.ssl?.txt_value) {
        sslRecords.push({ type: 'TXT', host: hostname.ssl.txt_name, target: hostname.ssl.txt_value, purpose: 'SSL validation', status: sslStatus });
    }
    if (sslRecords.length) records.push(...sslRecords);
    else if (oldRecord('SSL validation')) records.push({ ...oldRecord('SSL validation')!, status: sslStatus });
    return [...new Map(records.map(record => [`${record.type}:${record.host}:${record.target}`, record])).values()];
};

// ─── Audit ──────────────────────────────────────────────────────────────────────
async function audit(log: Omit<DomainAuditLog, '_id' | 'createdAt'>) {
    try { await getMetaDb().collection('domain_audit_logs').insertOne({ ...log, createdAt: new Date() }); } catch { /* ignore */ }
}

// ─── Notifications (email + whatsapp + in-app), best-effort ──────────────────────
const MESSAGES: Record<string, { title: string; body: (d: string) => string }> = {
    domain_added: { title: 'Custom domain added', body: d => `Your custom domain ${d} was added. Complete the DNS setup to activate it.` },
    domain_verified: { title: 'Domain verified', body: d => `Your custom domain ${d} has been verified and is connecting.` },
    ssl_activated: { title: 'SSL active', body: d => `An SSL certificate for ${d} is now active. Your portal is live and secure.` },
    domain_removed: { title: 'Custom domain removed', body: d => `Your custom domain ${d} has been removed.` },
    verification_failed: { title: 'Domain verification failed', body: d => `We could not verify ${d}. Please re-check your DNS records.` },
};

async function notify(tenant: any, action: keyof typeof MESSAGES, domain: string) {
    const tpl = MESSAGES[action];
    if (!tpl) return;
    const title = tpl.title;
    const body = tpl.body(domain);
    const tdbName = tenant.databaseName;
    try {
        if (tdbName) {
            const tdb = getTenantDb(tdbName);
            // In-app notification
            await tdb.collection('notifications').insertOne({ type: 'domain', title, message: body, audience: 'Admins', read: false, createdAt: new Date() }).catch(() => {});
            // Email + WhatsApp to the school contact (best-effort; ignores if not configured)
            const email = tenant.email || tenant.contactEmail;
            const phone = tenant.phone || tenant.contactPhone;
            if (email) await sendEmail(tdb, { to: [email], subject: title, message: body }).catch(() => {});
            if (phone) await sendWhatsApp(tdb, { to: [phone], message: `${title}: ${body}`, schoolId: String(tenant._id) }).catch(() => {});
        }
    } catch { /* notifications are best-effort */ }
}

// ─── Public API ───────────────────────────────────────────────────────────────
const getTenant = async (tenantId: string) => {
    const t = await getMetaDb().collection('Tenant').findOne({ _id: new ObjectId(tenantId) });
    if (!t) throw new Error('Tenant not found');
    return t;
};

export interface DomainStatus {
    customDomain: string | null;
    verificationStatus: VerificationStatus;
    sslStatus: SslStatus;
    dnsRecords: DnsRecord[];
    domainConnectedAt: Date | null;
    cloudflareConfigured: boolean;
    cloudflareDnsOAuthConfigured: boolean;
    cnameTarget: string;
    verificationErrors: string[];
}

export const getDomainStatus = async (tenantId: string): Promise<DomainStatus> => {
    const t = await getTenant(tenantId);
    return {
        customDomain: t.customDomain || null,
        verificationStatus: t.verificationStatus || 'none',
        sslStatus: t.sslStatus || 'none',
        dnsRecords: Array.isArray(t.dnsRecords) && t.dnsRecords.length ? t.dnsRecords : (t.customDomain ? baseDnsRecords(t.customDomain) : []),
        domainConnectedAt: t.domainConnectedAt || null,
        cloudflareConfigured: isCloudflareConfigured(),
        cloudflareDnsOAuthConfigured: isCloudflareDnsOAuthConfigured(),
        cnameTarget: cnameTarget(),
        verificationErrors: Array.isArray(t.verificationErrors) ? t.verificationErrors : [],
    };
};

/** Refresh cached status without triggering another certificate-validation attempt. */
export const refreshDomainStatus = async (tenantId: string): Promise<DomainStatus> => {
    const tenant = await getTenant(tenantId);
    if (!tenant.customDomain || !tenant.cloudflareHostnameId || !isCloudflareApiConfigured()) return getDomainStatus(tenantId);
    const lastCheck = tenant.domainStatusCheckedAt ? new Date(tenant.domainStatusCheckedAt).getTime() : 0;
    if (Date.now() - lastCheck < 15_000) return getDomainStatus(tenantId);

    try {
        const hostname = await getCustomHostname(tenant.cloudflareHostnameId);
        const verificationStatus = mapVerification(hostname.status);
        const sslStatus = mapSsl(hostname.ssl?.status);
        const connected = verificationStatus === 'active' && sslStatus === 'active';
        if (verificationStatus === 'active' && tenant.verificationStatus !== 'active') {
            notify(tenant, 'domain_verified', tenant.customDomain);
            audit({ tenantId, user: 'Cloudflare status refresh', action: 'domain_verified', domain: tenant.customDomain });
        }
        if (sslStatus === 'active' && tenant.sslStatus !== 'active') {
            notify(tenant, 'ssl_activated', tenant.customDomain);
            audit({ tenantId, user: 'Cloudflare status refresh', action: 'ssl_activated', domain: tenant.customDomain });
        }
        if (verificationStatus === 'failed' && tenant.verificationStatus !== 'failed') {
            notify(tenant, 'verification_failed', tenant.customDomain);
            audit({ tenantId, user: 'Cloudflare status refresh', action: 'verification_failed', domain: tenant.customDomain });
        }
        await getMetaDb().collection('Tenant').updateOne(
            { _id: tenant._id },
            { $set: {
                verificationStatus,
                sslStatus,
                dnsRecords: dnsRecordsFromHostname(tenant.customDomain, hostname, tenant.dnsRecords || []),
                verificationErrors: hostnameErrors(hostname),
                domainConnectedAt: connected ? (tenant.domainConnectedAt || new Date()) : null,
                domainStatusCheckedAt: new Date(),
                updatedAt: new Date(),
            } },
        );
    } catch {
        // Keep the last known status visible if Cloudflare is briefly unavailable.
    }
    return getDomainStatus(tenantId);
};

export const addDomain = async (tenantId: string, rawDomain: string, ctx: { user?: string; ip?: string }) => {
    const domain = validateDomain(rawDomain);
    const metaDb = getMetaDb();
    const tenant = await getTenant(tenantId);

    if (!isCloudflareConfigured()) {
        throw new DomainServiceError('Custom domain provisioning is not configured on this server. Ask the platform owner to configure Cloudflare for SaaS and its CNAME target.', 503);
    }
    if (tenant.customDomain === domain) return getDomainStatus(tenantId);
    if (tenant.customDomain) throw new DomainServiceError(`Remove ${tenant.customDomain} before connecting another domain.`, 409);

    // One domain → one tenant only.
    const taken = await metaDb.collection('Tenant').findOne({ customDomain: domain });
    if (taken && String(taken._id) !== String(tenantId)) {
        throw new DomainServiceError('This domain is already connected to another school.', 409);
    }

    let createdHostname = false;
    let ch: any;
    try {
        // Reuse an orphaned Cloudflare hostname from a previous interrupted save.
        ch = await findCustomHostname(domain);
        if (!ch) { ch = await createCustomHostname(domain); createdHostname = true; }

        const result = await metaDb.collection('Tenant').updateOne(
            { _id: tenant._id, $or: [{ customDomain: { $exists: false } }, { customDomain: null }, { customDomain: domain }] },
            { $set: {
                customDomain: domain,
                cloudflareHostnameId: ch.id,
                verificationStatus: mapVerification(ch.status),
                sslStatus: mapSsl(ch.ssl?.status),
                dnsRecords: dnsRecordsFromHostname(domain, ch),
                verificationErrors: hostnameErrors(ch),
                domainConnectedAt: mapVerification(ch.status) === 'active' && mapSsl(ch.ssl?.status) === 'active' ? new Date() : null,
                domainStatusCheckedAt: new Date(),
                updatedAt: new Date(),
            } },
        );
        if (!result.matchedCount) throw new DomainServiceError('The school already has a different custom domain. Refresh and try again.', 409);
    } catch (error: any) {
        if (createdHostname && ch?.id) await deleteCustomHostname(ch.id).catch(() => {});
        if (error?.code === 11000) throw new DomainServiceError('This domain is already connected to another school.', 409);
        throw error;
    }
    await audit({ tenantId, schoolName: tenant.name || tenant.schoolName, user: ctx.user, action: 'domain_added', domain, ip: ctx.ip });
    notify(tenant, 'domain_added', domain);
    return getDomainStatus(tenantId);
};

export const removeDomain = async (tenantId: string, ctx: { user?: string; ip?: string }) => {
    const tenant = await getTenant(tenantId);
    const domain = tenant.customDomain;
    if (tenant.cloudflareHostnameId && isCloudflareApiConfigured()) {
        await deleteCustomHostname(tenant.cloudflareHostnameId);
    } else if (tenant.cloudflareHostnameId) {
        throw new DomainServiceError('Cloudflare is not configured right now. Restore its production settings before removing this domain.', 503);
    }
    await getMetaDb().collection('Tenant').updateOne(
        { _id: tenant._id },
        { $set: { customDomain: null, cloudflareHostnameId: null, verificationStatus: 'none', sslStatus: 'none', dnsRecords: [], verificationErrors: [], domainConnectedAt: null, updatedAt: new Date() } },
    );
    if (domain) {
        await audit({ tenantId, schoolName: tenant.name || tenant.schoolName, user: ctx.user, action: 'domain_removed', domain, ip: ctx.ip });
        notify(tenant, 'domain_removed', domain);
    }
    return getDomainStatus(tenantId);
};

export const recheckDomain = async (tenantId: string, ctx: { user?: string; ip?: string }) => {
    const tenant = await getTenant(tenantId);
    if (!tenant.customDomain) throw new DomainServiceError('No custom domain to re-check.');

    await audit({ tenantId, schoolName: tenant.name || tenant.schoolName, user: ctx.user, action: 'recheck', domain: tenant.customDomain, ip: ctx.ip });

    if (!isCloudflareApiConfigured()) throw new DomainServiceError('Cloudflare API credentials are not configured on this server. Domain status cannot be refreshed.', 503);
    if (!tenant.cloudflareHostnameId) throw new DomainServiceError('This domain has no Cloudflare hostname record. Remove it and connect it again.', 409);
    if (tenant.cloudflareHostnameId) {
        // A GET alone does not make Cloudflare retry certificate validation.
        // Its documented DCV retry is a configuration-neutral PATCH that echoes
        // the existing method, type and settings.
        const ch = await requestCustomHostnameValidation(tenant.cloudflareHostnameId);
        const verificationStatus = mapVerification(ch.status);
        const sslStatus = mapSsl(ch.ssl?.status);
        const dnsRecords = dnsRecordsFromHostname(tenant.customDomain, ch, tenant.dnsRecords || []);

        // Notify on positive transitions / failures.
        if (verificationStatus === 'active' && tenant.verificationStatus !== 'active') { notify(tenant, 'domain_verified', tenant.customDomain); audit({ tenantId, user: ctx.user, action: 'domain_verified', domain: tenant.customDomain, ip: ctx.ip }); }
        if (sslStatus === 'active' && tenant.sslStatus !== 'active') { notify(tenant, 'ssl_activated', tenant.customDomain); audit({ tenantId, user: ctx.user, action: 'ssl_activated', domain: tenant.customDomain, ip: ctx.ip }); }
        if (verificationStatus === 'failed' && tenant.verificationStatus !== 'failed') { notify(tenant, 'verification_failed', tenant.customDomain); audit({ tenantId, user: ctx.user, action: 'verification_failed', domain: tenant.customDomain, ip: ctx.ip }); }

        const connected = verificationStatus === 'active' && sslStatus === 'active';
        await getMetaDb().collection('Tenant').updateOne(
            { _id: tenant._id },
            { $set: {
                verificationStatus, sslStatus, dnsRecords,
                verificationErrors: hostnameErrors(ch),
                domainConnectedAt: connected ? (tenant.domainConnectedAt || new Date()) : null,
                domainStatusCheckedAt: new Date(),
                updatedAt: new Date(),
            } },
        );
    }
    return getDomainStatus(tenantId);
};

export const dnsInstructions = async (tenantId: string) => {
    const status = await getDomainStatus(tenantId);
    const records = status.dnsRecords.length ? status.dnsRecords : (status.customDomain ? baseDnsRecords(status.customDomain) : []);
    return {
        domain: status.customDomain,
        cnameTarget: status.cnameTarget,
        cloudflareConfigured: status.cloudflareConfigured,
        records,
        steps: [
            'Log in to your domain registrar or DNS provider.',
            `Add the records below for ${status.customDomain || 'your domain'}.`,
            'For a subdomain, set the CNAME to DNS-only and remove conflicting A/AAAA records. For an apex/root domain, your DNS provider must support CNAME flattening or ALIAS records.',
            'Save the changes — DNS propagation and certificate issuance can take several minutes.',
            'If Cloudflare returns TXT validation records, add those too before re-checking.',
            'Return here and click "Re-check" to verify and activate SSL.',
        ],
    };
};

export const getDomainHistory = async (tenantId: string) => {
    return getMetaDb().collection('domain_audit_logs').find({ tenantId }).sort({ createdAt: -1 }).limit(50).toArray();
};
