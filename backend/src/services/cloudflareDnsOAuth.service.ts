const API_BASE = 'https://api.cloudflare.com/client/v4';
const OAUTH_BASE = 'https://dash.cloudflare.com/oauth2';

export const cloudflareDnsOAuthConfig = () => ({
    clientId: String(process.env.CLOUDFLARE_OAUTH_CLIENT_ID || '').trim(),
    clientSecret: String(process.env.CLOUDFLARE_OAUTH_CLIENT_SECRET || '').trim(),
    redirectUri: String(process.env.CLOUDFLARE_OAUTH_REDIRECT_URI || '').trim(),
    scopes: String(process.env.CLOUDFLARE_OAUTH_SCOPES || '').trim().split(/[\s,]+/).filter(Boolean),
    tokenAuthMethod: String(process.env.CLOUDFLARE_OAUTH_TOKEN_AUTH_METHOD || 'client_secret_post').trim(),
});

export const isCloudflareDnsOAuthConfigured = () => {
    const config = cloudflareDnsOAuthConfig();
    return Boolean(config.clientId && config.clientSecret && config.redirectUri && config.scopes.length);
};

export const cloudflareAuthorizationUrl = (state: string) => {
    const config = cloudflareDnsOAuthConfig();
    if (!isCloudflareDnsOAuthConfigured()) throw new Error('Cloudflare DNS authorization is not configured on this server.');
    const url = new URL(`${OAUTH_BASE}/auth`);
    url.searchParams.set('client_id', config.clientId);
    url.searchParams.set('redirect_uri', config.redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', config.scopes.join(' '));
    url.searchParams.set('state', state);
    return url.toString();
};

export async function exchangeCloudflareAuthorizationCode(code: string): Promise<string> {
    const config = cloudflareDnsOAuthConfig();
    if (!isCloudflareDnsOAuthConfigured()) throw new Error('Cloudflare DNS authorization is not configured on this server.');
    const form = new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: config.redirectUri,
    });
    const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' };
    if (config.tokenAuthMethod === 'client_secret_basic') {
        headers.Authorization = `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64')}`;
    } else {
        form.set('client_id', config.clientId);
        form.set('client_secret', config.clientSecret);
    }
    const response = await fetch(`${OAUTH_BASE}/token`, { method: 'POST', headers, body: form, signal: AbortSignal.timeout(15_000) });
    const body: any = await response.json().catch(() => ({}));
    if (!response.ok || !body?.access_token) {
        throw new Error(String(body?.error_description || body?.error || 'Cloudflare did not approve DNS access.'));
    }
    return String(body.access_token);
}

async function cloudflareApi(token: string, path: string, init: RequestInit = {}): Promise<any> {
    const response = await fetch(`${API_BASE}${path}`, {
        ...init,
        headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            ...(init.headers || {}),
        },
        signal: AbortSignal.timeout(15_000),
    });
    const body: any = await response.json().catch(() => ({}));
    if (!response.ok || body?.success === false) {
        const details = Array.isArray(body?.errors) ? body.errors.map((error: any) => error?.message).filter(Boolean).join('; ') : '';
        throw new Error(details || `Cloudflare DNS request failed (HTTP ${response.status}).`);
    }
    return body.result;
}

async function findZone(token: string, hostname: string): Promise<{ id: string; name: string }> {
    const labels = hostname.toLowerCase().replace(/\.$/, '').split('.');
    for (let start = 0; start < labels.length - 1; start++) {
        const candidate = labels.slice(start).join('.');
        const zones = await cloudflareApi(token, `/zones?name=${encodeURIComponent(candidate)}&status=active&per_page=50`);
        const zone = Array.isArray(zones) ? zones.find((item: any) => String(item?.name || '').toLowerCase() === candidate) : null;
        if (zone?.id) return { id: String(zone.id), name: String(zone.name) };
    }
    throw new Error(`No active Cloudflare zone was found for ${hostname}. Check that this Cloudflare account manages its DNS.`);
}

async function recordsAt(token: string, zoneId: string, name: string): Promise<any[]> {
    const result = await cloudflareApi(token, `/zones/${encodeURIComponent(zoneId)}/dns_records?name=${encodeURIComponent(name)}&per_page=100`);
    const cleanName = name.toLowerCase().replace(/\.$/, '');
    return Array.isArray(result) ? result.filter((record: any) => String(record?.name || '').toLowerCase().replace(/\.$/, '') === cleanName) : [];
}

async function writeRecord(token: string, zoneId: string, record: { type: 'CNAME' | 'TXT'; name: string; content: string }): Promise<void> {
    const existing = await recordsAt(token, zoneId, record.name);
    if (record.type === 'CNAME') {
        const nameservers = existing.filter((item) => String(item.type).toUpperCase() === 'NS');
        if (nameservers.length) throw new Error(`Cloudflare has NS records at ${record.name}; remove those before connecting this host.`);
        for (const conflict of existing.filter((item) => ['A', 'AAAA'].includes(String(item.type).toUpperCase()))) {
            await cloudflareApi(token, `/zones/${encodeURIComponent(zoneId)}/dns_records/${encodeURIComponent(String(conflict.id))}`, { method: 'DELETE' });
        }
        const cname = existing.find((item) => String(item.type).toUpperCase() === 'CNAME');
        const payload = { type: 'CNAME', name: record.name, content: record.content, ttl: 1, proxied: false, comment: 'ShuleCloud custom domain connection' };
        if (cname) {
            if (String(cname.content).replace(/\.$/, '').toLowerCase() === record.content.replace(/\.$/, '').toLowerCase() && cname.proxied === false) return;
            await cloudflareApi(token, `/zones/${encodeURIComponent(zoneId)}/dns_records/${encodeURIComponent(String(cname.id))}`, { method: 'PATCH', body: JSON.stringify(payload) });
        } else {
            await cloudflareApi(token, `/zones/${encodeURIComponent(zoneId)}/dns_records`, { method: 'POST', body: JSON.stringify(payload) });
        }
        return;
    }

    const alreadyThere = existing.some((item) => String(item.type).toUpperCase() === 'TXT' && String(item.content || '').replace(/^"|"$/g, '') === record.content);
    if (!alreadyThere) {
        await cloudflareApi(token, `/zones/${encodeURIComponent(zoneId)}/dns_records`, {
            method: 'POST',
            body: JSON.stringify({ type: 'TXT', name: record.name, content: record.content, ttl: 1, comment: 'ShuleCloud domain verification' }),
        });
    }
}

/** Create/update the DNS records needed for the tenant custom hostname. */
export async function configureCloudflareDns(token: string, domain: string, target: string, dnsRecords: Array<{ type: string; host: string; target: string; purpose?: string }>) {
    const cnameTarget = String(target || '').trim().replace(/\.$/, '');
    if (!cnameTarget) throw new Error('The ShuleCloud CNAME target is missing. Ask the platform operator to finish Cloudflare setup.');
    const zone = await findZone(token, domain);
    await writeRecord(token, zone.id, { type: 'CNAME', name: domain, content: cnameTarget });
    const txtRecords = dnsRecords.filter((record) => String(record.type).toUpperCase() === 'TXT' && record.host && record.target);
    for (const record of txtRecords) {
        await writeRecord(token, zone.id, {
            type: 'TXT',
            name: String(record.host).toLowerCase().replace(/\.$/, ''),
            content: String(record.target).trim(),
        });
    }
    return zone.name;
}
