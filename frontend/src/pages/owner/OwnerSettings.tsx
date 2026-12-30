import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, Check, Power, Smartphone, AtSign, Video, FileText, X, MessageSquare, Plus, Trash2, Upload, Building2, Save } from "lucide-react";
import { toast } from "sonner";
import api from "@/lib/api";
import OwnerAiCard from "@/components/owner/OwnerAiCard";
import OwnerCalendarCard from "@/components/owner/OwnerCalendarCard";

const PRIMARY = "#534AB7";
type PublicClient = { id: string; name: string; logo: string };

// Read the owner role from the JWT to gate super-owner-only settings.
const ownerRole = (): string => {
    try { const t = localStorage.getItem("owner_token"); if (!t) return ""; return String(JSON.parse(atob(t.split(".")[1])).role || "").toLowerCase(); } catch { return ""; }
};

export default function OwnerSettings() {
    const qc = useQueryClient();
    const role = ownerRole();
    const isSuperOwner = role === "super_owner";
    const canManagePublicSite = role === "super_owner" || role === "owner";

    // Public school registration toggle
    const { data: settings } = useQuery({
        queryKey: ["owner_public_settings"],
        queryFn: async () => { try { return (await api.get("/owner/public-settings")).data; } catch { return { registrationEnabled: true }; } },
    });
    const [clients, setClients] = useState<PublicClient[]>([]);
    const [uploadingClient, setUploadingClient] = useState<string | null>(null);
    useEffect(() => {
        if (Array.isArray(settings?.clients)) setClients(settings.clients);
    }, [settings?.clients]);
    const toggleReg = useMutation({
        mutationFn: async (enabled: boolean) => api.post("/owner/public-settings", { registrationEnabled: enabled }),
        onSuccess: () => { toast.success("Saved"); qc.invalidateQueries({ queryKey: ["owner_public_settings"] }); },
        onError: (e: any) => toast.error(e.response?.data?.message || "Failed"),
    });
    const regOn = settings?.registrationEnabled !== false;
    const saveClients = useMutation({
        mutationFn: async () => api.post("/owner/public-settings", { clients }),
        onSuccess: () => {
            toast.success("Homepage clients saved");
            qc.invalidateQueries({ queryKey: ["owner_public_settings"] });
            qc.invalidateQueries({ queryKey: ["public-site-settings"] });
        },
        onError: (e: any) => toast.error(e.response?.data?.message || "Could not save homepage clients"),
    });
    const uploadClientLogo = async (id: string, file?: File) => {
        if (!file) return;
        const form = new FormData();
        form.append("file", file);
        setUploadingClient(id);
        try {
            const { data } = await api.post("/owner/public-settings/client-logo", form);
            setClients(current => current.map(client => client.id === id ? { ...client, logo: data.url } : client));
            toast.success("Client logo uploaded");
        } catch (e: any) {
            toast.error(e.response?.data?.message || "Could not upload client logo");
        } finally {
            setUploadingClient(null);
        }
    };

    // Platform M-PESA (Daraja) for subscription billing
    const { data: mpesa } = useQuery({
        queryKey: ["owner_mpesa"],
        queryFn: async () => { try { return (await api.get("/owner/mpesa-settings")).data; } catch { return {}; } },
    });
    const [mp, setMp] = useState<any>({ env: "sandbox", consumerKey: "", consumerSecret: "", shortcode: "", tillNumber: "", passkey: "", txType: "CustomerPayBillOnline", callbackBase: "", enabled: true });
    useEffect(() => { if (mpesa) setMp((p: any) => ({ ...p, ...mpesa })); }, [mpesa]);
    const saveMpesa = useMutation({
        mutationFn: async () => api.post("/owner/mpesa-settings", mp),
        onSuccess: () => { toast.success("Platform M-PESA saved"); qc.invalidateQueries({ queryKey: ["owner_mpesa"] }); },
        onError: (e: any) => toast.error(e.response?.data?.message || "Failed"),
    });
    const mpField = (k: string, label: string, type = "text") => (
        <div><label className="block text-[11px] font-bold text-slate-600 mb-1">{label}</label>
            <input type={type} value={mp[k] ?? ""} onChange={(e) => setMp((p: any) => ({ ...p, [k]: e.target.value }))} className="w-full h-10 px-3 rounded-lg text-sm" style={{ border: "0.5px solid #e5e7eb" }} /></div>
    );

    // SMS pricing — how many SMS 1 KSH buys, and the free welcome bonus for a new school
    const { data: smsPricing } = useQuery({
        queryKey: ["owner_sms_pricing"],
        queryFn: async () => { try { return (await api.get("/owner/sms-pricing")).data; } catch { return {}; } },
    });
    const [sp, setSp] = useState<any>({ smsPerKsh: 2, welcomeBonus: 200 });
    useEffect(() => { if (smsPricing) setSp((p: any) => ({ ...p, ...smsPricing })); }, [smsPricing]);
    const saveSmsPricing = useMutation({
        mutationFn: async () => api.post("/owner/sms-pricing", sp),
        onSuccess: () => { toast.success("SMS pricing saved"); qc.invalidateQueries({ queryKey: ["owner_sms_pricing"] }); },
        onError: (e: any) => toast.error(e.response?.data?.message || "Failed"),
    });

    // Platform Jitsi / JaaS (Live Classes) — one account shared by all schools
    const { data: meetingCfg } = useQuery({
        queryKey: ["owner_meeting"],
        queryFn: async () => { try { return (await api.get("/owner/meeting-settings")).data; } catch { return {}; } },
    });
    const [mt, setMt] = useState<any>({ jitsiEnabled: true, jitsiDomain: "8x8.vc", jitsiAppId: "", jitsiKeyId: "", jitsiAppSecret: "", bbbAllowedForSchools: false });
    useEffect(() => { if (meetingCfg) setMt((p: any) => ({ ...p, ...meetingCfg })); }, [meetingCfg]);
    const saveMeeting = useMutation({
        mutationFn: async () => api.post("/owner/meeting-settings", mt),
        onSuccess: () => { toast.success("Live Classes provider saved"); qc.invalidateQueries({ queryKey: ["owner_meeting"] }); },
        onError: (e: any) => toast.error(e.response?.data?.message || "Failed"),
    });
    const [mtTest, setMtTest] = useState<any>(null);
    const testMeeting = useMutation({
        mutationFn: async () => (await api.post("/owner/meeting-settings/test", {})).data,
        onSuccess: (d: any) => { setMtTest(d); d.ok ? toast.success("JaaS token signed OK") : toast.error("JaaS check found problems"); },
        onError: (e: any) => { setMtTest({ ok: false, message: e.response?.data?.message || "Test failed" }); },
    });

    // Platform KRA PIN Checker — one KRA app shared by all schools
    const { data: kraCfg } = useQuery({
        queryKey: ["owner_kra"],
        queryFn: async () => { try { return (await api.get("/owner/kra-settings")).data; } catch { return {}; } },
    });
    const [kr, setKr] = useState<any>({ env: "sandbox", consumerKey: "", consumerSecret: "" });
    useEffect(() => { if (kraCfg) setKr((p: any) => ({ ...p, ...kraCfg })); }, [kraCfg]);
    const saveKra = useMutation({
        mutationFn: async () => api.post("/owner/kra-settings", kr),
        onSuccess: () => { toast.success("Platform KRA settings saved"); qc.invalidateQueries({ queryKey: ["owner_kra"] }); },
        onError: (e: any) => toast.error(e.response?.data?.message || "Failed"),
    });
    const [krTest, setKrTest] = useState<any>(null);
    const testKra = useMutation({
        mutationFn: async () => (await api.post("/owner/kra-settings/test", {})).data,
        onSuccess: (d: any) => { setKrTest(d); d.ok ? toast.success(d.message) : toast.error(d.message); },
        onError: (e: any) => { const m = e.response?.data?.message || "Test failed"; setKrTest({ ok: false, message: m }); toast.error(m); },
    });
    const krField = (k: string, label: string, type = "text") => (
        <div><label className="block text-[11px] font-bold text-slate-600 mb-1">{label}</label>
            <input type={type} value={kr[k] ?? ""} onChange={(e) => setKr((p: any) => ({ ...p, [k]: e.target.value }))} className="w-full h-10 px-3 rounded-lg text-sm" style={{ border: "0.5px solid #e5e7eb" }} /></div>
    );

    // Company email (SMTP) — super_owner only
    const { data: emailCfg } = useQuery({
        queryKey: ["owner_company_email"],
        enabled: isSuperOwner,
        queryFn: async () => { try { return (await api.get("/owner/company-email")).data; } catch { return {}; } },
    });
    const [em, setEm] = useState<any>({ host: "", port: 587, secure: false, user: "", pass: "", fromName: "ShuleCloud", domain: "shulecloud.com" });
    useEffect(() => { if (emailCfg) setEm((p: any) => ({ ...p, ...emailCfg })); }, [emailCfg]);
    const saveEmail = useMutation({
        mutationFn: async () => api.post("/owner/company-email", em),
        onSuccess: () => { toast.success("Company email saved"); qc.invalidateQueries({ queryKey: ["owner_company_email"] }); },
        onError: (e: any) => toast.error(e.response?.data?.message || "Failed"),
    });
    const emField = (k: string, label: string, type = "text") => (
        <div><label className="block text-[11px] font-bold text-slate-600 mb-1">{label}</label>
            <input type={type} value={em[k] ?? ""} onChange={(e) => setEm((p: any) => ({ ...p, [k]: e.target.value }))} className="w-full h-10 px-3 rounded-lg text-sm" style={{ border: "0.5px solid #e5e7eb" }} /></div>
    );

    return (
        <div className="space-y-5">
            {/* AI assistant (Groq) — the key every school's AI uses */}
            <OwnerAiCard />

            {/* Google Calendar OAuth client — every school's "Connect Google Calendar" button */}
            <OwnerCalendarCard />

            {/* Public registration toggle */}
            {canManagePublicSite && <>
            <div className="bg-white rounded-xl p-5 flex items-center justify-between" style={{ border: "0.5px solid #e5e7eb" }}>
                <div>
                    <h3 className="text-sm font-black text-slate-800 flex items-center gap-2"><Power className="w-4 h-4" style={{ color: PRIMARY }} /> Public School Registration</h3>
                    <p className="text-xs text-slate-500 mt-0.5">When off, the public Sign-Up / Register page redirects visitors to the landing page.</p>
                </div>
                <button onClick={() => toggleReg.mutate(!regOn)} disabled={toggleReg.isPending}
                    className={`h-9 px-4 rounded-lg text-xs font-bold text-white flex items-center gap-1.5 ${regOn ? "bg-emerald-500" : "bg-slate-400"}`}>
                    {toggleReg.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                    {regOn ? "Enabled" : "Disabled"}
                </button>
            </div>

            <div className="bg-white rounded-xl p-5 space-y-4" style={{ border: "0.5px solid #e5e7eb" }}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <h3 className="text-sm font-black text-slate-800 flex items-center gap-2"><Building2 className="w-4 h-4" style={{ color: PRIMARY }} /> Homepage Clients</h3>
                        <p className="text-xs text-slate-500 mt-1">Add the institutions you want featured. These replace the sample client logos on the public homepage.</p>
                    </div>
                    <button type="button" onClick={() => setClients(current => [...current, { id: `client-${Date.now()}`, name: "", logo: "" }])}
                        disabled={clients.length >= 40} className="h-9 px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 border border-slate-200 text-slate-700 disabled:opacity-50">
                        <Plus className="w-3.5 h-3.5" /> Add client
                    </button>
                </div>

                {clients.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-slate-200 py-7 text-center text-xs text-slate-500">No homepage clients added yet.</div>
                ) : (
                    <div className="space-y-3">
                        {clients.map((client, index) => (
                            <div key={client.id || index} className="grid grid-cols-1 sm:grid-cols-[88px_minmax(0,1fr)_auto] gap-3 items-center rounded-xl border border-slate-100 bg-slate-50/60 p-3">
                                <div className="h-[72px] rounded-lg border border-slate-200 bg-white flex items-center justify-center overflow-hidden">
                                    {client.logo ? <img src={client.logo} alt={`${client.name || "Client"} logo preview`} className="w-full h-full object-contain p-2" /> : <Building2 className="w-6 h-6 text-slate-300" />}
                                </div>
                                <div className="min-w-0 space-y-2">
                                    <input value={client.name} onChange={e => setClients(current => current.map(item => item.id === client.id ? { ...item, name: e.target.value } : item))}
                                        placeholder="Client or school name" maxLength={120} className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-white text-sm outline-none focus:border-violet-400" />
                                    <input value={client.logo} onChange={e => setClients(current => current.map(item => item.id === client.id ? { ...item, logo: e.target.value } : item))}
                                        placeholder="Logo URL or upload an image" maxLength={2048} className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs outline-none focus:border-violet-400" />
                                </div>
                                <div className="flex sm:flex-col gap-2 justify-end">
                                    <label className="h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-600 flex items-center justify-center gap-1.5 cursor-pointer hover:border-violet-300">
                                        {uploadingClient === client.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                                        <span>{uploadingClient === client.id ? "Uploading" : "Upload logo"}</span>
                                        <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" disabled={uploadingClient === client.id}
                                            onChange={e => { void uploadClientLogo(client.id, e.target.files?.[0]); e.currentTarget.value = ""; }} />
                                    </label>
                                    <button type="button" onClick={() => setClients(current => current.filter(item => item.id !== client.id))}
                                        className="h-9 px-3 rounded-lg border border-red-100 bg-white text-xs font-bold text-red-600 flex items-center justify-center gap-1.5">
                                        <Trash2 className="w-3.5 h-3.5" /> Remove
                                    </button>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
                <div className="flex justify-end">
                    <button type="button" onClick={() => saveClients.mutate()} disabled={saveClients.isPending || clients.some(client => !client.name.trim() || !client.logo.trim())}
                        className="h-9 px-4 rounded-lg text-xs font-bold text-white flex items-center gap-1.5 disabled:opacity-50" style={{ background: PRIMARY }}>
                        {saveClients.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                        Save clients
                    </button>
                </div>
            </div>
            </>}

            {/* Platform M-PESA (Daraja) */}
            <div className="bg-white rounded-xl p-5" style={{ border: "0.5px solid #e5e7eb" }}>
                <div className="flex items-center justify-between mb-4">
                    <div>
                        <h3 className="text-sm font-black text-slate-800 flex items-center gap-2"><Smartphone className="w-4 h-4" style={{ color: PRIMARY }} /> Platform M-PESA (Subscription Billing)</h3>
                        <p className="text-xs text-slate-500 mt-0.5">Your Daraja credentials. Schools pay for plans via STK push to this paybill. {mpesa?.configured ? "" : "Not configured yet."}</p>
                    </div>
                    <button onClick={() => saveMpesa.mutate()} disabled={saveMpesa.isPending} className="h-9 px-4 text-white rounded-lg text-xs font-bold flex items-center gap-1.5" style={{ background: PRIMARY }}>{saveMpesa.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />} Save</button>
                </div>
                <div className="grid grid-cols-2 gap-3">
                    <div><label className="block text-[11px] font-bold text-slate-600 mb-1">Environment</label>
                        <select value={mp.env} onChange={(e) => setMp((p: any) => ({ ...p, env: e.target.value }))} className="w-full h-10 px-3 rounded-lg text-sm" style={{ border: "0.5px solid #e5e7eb" }}>
                            <option value="sandbox">Sandbox</option><option value="production">Production</option>
                        </select>
                    </div>
                    {mpField("shortcode", mp.txType === "CustomerBuyGoodsOnline" ? "Head Office / Store Number" : "Shortcode / Paybill")}
                    {mp.txType === "CustomerBuyGoodsOnline" && mpField("tillNumber", "Till Number (customers pay to)")}
                    {mpField("consumerKey", "Consumer Key")}
                    {mpField("consumerSecret", "Consumer Secret", "password")}
                    {mpField("passkey", "Passkey", "password")}
                    <div><label className="block text-[11px] font-bold text-slate-600 mb-1">Transaction Type</label>
                        <select value={mp.txType} onChange={(e) => setMp((p: any) => ({ ...p, txType: e.target.value }))} className="w-full h-10 px-3 rounded-lg text-sm" style={{ border: "0.5px solid #e5e7eb" }}>
                            <option value="CustomerPayBillOnline">PayBill</option><option value="CustomerBuyGoodsOnline">Buy Goods (Till)</option>
                        </select>
                    </div>
                    <div className="col-span-2">{mpField("callbackBase", "Callback Base URL (e.g. https://api.shulecloud.com/api/v1)")}</div>
                </div>
                <p className="text-[10px] text-slate-400 mt-3">Production STK endpoint: <code>https://api.safaricom.co.ke/mpesa/stkpush/v1/processrequest</code> (used automatically when Environment = Production).</p>
            </div>

            {/* SMS pricing — ratio + welcome bonus */}
            <div className="bg-white rounded-xl p-5" style={{ border: "0.5px solid #e5e7eb" }}>
                <div className="flex items-center justify-between mb-4">
                    <div>
                        <h3 className="text-sm font-black text-slate-800 flex items-center gap-2"><MessageSquare className="w-4 h-4" style={{ color: PRIMARY }} /> SMS Credits Pricing</h3>
                        <p className="text-xs text-slate-500 mt-0.5">Schools buy SMS credits via STK push to the platform M-PESA above, and get a free welcome bonus when they're activated.</p>
                    </div>
                    <button onClick={() => saveSmsPricing.mutate()} disabled={saveSmsPricing.isPending} className="h-9 px-4 text-white rounded-lg text-xs font-bold flex items-center gap-1.5" style={{ background: PRIMARY }}>{saveSmsPricing.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />} Save</button>
                </div>
                <div className="grid grid-cols-2 gap-3">
                    <div><label className="block text-[11px] font-bold text-slate-600 mb-1">SMS per 1 KSH</label>
                        <input type="number" min={0.1} step="0.1" value={sp.smsPerKsh} onChange={(e) => setSp((p: any) => ({ ...p, smsPerKsh: e.target.value }))} className="w-full h-10 px-3 rounded-lg text-sm" style={{ border: "0.5px solid #e5e7eb" }} />
                    </div>
                    <div><label className="block text-[11px] font-bold text-slate-600 mb-1">Welcome Bonus (free SMS on activation)</label>
                        <input type="number" min={0} value={sp.welcomeBonus} onChange={(e) => setSp((p: any) => ({ ...p, welcomeBonus: e.target.value }))} className="w-full h-10 px-3 rounded-lg text-sm" style={{ border: "0.5px solid #e5e7eb" }} />
                    </div>
                </div>
                <p className="text-[10px] text-slate-400 mt-3">e.g. at {sp.smsPerKsh} SMS per KSH, KSH 100 buys {Math.floor(Number(sp.smsPerKsh || 0) * 100)} SMS credits.</p>
            </div>

            {/* Platform Live Classes (Jitsi / 8x8 JaaS) — shared by all schools */}
            <div className="bg-white rounded-xl p-5" style={{ border: "0.5px solid #e5e7eb" }}>
                <div className="flex items-center justify-between mb-4">
                    <div>
                        <h3 className="text-sm font-black text-slate-800 flex items-center gap-2"><Video className="w-4 h-4" style={{ color: PRIMARY }} /> Live Classes — Jitsi / 8x8 JaaS</h3>
                        <p className="text-xs text-slate-500 mt-0.5">One JaaS account used by <b>all schools</b>. Each school's rooms stay isolated (namespaced by school). {meetingCfg?.configured ? <>Configured <Check className="w-3.5 h-3.5 inline align-[-2px]" /></> : "Not configured yet."}</p>
                    </div>
                    <div className="flex items-center gap-2">
                        <button onClick={() => setMt((p: any) => ({ ...p, jitsiEnabled: !p.jitsiEnabled }))}
                            className={`h-9 px-3 rounded-lg text-xs font-bold text-white ${mt.jitsiEnabled ? "bg-emerald-500" : "bg-slate-400"}`}>{mt.jitsiEnabled ? "Enabled" : "Disabled"}</button>
                        <button onClick={() => testMeeting.mutate()} disabled={testMeeting.isPending} className="h-9 px-3 rounded-lg text-xs font-bold border border-slate-200 text-slate-600 flex items-center gap-1.5">{testMeeting.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null} Test</button>
                        <button onClick={() => saveMeeting.mutate()} disabled={saveMeeting.isPending} className="h-9 px-4 text-white rounded-lg text-xs font-bold flex items-center gap-1.5" style={{ background: PRIMARY }}>{saveMeeting.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />} Save</button>
                    </div>
                </div>
                {mtTest && (
                    <div className={`rounded-lg px-3 py-2 mb-3 text-[12px] font-semibold ${mtTest.ok ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>
                        {mtTest.message}
                        {mtTest.kid && <div className="mt-1 font-mono text-[10px] text-slate-500">kid: {mtTest.kid} · key {mtTest.keyLooksPem ? <>PEM <Check className="w-3 h-3 inline align-[-2px]" /></> : <>not PEM <X className="w-3 h-3 inline align-[-2px]" /></>} ({mtTest.keyLength} chars)</div>}
                    </div>
                )}
                <div className="grid grid-cols-2 gap-3">
                    <div className="col-span-2"><label className="block text-[11px] font-bold text-slate-600 mb-1">App ID (vpaas-magic-cookie-…)</label>
                        <input value={mt.jitsiAppId ?? ""} onChange={(e) => setMt((p: any) => ({ ...p, jitsiAppId: e.target.value }))} placeholder="vpaas-magic-cookie-…" className="w-full h-10 px-3 rounded-lg text-sm font-mono" style={{ border: "0.5px solid #e5e7eb" }} /></div>
                    <div><label className="block text-[11px] font-bold text-slate-600 mb-1">Key ID (after the / in the API key name)</label>
                        <input value={mt.jitsiKeyId ?? ""} onChange={(e) => setMt((p: any) => ({ ...p, jitsiKeyId: e.target.value }))} placeholder="e.g. 5abcea-…" className="w-full h-10 px-3 rounded-lg text-sm font-mono" style={{ border: "0.5px solid #e5e7eb" }} /></div>
                    <div><label className="block text-[11px] font-bold text-slate-600 mb-1">Domain</label>
                        <input value={mt.jitsiDomain ?? ""} onChange={(e) => setMt((p: any) => ({ ...p, jitsiDomain: e.target.value }))} placeholder="8x8.vc" className="w-full h-10 px-3 rounded-lg text-sm" style={{ border: "0.5px solid #e5e7eb" }} /></div>
                    <div className="col-span-2"><label className="block text-[11px] font-bold text-slate-600 mb-1">RSA Private Key (PEM)</label>
                        <textarea value={mt.jitsiAppSecret ?? ""} onChange={(e) => setMt((p: any) => ({ ...p, jitsiAppSecret: e.target.value }))} rows={4}
                            placeholder={"-----BEGIN PRIVATE KEY-----\n…\n-----END PRIVATE KEY-----"} className="w-full px-3 py-2 rounded-lg text-xs font-mono" style={{ border: "0.5px solid #e5e7eb" }} /></div>
                </div>
                <p className="text-[10px] text-slate-400 mt-3">Generate the App ID + RSA key pair at <code>jaas.8x8.vc → API Keys</code>. The free JaaS tier removes the 5-minute meeting limit. Schools cannot change this — it's locked platform-wide.</p>

                <div className="mt-4 pt-4 border-t border-slate-100 flex items-center justify-between">
                    <div>
                        <p className="text-xs font-black text-slate-700">Show BigBlueButton to schools</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">Off by default. When off, schools only see Jitsi — the BigBlueButton option is hidden everywhere on their side.</p>
                    </div>
                    <button onClick={() => setMt((p: any) => ({ ...p, bbbAllowedForSchools: !p.bbbAllowedForSchools }))}
                        className={`h-9 px-3 rounded-lg text-xs font-bold text-white ${mt.bbbAllowedForSchools ? "bg-emerald-500" : "bg-slate-400"}`}>{mt.bbbAllowedForSchools ? "Shown" : "Hidden"}</button>
                </div>
            </div>

            {/* Platform KRA PIN Checker — one KRA app shared by all schools */}
            <div className="bg-white rounded-xl p-5" style={{ border: "0.5px solid #e5e7eb" }}>
                <div className="flex items-center justify-between mb-4">
                    <div>
                        <h3 className="text-sm font-black text-slate-800 flex items-center gap-2"><FileText className="w-4 h-4" style={{ color: PRIMARY }} /> KRA PIN Checker</h3>
                        <p className="text-xs text-slate-500 mt-0.5">One KRA app used by <b>all schools</b> to look up an employee's KRA PIN by National ID or PIN when registering staff. {kraCfg?.configured ? <>Configured <Check className="w-3.5 h-3.5 inline align-[-2px]" /></> : "Not configured yet."}</p>
                    </div>
                    <div className="flex items-center gap-2">
                        <button onClick={() => testKra.mutate()} disabled={testKra.isPending} className="h-9 px-3 rounded-lg text-xs font-bold border border-slate-200 text-slate-600 flex items-center gap-1.5">{testKra.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null} Test</button>
                        <button onClick={() => saveKra.mutate()} disabled={saveKra.isPending} className="h-9 px-4 text-white rounded-lg text-xs font-bold flex items-center gap-1.5" style={{ background: PRIMARY }}>{saveKra.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />} Save</button>
                    </div>
                </div>
                {krTest && (
                    <div className={`rounded-lg px-3 py-2 mb-3 text-[12px] font-semibold ${krTest.ok ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>{krTest.message}</div>
                )}
                <div className="grid grid-cols-2 gap-3">
                    <div><label className="block text-[11px] font-bold text-slate-600 mb-1">Environment</label>
                        <select value={kr.env} onChange={(e) => setKr((p: any) => ({ ...p, env: e.target.value }))} className="w-full h-10 px-3 rounded-lg text-sm" style={{ border: "0.5px solid #e5e7eb" }}>
                            <option value="sandbox">Sandbox</option><option value="production">Production</option>
                        </select>
                    </div>
                    <div />
                    {krField("consumerKey", "Consumer Key")}
                    {krField("consumerSecret", "Consumer Secret", "password")}
                </div>
                <p className="text-[10px] text-slate-400 mt-3">From your app on <code>developer.kra.go.ke</code>. Sandbox only recognises KRA's own sample IDs/PINs — switch to Production once your app is approved, to look up real people. Every school's Add Employee page uses this one connection.</p>
            </div>

            {/* Company Email (SMTP) — super_owner only */}
            {isSuperOwner && (
                <div className="bg-white rounded-xl p-5" style={{ border: "0.5px solid #e5e7eb" }}>
                    <div className="flex items-center justify-between mb-4">
                        <div>
                            <h3 className="text-sm font-black text-slate-800 flex items-center gap-2"><AtSign className="w-4 h-4" style={{ color: PRIMARY }} /> Company Email (SMTP)</h3>
                            <p className="text-xs text-slate-500 mt-0.5">Powers owner email broadcasts (sent from <b>name@{em.domain || "shulecloud.com"}</b>). {emailCfg?.configured ? "" : "Not configured yet."}</p>
                        </div>
                        <button onClick={() => saveEmail.mutate()} disabled={saveEmail.isPending} className="h-9 px-4 text-white rounded-lg text-xs font-bold flex items-center gap-1.5" style={{ background: PRIMARY }}>{saveEmail.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />} Save</button>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                        {emField("host", "SMTP Host (e.g. smtp.gmail.com)")}
                        {emField("port", "Port", "number")}
                        {emField("user", "SMTP Username")}
                        {emField("pass", "SMTP Password", "password")}
                        {emField("fromName", "From Name")}
                        {emField("domain", "Sending Domain (e.g. shulecloud.com)")}
                    </div>
                    <label className="flex items-center gap-2 text-xs font-bold text-slate-600 mt-3"><input type="checkbox" checked={!!em.secure} onChange={(e) => setEm((p: any) => ({ ...p, secure: e.target.checked }))} /> Use SSL/TLS (port 465)</label>
                </div>
            )}
        </div>
    );
}
