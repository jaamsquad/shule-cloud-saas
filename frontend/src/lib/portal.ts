import axios from "axios";
import { API_ORIGIN } from "./config";

// ─── Portal / subdomain resolution ────────────────────────────────────────────
// Maps the browser hostname to a portal type and the tenant (school) subdomain.
//
//   students.egerton.localhost   → { portal: 'student', tenantSubdomain: 'egerton' }
//   staff.egerton.localhost      → { portal: 'staff',   tenantSubdomain: 'egerton' }
//   parent.egerton.localhost     → { portal: 'parent',  tenantSubdomain: 'egerton' }
//   egerton.localhost            → { portal: 'tenant',  tenantSubdomain: 'egerton' }
//   owner.localhost              → { portal: 'owner',   tenantSubdomain: null }
//   localhost                    → { portal: 'public',  tenantSubdomain: null }
//
// Production hosts work the same way:
//   students.egerton.shulecloud.co.ke → { portal: 'student', tenantSubdomain: 'egerton' }

export type PortalType = "student" | "staff" | "parent" | "owner" | "tenant" | "public";

const PORTAL_PREFIXES: Record<string, PortalType> = {
    students: "student",
    student: "student",
    staff: "staff",
    teacher: "staff",
    teachers: "staff",
    parent: "parent",
    parents: "parent",
};

const RESERVED = new Set(["www", "app", "api", "admin", "support", "mail"]);
const SAAS_ROOT_DOMAIN = String(import.meta.env.VITE_SAAS_ROOT_DOMAIN || "shulecloud.com").trim().toLowerCase();

const isIpAddress = (host: string) => /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
const isBareLocalHost = (host: string) => host === "localhost" || isIpAddress(host);
const isLocalTenantHost = (host: string) => host.endsWith(".localhost");
const isPlatformHost = (host: string) => host === SAAS_ROOT_DOMAIN || host.endsWith(`.${SAAS_ROOT_DOMAIN}`) || isLocalTenantHost(host);

/** Return the browser host only when it is a tenant-owned custom domain. */
export function currentCustomDomain(): string | null {
    const host = window.location.hostname.toLowerCase().replace(/\.$/, "");
    return !isBareLocalHost(host) && !isPlatformHost(host) ? host : null;
}

export interface PortalContext {
    portal: PortalType;
    tenantSubdomain: string | null;
}

export function resolvePortal(hostname?: string): PortalContext {
    const host = (hostname ?? window.location.hostname).split(":")[0].toLowerCase();

    // bare localhost / loopback IP → public marketing site
    if (isBareLocalHost(host)) {
        return { portal: "public", tenantSubdomain: null };
    }

    const parts = host.split(".");
    const first = parts[0];
    const onPlatformDomain = isPlatformHost(host);

    if (onPlatformDomain && first === "owner") return { portal: "owner", tenantSubdomain: null };

    // students.<tenant>.<...> / staff.<tenant>.<...> / parent.<tenant>.<...>
    if (onPlatformDomain && PORTAL_PREFIXES[first]) {
        const rest = parts.slice(1).filter(p => p !== "localhost");
        return { portal: PORTAL_PREFIXES[first], tenantSubdomain: rest[0] || null };
    }

    // Platform school subdomains are known from the platform root. A customer's
    // custom domain cannot reveal its tenant slug, so the API resolves it from
    // the verified x-tenant-domain header instead.
    if (onPlatformDomain && !RESERVED.has(first) && host !== SAAS_ROOT_DOMAIN) {
        return { portal: "tenant", tenantSubdomain: first };
    }

    if (!onPlatformDomain && host.includes(".")) return { portal: "tenant", tenantSubdomain: null };

    return { portal: "public", tenantSubdomain: null };
}

/** The tenant subdomain that API calls should be scoped to, or null. */
export function currentTenantSubdomain(): string | null {
    return resolvePortal().tenantSubdomain;
}

/** Human-friendly school name derived from the subdomain (e.g. "egerton" → "Egerton"). */
export function tenantDisplayName(): string {
    const s = currentTenantSubdomain();
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : "";
}

/**
 * Build an axios instance for a portal (student / staff / parent) that
 * automatically attaches the portal's bearer token and the tenant subdomain
 * header so the backend resolves the correct school database.
 */
export function makePortalApi(tokenKey: string, basePath: string = "/auth") {
    const normalizedBasePath = basePath && basePath !== "/" ? (basePath.startsWith("/") ? basePath : `/${basePath}`) : "";
    const inst = axios.create({ baseURL: `${API_ORIGIN}/api/v1${normalizedBasePath}` });
    inst.interceptors.request.use(cfg => {
        const token = localStorage.getItem(tokenKey);
        if (token) cfg.headers.Authorization = `Bearer ${token}`;
        const sub = currentTenantSubdomain();
        if (sub) cfg.headers["x-tenant-subdomain"] = sub;
        const customDomain = currentCustomDomain();
        if (customDomain) cfg.headers["x-tenant-domain"] = customDomain;
        return cfg;
    });
    // An expired or rejected portal session goes to the school's one login page.
    inst.interceptors.response.use(r => r, err => {
        if (err?.response?.status === 401) {
            localStorage.removeItem(tokenKey);
            localStorage.removeItem("active_portal");
            if (window.location.pathname !== "/login") window.location.href = "/login?session=expired";
        }
        return Promise.reject(err);
    });
    return inst;
}
