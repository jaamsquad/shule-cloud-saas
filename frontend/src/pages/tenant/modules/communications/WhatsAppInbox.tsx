import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CheckCheck, Clock3, Loader2, MessageCircle, Search, Send, Settings2, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import api from "@/lib/api";

type Conversation = {
    id: string; phone: string; contactName?: string | null; lastMessage: string;
    lastMessageAt?: string; lastDirection?: "inbound" | "outbound"; unreadCount: number;
    accountProvider?: string | null;
};
type ChatMessage = {
    id: string; phone: string; text: string; direction: "inbound" | "outbound";
    status: string; messageType: string; error?: string | null; timestamp: string;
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

export default function WhatsAppInbox() {
    const qc = useQueryClient();
    const [selectedPhone, setSelectedPhone] = useState("");
    const [mobileChatOpen, setMobileChatOpen] = useState(false);
    const [search, setSearch] = useState("");
    const [draft, setDraft] = useState("");
    const endRef = useRef<HTMLDivElement>(null);

    const { data: conversations = [], isLoading, isError: conversationsError } = useQuery<Conversation[]>({
        queryKey: ["whatsapp_inbox"],
        queryFn: async () => (await api.get("/whatsapp/inbox")).data || [],
        refetchInterval: 4000,
    });
    const visibleConversations = useMemo(() => {
        const term = search.trim().toLowerCase();
        return term ? conversations.filter(c => `${c.contactName || ""} ${c.phone}`.toLowerCase().includes(term)) : conversations;
    }, [conversations, search]);
    const current = conversations.find(c => c.phone === selectedPhone);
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

    useEffect(() => {
        if (selectedPhone && conversations.length && !conversations.some(c => c.phone === selectedPhone)) {
            setSelectedPhone("");
            setMobileChatOpen(false);
        }
    }, [conversations, selectedPhone]);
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
                <Link to="/integrations/whatsapp/qr" className="h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-600 flex items-center gap-2 hover:bg-slate-50 shrink-0"><Settings2 className="w-4 h-4" /><span className="hidden sm:inline">WhatsApp settings</span></Link>
            </div>

            {channelStatus && !channelStatus.configured && <div className="mb-3 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 font-semibold shrink-0">Connect this school's WhatsApp account or explicitly select the shared ShuleCloud sender before replying. <Link to="/integrations/whatsapp/qr" className="underline font-black">Connect WhatsApp</Link></div>}
            {channelStatus?.configured && !channelStatus.enabled && <div className="mb-3 p-3 rounded-xl bg-slate-100 border border-slate-200 text-xs text-slate-700 font-semibold shrink-0">WhatsApp sending is disabled for this school. Enable its WhatsApp integration to reply. <Link to="/integrations/whatsapp/qr" className="underline font-black">Open settings</Link></div>}

            <div className="flex-1 min-h-0 rounded-2xl overflow-hidden border border-slate-200 bg-white shadow-sm flex">
                <aside className={`${mobileChatOpen ? "hidden" : "flex"} lg:flex w-full lg:w-[370px] shrink-0 border-r border-slate-200 flex-col`}>
                    <div className="bg-[#f0f2f5] p-4 border-b border-slate-200 shrink-0">
                        <div className="flex items-center justify-between mb-3">
                            <p className="text-sm font-black text-slate-800">Chats</p>
                            <span className="text-[10px] font-bold text-slate-500">{filteredTotal ? `${filteredTotal} unread` : `${conversations.length} conversations`}</span>
                        </div>
                        <div className="relative">
                            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search name or phone" className="w-full h-10 pl-9 pr-3 rounded-xl bg-white border border-slate-200 text-sm focus:outline-none focus:border-emerald-400" />
                        </div>
                    </div>
                    <div className="flex-1 overflow-y-auto">
                        {isLoading ? <div className="py-10 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-emerald-600" /></div>
                            : conversationsError ? <p className="p-6 text-center text-xs text-rose-600">Could not load WhatsApp conversations. Refresh and try again.</p>
                            : !conversations.length ? <div className="p-8 text-center"><div className="w-14 h-14 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto mb-3"><MessageCircle className="w-7 h-7" /></div><p className="text-sm font-bold text-slate-700">No conversations yet</p><p className="text-xs text-slate-400 mt-1">Messages received by your connected WhatsApp QR account or Meta API account will appear here.</p></div>
                                : visibleConversations.length === 0 ? <p className="p-6 text-center text-xs text-slate-400">No chats match your search.</p>
                                : visibleConversations.map(c => <button key={c.phone} onClick={() => { setSelectedPhone(c.phone); setMobileChatOpen(true); }} className={`w-full text-left px-4 py-3 flex items-center gap-3 border-b border-slate-100 hover:bg-slate-50 ${selectedPhone === c.phone ? "bg-[#f0f2f5]" : "bg-white"}`}>
                                    <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-800 flex items-center justify-center font-black text-lg shrink-0">{avatarText(c.contactName, c.phone)}</div>
                                    <div className="min-w-0 flex-1">
                                        <div className="flex items-center justify-between gap-2"><p className="text-sm font-bold text-slate-800 truncate">{c.contactName || `+${c.phone}`}</p><span className="text-[10px] text-slate-400 shrink-0">{timeLabel(c.lastMessageAt)}</span></div>
                                        <div className="flex items-center justify-between gap-2 mt-1"><p className="text-xs text-slate-500 truncate">{c.lastDirection === "outbound" ? "You: " : ""}{c.lastMessage}</p>{c.unreadCount > 0 && <span className="min-w-5 h-5 px-1 rounded-full bg-emerald-600 text-white text-[10px] font-black flex items-center justify-center">{c.unreadCount}</span>}</div>
                                    </div>
                                </button>)}
                    </div>
                </aside>

                <section className={`${mobileChatOpen ? "flex" : "hidden"} lg:flex flex-1 min-w-0 flex-col bg-[#efeae2]`}>
                    {current ? <>
                        <header className="h-[68px] px-3 md:px-5 bg-[#f0f2f5] border-b border-slate-200 flex items-center gap-3 shrink-0">
                            <button onClick={() => setMobileChatOpen(false)} className="lg:hidden w-9 h-9 rounded-full hover:bg-slate-200 flex items-center justify-center text-slate-600"><ArrowLeft className="w-5 h-5" /></button>
                            <div className="w-10 h-10 rounded-full bg-emerald-100 text-emerald-800 flex items-center justify-center font-black shrink-0">{avatarText(current.contactName, current.phone)}</div>
                            <div className="min-w-0"><p className="text-sm font-black text-slate-800 truncate">{current.contactName || `+${current.phone}`}</p><p className="text-[11px] text-slate-500">+{current.phone}</p></div>
                            <div className="ml-auto flex items-center gap-1.5 text-[10px] font-bold text-slate-500"><ShieldCheck className="w-4 h-4 text-emerald-600" /><span className="hidden sm:inline">{current.accountProvider === "platform_api" || current.accountProvider === "platform_qr" ? "Shared admin sender" : "School WhatsApp"}</span></div>
                        </header>
                        <div className="flex-1 min-h-0 overflow-y-auto px-3 md:px-8 py-5 space-y-2">
                            {loadingMessages && !messages.length && <div className="h-full flex items-center justify-center"><Loader2 className="w-6 h-6 animate-spin text-emerald-600" /></div>}
                            {messagesError && <div className="rounded-xl bg-rose-50 text-rose-700 text-xs text-center px-4 py-3">Could not load this conversation. Try selecting it again.</div>}
                            {!loadingMessages && !messagesError && !messages.length && <div className="h-full flex items-center justify-center"><div className="rounded-xl bg-white/90 text-slate-600 text-xs text-center px-4 py-2 shadow-sm">New messages in this conversation will appear here.</div></div>}
                            {messages.map(m => <div key={m.id} className={`flex ${m.direction === "outbound" ? "justify-end" : "justify-start"}`}>
                                <div className={`max-w-[86%] md:max-w-[72%] rounded-xl px-3 py-2 shadow-sm ${m.direction === "outbound" ? "bg-[#d9fdd3] rounded-tr-sm" : "bg-white rounded-tl-sm"}`}>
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
        </div>
    );
}
