import { FormEvent, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, Mail, MessageCircle, Send, X } from "lucide-react";
import { toast } from "sonner";
import api from "@/lib/api";

const PRIMARY = "#534AB7";
const when = (d: any) => d ? new Date(d).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";
const canSendCustomerWhatsApp = () => {
    try {
        const token = localStorage.getItem("owner_token") || "";
        const role = String(JSON.parse(atob(token.split(".")[1])).role || "").toLowerCase();
        return ["super_owner", "owner", "support", "sales"].includes(role);
    } catch { return false; }
};
type ChatSummary = { id: string; name: string; email: string; phone?: string; school?: string; unread: number; lastMessage: string; updatedAt: string };
type ChatMessage = { role: "visitor" | "owner"; senderName: string; text: string; createdAt: string };
type ChatDetail = { id: string; name: string; email: string; phone?: string; school?: string; messages: ChatMessage[] };
type WhatsAppTarget = { name: string; phone: string };

export default function OwnerMessages() {
    const qc = useQueryClient();
    const [selectedChatId, setSelectedChatId] = useState("");
    const [draft, setDraft] = useState("");
    const [whatsAppTarget, setWhatsAppTarget] = useState<WhatsAppTarget | null>(null);
    const [whatsAppDraft, setWhatsAppDraft] = useState("");
    const [whatsAppSending, setWhatsAppSending] = useState(false);
    const canWriteWhatsApp = canSendCustomerWhatsApp();
    const chatBottomRef = useRef<HTMLDivElement>(null);

    const chatsQuery = useQuery<ChatSummary[]>({
        queryKey: ["owner_customer_chats"],
        queryFn: async () => { const r = await api.get("/public/chat/owner/conversations"); return Array.isArray(r.data) ? r.data : []; },
        refetchInterval: 5000,
    });
    const chats = chatsQuery.data || [];

    useEffect(() => {
        if (chats.length && !chats.some((chat) => chat.id === selectedChatId)) setSelectedChatId(chats[0].id);
        if (!chats.length && selectedChatId) setSelectedChatId("");
    }, [chats, selectedChatId]);

    const detailQuery = useQuery<ChatDetail>({
        queryKey: ["owner_customer_chat", selectedChatId],
        queryFn: async () => (await api.get(`/public/chat/owner/conversations/${selectedChatId}`)).data,
        enabled: Boolean(selectedChatId),
        refetchInterval: 5000,
    });

    const reply = useMutation({
        mutationFn: async (message: string) => api.post(`/public/chat/owner/conversations/${selectedChatId}/messages`, { message }),
        onSuccess: async () => {
            setDraft("");
            await Promise.all([
                qc.invalidateQueries({ queryKey: ["owner_customer_chats"] }),
                qc.invalidateQueries({ queryKey: ["owner_customer_chat", selectedChatId] }),
            ]);
        },
    });

    const messagesQuery = useQuery({
        queryKey: ["owner_contact_messages"],
        queryFn: async () => { try { const r = await api.get("/owner/contact-messages"); return Array.isArray(r.data) ? r.data : []; } catch { return []; } },
    });
    const messages = messagesQuery.data || [];

    const markRead = useMutation({
        mutationFn: async (id: string) => api.patch(`/owner/contact-messages/${id}`, { status: "read" }),
        onSuccess: () => qc.invalidateQueries({ queryKey: ["owner_contact_messages"] }),
    });

    const sendReply = (event: FormEvent) => {
        event.preventDefault();
        const message = draft.trim();
        if (message) reply.mutate(message);
    };

    const openWhatsApp = (target: WhatsAppTarget) => {
        setWhatsAppTarget(target);
        setWhatsAppDraft("");
    };

    const sendWhatsApp = async (event: FormEvent) => {
        event.preventDefault();
        const message = whatsAppDraft.trim();
        if (!whatsAppTarget || !message) return;
        setWhatsAppSending(true);
        try {
            await api.post("/whatsapp/platform/send", { to: whatsAppTarget.phone, message });
            toast.success(`WhatsApp message sent to ${whatsAppTarget.name}.`);
            setWhatsAppTarget(null);
            setWhatsAppDraft("");
        } catch (cause: any) {
            toast.error(
                cause?.response?.data?.message || cause?.response?.data?.error || cause?.message ||
                "WhatsApp message could not be sent."
            );
        } finally {
            setWhatsAppSending(false);
        }
    };

    const activeChat = detailQuery.data;

    useEffect(() => {
        chatBottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }, [activeChat?.id, activeChat?.messages.length]);

    return (
        <div className="space-y-7">
            <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="flex items-center gap-2 text-sm font-black text-slate-800"><MessageCircle className="h-4 w-4" style={{ color: PRIMARY }} /> Customer chat <span className="rounded-full bg-violet-50 px-2 py-0.5 text-[10px] font-bold text-violet-700">{chats.length}</span></h3>
                    <span className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700"><span className="h-2 w-2 rounded-full bg-emerald-500" /> Landing page chat is online</span>
                </div>
                {chatsQuery.isLoading ? <div className="flex items-center justify-center rounded-xl border border-slate-200 bg-white py-12 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /></div> : chatsQuery.isError ? <div className="rounded-xl border border-red-100 bg-white p-5 text-sm text-red-600">Customer chats could not be loaded. Refresh the page and try again.</div> : chats.length === 0 ? <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-400">No customer conversations yet. New chats from the landing page will appear here.</div> : (
                    <div className="grid h-[520px] max-h-[70vh] min-h-[410px] overflow-hidden rounded-2xl border border-slate-200 bg-white md:grid-cols-[minmax(220px,0.8fr)_minmax(0,1.5fr)]">
                        <aside className="max-h-[520px] overflow-y-auto border-b border-slate-100 md:border-b-0 md:border-r">
                            {chats.map((chat) => <button type="button" key={chat.id} onClick={() => setSelectedChatId(chat.id)} className={`block w-full border-b border-slate-100 px-4 py-3 text-left transition hover:bg-slate-50 ${selectedChatId === chat.id ? "bg-violet-50/70" : ""}`}>
                                <div className="flex items-start justify-between gap-2"><span className="truncate text-sm font-bold text-slate-800">{chat.name}</span>{chat.unread > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-emerald-600 px-1.5 text-[10px] font-black text-white">{chat.unread}</span>}</div>
                                <div className="mt-0.5 truncate text-[11px] text-slate-400">{chat.school || chat.email}</div>
                                <div className="mt-1 truncate text-xs text-slate-500">{chat.lastMessage}</div>
                                <div className="mt-1 text-[10px] text-slate-400">{when(chat.updatedAt)}</div>
                            </button>)}
                        </aside>
                        <div className="flex min-h-[410px] min-w-0 flex-col">
                            {!selectedChatId ? <div className="grid flex-1 place-items-center text-sm text-slate-400">Select a conversation</div> : detailQuery.isLoading ? <div className="grid flex-1 place-items-center text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /></div> : detailQuery.isError || !activeChat ? <div className="grid flex-1 place-items-center p-5 text-sm text-red-500">This conversation could not be loaded.</div> : <>
                                <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
                                    <div className="min-w-0">
                                        <div className="truncate font-bold text-slate-800">{activeChat.name}</div>
                                        <div className="mt-0.5 truncate text-xs text-slate-500">{activeChat.email}{activeChat.phone ? ` · ${activeChat.phone}` : ""}{activeChat.school ? ` · ${activeChat.school}` : ""}</div>
                                    </div>
                                    {canWriteWhatsApp && <button type="button" disabled={!activeChat.phone} title={!activeChat.phone ? "This conversation has no phone number" : "Write to this customer on the linked WhatsApp account"} onClick={() => activeChat.phone && openWhatsApp({ name: activeChat.name, phone: activeChat.phone })} className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-emerald-200 px-3 text-xs font-bold text-emerald-700 hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-40"><MessageCircle size={15} /> WhatsApp</button>}
                                </div>
                                <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50/70 p-4">
                                    {activeChat.messages.map((message, index) => <div key={`${message.createdAt}-${index}`} className={`flex ${message.role === "owner" ? "justify-end" : "justify-start"}`}>
                                        <div className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm ${message.role === "owner" ? "rounded-br-md text-white" : "rounded-bl-md border border-slate-200 bg-white text-slate-700"}`} style={message.role === "owner" ? { background: PRIMARY } : undefined}>
                                            <div className={`mb-1 text-[10px] font-bold ${message.role === "owner" ? "text-white/75" : "text-slate-500"}`}>{message.senderName}</div>
                                            <p className="whitespace-pre-wrap break-words">{message.text}</p>
                                            <time className={`mt-1 block text-right text-[10px] ${message.role === "owner" ? "text-white/70" : "text-slate-400"}`}>{when(message.createdAt)}</time>
                                        </div>
                                    </div>)}
                                    <div ref={chatBottomRef} />
                                </div>
                                {reply.error && <div role="alert" className="px-4 pt-2 text-xs text-red-600">Reply could not be sent. Please try again.</div>}
                                <form onSubmit={sendReply} className="flex items-end gap-2 border-t border-slate-100 p-3">
                                    <textarea aria-label="Reply to customer" rows={1} maxLength={2000} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Reply to this customer…" className="max-h-28 min-h-10 flex-1 resize-y rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-violet-400" />
                                    <button type="submit" disabled={reply.isPending || !draft.trim()} className="flex h-10 shrink-0 items-center gap-2 rounded-xl px-3 text-xs font-bold text-white disabled:opacity-50" style={{ background: PRIMARY }}>{reply.isPending ? <Loader2 size={16} className="animate-spin" /> : <><Send size={15} /> Reply</>}</button>
                                </form>
                            </>}
                        </div>
                    </div>
                )}
            </section>

            <section className="space-y-3">
                <h3 className="flex items-center gap-2 text-sm font-black text-slate-800"><Mail className="h-4 w-4" style={{ color: PRIMARY }} /> Contact Messages ({messages.length})</h3>
                {messagesQuery.isLoading ? <div className="flex items-center justify-center py-14 text-slate-400"><Loader2 className="h-6 w-6 animate-spin" /></div> : messages.length === 0 ? <div className="rounded-xl bg-white p-10 text-center text-sm text-slate-400" style={{ border: "0.5px solid #e5e7eb" }}>No messages yet</div> : <div className="space-y-3">
                    {messages.map((m: any) => <div key={m._id} className={`rounded-xl bg-white p-4 ${m.status === "new" ? "ring-1 ring-[#534AB7]/20" : ""}`} style={{ border: "0.5px solid #e5e7eb" }}>
                        <div className="flex items-start justify-between gap-3"><div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2"><span className="text-sm font-bold text-slate-800">{m.name}</span>{m.school && <span className="text-[11px] text-slate-400">· {m.school}</span>}{m.status === "new" && <span className="rounded-full bg-[#534AB7]/10 px-2 py-0.5 text-[9px] font-black uppercase text-[#534AB7]">New</span>}</div>
                            <div className="mt-0.5 text-[11px] text-slate-500">{m.email}{m.phone ? ` · ${m.phone}` : ""} · {when(m.createdAt)}</div>
                            <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{m.message}</p>
                        </div><div className="flex shrink-0 flex-col gap-1.5">
                            <a href={`mailto:${m.email}`} className="flex h-8 items-center rounded-lg px-3 text-xs font-bold text-white" style={{ background: PRIMARY }}>Reply</a>
                            {canWriteWhatsApp && <button type="button" disabled={!m.phone} title={!m.phone ? "No phone number was provided" : "Write to this contact on the linked WhatsApp account"} onClick={() => m.phone && openWhatsApp({ name: m.name || "contact", phone: m.phone })} className="flex h-8 items-center justify-center gap-1 rounded-lg border border-emerald-200 px-3 text-xs font-bold text-emerald-700 hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-40"><MessageCircle className="h-3.5 w-3.5" /> WhatsApp</button>}
                            {m.status === "new" && <button onClick={() => markRead.mutate(m._id)} className="flex h-8 items-center gap-1 rounded-lg px-3 text-xs font-bold text-slate-600" style={{ border: "0.5px solid #e5e7eb" }}><Check className="h-3.5 w-3.5" /> Read</button>}
                        </div></div>
                    </div>)}
                </div>}
            </section>

            {whatsAppTarget && <div className="fixed inset-0 z-[150] flex items-center justify-center bg-slate-950/45 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !whatsAppSending) setWhatsAppTarget(null); }}>
                <section role="dialog" aria-modal="true" aria-labelledby="owner-whatsapp-title" className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
                    <div className="flex items-start justify-between gap-4">
                        <div>
                            <h3 id="owner-whatsapp-title" className="flex items-center gap-2 text-lg font-black text-slate-800"><MessageCircle className="h-5 w-5 text-emerald-700" /> Write on WhatsApp</h3>
                            <p className="mt-1 text-sm text-slate-500">To {whatsAppTarget.name} · {whatsAppTarget.phone}</p>
                        </div>
                        <button type="button" disabled={whatsAppSending} aria-label="Close WhatsApp composer" onClick={() => setWhatsAppTarget(null)} className="rounded-full p-2 text-slate-400 hover:bg-slate-100"><X size={18} /></button>
                    </div>
                    <p className="mt-4 rounded-xl bg-emerald-50 px-3 py-2.5 text-xs text-emerald-800">This message will be sent from the WhatsApp account linked in Owner WhatsApp settings.</p>
                    <form onSubmit={sendWhatsApp} className="mt-4 space-y-3">
                        <label className="block text-xs font-bold text-slate-600">Message<textarea autoFocus required maxLength={4096} rows={5} value={whatsAppDraft} onChange={(event) => setWhatsAppDraft(event.target.value)} placeholder={`Write a message to ${whatsAppTarget.name}…`} className="mt-1.5 w-full resize-y rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100" /></label>
                        <div className="flex items-center justify-between gap-3">
                            <span className="text-xs text-slate-400">{whatsAppDraft.length}/4096</span>
                            <button type="submit" disabled={whatsAppSending || !whatsAppDraft.trim()} className="flex h-10 items-center gap-2 rounded-xl bg-emerald-700 px-4 text-sm font-bold text-white hover:bg-emerald-800 disabled:opacity-50">{whatsAppSending ? <Loader2 size={16} className="animate-spin" /> : <Send size={15} />} Send WhatsApp</button>
                        </div>
                    </form>
                </section>
            </div>}
        </div>
    );
}
