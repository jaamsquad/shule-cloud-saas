import { useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import {
    ArrowLeft, ChevronRight, Loader2, Plus, Smartphone, CheckCircle2, AlertTriangle, Star,
    Plug, DownloadCloud, ShieldCheck, Trash2, X, Save, Pencil,
} from "lucide-react";
import { toast } from "sonner";
import api from "@/lib/api";

// M-PESA (Daraja) — a school can register more than one Paybill/Till account
// (e.g. one for tuition, one for transport/uniform). Each is a fully independent
// set of Daraja credentials; exactly one is the DEFAULT used wherever an action
// doesn't ask which account to use (parent/student portal top-ups, background
// Pull-sync, the Verify ping on a manually-recorded Till payment).
export default function MpesaAccounts() {
    const navigate = useNavigate();
    const qc = useQueryClient();
    const [editing, setEditing] = useState<string | "new" | null>(null);
    const [promptRouting, setPromptRouting] = useState({ parentPortalAccountId: "", studentPortalAccountId: "", whatsappAccountId: "" });

    const { data: accounts = [], isLoading } = useQuery<any[]>({
        queryKey: ["mpesa_accounts"],
        queryFn: async () => (await api.get("/integrations/mpesa/accounts")).data || [],
    });

    const { data: savedRouting } = useQuery<any>({
        queryKey: ["mpesa_prompt_routing"],
        queryFn: async () => (await api.get("/integrations/mpesa/prompt-routing")).data || {},
    });
    useEffect(() => {
        if (savedRouting) setPromptRouting({
            parentPortalAccountId: savedRouting.parentPortalAccountId || "",
            studentPortalAccountId: savedRouting.studentPortalAccountId || "",
            whatsappAccountId: savedRouting.whatsappAccountId || "",
        });
    }, [savedRouting]);

    const refresh = () => qc.invalidateQueries({ queryKey: ["mpesa_accounts"] });

    const setDefault = useMutation({
        mutationFn: async (id: string) => (await api.post(`/integrations/mpesa/accounts/${id}/set-default`)).data,
        onSuccess: () => { toast.success("Default M-PESA account updated"); refresh(); },
        onError: () => toast.error("Could not update the default M-PESA account."),
    });
    const toggleEnabled = useMutation({
        mutationFn: async ({ id, enabled }: { id: string; enabled: boolean }) => (await api.put(`/integrations/mpesa/accounts/${id}`, { enabled })).data,
        onSuccess: refresh,
        onError: () => toast.error("Could not update the M-PESA account."),
    });
    const remove = useMutation({
        mutationFn: async (id: string) => (await api.delete(`/integrations/mpesa/accounts/${id}`)).data,
        onSuccess: () => { toast.success("M-PESA account removed"); refresh(); },
        onError: () => toast.error("Could not remove the M-PESA account."),
    });
    const savePromptRouting = useMutation({
        mutationFn: async () => (await api.put("/integrations/mpesa/prompt-routing", promptRouting)).data,
        onSuccess: () => {
            toast.success("Payment prompt accounts saved");
            qc.invalidateQueries({ queryKey: ["mpesa_prompt_routing"] });
        },
        onError: () => toast.error("Could not save the payment prompt accounts."),
    });

    return (
        <div className="flex-1 bg-[#F8FAFC] min-h-screen flex flex-col pb-16">
            <div className="bg-white border-b border-gray-100 px-4 sm:px-6 py-4 flex items-center justify-between shadow-sm sticky top-0 z-10">
                <div className="flex items-center gap-2 min-w-0">
                    <button onClick={() => navigate("/integrations")} className="text-gray-400 hover:text-[#5C67F2]"><ArrowLeft className="w-5 h-5" /></button>
                    <span className="text-gray-300">|</span>
                    <span className="text-gray-500 text-sm cursor-pointer hover:text-[#5C67F2] hidden sm:block" onClick={() => navigate("/integrations")}>Integrations</span>
                    <ChevronRight className="w-3.5 h-3.5 text-gray-300 hidden sm:block" />
                    <span className="font-black text-[#5C67F2] text-sm truncate">M-PESA (Daraja)</span>
                </div>
                <button onClick={() => setEditing("new")} className="flex items-center gap-2 px-4 py-2 rounded-xl bg-[#00A651] hover:bg-[#008f46] text-white text-sm font-bold">
                    <Plus className="w-4 h-4" /> Add Account
                </button>
            </div>

            <div className="px-4 sm:px-8 py-6" style={{ background: "linear-gradient(135deg, #00A65108 0%, transparent 70%)" }}>
                <div className="max-w-4xl mx-auto flex items-start gap-4">
                    <div className="w-14 h-14 rounded-2xl flex items-center justify-center flex-shrink-0 border-2 bg-white" style={{ borderColor: "#00A65130" }}>
                        <Smartphone className="w-7 h-7" style={{ color: "#00A651" }} />
                    </div>
                    <div>
                        <h1 className="text-xl sm:text-2xl font-black text-gray-900">M-PESA Accounts</h1>
                        <p className="text-sm text-gray-500 font-medium mt-1">Register each school Safaricom Daraja Paybill/Till account, then choose the account used by parent portal, student portal, and WhatsApp prompts below.</p>
                    </div>
                </div>
            </div>

            <div className="max-w-4xl mx-auto w-full px-4 sm:px-8 mb-5">
                <div className="rounded-2xl border border-emerald-100 bg-white p-5 shadow-sm">
                    <div className="mb-4">
                        <h2 className="text-sm font-black text-gray-800">Payment prompt accounts</h2>
                        <p className="mt-1 text-xs text-gray-500">Choose which enabled M-PESA account sends each prompt. Leave a channel on Default to use the account marked Default above.</p>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        {([
                            ["parentPortalAccountId", "Parent portal"],
                            ["studentPortalAccountId", "Student portal"],
                            ["whatsappAccountId", "WhatsApp"],
                        ] as const).map(([field, label]) => (
                            <label key={field} className="block">
                                <span className="mb-1 block text-[10px] font-black uppercase tracking-wide text-gray-500">{label}</span>
                                <select value={promptRouting[field]} onChange={e => setPromptRouting(current => ({ ...current, [field]: e.target.value }))} className="h-10 w-full rounded-xl border border-gray-200 bg-white px-3 text-xs font-semibold text-gray-700 focus:border-emerald-500 focus:outline-none">
                                    <option value="">Default M-PESA account</option>
                                    {accounts.map((account: any) => <option key={account._id} value={account._id} disabled={!account.enabled || !account.configured}>
                                        {account.name} — {account.env} — {account.txType === "CustomerBuyGoodsOnline" ? `Till ${account.stkPartyB || account.shortcode} (store ${account.stkBusinessShortcode || account.tillNumber})` : `Paybill ${account.stkBusinessShortcode || account.shortcode}`}{!account.enabled ? " (disabled)" : !account.configured ? " (incomplete)" : ""}
                                    </option>)}
                                </select>
                            </label>
                        ))}
                    </div>
                    <div className="mt-4 flex justify-end">
                        <button onClick={() => savePromptRouting.mutate()} disabled={savePromptRouting.isPending || accounts.length === 0} className="inline-flex h-9 items-center gap-2 rounded-xl bg-[#00A651] px-4 text-xs font-black text-white disabled:opacity-50">
                            {savePromptRouting.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />} Save prompt accounts
                        </button>
                    </div>
                </div>
            </div>

            <div className="max-w-4xl mx-auto w-full px-4 sm:px-8 space-y-3">
                {isLoading ? (
                    <div className="py-16 text-center"><Loader2 className="w-6 h-6 animate-spin mx-auto text-[#00A651]" /></div>
                ) : accounts.length === 0 ? (
                    <div className="bg-white rounded-2xl border-2 border-dashed border-gray-200 py-16 text-center text-gray-400">
                        <Smartphone className="w-10 h-10 mx-auto mb-2" />
                        <p className="font-bold">No M-PESA account yet</p>
                        <button onClick={() => setEditing("new")} className="mt-3 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#00A651] text-white text-sm font-bold"><Plus className="w-4 h-4" /> Add your first account</button>
                    </div>
                ) : accounts.map(a => <AccountCard key={a._id} account={a} onEdit={() => setEditing(a._id)} onSetDefault={() => setDefault.mutate(a._id)} onToggle={v => toggleEnabled.mutate({ id: a._id, enabled: v })} onRemove={() => { if (confirm(`Remove "${a.name}"? Any pending payments on it keep working, but it can no longer be used for new ones.`)) remove.mutate(a._id); }} onChanged={refresh} />)}
            </div>

            {editing && <AccountForm id={editing === "new" ? null : editing} account={editing === "new" ? null : accounts.find(a => a._id === editing)} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh(); }} />}
        </div>
    );
}

function AccountCard({ account: a, onEdit, onSetDefault, onToggle, onRemove, onChanged }: { account: any; onEdit: () => void; onSetDefault: () => void; onToggle: (v: boolean) => void; onRemove: () => void; onChanged: () => void }) {
    const [testing, setTesting] = useState(false);
    const [registering, setRegistering] = useState(false);
    const [registeringPull, setRegisteringPull] = useState(false);
    const [pullNumber, setPullNumber] = useState("");
    const [showPull, setShowPull] = useState(false);
    const [showStkTest, setShowStkTest] = useState(false);
    const [stkTestPhone, setStkTestPhone] = useState("");
    const [stkTestCheckoutId, setStkTestCheckoutId] = useState("");
    const [stkTestStatus, setStkTestStatus] = useState("");
    const [sendingStkTest, setSendingStkTest] = useState(false);
    const [checkingStkTest, setCheckingStkTest] = useState(false);

    const test = async () => {
        setTesting(true);
        try { const r = await api.post(`/integrations/mpesa/accounts/${a._id}/test`); toast.success(r.data?.message || "Connected"); }
        catch { toast.error("Daraja connection failed."); }
        finally { setTesting(false); }
    };
    const sendStkTest = async () => {
        if (!stkTestPhone.trim()) { toast.error("Enter the phone number that should receive the KSh 1 prompt."); return; }
        setSendingStkTest(true);
        try {
            const r = await api.post(`/integrations/mpesa/accounts/${a._id}/stk-test`, { phone: stkTestPhone.trim() });
            setStkTestCheckoutId(String(r.data?.checkoutRequestId || ""));
            setStkTestStatus("Prompt sent. Awaiting PIN and Safaricom confirmation.");
            toast.success("KSh 1 STK test prompt sent. Enter the PIN on the test phone to complete it.");
        } catch { toast.error("Could not send the STK test prompt."); }
        finally { setSendingStkTest(false); }
    };
    const checkStkTest = async () => {
        if (!stkTestCheckoutId) return;
        setCheckingStkTest(true);
        try {
            const r = await api.get(`/integrations/mpesa/accounts/${a._id}/stk-test-status`, { params: { checkoutRequestId: stkTestCheckoutId } });
            const result = r.data?.data || {};
            if (result.status === "completed") {
                setStkTestStatus(result.receipt ? `Successful · receipt ${result.receipt}` : "Successful · Safaricom receipt is still pending");
                toast.success(result.receipt ? `STK test successful · ${result.receipt}` : "STK test succeeded");
            } else if (result.status === "failed") {
                setStkTestStatus("STK test failed. Check the account settings and try again.");
                toast.error("STK test failed.");
            } else if (result.status === "review") {
                setStkTestStatus("Payment needs review · contact the school administrator");
                toast.error("STK test needs review");
            } else {
                setStkTestStatus("Still waiting for the customer PIN or Safaricom callback");
                toast.info("STK test is still pending");
            }
        } catch { toast.error("Could not check STK test status."); }
        finally { setCheckingStkTest(false); }
    };
    const registerC2B = async () => {
        setRegistering(true);
        try {
            const r = await api.post(`/integrations/mpesa/accounts/${a._id}/register-urls`);
            const sc = r.data?.registeredShortCode;
            toast.success(r.data?.alreadyRegistered
                ? `C2B URLs already registered${sc ? ` to store number ${sc}` : ""} — direct payments are being captured.`
                : `C2B URLs registered with Safaricom${sc ? ` to store number ${sc}` : ""} — direct payments will now appear.`);
        } catch {
            toast.error("Could not register C2B URLs.");
        } finally { setRegistering(false); onChanged(); }
    };
    const registerPull = async () => {
        if (!pullNumber.trim()) { toast.error("Enter the nominated phone number from your M-PESA org portal."); return; }
        setRegisteringPull(true);
        try { const r = await api.post(`/integrations/mpesa/accounts/${a._id}/register-pull`, { nominatedNumber: pullNumber.trim() }); toast.success(r.data?.message || "Pull API registered."); setShowPull(false); }
        catch { toast.error("Could not register M-PESA Pull."); }
        finally { setRegisteringPull(false); onChanged(); }
    };

    return (
        <div className={`bg-white rounded-2xl border-2 p-5 ${a.isDefault ? "border-indigo-200 shadow-sm" : "border-gray-100"}`}>
            <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
                <div className="flex items-start gap-3 min-w-0">
                    <div className="w-11 h-11 rounded-2xl flex items-center justify-center flex-shrink-0 border bg-white" style={{ borderColor: "#00A65130" }}><Smartphone className="w-5 h-5" style={{ color: "#00A651" }} /></div>
                    <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                            <p className="font-black text-gray-900 text-sm truncate">{a.name}</p>
                            {a.isDefault && <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-indigo-50 text-indigo-600 text-[9px] font-black uppercase rounded-full"><Star className="w-2.5 h-2.5" /> Default</span>}
                            <span className={`px-2 py-0.5 text-[9px] font-black uppercase rounded-full ${a.env === "production" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>{a.env}</span>
                            {a.configured ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-emerald-50 text-emerald-700 text-[9px] font-black uppercase rounded-full"><CheckCircle2 className="w-2.5 h-2.5" /> Configured</span>
                            ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-gray-100 text-gray-400 text-[9px] font-black uppercase rounded-full"><AlertTriangle className="w-2.5 h-2.5" /> Incomplete</span>
                            )}
                        </div>
                        <p className="text-xs text-gray-500 mt-0.5">{a.txType === "CustomerBuyGoodsOnline" ? `Till ${a.stkPartyB || a.shortcode || "—"} (store ${a.stkBusinessShortcode || a.tillNumber || "—"})` : `Paybill ${a.stkBusinessShortcode || a.shortcode || "—"}`}</p>
                    </div>
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                    <label className="flex items-center gap-1.5">
                        <button onClick={() => onToggle(!a.enabled)} className={`relative w-9 h-5 rounded-full ${a.enabled ? "bg-[#00A651]" : "bg-gray-200"}`}>
                            <span className={`absolute top-0.5 w-4 h-4 bg-white rounded-full shadow transition-all ${a.enabled ? "right-0.5" : "left-0.5"}`} />
                        </button>
                        <span className="text-[11px] font-bold text-gray-500">{a.enabled ? "Enabled" : "Disabled"}</span>
                    </label>
                    <button onClick={onEdit} className="h-8 px-3 rounded-lg border border-gray-200 text-gray-600 text-xs font-bold flex items-center gap-1"><Pencil className="w-3.5 h-3.5" /> Edit</button>
                    <button onClick={onRemove} className="h-8 w-8 rounded-lg border border-gray-200 text-rose-500 flex items-center justify-center"><Trash2 className="w-3.5 h-3.5" /></button>
                </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-gray-50">
                {!a.isDefault && <button onClick={onSetDefault} className="h-8 px-3 rounded-lg border border-gray-200 text-gray-600 text-xs font-bold flex items-center gap-1"><Star className="w-3.5 h-3.5" /> Make Default</button>}
                <button onClick={test} disabled={testing} className="h-8 px-3 rounded-lg border border-gray-200 text-gray-600 text-xs font-bold flex items-center gap-1 disabled:opacity-50">{testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />} Test OAuth</button>
                <button onClick={() => setShowStkTest(v => !v)} disabled={!a.enabled} className="h-8 px-3 rounded-lg border border-indigo-200 text-indigo-700 text-xs font-bold flex items-center gap-1 disabled:opacity-50"><Smartphone className="w-3.5 h-3.5" /> Test STK</button>
                <button onClick={registerC2B} disabled={registering} className="h-8 px-3 rounded-lg bg-[#00A651] hover:bg-[#008f46] text-white text-xs font-bold flex items-center gap-1 disabled:opacity-50">{registering ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plug className="w-3.5 h-3.5" />} Register C2B URLs</button>
                <span className={`text-[11px] font-bold ${a.registered ? "text-emerald-600" : "text-gray-400"}`}>C2B {a.registered ? "registered" : "not registered"}</span>
                {a.registered && <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600"><CheckCircle2 className="w-3.5 h-3.5" /> registered to {a.registeredShortCode || "—"}</span>}
                <button onClick={() => setShowPull(v => !v)} className="h-8 px-3 rounded-lg border border-gray-200 text-gray-600 text-xs font-bold flex items-center gap-1"><DownloadCloud className="w-3.5 h-3.5" /> Pull API</button>
                {a.pullRegistered && <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600"><CheckCircle2 className="w-3.5 h-3.5" /> Pull registered</span>}
            </div>
            {showStkTest && (
                <div className="mt-3 rounded-xl border border-indigo-100 bg-indigo-50/60 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                        <input value={stkTestPhone} onChange={e => setStkTestPhone(e.target.value)} placeholder="Test phone e.g. 0712345678" className="h-9 w-56 rounded-lg border border-gray-200 bg-white px-3 text-sm" />
                        <button onClick={sendStkTest} disabled={sendingStkTest || !a.configured} className="h-9 rounded-lg bg-indigo-600 px-3 text-xs font-bold text-white disabled:opacity-50">
                            {sendingStkTest ? "Sending…" : "Send KSh 1 prompt"}
                        </button>
                        {stkTestCheckoutId && <button onClick={checkStkTest} disabled={checkingStkTest} className="h-9 rounded-lg border border-indigo-200 bg-white px-3 text-xs font-bold text-indigo-700 disabled:opacity-50">{checkingStkTest ? "Checking…" : "Check result"}</button>}
                        <button onClick={() => { setShowStkTest(false); setStkTestStatus(""); setStkTestCheckoutId(""); }} className="h-8 w-8 rounded-lg text-gray-500"><X className="mx-auto h-4 w-4" /></button>
                    </div>
                    <p className="mt-2 text-[11px] text-indigo-800">This sends a real KSh 1 M-PESA prompt. The test is successful only after Safaricom confirms it; a charge occurs if the recipient enters their PIN.</p>
                    {stkTestStatus && <p className="mt-2 text-xs font-bold text-gray-700">{stkTestStatus}</p>}
                </div>
            )}
            {showPull && (
                <div className="mt-3 flex flex-wrap items-center gap-2 bg-gray-50 rounded-xl p-3">
                    <input value={pullNumber} onChange={e => setPullNumber(e.target.value)} placeholder="Nominated phone e.g. 0712345678" className="h-9 px-3 border border-gray-200 rounded-xl text-sm w-56" />
                    <button onClick={registerPull} disabled={registeringPull} className="h-9 px-4 rounded-xl bg-[#0E7490] hover:bg-[#0b5e74] text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50">{registeringPull ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <DownloadCloud className="w-3.5 h-3.5" />} Register Pull API</button>
                    <p className="text-[11px] text-gray-400 w-full">The nominated number must be an operator phone registered on your M-PESA org portal. Pull API is a separate Daraja product — activate it for this shortcode on the Daraja portal if registration is rejected.</p>
                </div>
            )}
        </div>
    );
}

const FIELD = "w-full h-10 px-3 border border-gray-200 rounded-lg text-sm focus:outline-none focus:border-[#00A651]";
const LABEL = "block text-[11px] font-bold text-gray-500 mb-1";

function AccountForm({ id, account, onClose, onSaved }: { id: string | null; account: any; onClose: () => void; onSaved: () => void }) {
    const [form, setForm] = useState<any>(account ? {
        name: account.name, env: account.env, shortcode: account.shortcode, tillNumber: account.tillNumber,
        stkBusinessShortcode: account.stkBusinessShortcode || account.shortcode,
        stkPartyB: account.stkPartyB || account.shortcode,
        txType: account.txType, initiator: account.initiator, enabled: account.enabled,
    } : { env: "sandbox", txType: "CustomerPayBillOnline", stkBusinessShortcode: "", stkPartyB: "", enabled: true });
    const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }));

    const save = useMutation({
        mutationFn: async () => {
            const payload: any = { ...form };
            // Keep legacy account fields in their existing C2B meaning while
            // sending explicit STK BusinessShortCode and PartyB fields.
            if (form.txType === "CustomerBuyGoodsOnline") {
                payload.shortcode = form.stkPartyB;
                payload.tillNumber = form.stkBusinessShortcode;
            } else {
                payload.shortcode = form.stkBusinessShortcode;
                payload.tillNumber = "";
            }
            ["consumerKey", "consumerSecret", "passkey", "c2bConsumerKey", "c2bConsumerSecret", "securityCredential"].forEach(k => { if (!form[k]) delete payload[k]; });
            return id ? api.put(`/integrations/mpesa/accounts/${id}`, payload) : api.post("/integrations/mpesa/accounts", payload);
        },
        onSuccess: () => { toast.success(id ? "Account updated" : "Account added"); onSaved(); },
        onError: () => toast.error("Could not save the M-PESA account."),
    });

    const secretField = (k: string, label: string, isSet: boolean) => (
        <div>
            <label className={LABEL}>{label} {isSet && <span className="text-emerald-600 font-normal">· set</span>}</label>
            <input type="password" value={form[k] || ""} onChange={e => set(k, e.target.value)} placeholder={isSet ? "•••••••• (leave blank to keep)" : ""} className={FIELD} />
        </div>
    );

    return (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
            <div className="bg-white rounded-2xl w-full max-w-2xl shadow-2xl max-h-[90vh] overflow-auto" onClick={e => e.stopPropagation()}>
                <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100 sticky top-0 bg-white">
                    <h2 className="font-black text-gray-800 flex items-center gap-2"><Smartphone className="w-5 h-5" style={{ color: "#00A651" }} /> {id ? "Edit M-PESA Account" : "Add M-PESA Account"}</h2>
                    <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X className="w-5 h-5" /></button>
                </div>
                <div className="p-5 space-y-5">
                    <div className="bg-blue-50 border border-blue-100 rounded-xl px-4 py-3 text-xs text-blue-700">
                        Get your <strong>Consumer Key</strong>, <strong>Consumer Secret</strong> and <strong>Passkey</strong> from the Safaricom Daraja portal (My Apps). Use <strong>Sandbox</strong> for testing, then switch to <strong>Production</strong> with live credentials.
                    </div>
                    <div>
                        <label className={LABEL}>Account Name</label>
                        <input value={form.name || ""} onChange={e => set("name", e.target.value)} placeholder="e.g. Tuition Paybill" className={FIELD} />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                            <label className={LABEL}>Environment</label>
                            <select value={form.env} onChange={e => set("env", e.target.value)} className={FIELD}>
                                <option value="sandbox">Sandbox (testing)</option>
                                <option value="production">Production (live)</option>
                            </select>
                        </div>
                        <div>
                            <label className={LABEL}>Transaction Type</label>
                            <select value={form.txType} onChange={e => set("txType", e.target.value)} className={FIELD}>
                                <option value="CustomerPayBillOnline">Paybill</option>
                                <option value="CustomerBuyGoodsOnline">Till / Buy Goods</option>
                            </select>
                        </div>
                        <div>
                            <label className={LABEL}>{form.txType === "CustomerBuyGoodsOnline" ? "Business Shortcode (Store / Head Office)" : "Business Shortcode (Paybill)"}</label>
                            <input value={form.stkBusinessShortcode || ""} onChange={e => set("stkBusinessShortcode", e.target.value)} placeholder={form.txType === "CustomerBuyGoodsOnline" ? "Store / head-office number" : "e.g. 174379"} className={FIELD} />
                            {form.txType === "CustomerBuyGoodsOnline" && (
                                <p className="text-[11px] text-gray-400 mt-1">Safaricom's merchant store/head-office shortcode. This is used for BusinessShortCode and the STK password.</p>
                            )}
                        </div>
                        {form.txType === "CustomerBuyGoodsOnline" && (
                            <div>
                                <label className={LABEL}>Till Number (Party B)</label>
                                <input value={form.stkPartyB || ""} onChange={e => set("stkPartyB", e.target.value)} placeholder="e.g. 5678901" className={FIELD} />
                                <p className="text-[11px] text-gray-400 mt-1">The actual Buy Goods Till that receives the payment. It can differ from the Business Shortcode above.</p>
                            </div>
                        )}
                        {secretField("consumerKey", "Consumer Key", !!account?.consumerKeyMask)}
                        {secretField("consumerSecret", "Consumer Secret", !!account?.consumerSecretSet)}
                        {secretField("passkey", "Lipa na M-PESA Passkey", !!account?.passkeySet)}
                    </div>

                    <div>
                        <p className="text-[11px] font-black uppercase text-gray-400 mb-2">C2B App (optional — only if Safaricom gave you a separate one)</p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            {secretField("c2bConsumerKey", "C2B Consumer Key", !!account?.c2bConsumerKeyMask)}
                            {secretField("c2bConsumerSecret", "C2B Consumer Secret", !!account?.c2bConsumerSecretSet)}
                        </div>
                    </div>

                    <div>
                        <p className="text-[11px] font-black uppercase text-gray-400 mb-2">Reconciliation (Transaction Status — optional)</p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div>
                                <label className={LABEL}>API Initiator Username</label>
                                <input value={form.initiator || ""} onChange={e => set("initiator", e.target.value)} placeholder="e.g. apiuser" className={FIELD} />
                            </div>
                            {secretField("securityCredential", "Security Credential", !!account?.securityCredentialSet)}
                        </div>
                    </div>
                </div>
                <div className="flex items-center justify-end gap-2 px-5 py-4 border-t border-gray-100 sticky bottom-0 bg-white">
                    <button onClick={onClose} className="h-10 px-4 rounded-xl border border-gray-200 text-gray-500 font-bold text-sm">Cancel</button>
                    <button onClick={() => save.mutate()} disabled={save.isPending} className="h-10 px-5 rounded-xl bg-[#00A651] text-white font-bold text-sm flex items-center gap-1.5 disabled:opacity-50">
                        {save.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Save
                    </button>
                </div>
            </div>
        </div>
    );
}
