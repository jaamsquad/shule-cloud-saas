import { CfCustomHostname } from '../types/tenant';

// ─── Cloudflare for SaaS — Custom Hostnames API client ─────────────────────────
// Credentials & zone come from environment variables (never hard-coded):
//   CLOUDFLARE_API_TOKEN   — API token with "SSL and Certificates: Edit" on the zone
//   CLOUDFLARE_ZONE_ID     — the SaaS zone id (e.g. myschoolmis.com)
//   CLOUDFLARE_SAAS_TARGET — CNAME target schools point their domain at
//                            (e.g. customers.myschoolmis.com or the zone apex)

const API_BASE = 'https://api.cloudflare.com/client/v4';

// Accepts either the CLOUDFLARE_* names or the shorter CF_* names (whichever is set).
export const cfConfig = () => ({
    token: process.env.CLOUDFLARE_API_TOKEN || process.env.CF_API_TOKEN || '',
    zoneId: process.env.CLOUDFLARE_ZONE_ID || process.env.CF_ZONE_ID || '',
    hasExplicitTarget: !!(
        process.env.CLOUDFLARE_SAAS_TARGET ||
        process.env.CLOUDFLARE_FALLBACK_ORIGIN ||
        process.env.CF_SAAS_TARGET
    ),
    target:
        process.env.CLOUDFLARE_SAAS_TARGET ||
        process.env.CLOUDFLARE_FALLBACK_ORIGIN ||
        process.env.CF_SAAS_TARGET ||
        `cname.${String(process.env.SAAS_ROOT_DOMAIN || 'shulecloud.com').trim().toLowerCase()}`,
});

export const isCloudflareApiConfigured = (): boolean => {
    const c = cfConfig();
    return !!(c.token && c.zoneId);
};

export const isCloudflareConfigured = (): boolean => {
    const c = cfConfig();
    // Production must use the actual Cloudflare for SaaS target configured on
    // the zone. The guessed cname.<root> value is only a development fallback.
    return !!(isCloudflareApiConfigured() && c.target && (process.env.NODE_ENV !== 'production' || c.hasExplicitTarget));
};

class CloudflareError extends Error {
    constructor(message: string, public status?: number, public retryable = false) {
        super(message);
        this.name = 'CloudflareError';
    }
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// fetch with retry + exponential backoff for transient (5xx / network / 429) failures.
async function cfFetch(path: string, init: RequestInit, attempt = 1): Promise<any> {
    const { token, zoneId } = cfConfig();
    if (!token || !zoneId) throw new CloudflareError('Cloudflare is not configured. Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ZONE_ID.');

    const MAX_ATTEMPTS = 3;
    try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 12_000);
        let resp: Response;
        try {
            resp = await fetch(`${API_BASE}/zones/${encodeURIComponent(zoneId)}${path}`, {
            ...init,
                signal: controller.signal,
                headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
            });
        } finally {
            clearTimeout(timeout);
        }
        const data: any = await resp.json().catch(() => ({}));
        if (!resp.ok || data?.success === false) {
            const raw = data?.errors?.[0]?.message || `Cloudflare API error (HTTP ${resp.status})`;
            const code = data?.errors?.[0]?.code;
            // Translate Cloudflare's terse auth/permission errors into actionable text.
            let msg = raw;
            if (resp.status === 401 || resp.status === 403 || /authentication error/i.test(raw) || code === 9109 || code === 10000) {
                msg = `Cloudflare rejected the API token. Ensure it has "SSL and Certificates: Edit" and "Zone: Read" on the ${String(process.env.SAAS_ROOT_DOMAIN || 'shulecloud.com').toLowerCase()} zone, and that the Zone ID is correct.`;
            } else if (/cloudflare for saas|custom hostname|not entitled|not enabled/i.test(raw)) {
                msg = 'Cloudflare for SaaS is not enabled on this zone. Enable it under SSL/TLS → Custom Hostnames and set a Fallback Origin.';
            }
            const retryable = resp.status >= 500 || resp.status === 429;
            const method = String(init.method || 'GET').toUpperCase();
            if (retryable && ['GET', 'DELETE'].includes(method) && attempt < MAX_ATTEMPTS) {
                await sleep(300 * 2 ** (attempt - 1));
                return cfFetch(path, init, attempt + 1);
            }
            throw new CloudflareError(msg, resp.status, retryable);
        }
        return data.result;
    } catch (e: any) {
        if (e instanceof CloudflareError) throw e;
        // Network-level error → retry
        const method = String(init.method || 'GET').toUpperCase();
        if (['GET', 'DELETE'].includes(method) && attempt < MAX_ATTEMPTS) {
            await sleep(300 * 2 ** (attempt - 1));
            return cfFetch(path, init, attempt + 1);
        }
        throw new CloudflareError(e.message || 'Cloudflare request failed', undefined, true);
    }
}

export async function createCustomHostname(hostname: string): Promise<CfCustomHostname> {
    return cfFetch('/custom_hostnames', {
        method: 'POST',
        body: JSON.stringify({
            hostname,
            ssl: { method: 'txt', type: 'dv', settings: { min_tls_version: '1.2' } },
        }),
    });
}

export async function findCustomHostname(hostname: string): Promise<CfCustomHostname | null> {
    const result = await cfFetch(`/custom_hostnames?hostname.exact=${encodeURIComponent(hostname)}`, { method: 'GET' });
    if (!Array.isArray(result)) return null;
    return result.find((item: CfCustomHostname) => String(item.hostname || '').toLowerCase() === hostname.toLowerCase()) || null;
}

export async function getCustomHostname(id: string): Promise<CfCustomHostname> {
    return cfFetch(`/custom_hostnames/${encodeURIComponent(id)}`, { method: 'GET' });
}

/** Trigger Cloudflare's domain-control-validation recheck without changing SSL settings. */
export async function requestCustomHostnameValidation(id: string): Promise<CfCustomHostname> {
    const current = await getCustomHostname(id);
    const currentSsl = current.ssl || ({} as CfCustomHostname['ssl']);
    if (!currentSsl.method || !currentSsl.type) {
        throw new CloudflareError('Cloudflare did not return the current SSL validation settings. Try again shortly.');
    }

    const ssl: Record<string, unknown> = { method: currentSsl.method, type: currentSsl.type };
    if (currentSsl.settings && typeof currentSsl.settings === 'object') ssl.settings = currentSsl.settings;
    await cfFetch(`/custom_hostnames/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ ssl }),
    });

    // Cloudflare validation runs asynchronously; return its latest status and records.
    return getCustomHostname(id);
}

export async function deleteCustomHostname(id: string): Promise<void> {
    try {
        await cfFetch(`/custom_hostnames/${encodeURIComponent(id)}`, { method: 'DELETE' });
    } catch (error: any) {
        // Make removal safe to retry if Cloudflare already deleted the record.
        if (error?.status !== 404) throw error;
    }
}
