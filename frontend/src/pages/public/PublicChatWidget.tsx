import { FormEvent, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageCircle, Send, X, Loader2, CircleCheck, ArrowLeft } from "lucide-react";
import api from "@/lib/api";

type ChatSession = { id: string; accessToken: string; name: string; email: string; phone?: string };
type ChatMessage = { role: "visitor" | "owner"; senderName: string; text: string; createdAt: string };
type ChatConversation = { id: string; status: string; messages: ChatMessage[] };
const STORAGE_KEY = "shulecloud_public_chat";
const visitorHeaders = (accessToken: string) => ({ headers: { "x-chat-token": accessToken } });

export default function PublicChatWidget() {
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState<ChatSession | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [school, setSchool] = useState("");
  const [firstMessage, setFirstMessage] = useState("");
  const [reply, setReply] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();

  useEffect(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) setSession(JSON.parse(stored) as ChatSession);
    } catch {
      localStorage.removeItem(STORAGE_KEY);
    }
  }, []);

  const conversationQuery = useQuery<ChatConversation>({
    queryKey: ["public-customer-chat", session?.id],
    queryFn: async () => (await api.get(`/public/chat/conversations/${session!.id}`, visitorHeaders(session!.accessToken))).data,
    enabled: Boolean(open && session),
    refetchInterval: open && session ? 4000 : false,
    retry: false,
  });

  useEffect(() => {
    if (open && session) bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [open, session, conversationQuery.data?.messages.length]);

  const startConversation = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setSending(true);
    try {
      const response = await api.post("/public/chat/conversations", { name, email, phone, school, message: firstMessage });
      const nextSession: ChatSession = { id: response.data.id, accessToken: response.data.accessToken, name: name.trim(), email: email.trim(), phone: phone.trim() };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(nextSession));
      setSession(nextSession);
      setFirstMessage("");
    } catch (cause: any) {
      setError(cause?.response?.data?.message || "We couldn't start the conversation. Please try again.");
    } finally {
      setSending(false);
    }
  };

  const sendReply = async (event: FormEvent) => {
    event.preventDefault();
    const text = reply.trim();
    if (!text || !session) return;
    setError("");
    setSending(true);
    try {
      await api.post(`/public/chat/conversations/${session.id}/messages`, { message: text }, visitorHeaders(session.accessToken));
      setReply("");
      await queryClient.invalidateQueries({ queryKey: ["public-customer-chat", session.id] });
    } catch (cause: any) {
      setError(cause?.response?.data?.message || "Your message could not be sent. Please try again.");
    } finally {
      setSending(false);
    }
  };

  const startNewConversation = () => {
    localStorage.removeItem(STORAGE_KEY);
    setSession(null);
    setError("");
  };

  return (
    <div className="fixed bottom-5 right-5 z-[100] flex flex-col items-end gap-3 font-sans">
      {open && <section className="flex max-h-[min(680px,calc(100vh_-_112px))] w-[min(390px,calc(100vw_-_32px))] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl" aria-label="Chat with ShuleCloud">
        <header className="flex items-center justify-between gap-3 bg-emerald-700 px-4 py-3.5 text-white">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/15"><MessageCircle size={20} /></span>
            <div className="min-w-0">
              <div className="font-bold leading-tight">ShuleCloud support</div>
              <div className="mt-1 flex items-center gap-1.5 text-xs text-emerald-50"><span className="h-2 w-2 rounded-full bg-lime-300" /> We’re online</div>
            </div>
          </div>
          <button type="button" aria-label="Close chat" onClick={() => setOpen(false)} className="rounded-full p-2 hover:bg-white/15"><X size={19} /></button>
        </header>

        {!session ? <form onSubmit={startConversation} className="space-y-3 overflow-y-auto p-4">
          <div className="rounded-xl bg-emerald-50 p-3 text-sm text-slate-700">Tell us how to reach you and our team will reply here.</div>
          <label className="block text-xs font-semibold text-slate-600">Your name<input required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100" autoComplete="name" /></label>
          <label className="block text-xs font-semibold text-slate-600">Email address<input required type="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100" autoComplete="email" /></label>
          <label className="block text-xs font-semibold text-slate-600">Phone number *<input required type="tel" maxLength={40} value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="e.g. +254 712 345 678" className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100" autoComplete="tel" /></label>
          <label className="block text-xs font-semibold text-slate-600">School name <span className="font-normal text-slate-400">(optional)</span><input maxLength={160} value={school} onChange={(event) => setSchool(event.target.value)} className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100" /></label>
          <label className="block text-xs font-semibold text-slate-600">How can we help?<textarea required maxLength={2000} rows={3} value={firstMessage} onChange={(event) => setFirstMessage(event.target.value)} className="mt-1.5 w-full resize-y rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100" /></label>
          {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
          <button disabled={sending} className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 text-sm font-bold text-white transition hover:bg-emerald-800 disabled:opacity-60">{sending ? <Loader2 size={17} className="animate-spin" /> : <><span>Start conversation</span><Send size={16} /></>}</button>
        </form> : <>
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5 text-xs text-slate-500">
            <span className="truncate">Chatting as <b className="text-slate-700">{session.name}</b></span>
            <button type="button" onClick={startNewConversation} className="shrink-0 text-emerald-700 hover:underline">New chat</button>
          </div>
          <div className="min-h-40 flex-1 space-y-3 overflow-y-auto bg-slate-50 p-4">
            {conversationQuery.isLoading ? <div className="flex justify-center py-8 text-slate-400"><Loader2 className="animate-spin" /></div> : conversationQuery.isError ? <div className="py-6 text-center text-sm text-slate-500">This conversation could not be loaded. Start a new chat to contact us.<button type="button" onClick={startNewConversation} className="mt-2 block w-full text-emerald-700 underline">Start a new conversation</button></div> : (conversationQuery.data?.messages || []).map((message, index) => <div key={`${message.createdAt}-${index}`} className={`flex ${message.role === "visitor" ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm shadow-sm ${message.role === "visitor" ? "rounded-br-md bg-emerald-700 text-white" : "rounded-bl-md border border-slate-200 bg-white text-slate-700"}`}>
                {message.role === "owner" && <div className="mb-1 text-[10px] font-bold text-emerald-700">{message.senderName}</div>}
                <p className="whitespace-pre-wrap break-words">{message.text}</p>
                <time className={`mt-1 block text-right text-[10px] ${message.role === "visitor" ? "text-emerald-100" : "text-slate-400"}`}>{new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>
              </div>
            </div>)}
            <div ref={bottomRef} />
          </div>
          {error && <p role="alert" className="px-4 pt-2 text-xs text-red-600">{error}</p>}
          <form onSubmit={sendReply} className="flex items-end gap-2 border-t border-slate-100 p-3">
            <textarea aria-label="Your message" rows={1} maxLength={2000} value={reply} onChange={(event) => setReply(event.target.value)} placeholder="Write a message…" className="max-h-24 min-h-10 flex-1 resize-y rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-emerald-600" />
            <button disabled={sending || !reply.trim()} aria-label="Send message" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-700 text-white disabled:opacity-50">{sending ? <Loader2 size={17} className="animate-spin" /> : <Send size={17} />}</button>
          </form>
        </>}
      </section>}

      <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} className="group flex items-center gap-3 rounded-full border border-emerald-100 bg-white py-2 pl-3 pr-4 text-left shadow-lg transition hover:-translate-y-0.5 hover:shadow-xl">
        <span className="relative grid h-11 w-11 place-items-center rounded-full bg-emerald-700 text-white"><MessageCircle size={21} />{!open && <span className="absolute right-0 top-0 h-3 w-3 rounded-full border-2 border-white bg-lime-400" />}</span>
        <span className="leading-tight"><span className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700"><CircleCheck size={13} /> We’re online</span><span className="mt-0.5 block text-sm font-bold text-slate-800">{open ? "Continue chat" : "Start conversation"}</span></span>
        {open && <ArrowLeft size={15} className="ml-1 rotate-180 text-slate-400" />}
      </button>
    </div>
  );
}
