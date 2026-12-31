import { Home, Eye, EyeOff, Save, Mail, Key, RefreshCcw, ExternalLink, Loader2, Search, Lock, MessageSquare, ShieldCheck, ShieldOff } from "lucide-react";
import { useState } from "react";
import UsernameInput from "@/components/UsernameInput";
import { useItems } from "@/hooks/useItems";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";
import { toast } from "sonner";

function generatePassword(id: string): string {
    const clean = id?.replace(/[^a-zA-Z0-9]/g, "").toLowerCase() || "staff";
    return `shule@${clean}`;
}

function generateUsername(id: string, name: string): string {
    if (id) return id;
    return name?.toLowerCase().replace(/\s+/g, ".").slice(0, 15) || "staff";
}

// The school's own login page, as seen from this very browser tab (same subdomain
// the admin is on right now) — the one address that will actually work for staff.
const schoolLoginLink = () => `${window.location.origin}/login`;

function credentialsSmsText(staff: any, username: string, password: string): string {
    const name = staff.employeeName || staff.name || "there";
    return `Hi ${name}, here are your staff portal login details — Username: ${username}, Password: ${password}. Login at: ${schoolLoginLink()}`;
}

export default function StaffManageLogin() {
    const queryClient = useQueryClient();
    const { items: staffList = [], isLoading } = useItems("staff");
    const [searchTerm, setSearchTerm] = useState("");
    const [roleFilter, setRoleFilter] = useState("all");
    const [waSending, setWaSending] = useState(false);
    const [visiblePasswords, setVisiblePasswords] = useState<Record<string, boolean>>({});
    const [editValues, setEditValues] = useState<Record<string, { username: string; password: string }>>({});

    const filtered = (staffList as any[]).filter((s: any) => {
        const name = (s.employeeName || s.name || "").toLowerCase();
        const matchSearch = name.includes(searchTerm.toLowerCase()) || (s.nationalId || "").toLowerCase().includes(searchTerm.toLowerCase());
        const matchRole = roleFilter === "all" || (s.designation || "").toLowerCase() === roleFilter.toLowerCase();
        return matchSearch && matchRole;
    });

    const togglePassword = (id: string) => setVisiblePasswords(p => ({ ...p, [id]: !p[id] }));

    const getDisplayValue = (staff: any, field: "username" | "password") => {
        const edit = editValues[staff._id];
        if (edit && edit[field] !== undefined) return edit[field];
        return field === "username" ? (staff.portalUsername || "") : (staff.portalPassword || "");
    };

    const setFieldValue = (staffId: string, field: "username" | "password", value: string) => {
        setEditValues(p => ({ ...p, [staffId]: { ...p[staffId], [field]: value } }));
    };

    const saveMut = useMutation({
        mutationFn: async (staff: any) => {
            const edit = editValues[staff._id] || {};
            const username = edit.username !== undefined ? edit.username : staff.portalUsername;
            const password = edit.password !== undefined ? edit.password : staff.portalPassword;
            return api.patch(`/staff/${staff._id}/portal-credentials`, { portalUsername: username, portalPassword: password, credentialsGenerated: true });
        },
        onSuccess: (_, staff) => {
            queryClient.invalidateQueries({ queryKey: ["staff"] });
            setEditValues(p => { const n = { ...p }; delete n[staff._id]; return n; });
            toast.success("Credentials saved!");
        },
        onError: (e: any) => toast.error(e?.response?.data?.message || "Failed to save"),
    });

    const generateMut = useMutation({
        mutationFn: async (staff: any) => {
            const username = generateUsername(staff.nationalId || staff._id.slice(-6), staff.employeeName || staff.name || "staff");
            const password = generatePassword(staff.nationalId || staff._id.slice(-6));
            return api.patch(`/staff/${staff._id}/portal-credentials`, { portalUsername: username, portalPassword: password, credentialsGenerated: true });
        },
        onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["staff"] }); toast.success("Credentials generated!"); },
    });

    const resetMut = useMutation({
        mutationFn: async (staff: any) => {
            const password = generatePassword(staff.nationalId || staff._id.slice(-6));
            return api.patch(`/staff/${staff._id}/portal-credentials`, { portalPassword: password });
        },
        onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["staff"] }); toast.success("Password reset!"); },
    });

    const accessMut = useMutation({
        mutationFn: async ({ staff, enabled }: { staff: any; enabled: boolean }) =>
            api.patch(`/staff/${staff._id}/portal-credentials`, { portalLoginEnabled: enabled }),
        onSuccess: (_result, { enabled }) => {
            queryClient.invalidateQueries({ queryKey: ["staff"] });
            toast.success(enabled ? "Staff login restored" : "Staff login restricted");
        },
        onError: (e: any) => toast.error(e?.response?.data?.message || "Could not update staff login access"),
    });

    const bulkGenerate = () => {
        const ungenerated = (staffList as any[]).filter((s: any) => !s.portalUsername);
        if (!ungenerated.length) { toast.info("All staff already have credentials"); return; }
        ungenerated.forEach((s: any) => generateMut.mutate(s));
        toast.success(`Generating credentials for ${ungenerated.length} staff...`);
    };

    const smsMut = useMutation({
        mutationFn: async (staff: any) => {
            if (!staff.phone) throw new Error("No phone number on file for this staff member");
            if (!staff.portalUsername || !staff.portalPassword) throw new Error("Generate or save credentials for this staff member first");
            const message = credentialsSmsText(staff, staff.portalUsername, staff.portalPassword);
            return api.post("/communications/sms/send", { to: staff.phone, message });
        },
        onSuccess: () => toast.success("Login details sent by SMS!"),
        onError: (e: any) => toast.error(e?.response?.data?.message || e?.message || "Failed to send SMS"),
    });

    const smsAll = () => {
        const recipients = (staffList as any[]).filter((s: any) => s.phone && s.portalUsername && s.portalPassword);
        if (!recipients.length) { toast.info("No staff with both a phone number and saved credentials"); return; }
        recipients.forEach((s: any) => smsMut.mutate(s));
        toast.success(`Sending login details by SMS to ${recipients.length} staff...`);
    };

    const sendWhatsApp = async (staff: any) => {
        if (!staff.phone) { toast.error("No phone number on file for this staff member"); return; }
        if (!staff.portalUsername || !staff.portalPassword) { toast.error("Generate or save credentials for this staff member first"); return; }
        try {
            const message = credentialsSmsText(staff, staff.portalUsername, staff.portalPassword);
            const r = (await api.post("/communications/whatsapp/send", { to: [staff.phone], message })).data;
            toast.success(r.pendingApproval ? "Login details submitted for WhatsApp approval." : `Login details sent by WhatsApp${r.failed ? ` (${r.failed} failed)` : ""}.`);
        } catch (e: any) { toast.error(e?.response?.data?.message || "Failed to send WhatsApp message"); }
    };

    const whatsappAll = async () => {
        const recipients = (staffList as any[]).filter((s: any) => s.phone && s.portalUsername && s.portalPassword);
        if (!recipients.length) { toast.info("No staff with both a phone number and saved credentials"); return; }
        setWaSending(true);
        try {
            let pending = 0, sent = 0, failed = 0;
            // Credentials are personalized, so send one approved/direct message per staff member.
            for (let i = 0; i < recipients.length; i += 5) {
                const batch = await Promise.allSettled(recipients.slice(i, i + 5).map(async staff => {
                    const message = credentialsSmsText(staff, staff.portalUsername, staff.portalPassword);
                    return (await api.post("/communications/whatsapp/send", { to: [staff.phone], message })).data;
                }));
                for (const result of batch) {
                    if (result.status === "rejected") { failed++; continue; }
                    if (result.value.pendingApproval) pending++;
                    else { sent += result.value.sent || 0; failed += result.value.failed || 0; }
                }
            }
            const parts = [`${sent} sent`, `${failed} failed`];
            if (pending) parts.push(`${pending} pending admin approval`);
            (failed && !sent ? toast.warning : toast.success)(`WhatsApp login details: ${parts.join(" · ")}.`);
        } catch (e: any) { toast.error(e?.response?.data?.message || "Failed to send WhatsApp login details"); }
        finally { setWaSending(false); }
    };

    const designations = [...new Set((staffList as any[]).map((s: any) => s.designation).filter(Boolean))];

    return (
        <div className="flex-1 bg-[#f4f7f6] min-h-screen flex flex-col">
            {/* Header */}
            <div className="bg-white border-b border-gray-100 px-6 py-4 flex items-center justify-between shadow-sm z-10 m-4 rounded-xl">
                <div className="flex items-center gap-2">
                    <span className="font-bold text-gray-800 text-sm">Employees</span>
                    <span className="text-gray-300">/</span>
                    <Home className="w-4 h-4 text-gray-500" />
                    <span className="text-gray-500 font-medium text-sm">Manage Login</span>
                </div>
                <a href="/login" target="_blank" rel="noopener noreferrer"
                    className="flex items-center gap-2 h-9 px-4 bg-[#5C67F2] hover:bg-indigo-600 text-white font-black text-[10px] uppercase tracking-widest rounded-xl transition-all shadow-md shadow-indigo-100">
                    <ExternalLink className="w-3.5 h-3.5" /> Open Staff Portal ↗
                </a>
            </div>

            <div className="p-6 pt-0 flex flex-col gap-5">
                {/* Top: search bar (horizontal) */}
                <div className="w-full bg-white rounded-2xl shadow-sm border border-gray-100 p-4 mt-4">
                    <div className="flex flex-col md:flex-row md:items-end gap-3">
                        <div className="flex items-center gap-2 text-slate-700"><Search className="w-4 h-4 text-[#5C67F2]" /><span className="font-black text-sm">Search</span></div>
                        <div className="flex-1">
                            <label className="block text-[9px] font-black text-[#5C67F2] uppercase tracking-widest mb-1">Search Staff</label>
                            <input type="text" placeholder="Name or ID…" value={searchTerm} onChange={e => setSearchTerm(e.target.value)}
                                className="w-full h-10 px-4 border border-slate-200 rounded-xl focus:outline-none focus:border-[#5C67F2] text-sm text-slate-700" />
                        </div>
                        <div className="w-full md:w-56">
                            <label className="block text-[9px] font-black text-[#5C67F2] uppercase tracking-widest mb-1">Designation</label>
                            <select value={roleFilter} onChange={e => setRoleFilter(e.target.value)} className="w-full h-10 px-4 border border-slate-200 rounded-xl focus:outline-none focus:border-[#5C67F2] text-sm text-slate-700 bg-white">
                                <option value="all">All Roles</option>
                                {designations.map((d: any) => <option key={d} value={d}>{d}</option>)}
                            </select>
                        </div>
                        <button onClick={bulkGenerate} className="h-10 px-6 bg-[#5C67F2] hover:bg-indigo-600 text-white font-black text-[9px] uppercase tracking-widest rounded-xl flex items-center justify-center gap-2 transition-all shadow-md">
                            <Key className="w-3.5 h-3.5" /> Generate All
                        </button>
                        <button onClick={smsAll} className="h-10 px-6 bg-teal-600 hover:bg-teal-700 text-white font-black text-[9px] uppercase tracking-widest rounded-xl flex items-center justify-center gap-2 transition-all shadow-md">
                            <MessageSquare className="w-3.5 h-3.5" /> SMS All
                        </button>
                        <button onClick={whatsappAll} disabled={waSending} className="h-10 px-6 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-black text-[9px] uppercase tracking-widest rounded-xl flex items-center justify-center gap-2 transition-all shadow-md">
                            <MessageSquare className="w-3.5 h-3.5" /> {waSending ? "Sending…" : "WhatsApp All"}
                        </button>
                    </div>
                </div>

                {/* Table */}
                <div className="w-full bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
                    <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                            <thead>
                                <tr className="bg-slate-50 border-b border-slate-100 text-[10px] font-black uppercase text-slate-400 tracking-wider">
                                    <th className="py-4 px-4">ID</th>
                                    <th className="py-4 px-4">Staff Name</th>
                                    <th className="py-4 px-4">Role</th>
                                    <th className="py-4 px-4 w-44">Portal Username</th>
                                    <th className="py-4 px-4 w-48">Password</th>
                                    <th className="py-4 px-4 text-center">Actions</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                                {isLoading ? (
                                    <tr><td colSpan={6} className="py-12 text-center text-slate-400 text-xs font-bold uppercase"><Loader2 className="w-5 h-5 animate-spin mx-auto text-[#5C67F2] mb-2" />Loading staff...</td></tr>
                                ) : filtered.length === 0 ? (
                                    <tr><td colSpan={6} className="py-12 text-center text-slate-400 text-xs font-bold uppercase">No staff found</td></tr>
                                ) : filtered.map((s: any) => (
                                    <tr key={s._id} className="hover:bg-slate-50/50 transition-colors">
                                        <td className="py-3 px-4 font-bold text-slate-500">{s.nationalId || s._id?.slice(-6)}</td>
                                        <td className="py-3 px-4 font-black text-slate-800">{s.employeeName || s.name}<span className={`block mt-1 text-[9px] uppercase tracking-wide ${s.portalLoginEnabled === false ? "text-rose-600" : "text-emerald-600"}`}>{s.portalLoginEnabled === false ? "Login restricted" : "Login allowed"}</span></td>
                                        <td className="py-3 px-4 font-bold text-slate-600">{s.designation || "Staff"}</td>
                                        {/* Username — real-time uniqueness check */}
                                        <td className="py-3 px-4">
                                            <div className="relative pt-1">
                                                <div className="absolute -top-1 left-3 w-4 h-4 bg-[#868DF4] rounded-full flex items-center justify-center z-10 text-white text-[8px]">@</div>
                                                <UsernameInput
                                                    value={getDisplayValue(s, "username")}
                                                    onChange={v => setFieldValue(s._id, "username", v)}
                                                    excludeId={s._id}
                                                    excludeType="staff"
                                                    placeholder="Set username..."
                                                />
                                            </div>
                                        </td>
                                        {/* Password */}
                                        <td className="py-3 px-4">
                                            <div className="relative">
                                                <div className="absolute -top-2 left-3 w-4 h-4 bg-[#868DF4] rounded-full flex items-center justify-center z-10 text-white text-[8px]"><Lock className="w-2.5 h-2.5" /></div>
                                                <input type={visiblePasswords[s._id] ? "text" : "password"}
                                                    value={getDisplayValue(s, "password")} onChange={e => setFieldValue(s._id, "password", e.target.value)}
                                                    className="w-full h-9 px-3 pr-9 border border-slate-200 rounded-xl focus:outline-none focus:border-[#5C67F2] text-xs font-bold text-slate-700"
                                                    placeholder="Set password..." />
                                                <button onClick={() => togglePassword(s._id)} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700">
                                                    {visiblePasswords[s._id] ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                                                </button>
                                            </div>
                                        </td>
                                        {/* Actions */}
                                        <td className="py-3 px-4">
                                            <div className="flex items-center justify-center gap-2">
                                                <button onClick={() => accessMut.mutate({ staff: s, enabled: s.portalLoginEnabled === false })} disabled={accessMut.isPending}
                                                    title={s.portalLoginEnabled === false ? "Restore staff login" : "Restrict staff login"}
                                                    className={`h-8 px-2 rounded-xl border flex items-center gap-1 text-[9px] font-black uppercase transition-colors ${s.portalLoginEnabled === false ? "bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-100" : "bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-100"}`}>
                                                    {s.portalLoginEnabled === false ? <ShieldCheck className="w-3.5 h-3.5" /> : <ShieldOff className="w-3.5 h-3.5" />}
                                                    {s.portalLoginEnabled === false ? "Allow" : "Restrict"}
                                                </button>
                                                <button onClick={() => saveMut.mutate(s)} title="Save credentials"
                                                    className="w-8 h-8 bg-emerald-50 hover:bg-emerald-100 text-emerald-600 border border-emerald-100 rounded-xl flex items-center justify-center transition-colors">
                                                    {saveMut.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                                                </button>
                                                <button onClick={() => resetMut.mutate(s)} title="Reset password"
                                                    className="w-8 h-8 bg-amber-50 hover:bg-amber-100 text-amber-600 border border-amber-100 rounded-xl flex items-center justify-center transition-colors">
                                                    <RefreshCcw className="w-3.5 h-3.5" />
                                                </button>
                                                {!s.portalUsername && (
                                                    <button onClick={() => generateMut.mutate(s)} title="Generate credentials"
                                                        className="w-8 h-8 bg-indigo-50 hover:bg-indigo-100 text-indigo-600 border border-indigo-100 rounded-xl flex items-center justify-center transition-colors">
                                                        <Key className="w-3.5 h-3.5" />
                                                    </button>
                                                )}
                                                {s.portalUsername && s.portalPassword && (
                                                    <button onClick={() => smsMut.mutate(s)} title={s.phone ? "SMS login details" : "No phone number on file"} disabled={!s.phone}
                                                        className="w-8 h-8 bg-teal-50 hover:bg-teal-100 text-teal-600 border border-teal-100 rounded-xl flex items-center justify-center transition-colors disabled:opacity-40 disabled:cursor-not-allowed">
                                                        <MessageSquare className="w-3.5 h-3.5" />
                                                    </button>
                                                )}
                                                {s.portalUsername && s.portalPassword && (
                                                    <button onClick={() => sendWhatsApp(s)} title={s.phone ? "WhatsApp login details" : "No phone number on file"} disabled={!s.phone}
                                                        className="w-8 h-8 bg-emerald-50 hover:bg-emerald-100 text-emerald-600 border border-emerald-100 rounded-xl flex items-center justify-center transition-colors disabled:opacity-40 disabled:cursor-not-allowed">
                                                        <MessageSquare className="w-3.5 h-3.5" />
                                                    </button>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    {!isLoading && (
                        <div className="px-4 py-3 border-t border-slate-100 text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                            Showing {filtered.length} of {(staffList as any[]).length} staff · {(staffList as any[]).filter((s: any) => s.portalUsername).length} have credentials
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
