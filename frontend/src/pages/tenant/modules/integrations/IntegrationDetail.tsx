import { useState, useEffect } from "react";
import {
    ArrowLeft, Check, Loader2, ExternalLink, RefreshCw, CheckCircle2,
    XCircle, AlertCircle, Eye, EyeOff, Copy, ChevronRight, Settings,
    Zap, BookOpen, Info, TestTube, MessageCircle
} from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams, Navigate } from "react-router-dom";
import api from "@/lib/api";
import { API_ORIGIN } from "@/lib/config";
import { currentTenantSubdomain } from "@/lib/portal";
import { toast } from "sonner";
import { INTEGRATIONS_CONFIG, BrandLogo } from "./IntegrationsPage";
import { SMS_API_KEYS, SMS_PROVIDERS_KEY, SmsChoice, SmsChoiceDialog, SmsPriorityCard, useSmsProviders } from "./SmsProviderChoice";

export default function IntegrationDetail() {
    const { key } = useParams<{ key: string }>();
    const navigate = useNavigate();
    const qc = useQueryClient();

    const intg = INTEGRATIONS_CONFIG.find(i => i.key === key);

    const [config, setConfig]         = useState<Record<string, string>>({});
    const [enabled, setEnabled]       = useState(false);
    const [dirty, setDirty]           = useState(false);
    const [saving, setSaving]         = useState(false);
    const [testing, setTesting]       = useState(false);
    const [settingsId, setSettingsId] = useState<string | null>(null);
    const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);
    const [showMasked, setShowMasked] = useState<Record<string, boolean>>({});
    const [testPhone, setTestPhone]   = useState("");
    const [testEmail, setTestEmail]   = useState("");
    const [activeTab, setActiveTab]   = useState<"config" | "guide" | "webhook">("config");
    const [loaded, setLoaded]         = useState(false);

    useEffect(() => {
        setActiveTab("config");
    }, [key]);

    // SMS gateways share one priority order. Switching one ON while another is on asks what to do.
    const isSmsApi = SMS_API_KEYS.includes(key || "");
    const { data: smsState } = useSmsProviders(isSmsApi);
    const [choiceOpen, setChoiceOpen] = useState(false);
    const [smsChoice, setSmsChoice] = useState<SmsChoice | null>(null);   // applied when Save is pressed
    const otherSmsOn = (smsState?.providers || []).filter(p => p.key !== key && p.ready);

    // ── Load saved settings ────────────────────────────────────────────────
    const { data: allSettings = [] } = useQuery({
        queryKey: ["integration_settings"],
        queryFn: async () => { const r = await api.get("/integration_settings"); return Array.isArray(r.data) ? r.data : []; },
    });

    useEffect(() => {
        if (!allSettings.length || loaded) return;
        const saved = allSettings.find((s: any) => s.integration === key);
        if (saved) {
            setLoaded(true);
            setSettingsId(saved._id);
            setEnabled(saved.enabled || false);
            const { _id, integration, enabled: _e, updatedAt, createdAt, ...rest } = saved;
            setConfig(rest);
        }
    }, [allSettings, key, loaded]);

    // M-PESA has its own multi-account page now — redirect any stale link here.
    if (key === "daraja") return <Navigate to="/integrations/mpesa-accounts" replace />;

    if (!intg) return (
        <div className="flex-1 flex items-center justify-center">
            <div className="text-center">
                <p className="text-xl font-black text-gray-800">Integration not found</p>
                <button onClick={() => navigate("/integrations")} className="mt-4 text-[#5C67F2] font-bold text-sm hover:underline">← Back to Integrations</button>
            </div>
        </div>
    );

    const updateField = (field: string, value: string) => {
        setConfig(p => ({ ...p, [field]: value }));
        setDirty(true);
        setTestResult(null);
    };

    const handleSave = async () => {
        setSaving(true);
        try {
            const payload = { integration: intg.key, enabled, ...config, updatedAt: new Date().toISOString() };
            if (settingsId) {
                await api.patch(`/integration_settings/${settingsId}`, payload);
            } else {
                const r = await api.post("/integration_settings", payload);
                setSettingsId(r.data?.id || r.data?._id);
            }
            // The admin's answer to "other SMS providers are on": turn them off / set the order.
            if (smsChoice) {
                await api.put("/communications/sms/providers", smsChoice);
                setSmsChoice(null);
                qc.invalidateQueries({ queryKey: SMS_PROVIDERS_KEY });
            }
            toast.success(`${intg.name} settings saved successfully`);
            qc.invalidateQueries({ queryKey: ["integration_settings"] });
            setDirty(false);
        } catch (e: any) {
            toast.error(e.response?.data?.message || "Failed to save");
        } finally {
            setSaving(false);
        }
    };

    const handleTest = async () => {
        const endpoint = (intg as any).testEndpoint;
        if (!endpoint) { toast.error("No test endpoint for this integration"); return; }
        setTesting(true);
        setTestResult(null);
        try {
            const payload: any = { ...config, integration: intg.key };
            if (["africas_talking","twilio","infobip"].includes(intg.key) && testPhone) payload.testPhone = testPhone;
            if (["sendgrid","mailgun","smtp"].includes(intg.key) && testEmail) payload.testEmail = testEmail;
            const r = await api.post(endpoint, payload);
            setTestResult({ success: true, message: r.data?.message || "Connection successful!" });
            toast.success("Connection test passed!");
        } catch (e: any) {
            const msg = e.response?.data?.message || "Connection test failed";
            setTestResult({ success: false, message: msg });
            toast.error(msg);
        } finally {
            setTesting(false);
        }
    };

    const copyToClipboard = (text: string) => {
        navigator.clipboard.writeText(text).then(() => toast.success("Copied!")).catch(() => toast.error("Clipboard access is unavailable"));
    };

    const webhookBase = `${API_ORIGIN}/api/v1`;   // callbacks go to the API domain, not the frontend
    const hasOwnMetaCredentials = !!(config.phoneNumberId && config.accessToken);
    const schoolScopedWebhook = intg.key === "whatsapp"
        && config.accountMode !== "platform"
        && hasOwnMetaCredentials;
    const schoolSlug = schoolScopedWebhook ? (() => {
        if (typeof window === "undefined") return null;
        const activeBranch = localStorage.getItem("active_branch_subdomain");
        if (activeBranch) return activeBranch;
        try {
            const storedTenant = JSON.parse(localStorage.getItem("tenant") || "{}").subdomain;
            if (storedTenant) return storedTenant;
        } catch { /* use the tenant host below */ }
        try {
            const part = localStorage.getItem("auth_token")?.split(".")[1];
            if (part) {
                const base64 = part.replace(/-/g, "+").replace(/_/g, "/");
                const payload = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")));
                if (payload.tenantSubdomain) return payload.tenantSubdomain;
            }
        } catch { /* use the tenant host below */ }
        return currentTenantSubdomain();
    })() : null;
    const webhookUrl  = (intg as any).webhook
        ? `${webhookBase}/${(intg as any).webhook}${schoolSlug ? `?school=${encodeURIComponent(schoolSlug)}` : ""}`
        : null;
    const whatsappEnvTemplate = [
        "# Shared callback fallback only; each school's own callback uses its saved settings",
        "WHATSAPP_VERIFY_TOKEN=paste_shared_verify_token",
        "WHATSAPP_APP_SECRET=paste_shared_meta_app_secret",
        "# Optional shared admin Meta Cloud sender (set both together)",
        "WHATSAPP_TOKEN=paste_shared_admin_access_token",
        "WHATSAPP_PHONE_ID=paste_shared_admin_phone_number_id",
    ].join("\n");
    const hasTest     = !!(intg as any).testEndpoint;
    const needsPhone  = ["africas_talking","twilio","infobip"].includes(intg.key);
    const needsEmail  = ["sendgrid","mailgun","smtp"].includes(intg.key);

    return (
        <div className="flex-1 bg-[#F8FAFC] min-h-screen flex flex-col pb-16 font-sans">

            {/* ── Header ─────────────────────────────────────────────── */}
            <div className="bg-white border-b border-gray-100 px-4 sm:px-6 py-4 flex items-center justify-between shadow-sm sticky top-0 z-10">
                <div className="flex items-center gap-2 min-w-0">
                    <button onClick={() => navigate("/integrations")} className="text-gray-400 hover:text-[#5C67F2] transition-colors flex-shrink-0">
                        <ArrowLeft className="w-5 h-5" />
                    </button>
                    <span className="text-gray-300">|</span>
                    <span className="text-gray-500 text-sm cursor-pointer hover:text-[#5C67F2] hidden sm:block" onClick={() => navigate("/integrations")}>Integrations</span>
                    <ChevronRight className="w-3.5 h-3.5 text-gray-300 hidden sm:block" />
                    <span className="font-black text-[#5C67F2] text-sm truncate">{intg.name}</span>
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                    {enabled && <span className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-black uppercase rounded-full"><CheckCircle2 className="w-3 h-3" /> Active</span>}
                    <button onClick={handleSave} disabled={saving || !dirty}
                        className={`flex items-center gap-2 px-5 py-2 rounded-xl text-sm font-bold transition-all ${dirty ? "bg-[#5C67F2] hover:bg-[#4a54c4] text-white shadow-sm" : "bg-gray-100 text-gray-400 cursor-not-allowed"}`}>
                        {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                        {dirty ? "Save" : "Saved"}
                    </button>
                </div>
            </div>

            {needsEmail && <EmailRouteNotice />}

            {/* ── Integration hero ───────────────────────────────────── */}
            <div className="px-4 sm:px-8 py-6" style={{ background: `linear-gradient(135deg, ${intg.color}08 0%, transparent 70%)` }}>
                <div className="max-w-4xl mx-auto flex items-start gap-4">
                    <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl flex items-center justify-center flex-shrink-0 border-2 bg-white"
                        style={{ borderColor: `${intg.color}30` }}>
                        <BrandLogo intgKey={intg.key} emoji={intg.logo} color={intg.color} />
                    </div>
                    <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-3 flex-wrap">
                            <h1 className="text-xl sm:text-2xl font-black text-gray-900">{intg.name}</h1>
                            <span className="text-[10px] font-black uppercase px-2.5 py-1 rounded-full"
                                style={{ backgroundColor: `${intg.color}20`, color: intg.color }}>
                                {intg.category}
                            </span>
                        </div>
                        <p className="text-sm text-gray-500 font-medium mt-1">{intg.description}</p>
                        <div className="flex items-center gap-4 mt-3">
                            {(intg as any).docsUrl && (intg as any).docsUrl !== "#" && (
                                <a href={(intg as any).docsUrl} target="_blank" rel="noopener noreferrer"
                                    className="flex items-center gap-1.5 text-xs font-bold text-gray-500 hover:text-[#5C67F2] transition-colors">
                                    <ExternalLink className="w-3.5 h-3.5" /> Documentation
                                </a>
                            )}
                            {/* Enable/disable toggle */}
                            <label className="flex items-center gap-2 cursor-pointer">
                                <div className={`relative w-10 h-6 rounded-full transition-colors ${enabled ? "bg-[#5C67F2]" : "bg-gray-200"}`}
                                    onClick={() => {
                                        if (!enabled && isSmsApi && otherSmsOn.length) { setChoiceOpen(true); return; }   // ask before switching on
                                        setEnabled(v => !v); setDirty(true);
                                    }}>
                                    <div className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${enabled ? "right-0.5" : "left-0.5"}`} />
                                </div>
                                <span className="text-sm font-bold text-gray-600">{enabled ? "Enabled" : "Disabled"}</span>
                            </label>
                        </div>
                    </div>
                </div>
            </div>

            {/* ── Tabs ────────────────────────────────────────────────── */}
            <div className="bg-white border-b border-gray-100 px-4 sm:px-8">
                <div className="max-w-4xl mx-auto flex gap-1">
                    {[
                        { id: "config",  label: "Configuration", icon: Settings },
                        { id: "guide",   label: "Setup Guide",   icon: BookOpen },
                        ...(webhookUrl ? [{ id: "webhook", label: "Webhook",  icon: Zap }] : []),
                    ].map(t => (
                        <button key={t.id} onClick={() => setActiveTab(t.id as any)}
                            className={`flex items-center gap-1.5 px-4 py-3 text-xs font-black uppercase tracking-wide border-b-2 transition-all -mb-px ${activeTab === t.id ? "border-[#5C67F2] text-[#5C67F2]" : "border-transparent text-gray-400 hover:text-gray-600"}`}>
                            <t.icon className="w-3.5 h-3.5" /> {t.label}
                        </button>
                    ))}
                </div>
            </div>

            <div className="max-w-4xl mx-auto w-full px-4 sm:px-8 pt-6 space-y-5">

                {/* ── CONFIG TAB ──────────────────────────────────────── */}
                {activeTab === "config" && (
                    <div className="space-y-5">
                        {intg.key === "whatsapp" && (
                            <div className="rounded-2xl border border-emerald-200 bg-white p-5 shadow-sm sm:p-6">
                                <div className="flex flex-wrap items-start justify-between gap-4">
                                    <div className="max-w-2xl">
                                        <h2 className="flex items-center gap-2 text-sm font-black text-gray-800"><MessageCircle className="h-4 w-4 text-emerald-600" /> WhatsApp automatic assistant</h2>
                                        <p className="mt-2 text-xs leading-5 text-gray-600">Offer fee balance and statement replies, collect admission requests for staff review, and route result requests to the school inbox. Fee information is sent only when the WhatsApp number matches a saved student or guardian contact.</p>
                                        <p className="mt-2 text-[11px] font-semibold text-emerald-800">Admission requests create a pending student and application with no class or portal access. Admissions staff review and enrol the student before activation.</p>
                                    </div>
                                    <button type="button" role="switch" aria-checked={config.automationEnabled === true || config.automationEnabled === "true"} onClick={() => updateField("automationEnabled", config.automationEnabled === true || config.automationEnabled === "true" ? "false" : "true")} className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${config.automationEnabled === true || config.automationEnabled === "true" ? "bg-emerald-600" : "bg-slate-300"}`} aria-label="Toggle WhatsApp automatic assistant">
                                        <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${config.automationEnabled === true || config.automationEnabled === "true" ? "left-6" : "left-1"}`} />
                                    </button>
                                </div>
                                <p className="mt-3 text-[10px] font-black uppercase tracking-wide text-slate-500">{config.automationEnabled === true || config.automationEnabled === "true" ? "Assistant on · Save to apply" : "Assistant off · Save to apply"}</p>
                                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
                                    <div className="max-w-2xl">
                                        <p className="text-xs font-black text-gray-800">Allow M-PESA fee prompts in WhatsApp</p>
                                        <p className="mt-1 text-[11px] leading-5 text-gray-500">Parents can request an STK prompt after their WhatsApp number is verified against the student. This also requires an enabled, configured school M-PESA account.</p>
                                    </div>
                                    <button type="button" role="switch" aria-checked={String(config.mpesaPaymentsEnabled).toLowerCase() === "true"} onClick={() => updateField("mpesaPaymentsEnabled", String(config.mpesaPaymentsEnabled).toLowerCase() === "true" ? "false" : "true")} className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${String(config.mpesaPaymentsEnabled).toLowerCase() === "true" ? "bg-emerald-600" : "bg-slate-300"}`} aria-label="Toggle M-PESA fee payments in WhatsApp">
                                        <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${String(config.mpesaPaymentsEnabled).toLowerCase() === "true" ? "left-6" : "left-1"}`} />
                                    </button>
                                </div>
                                <p className="mt-2 text-[10px] font-black uppercase tracking-wide text-slate-500">{String(config.mpesaPaymentsEnabled).toLowerCase() === "true" ? "WhatsApp M-PESA payments on · Save to apply" : "WhatsApp M-PESA payments off · Save to apply"}</p>
                            </div>
                        )}
                        {/* Fields */}
                        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 sm:p-6">
                            <h2 className="text-sm font-black text-gray-800 mb-5">API Configuration</h2>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                                {intg.fields.map((f: any) => (
                                    <div key={f.field} className="space-y-1.5">
                                        <div className="flex items-center justify-between">
                                            <label className="text-[10px] font-black uppercase tracking-widest text-gray-500">{f.label}</label>
                                            {f.hint && (
                                                <span className="text-[9px] text-gray-400 font-medium flex items-center gap-0.5">
                                                    <Info className="w-2.5 h-2.5" /> {f.hint}
                                                </span>
                                            )}
                                        </div>
                                        {f.type === "select" ? (
                                            <select value={config[f.field] || ""}
                                                onChange={e => updateField(f.field, e.target.value)}
                                                className="w-full h-11 px-4 bg-gray-50 border border-gray-200 rounded-xl text-sm font-medium text-gray-700 focus:outline-none focus:border-[#5C67F2] transition-colors">
                                                <option value="">— Select —</option>
                                                {f.options.map((o: string) => <option key={o} value={o}>{o}</option>)}
                                            </select>
                                        ) : (
                                            <div className="relative">
                                                <input
                                                    type={f.masked && !showMasked[f.field] ? "password" : "text"}
                                                    value={config[f.field] || ""}
                                                    onChange={e => updateField(f.field, e.target.value)}
                                                    placeholder={f.placeholder || ""}
                                                    className={`w-full h-11 px-4 ${intg.key === "whatsapp" && f.field === "verifyToken" ? "pr-12" : f.masked ? "pr-10" : "pr-4"} bg-gray-50 border border-gray-200 rounded-xl text-sm font-medium text-gray-700 focus:outline-none focus:border-[#5C67F2] transition-colors`}
                                                />
                                                {intg.key === "whatsapp" && f.field === "verifyToken" && !!config[f.field] && (
                                                    <button type="button" onClick={() => copyToClipboard(config[f.field])}
                                                        aria-label="Copy WhatsApp webhook verify token"
                                                        className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-[#5C67F2]">
                                                        <Copy className="w-4 h-4" />
                                                    </button>
                                                )}
                                                {f.masked && (
                                                    <button type="button"
                                                        onClick={() => setShowMasked(p => ({ ...p, [f.field]: !p[f.field] }))}
                                                        className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                                                        {showMasked[f.field] ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                                                    </button>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                ))}
                            </div>
                        </div>

                        {isSmsApi && <SmsPriorityCard />}

                        {/* Test Connection */}
                        {hasTest && (
                            <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 sm:p-6">
                                <h2 className="text-sm font-black text-gray-800 mb-4 flex items-center gap-2">
                                    <TestTube className="w-4 h-4 text-[#5C67F2]" /> Test Connection
                                </h2>

                                {/* Extra test inputs */}
                                {needsPhone && (
                                    <div className="mb-4">
                                        <label className="text-[10px] font-black uppercase tracking-widest text-gray-500 block mb-1.5">Test Phone Number (optional)</label>
                                        <input type="tel" value={testPhone} onChange={e => setTestPhone(e.target.value)}
                                            placeholder="+254712345678"
                                            className="w-full sm:w-64 h-11 px-4 bg-gray-50 border border-gray-200 rounded-xl text-sm font-medium text-gray-700 focus:outline-none focus:border-[#5C67F2]" />
                                        <p className="text-[9px] text-gray-400 mt-1 font-medium">A test SMS will be sent to this number</p>
                                    </div>
                                )}
                                {needsEmail && (
                                    <div className="mb-4">
                                        <label className="text-[10px] font-black uppercase tracking-widest text-gray-500 block mb-1.5">Test Email Address</label>
                                        <input type="email" value={testEmail} onChange={e => setTestEmail(e.target.value)}
                                            placeholder="test@example.com"
                                            className="w-full sm:w-64 h-11 px-4 bg-gray-50 border border-gray-200 rounded-xl text-sm font-medium text-gray-700 focus:outline-none focus:border-[#5C67F2]" />
                                        <p className="text-[9px] text-gray-400 mt-1 font-medium">A test email will be sent here</p>
                                    </div>
                                )}

                                {/* Test result */}
                                {testResult && (
                                    <div className={`mb-4 p-4 rounded-xl border flex items-start gap-3 ${testResult.success ? "bg-emerald-50 border-emerald-200" : "bg-red-50 border-red-200"}`}>
                                        {testResult.success
                                            ? <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0 mt-0.5" />
                                            : <XCircle className="w-5 h-5 text-red-500 flex-shrink-0 mt-0.5" />}
                                        <div>
                                            <p className={`text-sm font-black ${testResult.success ? "text-emerald-700" : "text-red-700"}`}>
                                                {testResult.success ? "Test Passed!" : "Test Failed"}
                                            </p>
                                            <p className={`text-xs font-medium mt-0.5 ${testResult.success ? "text-emerald-600" : "text-red-600"}`}>
                                                {testResult.message}
                                            </p>
                                        </div>
                                    </div>
                                )}

                                <button onClick={handleTest} disabled={testing}
                                    className="flex items-center gap-2 px-5 py-2.5 bg-gray-800 hover:bg-gray-900 text-white font-bold text-sm rounded-xl transition-all shadow-sm disabled:opacity-50">
                                    {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                                    {testing ? "Testing…" : `Test ${intg.name} Connection`}
                                </button>
                            </div>
                        )}

                        {/* Danger zone */}
                        {settingsId && (
                            <div className="bg-red-50 border border-red-100 rounded-2xl p-5">
                                <h3 className="text-sm font-black text-red-700 mb-2">Disconnect Integration</h3>
                                <p className="text-xs text-red-600 font-medium mb-3">
                                    This will disable {intg.name} and clear all saved credentials. This action cannot be undone.
                                </p>
                                <button onClick={async () => {
                                    if (!confirm(`Disconnect ${intg.name}? All credentials will be cleared.`)) return;
                                    try {
                                        await api.patch(`/integration_settings/${settingsId}`, { enabled: false, integration: intg.key });
                                        setEnabled(false); setConfig({}); setDirty(false);
                                        qc.invalidateQueries({ queryKey: ["integration_settings"] });
                                        toast.success(`${intg.name} disconnected`);
                                        navigate("/integrations");
                                    } catch { toast.error("Failed to disconnect"); }
                                }} className="px-4 py-2 text-xs font-black uppercase text-red-600 border border-red-300 rounded-xl hover:bg-red-100 transition-all">
                                    Disconnect {intg.name}
                                </button>
                            </div>
                        )}
                    </div>
                )}

                {/* ── SETUP GUIDE TAB ─────────────────────────────────── */}
                {activeTab === "guide" && (
                    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 sm:p-6">
                        <h2 className="text-sm font-black text-gray-800 mb-5 flex items-center gap-2">
                            <BookOpen className="w-4 h-4 text-[#5C67F2]" /> How to Set Up {intg.name}
                        </h2>
                        <div className="space-y-4">
                            {((intg as any).guide || []).map((step: string, idx: number) => (
                                <div key={idx} className="flex items-start gap-4">
                                    <div className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-black text-white flex-shrink-0 mt-0.5"
                                        style={{ backgroundColor: intg.color }}>
                                        {idx + 1}
                                    </div>
                                    <p className="text-sm font-medium text-gray-700 leading-relaxed pt-0.5">{step}</p>
                                </div>
                            ))}
                        </div>
                        {(intg as any).docsUrl && (intg as any).docsUrl !== "#" && (
                            <div className="mt-6 pt-5 border-t border-gray-100">
                                <a href={(intg as any).docsUrl} target="_blank" rel="noopener noreferrer"
                                    className="flex items-center gap-2 px-5 py-3 bg-gray-50 hover:bg-gray-100 border border-gray-200 rounded-xl text-sm font-bold text-gray-700 transition-all w-fit">
                                    <ExternalLink className="w-4 h-4 text-[#5C67F2]" />
                                    View Full Documentation → {intg.name}
                                </a>
                            </div>
                        )}
                    </div>
                )}

                {/* ── WEBHOOK TAB ─────────────────────────────────────── */}
                {activeTab === "webhook" && webhookUrl && (
                    <div className="space-y-4">
                        {intg.key === "whatsapp" ? (
                            <>
                                <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-5 sm:p-6">
                                    <h2 className="text-sm font-black text-emerald-900 mb-1 flex items-center gap-2">
                                        <MessageCircle className="w-4 h-4" /> WhatsApp sending account for this school
                                    </h2>
                                    <p className="text-xs text-emerald-800 font-medium mb-4">
                                        This school's Meta credentials and conversations stay in its tenant. The shared admin sender is opt-in.
                                    </p>
                                    <select value={config.accountMode || "school"} onChange={e => updateField("accountMode", e.target.value)}
                                        className="w-full sm:max-w-xl h-11 px-4 bg-white border border-emerald-200 rounded-xl text-sm font-bold text-gray-700 focus:outline-none focus:border-emerald-500">
                                        <option value="auto">Automatic — use this school's own QR or Meta account</option>
                                        <option value="school">School's own WhatsApp connection only</option>
                                        <option value="platform">ShuleCloud admin's shared WhatsApp account</option>
                                    </select>
                                    <p className="text-[11px] text-emerald-800 mt-2 font-medium">
                                        {config.accountMode === "school"
                                            ? "Uses this school's Meta credentials, or its connected school WhatsApp QR session."
                                            : config.accountMode === "platform"
                                                ? "Uses the admin Meta sender from WHATSAPP_TOKEN and WHATSAPP_PHONE_ID, or the connected Platform WhatsApp QR session."
                                                : "Uses this school's active QR or Meta account. Shared admin credentials are used only when Platform is selected."}
                                    </p>
                                    <p className="text-[11px] text-emerald-900 mt-3 font-bold">Remember to save your selection.</p>
                                </div>

                                <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 sm:p-6">
                                    <h2 className="text-sm font-black text-gray-800 mb-2 flex items-center gap-2">
                                        <Zap className="w-4 h-4 text-[#5C67F2]" /> Meta WhatsApp callback URL
                                    </h2>
                                    <p className="text-xs text-emerald-800 font-semibold mb-3">{schoolSlug
                                        ? config.appSecret && config.verifyToken
                                            ? "This URL is scoped to this school. Its saved Meta App Secret and verify token are used, and its messages stay in this school's database."
                                            : "This URL is scoped to this school. Save its Meta App Secret and verify token before adding it to Meta."
                                        : "This URL uses the shared backend environment token and App Secret. Shared messages are routed to schools that explicitly selected the admin sender."}</p>
                                    <p className="text-xs text-gray-500 font-medium mb-4">Paste this URL in Meta Developers → WhatsApp → Configuration → Webhook.</p>
                                    <div className="flex items-center gap-3 bg-gray-50 border border-gray-200 rounded-xl px-4 py-3">
                                        <code className="flex-1 text-sm font-mono text-[#5C67F2] break-all">{webhookUrl}</code>
                                        <button onClick={() => copyToClipboard(webhookUrl)}
                                            className="flex-shrink-0 flex items-center gap-1.5 px-3 py-1.5 bg-[#5C67F2] text-white text-[10px] font-black uppercase rounded-lg hover:bg-[#4a54c4] transition-all">
                                            <Copy className="w-3 h-3" /> Copy URL
                                        </button>
                                    </div>
                                </div>

                                <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 sm:p-6">
                                    <div className="flex items-start justify-between gap-3 flex-wrap">
                                        <div>
                                            <h3 className="text-sm font-black text-gray-800">Webhook Verify Token</h3>
                                            <p className="text-xs text-gray-500 mt-1">{schoolSlug
                                                ? "This value is visible and copyable. Use it in this school's Meta webhook settings; it is stored with this school's integration."
                                                : "This saved school token is used with its school-scoped callback. The current shared callback uses WHATSAPP_VERIFY_TOKEN from the backend environment."}</p>
                                        </div>
                                        {config.verifyToken && <button onClick={() => copyToClipboard(config.verifyToken)} className="flex items-center gap-1.5 px-3 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 text-[10px] font-black uppercase rounded-lg">
                                            <Copy className="w-3 h-3" /> Copy token
                                        </button>}
                                    </div>
                                    <div className="mt-3 bg-gray-50 border border-gray-200 rounded-xl px-4 py-3">
                                        <code className="text-sm font-mono text-gray-800 break-all">{config.verifyToken || "Add a token in Configuration, then save it here for easy copying."}</code>
                                    </div>
                                </div>

                                <div className="bg-slate-900 rounded-2xl p-5 sm:p-6 text-white">
                                    <div className="flex items-start justify-between gap-3 flex-wrap mb-3">
                                        <div>
                                            <h3 className="text-sm font-black">Backend environment setup</h3>
                                            <p className="text-xs text-slate-300 mt-1">Use these environment variables for the shared callback fallback. School-specific callbacks use the saved values above.</p>
                                        </div>
                                        <button onClick={() => copyToClipboard(whatsappEnvTemplate)} className="flex items-center gap-1.5 px-3 py-2 bg-white text-slate-900 text-[10px] font-black uppercase rounded-lg hover:bg-slate-100">
                                            <Copy className="w-3 h-3" /> Copy .env template
                                        </button>
                                    </div>
                                    <pre className="overflow-x-auto whitespace-pre rounded-xl bg-slate-950 border border-slate-700 p-4 text-xs leading-6 font-mono text-emerald-300">{whatsappEnvTemplate}</pre>
                                    <p className="text-[11px] text-slate-300 mt-3">The shared admin sender variables are optional. School-specific callbacks validate with the Meta App Secret saved in this school's isolated integration settings.</p>
                                </div>

                                <div className="bg-amber-50 border border-amber-200 rounded-2xl p-5">
                                    <div className="flex items-start gap-3">
                                        <AlertCircle className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" />
                                        <div>
                                            <p className="text-sm font-black text-amber-800 mb-1">Meta setup steps</p>
                                            <ol className="space-y-1 text-xs text-amber-800 font-medium list-decimal list-inside">
                                                <li>Save this school's Meta App Secret and choose a verify token in its Integration settings.</li>
                                                <li>{schoolSlug
                                                    ? "Use the copied school-specific callback URL and the identical verify token in this school's Meta app."
                                                    : "For the shared callback, use WHATSAPP_VERIFY_TOKEN and WHATSAPP_APP_SECRET from the backend environment."}</li>
                                                <li>Subscribe to the messages field. Valid signed events are stored and duplicate deliveries are deduplicated.</li>
                                            </ol>
                                        </div>
                                    </div>
                                </div>
                            </>
                        ) : (
                            <>
                                <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 sm:p-6">
                                    <h2 className="text-sm font-black text-gray-800 mb-2 flex items-center gap-2">
                                        <Zap className="w-4 h-4 text-[#5C67F2]" /> Your Callback / Webhook URL
                                    </h2>
                                    <p className="text-xs text-gray-500 font-medium mb-4">Paste this URL in your {intg.name} dashboard to receive callback events.</p>
                                    <div className="flex items-center gap-3 bg-gray-50 border border-gray-200 rounded-xl px-4 py-3">
                                        <code className="flex-1 text-sm font-mono text-[#5C67F2] break-all">{webhookUrl}</code>
                                        <button onClick={() => copyToClipboard(webhookUrl)} className="flex-shrink-0 flex items-center gap-1.5 px-3 py-1.5 bg-[#5C67F2] text-white text-[10px] font-black uppercase rounded-lg hover:bg-[#4a54c4] transition-all">
                                            <Copy className="w-3 h-3" /> Copy
                                        </button>
                                    </div>
                                </div>
                                <div className="bg-amber-50 border border-amber-200 rounded-2xl p-5">
                                    <div className="flex items-start gap-3">
                                        <AlertCircle className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" />
                                        <div>
                                            <p className="text-sm font-black text-amber-800 mb-1">Important</p>
                                            <ul className="space-y-1 text-xs text-amber-700 font-medium list-disc list-inside">
                                                <li>Make sure your server is publicly accessible for webhooks to work in production.</li>
                                                <li>Use the same URL in your provider dashboard.</li>
                                                <li>Test with sandbox/test mode before switching to live.</li>
                                            </ul>
                                        </div>
                                    </div>
                                </div>
                            </>
                        )}

                        {/* Events */}
                        {intg.key !== "whatsapp" && <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 sm:p-6">
                            <h3 className="text-sm font-black text-gray-800 mb-4">Events Handled</h3>
                            <div className="space-y-2">
                                {[
                                    { event: "payment.success", desc: "Automatically marks invoice as paid in ShuleCloud" },
                                    { event: "payment.failed", desc: "Records failed attempt — no invoice update" },
                                    { event: "payment.pending", desc: "Marks invoice as partially paid (if partial)" },
                                ].map(e => (
                                    <div key={e.event} className="flex items-start gap-3 py-2.5 border-b border-gray-50 last:border-0">
                                        <code className="text-[10px] font-mono bg-indigo-50 text-[#5C67F2] px-2 py-1 rounded-lg flex-shrink-0 mt-0.5">{e.event}</code>
                                        <p className="text-xs text-gray-500 font-medium">{e.desc}</p>
                                    </div>
                                ))}
                            </div>
                        </div>}
                    </div>
                )}
            </div>

            {choiceOpen && (
                <SmsChoiceDialog
                    thisKey={intg.key} thisName={intg.name} others={otherSmsOn}
                    onCancel={() => setChoiceOpen(false)}
                    onConfirm={c => { setSmsChoice(c); setEnabled(true); setDirty(true); setChoiceOpen(false); }}
                />
            )}

            {/* ── Sticky save bar ──────────────────────────────────────── */}
            {dirty && (
                <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40">
                    <div className="bg-gray-900 text-white px-5 py-3 rounded-2xl shadow-2xl flex items-center gap-4 text-sm font-bold">
                        <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
                        Unsaved changes
                        <button onClick={handleSave} disabled={saving}
                            className="ml-2 px-4 py-1.5 bg-[#5C67F2] hover:bg-[#4a54c4] rounded-xl text-xs font-black uppercase tracking-wide transition-all flex items-center gap-1.5 disabled:opacity-50">
                            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                            Save Now
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}

/** Which email account the school's emails actually use — ShuleCloud decides this per school. */
function EmailRouteNotice() {
    const { data } = useQuery<any>({ queryKey: ["email_route"], queryFn: async () => (await api.get("/communications/email-route")).data, staleTime: 30_000 });
    if (!data) return null;
    const text = data.mode === "platform"
        ? "ShuleCloud sends your school's emails from its own email account (in your school's name, with replies coming back to you). The settings on this page are not used."
        : data.mode === "custom"
            ? (data.via === "school" ? "Your school's emails go out from your own email account set here." : "ShuleCloud has set your school to use its own email account, but it isn't set up yet — no emails are sent until you add it here.")
            : data.via === "school" ? "Your school's emails go out from your own email account set here."
                : data.via === "platform" ? "You haven't set up your own email yet, so emails go out through ShuleCloud's email in your school's name. Add yours here to use it instead." : (data.reason || "Email is not set up yet.");
    const warn = data.via === "none";
    return (
        <div className="px-4 sm:px-8 pt-4"><div className={`max-w-4xl mx-auto rounded-xl border px-4 py-3 text-sm font-semibold ${warn ? "bg-amber-50 border-amber-200 text-amber-800" : "bg-indigo-50 border-indigo-100 text-indigo-800"}`}>
            {text}{data.from && !warn ? <span className="block text-xs font-bold opacity-70 mt-0.5">Sending as: {data.from}</span> : null}
        </div></div>
    );
}
