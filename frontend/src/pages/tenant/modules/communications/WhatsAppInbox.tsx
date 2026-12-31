import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CheckCheck, Clock3, Loader2, MessageCircle, Search, Send, Settings2, ShieldCheck, Plus, UsersRound, UserRoundPlus, GraduationCap, Wallet, X, } from "lucide-react";
import { toast } from "sonner";
import api from "@/lib/api";

type Conversation = {
    id: string; phone: string; contactName?: string | null; lastMessage: string;
    lastMessageAt?: string; lastDirection?: "inbound" | "outbound"; unreadCount: number;
    accountProvider?: string | null;
    isGroup?: boolean; groupName?: string | null; chatJid?: string | null; chatJidAlt?: string | null; participants?: number;
};
type ChatMessage = {
    id: string; phone: string; text: string; direction: "inbound" | "outbound";
    status: string; messageType: string; error?: string | null; timestamp: string;
    senderName?: string | null; senderJid?: string | null; senderJidAlt?: string | null;
};

const timeLabel = (value?: string) => {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    const today = new Date();
    return date.toDateString() === today.toDateString()
        ? date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
        : date.toLocaleDateString([], { day: "numeric", month: "short" });
};
const avatarText = (name?: string | null, phone?: string) => (name || phone || "WA").trim().slice(0, 1).toUpperCase();
const normalizePhone = (value: string) => {
    let phone = value.replace(/\D/g, "");
    if (phone.startsWith("0")) phone = `254${phone.slice(1)}`;
    else if (/^[17]/.test(phone) && phone.length === 9) phone = `254${phone}`;
    return phone;
};

export default function WhatsAppInbox() {
    const qc = useQueryClient();
    const [selectedPhone, setSelectedPhone] = useState("");
    const [mobileChatOpen, setMobileChatOpen] = useState(false);
    const [search, setSearch] = useState("");
    const [draft, setDraft] = useState("");
    const [showGroups, setShowGroups] = useState(false);
    const [newMessageOpen, setNewMessageOpen] = useState(false);
    const [newPhone, setNewPhone] = useState("");
    const [newName, setNewName] = useState("");
    const [newDraft, setNewDraft] = useState("");
    const [saveNewContact, setSaveNewContact] = useState(true);
    const [saveContactOpen, setSaveContactOpen] = useState(false);
    const [contactNameDraft, setContactNameDraft] = useState("");
    const [resultsOpen, setResultsOpen] = useState(false);
    const [feeBalanceOpen, setFeeBalanceOpen] = useState(false);
    const [studentSearch, setStudentSearch] = useState("");
    const [selectedStudent, setSelectedStudent] = useState<any>(null);
    const [resultYear, setResultYear] = useState("");
    const [resultTerm, setResultTerm] = useState("");
    const [selectedResultIds, setSelectedResultIds] = useState<string[]>([]);
    const endRef = useRef<HTMLDivElement>(null);

    const { data: conversations = [], isLoading, isError: conversationsError } = useQuery<Conversation[]>({
        queryKey: ["whatsapp_inbox"],
        queryFn: async () => (await api.get("/whatsapp/inbox")).data || [],
        refetchInterval: 4000,
    });
    const { data: groups = [], isLoading: groupsLoading, isError: groupsError, refetch: refetchGroups } = useQuery<Conversation[]>({
        queryKey: ["whatsapp_inbox_groups"],
        queryFn: async () => (await api.get("/whatsapp/inbox/groups")).data || [],
        enabled: showGroups,
        staleTime: 30_000,
    });
    const visibleConversations = useMemo(() => {
        const term = search.trim().toLowerCase();
        const rows = showGroups ? groups : conversations.filter(c => !c.isGroup);
        return term ? rows.filter(c => `${c.groupName || ""} ${c.contactName || ""} ${c.phone}`.toLowerCase().includes(term)) : rows;
    }, [conversations, groups, search, showGroups]);
    const current = visibleConversations.find(c => c.phone === selectedPhone)
        || conversations.find(c => c.phone === selectedPhone)
        || groups.find(c => c.phone === selectedPhone);
    const { data: messages = [], isLoading: loadingMessages, isError: messagesError } = useQuery<ChatMessage[]>({
        queryKey: ["whatsapp_messages", selectedPhone],
        queryFn: async () => (await api.get(`/whatsapp/inbox/${encodeURIComponent(selectedPhone)}/messages`)).data || [],
        enabled: !!selectedPhone,
        refetchInterval: 2500,
    });
    const { data: channelStatus } = useQuery<any>({
        queryKey: ["whatsapp_channel_status"],
        queryFn: async () => (await api.get("/communications/status")).data?.whatsapp,
        staleTime: 30_000,
    });
    const { data: students = [], isLoading: studentsLoading } = useQuery<any[]>({
        queryKey: ["whatsapp_result_students", studentSearch],
        queryFn: async () => (await api.get("/communications/contacts", { params: { type: "students", q: studentSearch } })).data || [],
        enabled: (resultsOpen || feeBalanceOpen) && studentSearch.trim().length >= 2,
        staleTime: 15_000,
    });
    const { data: studentResultData, isLoading: studentResultsLoading, isError: studentResultsError } = useQuery<any>({
        queryKey: ["whatsapp_student_results", selectedPhone, selectedStudent?.id],
        queryFn: async () => (await api.get(`/whatsapp/inbox/${encodeURIComponent(selectedPhone)}/results`, { params: { studentId: selectedStudent.id } })).data,
        enabled: resultsOpen && !!selectedStudent?.id,
        staleTime: 15_000,
    });
    const { data: feeBalanceSummary, isLoading: feeBalanceLoading, isError: feeBalanceError } = useQuery<any>({
        queryKey: ["whatsapp_fee_balance", selectedPhone, selectedStudent?.id],
        queryFn: async () => (await api.get(`/whatsapp/inbox/${encodeURIComponent(selectedPhone)}/fee-balance`, { params: { studentId: selectedStudent.id } })).data,
        enabled: feeBalanceOpen && !!selectedStudent?.id,
        staleTime: 5_000,
    });
    const resultExams = useMemo(() => {
        const rows = Array.isArray(studentResultData?.exams) ? studentResultData.exams : [];
        return rows.filter((exam: any) => {
            const year = String(exam.year || "");
            const term = String(exam.term || "");
            return (!resultYear || year === resultYear) && (!resultTerm || term.toLowerCase() === resultTerm.toLowerCase());
        });
    }, [studentResultData, resultYear, resultTerm]);
    const resultYears = useMemo(() => [...new Set((studentResultData?.exams || []).map((exam: any) => String(exam.year || "")).filter(Boolean))].sort().reverse(), [studentResultData]);
    const resultTerms = useMemo(() => [...new Set((studentResultData?.exams || [])
        .filter((exam: any) => !resultYear || String(exam.year || "") === resultYear)
        .map((exam: any) => String(exam.term || "")).filter(Boolean))].sort(), [studentResultData, resultYear]);
    const resultGroups = useMemo(() => {
        const groups = new Map<string, any[]>();
        for (const exam of resultExams) {
            const className = String(exam.className || "Class not recorded");
            groups.set(className, [...(groups.get(className) || []), exam]);
        }
        return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
    }, [resultExams]);
    const visibleResultIds = resultExams.map((exam: any) => String(exam.examId));
    const allVisibleResultsSelected = visibleResultIds.length > 0 && visibleResultIds.every(id => selectedResultIds.includes(id));

    useEffect(() => {
        if (selectedPhone && !groupsLoading && conversations.length && !conversations.some(c => c.phone === selectedPhone) && !groups.some(c => c.phone === selectedPhone)) {
            setSelectedPhone("");
            setMobileChatOpen(false);
        }
    }, [conversations, groups, groupsLoading, selectedPhone]);
    useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages.length, selectedPhone]);

    const reply = useMutation({
        mutationFn: async (message: string) => (await api.post(`/whatsapp/inbox/${encodeURIComponent(selectedPhone)}/reply`, { message })).data,
        onSuccess: async (result: any) => {
            setDraft("");
            if (result.failed) toast.warning(`Reply sent with ${result.failed} delivery failure(s).`);
            await Promise.all([
                qc.invalidateQueries({ queryKey: ["whatsapp_messages", selectedPhone] }),
                qc.invalidateQueries({ queryKey: ["whatsapp_inbox"] }),
            ]);
        },
        onError: (e: any) => toast.error(e?.response?.data?.message || "Could not send WhatsApp reply"),
    });

    const startConversation = useMutation({
        mutationFn: async () => {
            const phone = normalizePhone(newPhone);
            const message = newDraft.trim();
            if (phone.length < 8 || phone.length > 15) throw new Error("Enter a valid international phone number.");
            if (!message) throw new Error("Write a message first.");
            const response = (await api.post("/communications/whatsapp/send", { to: [phone], message })).data;
            if (response?.pendingApproval) return { phone, pendingApproval: true };
            if (!response?.sent) throw new Error(response?.results?.find((item: any) => item.error)?.error || "The WhatsApp provider could not send this message.");
            if (saveNewContact && newName.trim()) await api.post(`/whatsapp/inbox/${encodeURIComponent(phone)}/contact`, { name: newName.trim() });
            return { phone, pendingApproval: false };
        },
        onSuccess: async ({ phone, pendingApproval }) => {
            if (pendingApproval) toast.success("Message submitted for admin approval.");
            else {
                toast.success("WhatsApp message sent.");
                setSelectedPhone(phone); setMobileChatOpen(true);
                await Promise.all([qc.invalidateQueries({ queryKey: ["whatsapp_inbox"] }), qc.invalidateQueries({ queryKey: ["whatsapp_messages", phone] })]);
            }
            setNewMessageOpen(false); setNewPhone(""); setNewName(""); setNewDraft("");
        },
        onError: (e: any) => toast.error(e?.response?.data?.message || e?.message || "Could not send WhatsApp message"),
    });

    const saveContact = useMutation({
        mutationFn: async () => (await api.post(`/whatsapp/inbox/${encodeURIComponent(selectedPhone)}/contact`, { name: contactNameDraft.trim() })).data,
        onSuccess: async () => {
            toast.success("Contact saved."); setSaveContactOpen(false); setContactNameDraft("");
            await qc.invalidateQueries({ queryKey: ["whatsapp_inbox"] });
        },
        onError: (e: any) => toast.error(e?.response?.data?.message || "Could not save contact"),
    });

    const sendResult = useMutation({
        mutationFn: async () => {
            if (!current || !selectedStudent || !selectedResultIds.length) throw new Error("Choose at least one exam record first.");
            return (await api.post(`/whatsapp/inbox/${encodeURIComponent(current.phone)}/results`, {
                studentId: selectedStudent.id, examIds: selectedResultIds,
            })).data;
        },
        onSuccess: async (result: any) => {
            if (result.failed) toast.warning(`Sent ${result.sent} of ${result.total} result messages. ${result.failed} failed.`);
            else toast.success(`${result.records} exam result record(s) sent for ${result.studentName}.`);
            setResultsOpen(false); setSelectedStudent(null); setStudentSearch(""); setSelectedResultIds([]);
            await Promise.all([qc.invalidateQueries({ queryKey: ["whatsapp_messages", selectedPhone] }), qc.invalidateQueries({ queryKey: ["whatsapp_inbox"] })]);
        },
        onError: (e: any) => toast.error(e?.response?.data?.message || "Could not send the selected result"),
    });

    const sendFeeBalance = useMutation({
        mutationFn: async () => {
            if (!current || !selectedStudent) throw new Error("Choose a student first.");
            return (await api.post(`/whatsapp/inbox/${encodeURIComponent(current.phone)}/fee-balance`, { studentId: selectedStudent.id })).data;
        },
        onSuccess: async (result: any) => {
            toast.success(`${result.studentName}'s fee balance was sent.`);
            setFeeBalanceOpen(false); setSelectedStudent(null); setStudentSearch("");
            await Promise.all([qc.invalidateQueries({ queryKey: ["whatsapp_messages", selectedPhone] }), qc.invalidateQueries({ queryKey: ["whatsapp_inbox"] })]);
        },
        onError: (e: any) => toast.error(e?.response?.data?.message || "Could not send the selected fee balance"),
    });

    const filteredTotal = useMemo(() => conversations.reduce((n, c) => n + (c.unreadCount || 0), 0), [conversations]);
    const sendReply = () => {
        const message = draft.trim();
        if (!message || reply.isPending || !channelStatus?.enabled) return;
        reply.mutate(message);
    };

    return (
        <div className="p-2 sm:p-4 md:p-6 max-w-[1500px] mx-auto h-[calc(100dvh-5rem)] min-h-[320px] lg:h-[calc(100vh-5.5rem)] lg:min-h-[560px] flex flex-col">
            <div className="flex items-center justify-between gap-3 mb-4 shrink-0">
                <div>
                    <h1 className="text-xl md:text-2xl font-black text-slate-900 flex items-center gap-2"><MessageCircle className="w-6 h-6 text-emerald-600" /> WhatsApp Inbox</h1>
                    <p className="text-xs md:text-sm text-slate-500 mt-1">Read parent messages and reply from your school's selected WhatsApp account.</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                    <button onClick={() => setNewMessageOpen(true)} className="h-9 px-3 rounded-xl bg-emerald-600 text-white text-xs font-black flex items-center gap-2 hover:bg-emerald-700"><Plus className="w-4 h-4" /><span className="hidden sm:inline">New message</span></button>
                    <Link to="/integrations/whatsapp/qr" className="h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-600 flex items-center gap-2 hover:bg-slate-50"><Settings2 className="w-4 h-4" /><span className="hidden sm:inline">WhatsApp settings</span></Link>
                </div>
            </div>

            {channelStatus && !channelStatus.configured && <div className="mb-3 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 font-semibold shrink-0">Connect this school's WhatsApp account or explicitly select the shared ShuleCloud sender before replying. <Link to="/integrations/whatsapp/qr" className="underline font-black">Connect WhatsApp</Link></div>}
            {channelStatus?.configured && !channelStatus.enabled && <div className="mb-3 p-3 rounded-xl bg-slate-100 border border-slate-200 text-xs text-slate-700 font-semibold shrink-0">WhatsApp sending is disabled for this school. Enable its WhatsApp integration to reply. <Link to="/integrations/whatsapp/qr" className="underline font-black">Open settings</Link></div>}

            <div className="flex-1 min-h-0 rounded-2xl overflow-hidden border border-slate-200 bg-white shadow-sm flex">
                <aside className={`${mobileChatOpen ? "hidden" : "flex"} lg:flex w-full lg:w-[370px] shrink-0 border-r border-slate-200 flex-col`}>
                    <div className="bg-[#f0f2f5] p-4 border-b border-slate-200 shrink-0">
                        <div className="flex items-center justify-between gap-2 mb-3">
                            <div className="flex items-center gap-1">
                                <button onClick={() => setShowGroups(false)} className={`px-2.5 py-1 rounded-lg text-xs font-black ${!showGroups ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"}`}>Chats</button>
                                <button onClick={() => { setShowGroups(true); void refetchGroups(); }} className={`px-2.5 py-1 rounded-lg text-xs font-black flex items-center gap-1 ${showGroups ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"}`}><UsersRound className="w-3.5 h-3.5" /> Groups</button>
                            </div>
                            <span className="text-[10px] font-bold text-slate-500">{showGroups ? `${groups.length} groups` : filteredTotal ? `${filteredTotal} unread` : `${conversations.filter(c => !c.isGroup).length} conversations`}</span>
                        </div>
                        <div className="relative">
                            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search name or phone" className="w-full h-10 pl-9 pr-3 rounded-xl bg-white border border-slate-200 text-sm focus:outline-none focus:border-emerald-400" />
                        </div>
                    </div>
                    <div className="flex-1 overflow-y-auto">
                        {showGroups && groupsLoading ? <div className="py-10 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-emerald-600" /></div>
                            : showGroups && groupsError ? <div className="p-6 text-center"><p className="text-xs text-rose-600">Could not load groups from the connected QR account.</p><button onClick={() => void refetchGroups()} className="mt-2 text-xs font-bold text-emerald-700">Try again</button></div>
                            : isLoading ? <div className="py-10 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-emerald-600" /></div>
                            : conversationsError ? <p className="p-6 text-center text-xs text-rose-600">Could not load WhatsApp conversations. Refresh and try again.</p>
                            : !visibleConversations.length ? <div className="p-8 text-center"><div className="w-14 h-14 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto mb-3">{showGroups ? <UsersRound className="w-7 h-7" /> : <MessageCircle className="w-7 h-7" />}</div><p className="text-sm font-bold text-slate-700">{showGroups ? "No groups found" : "No conversations yet"}</p><p className="text-xs text-slate-400 mt-1">{showGroups ? "Connect this school's QR account to list the groups it has joined." : "Messages received by your connected WhatsApp account appear here."}</p></div>
                                : visibleConversations.length === 0 ? <p className="p-6 text-center text-xs text-slate-400">No chats match your search.</p>
                                : visibleConversations.map(c => <button key={c.phone} onClick={() => { setSelectedPhone(c.phone); setMobileChatOpen(true); }} className={`w-full text-left px-4 py-3 flex items-center gap-3 border-b border-slate-100 hover:bg-slate-50 ${selectedPhone === c.phone ? "bg-[#f0f2f5]" : "bg-white"}`}>
                                    <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-800 flex items-center justify-center font-black text-lg shrink-0">{c.isGroup ? <UsersRound className="w-5 h-5" /> : avatarText(c.contactName, c.phone)}</div>
                                    <div className="min-w-0 flex-1">
                                        <div className="flex items-center justify-between gap-2"><p className="text-sm font-bold text-slate-800 truncate">{c.groupName || c.contactName || `+${c.phone}`}</p><span className="text-[10px] text-slate-400 shrink-0">{timeLabel(c.lastMessageAt)}</span></div>
                                        <div className="flex items-center justify-between gap-2 mt-1"><p className="text-xs text-slate-500 truncate">{c.lastDirection === "outbound" ? "You: " : ""}{c.lastMessage}</p>{c.unreadCount > 0 && <span className="min-w-5 h-5 px-1 rounded-full bg-emerald-600 text-white text-[10px] font-black flex items-center justify-center">{c.unreadCount}</span>}</div>
                                    </div>
                                </button>)}
                    </div>
                </aside>

                <section className={`${mobileChatOpen ? "flex" : "hidden"} lg:flex flex-1 min-w-0 flex-col bg-[#efeae2]`}>
                    {current ? <>
                        <header className="min-h-[68px] px-3 md:px-5 py-2 bg-[#f0f2f5] border-b border-slate-200 flex items-center gap-3 shrink-0">
                            <button onClick={() => setMobileChatOpen(false)} className="lg:hidden w-9 h-9 rounded-full hover:bg-slate-200 flex items-center justify-center text-slate-600"><ArrowLeft className="w-5 h-5" /></button>
                            <div className="w-10 h-10 rounded-full bg-emerald-100 text-emerald-800 flex items-center justify-center font-black shrink-0">{current.isGroup ? <UsersRound className="w-5 h-5" /> : avatarText(current.contactName, current.phone)}</div>
                            <div className="min-w-0"><p className="text-sm font-black text-slate-800 truncate">{current.groupName || current.contactName || `+${current.phone}`}</p><p className="text-[11px] text-slate-500">{current.isGroup ? `${current.participants || "Group"} participants` : `+${current.phone}`}</p></div>
                            {!current.isGroup && !current.contactName && <button onClick={() => { setContactNameDraft(""); setSaveContactOpen(true); }} className="h-8 px-2 rounded-lg bg-white border border-slate-200 text-[10px] font-bold text-slate-600 flex items-center gap-1"><UserRoundPlus className="w-3.5 h-3.5" /><span className="hidden sm:inline">Save contact</span></button>}
                            {!current.isGroup && <button onClick={() => { setResultsOpen(true); setFeeBalanceOpen(false); setSelectedStudent(null); setStudentSearch(""); setResultYear(""); setResultTerm(""); setSelectedResultIds([]); }} className="h-8 px-2 rounded-lg bg-white border border-slate-200 text-[10px] font-bold text-slate-600 flex items-center gap-1"><GraduationCap className="w-3.5 h-3.5" /><span className="hidden sm:inline">Send result</span></button>}
                            {!current.isGroup && <button onClick={() => { setFeeBalanceOpen(true); setResultsOpen(false); setSelectedStudent(null); setStudentSearch(""); }} className="h-8 px-2 rounded-lg bg-white border border-slate-200 text-[10px] font-bold text-slate-600 flex items-center gap-1" title="Send fee balance"><Wallet className="w-3.5 h-3.5" /><span className="hidden sm:inline">Fee balance</span></button>}
                            <div className="ml-auto hidden md:flex items-center gap-1.5 text-[10px] font-bold text-slate-500"><ShieldCheck className="w-4 h-4 text-emerald-600" /><span>{current.accountProvider === "platform_api" || current.accountProvider === "platform_qr" ? "Shared admin sender" : "School WhatsApp"}</span></div>
                        </header>
                        <div className="flex-1 min-h-0 overflow-y-auto px-3 md:px-8 py-5 space-y-2">
                            {loadingMessages && !messages.length && <div className="h-full flex items-center justify-center"><Loader2 className="w-6 h-6 animate-spin text-emerald-600" /></div>}
                            {messagesError && <div className="rounded-xl bg-rose-50 text-rose-700 text-xs text-center px-4 py-3">Could not load this conversation. Try selecting it again.</div>}
                            {!loadingMessages && !messagesError && !messages.length && <div className="h-full flex items-center justify-center"><div className="rounded-xl bg-white/90 text-slate-600 text-xs text-center px-4 py-2 shadow-sm">New messages in this conversation will appear here.</div></div>}
                            {messages.map(m => <div key={m.id} className={`flex ${m.direction === "outbound" ? "justify-end" : "justify-start"}`}>
                                <div className={`max-w-[86%] md:max-w-[72%] rounded-xl px-3 py-2 shadow-sm ${m.direction === "outbound" ? "bg-[#d9fdd3] rounded-tr-sm" : "bg-white rounded-tl-sm"}`}>
                                    {current.isGroup && <p className={`text-[10px] font-bold mb-1 ${m.direction === "outbound" ? "text-emerald-800" : "text-indigo-700"}`}>{m.direction === "outbound" ? "You" : m.senderName || (m.senderJidAlt || m.senderJid ? `+${String(m.senderJidAlt || m.senderJid).split("@")[0].split(":")[0]}` : "Group participant")}</p>}
                                    <p className="text-sm text-slate-800 whitespace-pre-wrap break-words">{m.text || `[${m.messageType} message]`}</p>
                                    <div className="flex items-center justify-end gap-1 mt-1 text-[9px] text-slate-500"><span>{timeLabel(m.timestamp)}</span>{m.direction === "outbound" && (m.status === "failed" ? <span className="text-rose-600 font-bold">Failed</span> : m.status === "read" || m.status === "delivered" ? <CheckCheck className="w-3.5 h-3.5 text-sky-600" /> : m.status === "sent" ? <CheckCheck className="w-3.5 h-3.5" /> : <Clock3 className="w-3 h-3" />)}</div>
                                    {m.error && <p className="text-[10px] text-rose-600 mt-1">{m.error}</p>}
                                </div>
                            </div>)}
                            <div ref={endRef} />
                        </div>
                        <div className="px-3 md:px-5 py-3 bg-[#f0f2f5] border-t border-slate-200 shrink-0">
                            <div className="flex items-end gap-2">
                                <textarea value={draft} onChange={e => setDraft(e.target.value.slice(0, 4096))} onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && window.matchMedia("(min-width: 1024px)").matches) { e.preventDefault(); sendReply(); } }} rows={1} placeholder={channelStatus?.enabled ? "Type a message" : "Enable WhatsApp sending to reply"} disabled={!channelStatus?.enabled} className="flex-1 max-h-32 min-h-11 resize-y py-3 px-4 rounded-2xl bg-white border border-slate-200 text-sm focus:outline-none focus:border-emerald-400 disabled:bg-slate-100 disabled:cursor-not-allowed" />
                                <button onClick={sendReply} disabled={!draft.trim() || reply.isPending || !channelStatus?.enabled} className="w-11 h-11 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center disabled:opacity-40 shrink-0" title="Send WhatsApp reply">{reply.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}</button>
                            </div>
                            <p className="text-[9px] text-slate-400 mt-1.5 ml-2"><span className="hidden lg:inline">Enter to send · Shift+Enter for a new line</span><span className="lg:hidden">Tap send to reply · Enter adds a new line</span></p>
                        </div>
                    </> : <div className="hidden lg:flex flex-1 items-center justify-center text-center bg-[#f0f2f5]"><div className="max-w-sm px-8"><div className="w-20 h-20 rounded-full bg-emerald-50 flex items-center justify-center mx-auto mb-4"><MessageCircle className="w-10 h-10 text-emerald-600" /></div><h2 className="text-lg font-light text-slate-700">WhatsApp Web for your school</h2><p className="text-xs text-slate-500 mt-2">Select a conversation to read messages and reply. Incoming messages from your connected QR account or Meta API account appear here.</p></div></div>}
                </section>
            </div>

            {newMessageOpen && <div className="fixed inset-0 z-[80] bg-slate-950/50 p-3 flex items-center justify-center" onMouseDown={e => { if (e.target === e.currentTarget) setNewMessageOpen(false); }}>
                <form onSubmit={e => { e.preventDefault(); startConversation.mutate(); }} className="w-full max-w-lg rounded-2xl bg-white shadow-2xl p-5 sm:p-6 space-y-4">
                    <div className="flex items-center justify-between"><div><h2 className="text-lg font-black text-slate-900">New WhatsApp message</h2><p className="text-xs text-slate-500 mt-1">Start a chat using the connected school WhatsApp sender.</p></div><button type="button" onClick={() => setNewMessageOpen(false)} className="w-9 h-9 rounded-full hover:bg-slate-100 flex items-center justify-center"><X className="w-5 h-5" /></button></div>
                    <label className="block text-xs font-bold text-slate-600">Phone number<input value={newPhone} onChange={e => setNewPhone(e.target.value)} placeholder="Eg 254712345678" className="mt-1.5 w-full h-11 rounded-xl border border-slate-200 px-3 text-sm font-normal focus:outline-none focus:border-emerald-500" autoFocus /></label>
                    <label className="block text-xs font-bold text-slate-600">Contact name (optional)<input value={newName} onChange={e => setNewName(e.target.value)} placeholder="Save a name for this contact" className="mt-1.5 w-full h-11 rounded-xl border border-slate-200 px-3 text-sm font-normal focus:outline-none focus:border-emerald-500" /></label>
                    <label className="block text-xs font-bold text-slate-600">Message<textarea value={newDraft} onChange={e => setNewDraft(e.target.value.slice(0, 4096))} rows={4} placeholder="Write your message" className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-normal focus:outline-none focus:border-emerald-500 resize-y" /></label>
                    {!!newName.trim() && <label className="flex items-center gap-2 text-xs text-slate-600"><input type="checkbox" checked={saveNewContact} onChange={e => setSaveNewContact(e.target.checked)} className="accent-emerald-600" />Save this number as a contact</label>}
                    <button type="submit" disabled={startConversation.isPending || !newPhone.trim() || !newDraft.trim()} className="w-full h-11 rounded-xl bg-emerald-700 text-white font-black text-sm flex items-center justify-center gap-2 disabled:opacity-50">{startConversation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}Send message</button>
                </form>
            </div>}

            {saveContactOpen && current && <div className="fixed inset-0 z-[80] bg-slate-950/50 p-3 flex items-center justify-center" onMouseDown={e => { if (e.target === e.currentTarget) setSaveContactOpen(false); }}>
                <form onSubmit={e => { e.preventDefault(); saveContact.mutate(); }} className="w-full max-w-sm rounded-2xl bg-white shadow-2xl p-5 space-y-4">
                    <div className="flex items-center justify-between"><h2 className="text-lg font-black text-slate-900">Save contact</h2><button type="button" onClick={() => setSaveContactOpen(false)} className="w-9 h-9 rounded-full hover:bg-slate-100 flex items-center justify-center"><X className="w-5 h-5" /></button></div>
                    <p className="text-xs text-slate-500">+{current.phone}</p>
                    <input value={contactNameDraft} onChange={e => setContactNameDraft(e.target.value)} placeholder="Contact name" className="w-full h-11 rounded-xl border border-slate-200 px-3 text-sm focus:outline-none focus:border-emerald-500" autoFocus />
                    <button type="submit" disabled={saveContact.isPending || !contactNameDraft.trim()} className="w-full h-11 rounded-xl bg-emerald-700 text-white font-black text-sm disabled:opacity-50">{saveContact.isPending ? "Saving…" : "Save contact"}</button>
                </form>
            </div>}

            {feeBalanceOpen && current && <div className="fixed inset-0 z-[80] bg-slate-950/50 p-3 flex items-center justify-center" onMouseDown={e => { if (e.target === e.currentTarget) setFeeBalanceOpen(false); }}>
                <div className="w-full max-w-xl max-h-[90dvh] overflow-y-auto rounded-2xl bg-white shadow-2xl p-5 sm:p-6 space-y-4">
                    <div className="flex items-center justify-between gap-3"><div><h2 className="text-lg font-black text-slate-900">Send fee balance</h2><p className="text-xs text-slate-500 mt-1">To {current.contactName || `+${current.phone}`}</p></div><button onClick={() => setFeeBalanceOpen(false)} className="w-9 h-9 rounded-full hover:bg-slate-100 flex items-center justify-center"><X className="w-5 h-5" /></button></div>
                    <label className="block text-xs font-bold text-slate-600">Search student<input value={studentSearch} onChange={e => { setStudentSearch(e.target.value); setSelectedStudent(null); }} placeholder="Type a student name" className="mt-1.5 w-full h-11 rounded-xl border border-slate-200 px-3 text-sm font-normal focus:outline-none focus:border-emerald-500" /></label>
                    {studentSearch.trim().length >= 2 && <div className="max-h-36 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">{studentsLoading ? <p className="p-3 text-xs text-slate-400">Searching…</p> : students.length ? students.map((student: any) => <button key={student.id} onClick={() => { setSelectedStudent(student); setStudentSearch(student.name); setSelectedResultIds([]); setResultYear(""); setResultTerm(""); }} className={`w-full text-left p-3 hover:bg-emerald-50 ${selectedStudent?.id === student.id ? "bg-emerald-50" : ""}`}><p className="text-sm font-bold text-slate-800">{student.name}</p><p className="text-[11px] text-slate-500">{student.meta || student.role}</p></button>) : <p className="p-3 text-xs text-slate-400">No student matches by name, admission number or registration number.</p>}</div>}
                    {!selectedStudent && <p className="rounded-xl bg-slate-50 p-3 text-xs text-slate-500">Choose the student whose current outstanding balance you want to send.</p>}
                    {selectedStudent && feeBalanceLoading && <div className="rounded-xl border border-slate-200 p-4 text-sm text-slate-500 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin text-emerald-600" />Loading current fee balance…</div>}
                    {selectedStudent && feeBalanceError && <p className="rounded-xl bg-rose-50 p-3 text-xs text-rose-700">Could not load this balance. Confirm you have finance permission and this chat matches a saved parent or student phone.</p>}
                    {selectedStudent && feeBalanceSummary && <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                        <div><p className="text-sm font-black text-slate-800">{feeBalanceSummary.studentName}</p><p className="text-xs text-slate-500">{[feeBalanceSummary.admissionNo, feeBalanceSummary.className].filter(Boolean).join(" · ") || "Student"}</p></div>
                        <div className="grid grid-cols-2 gap-2 text-xs"><div className="rounded-lg bg-white p-3"><p className="text-slate-500">Total billed</p><p className="font-bold text-slate-800">KES {Number(feeBalanceSummary.billed || 0).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p></div><div className="rounded-lg bg-white p-3"><p className="text-slate-500">Payments recorded</p><p className="font-bold text-slate-800">KES {Number(feeBalanceSummary.paid || 0).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p></div><div className="rounded-lg bg-white p-3"><p className="text-slate-500">Available fee credit</p><p className="font-bold text-slate-800">KES {Number(feeBalanceSummary.feeCredit || 0).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p></div><div className="rounded-lg bg-emerald-50 p-3"><p className="text-emerald-700">Outstanding balance</p><p className="font-black text-emerald-800">KES {Number(feeBalanceSummary.balance || 0).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p></div></div>
                        <p className="text-[11px] text-slate-500">{feeBalanceSummary.outstandingInvoices || 0} outstanding invoice(s). The amount shown includes available fee credit.</p>
                    </div>}
                    <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800">For privacy, only staff with finance permission can send this, and the chat number must match a parent or student phone saved for the selected student.</p>
                    <button onClick={() => sendFeeBalance.mutate()} disabled={!selectedStudent || !feeBalanceSummary || feeBalanceLoading || sendFeeBalance.isPending} className="w-full h-11 rounded-xl bg-emerald-700 text-white font-black text-sm flex items-center justify-center gap-2 disabled:opacity-50">{sendFeeBalance.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}Send fee balance in this chat</button>
                </div>
            </div>}

            {resultsOpen && current && <div className="fixed inset-0 z-[80] bg-slate-950/50 p-3 flex items-center justify-center" onMouseDown={e => { if (e.target === e.currentTarget) setResultsOpen(false); }}>
                <div className="w-full max-w-xl max-h-[90dvh] overflow-y-auto rounded-2xl bg-white shadow-2xl p-5 sm:p-6 space-y-4">
                    <div className="flex items-center justify-between gap-3"><div><h2 className="text-lg font-black text-slate-900">Send student results</h2><p className="text-xs text-slate-500 mt-1">To {current.contactName || `+${current.phone}`}</p></div><button onClick={() => setResultsOpen(false)} className="w-9 h-9 rounded-full hover:bg-slate-100 flex items-center justify-center"><X className="w-5 h-5" /></button></div>
                    <label className="block text-xs font-bold text-slate-600">Search student<input value={studentSearch} onChange={e => { setStudentSearch(e.target.value); setSelectedStudent(null); setSelectedResultIds([]); }} placeholder="Name, admission no. or reg no." className="mt-1.5 w-full h-11 rounded-xl border border-slate-200 px-3 text-sm font-normal focus:outline-none focus:border-emerald-500" /></label>
                    {studentSearch.trim().length >= 2 && <div className="max-h-36 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">{studentsLoading ? <p className="p-3 text-xs text-slate-400">Searching…</p> : students.length ? students.map((student: any) => <button key={student.id} onClick={() => { setSelectedStudent(student); setStudentSearch(student.name); setSelectedResultIds([]); setResultYear(""); setResultTerm(""); }} className={`w-full text-left p-3 hover:bg-emerald-50 ${selectedStudent?.id === student.id ? "bg-emerald-50" : ""}`}><p className="text-sm font-bold text-slate-800">{student.name}</p><p className="text-[11px] text-slate-500">{student.meta || student.role}</p></button>) : <p className="p-3 text-xs text-slate-400">No student matches by name, admission number or registration number.</p>}</div>}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <label className="block text-xs font-bold text-slate-600">Academic year<select value={resultYear} onChange={e => { setResultYear(e.target.value); setResultTerm(""); setSelectedResultIds([]); }} disabled={!selectedStudent} className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal disabled:bg-slate-50"><option value="">All years</option>{resultYears.map((year: any) => <option key={year} value={year}>{year}</option>)}</select></label>
                        <label className="block text-xs font-bold text-slate-600">Term<select value={resultTerm} onChange={e => { setResultTerm(e.target.value); setSelectedResultIds([]); }} disabled={!selectedStudent} className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal disabled:bg-slate-50"><option value="">All terms</option>{resultTerms.map((term: any) => <option key={term} value={term}>{term}</option>)}</select></label>
                    </div>
                    {selectedStudent && <section className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                            <div><p className="text-xs font-bold text-slate-700">Published exam records</p><p className="mt-0.5 text-[11px] text-slate-500">{resultExams.length} record(s) shown across {resultGroups.length} class(es)</p></div>
                            {visibleResultIds.length > 0 && <button type="button" onClick={() => setSelectedResultIds(allVisibleResultsSelected ? selectedResultIds.filter(id => !visibleResultIds.includes(id)) : [...new Set([...selectedResultIds, ...visibleResultIds])])} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:border-emerald-300">{allVisibleResultsSelected ? "Clear shown" : "Select all shown"}</button>}
                        </div>
                        {studentResultsLoading ? <div className="flex items-center gap-2 py-6 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />Loading exam records…</div> : studentResultsError ? <p className="rounded-lg bg-red-50 p-3 text-xs text-red-700">Exam records could not be loaded. Try again.</p> : resultGroups.length === 0 ? <p className="rounded-lg bg-white p-4 text-center text-sm text-slate-500">No published exam records match these filters.</p> : <div className="max-h-64 space-y-3 overflow-y-auto pr-1">{resultGroups.map(([className, exams]) => <div key={className} className="overflow-hidden rounded-xl border border-slate-200 bg-white"><h3 className="border-b border-slate-100 bg-slate-50 px-3 py-2 text-xs font-black uppercase tracking-wide text-slate-600">{className}</h3><div className="divide-y divide-slate-100">{exams.map((exam: any) => { const id = String(exam.examId); const checked = selectedResultIds.includes(id); return <label key={id} className="flex cursor-pointer items-start gap-3 p-3 hover:bg-emerald-50/50"><input type="checkbox" checked={checked} onChange={() => setSelectedResultIds(checked ? selectedResultIds.filter(value => value !== id) : [...selectedResultIds, id])} className="mt-0.5 h-4 w-4 rounded accent-emerald-700" /><span className="min-w-0 flex-1"><span className="block text-sm font-bold text-slate-800">{exam.examTitle || "Exam"}</span><span className="mt-1 block text-[11px] text-slate-500">{[exam.year, exam.term].filter(Boolean).join(" · ") || "Year or term not recorded"} · {exam.subjectCount || 0} subjects{exam.meanPercent != null ? ` · ${Number(exam.meanPercent).toFixed(1)}%` : ""}{exam.meanGrade ? ` · ${exam.meanGrade}` : ""}</span></span></label>; })}</div></div>)}</div>}
                    </section>}
                    <p className="rounded-xl bg-slate-50 p-3 text-xs text-slate-500">Only published results can be sent. Choose one or more records; the selected results will be sent to this one-to-one chat.</p>
                    <button onClick={() => sendResult.mutate()} disabled={!selectedStudent || !selectedResultIds.length || studentResultsLoading || studentResultsError || sendResult.isPending} className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 text-sm font-black text-white disabled:opacity-50">{sendResult.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}Send {selectedResultIds.length || "selected"} result record{selectedResultIds.length === 1 ? "" : "s"} in this chat</button>
                </div>
            </div>}
        </div>
    );
}
