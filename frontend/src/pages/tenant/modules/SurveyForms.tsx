import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, BarChart3, BookOpenCheck, Building2, Check, CirclePause, CirclePlay, ClipboardList, Copy, ExternalLink, Eye, FileText, Loader2, MessageCircle, Plus, QrCode, Search, Send, Sparkles, Star, Trash2, UsersRound, X } from "lucide-react";
import { toast } from "sonner";
import api from "@/lib/api";
import { currentTenantSubdomain } from "@/lib/portal";
import { createBrandedSurveyQr } from "@/lib/brandedSurveyQr";
import type { SurveyQuestion, SurveyQuestionType, SurveyRecord, SurveySchoolBrand } from "@/lib/surveys";

type Tab = "builder" | "templates" | "surveys";
type Template = { title: string; description: string; category: string; icon: typeof Star; color: string; questions: Array<Pick<SurveyQuestion, "label" | "type" | "required" | "options">> };

const templates: Template[] = [
  { title: "Customer satisfaction", description: "Understand how families and visitors experience your school.", category: "Customer feedback", icon: Star, color: "#f59e0b", questions: [
    { label: "How satisfied are you with your experience with our school?", type: "rating", required: true, options: [] },
    { label: "What did you contact or visit the school about?", type: "single_choice", required: true, options: ["Admissions", "Fees and payments", "Teaching and learning", "Student support", "Other"] },
    { label: "What went well?", type: "long_text", required: false, options: [] },
    { label: "What could we improve?", type: "long_text", required: false, options: [] },
  ] },
  { title: "Parent and guardian feedback", description: "Gather feedback on communication, learning and student support.", category: "Families", icon: UsersRound, color: "#4976e8", questions: [
    { label: "How clear and timely is school communication?", type: "rating", required: true, options: [] },
    { label: "Which area would you like us to improve?", type: "multiple_choice", required: true, options: ["Learning progress updates", "Communication", "Student wellbeing", "Fees information", "School events"] },
    { label: "How can we better support your child?", type: "long_text", required: false, options: [] },
  ] },
  { title: "Education and learning experience", description: "Learn what helps students feel supported and ready to learn.", category: "Education", icon: BookOpenCheck, color: "#148961", questions: [
    { label: "Do you feel supported in your learning?", type: "yes_no", required: true, options: [] },
    { label: "Rate the learning experience this term.", type: "rating", required: true, options: [] },
    { label: "What would make learning better for you?", type: "long_text", required: false, options: [] },
  ] },
  { title: "School event feedback", description: "Collect practical feedback after meetings, events and activities.", category: "Events", icon: MessageCircle, color: "#8b5cf6", questions: [
    { label: "Which event are you giving feedback about?", type: "short_text", required: true, options: [] },
    { label: "How would you rate the event overall?", type: "rating", required: true, options: [] },
    { label: "What should we keep or change for next time?", type: "long_text", required: false, options: [] },
  ] },
  { title: "Staff experience", description: "Give staff a clear, confidential way to share workplace feedback.", category: "People", icon: Building2, color: "#0f8d92", questions: [
    { label: "How supported do you feel in your role?", type: "rating", required: true, options: [] },
    { label: "Which area needs attention?", type: "single_choice", required: true, options: ["Resources", "Communication", "Workload", "Professional development", "Other"] },
    { label: "Share any suggestions for school leadership.", type: "long_text", required: false, options: [] },
  ] },
  { title: "Quick suggestion box", description: "A short, open form for ideas and concerns from your community.", category: "General feedback", icon: Sparkles, color: "#e87942", questions: [
    { label: "What would you like to share with the school?", type: "long_text", required: true, options: [] },
    { label: "Would you like someone to follow up?", type: "yes_no", required: false, options: [] },
  ] },
];

const questionTypes: Array<{ type: SurveyQuestionType; label: string; detail: string; icon: typeof FileText }> = [
  { type: "short_text", label: "Short answer", detail: "One line of text", icon: FileText },
  { type: "long_text", label: "Long answer", detail: "Open response", icon: ClipboardList },
  { type: "single_choice", label: "Single choice", detail: "Choose one option", icon: Check },
  { type: "multiple_choice", label: "Multiple choice", detail: "Choose all that apply", icon: Check },
  { type: "rating", label: "Rating scale", detail: "Rate from 1 to 5", icon: Star },
  { type: "yes_no", label: "Yes / No", detail: "Simple binary answer", icon: Check },
];

const makeId = () => globalThis.crypto?.randomUUID?.() || `question-${Date.now()}-${Math.random().toString(16).slice(2)}`;
const makeQuestion = (type: SurveyQuestionType = "short_text"): SurveyQuestion => ({ id: makeId(), label: "Type your question here", type, required: false, options: type === "single_choice" || type === "multiple_choice" ? ["Option 1", "Option 2"] : [] });
const emptyDraft = (): Omit<SurveyRecord, "id" | "createdAt" | "updatedAt" | "status"> => ({ title: "", description: "", questions: [makeQuestion()] });
const dateLabel = (value?: string) => value ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(value)) : "Just now";

function tenantSlug() {
  const direct = currentTenantSubdomain();
  if (direct) return direct;
  try { return String(JSON.parse(localStorage.getItem("tenant") || "{}").subdomain || ""); } catch { return ""; }
}

export default function SurveyForms() {
  const queryClient = useQueryClient();
  const subdomain = tenantSlug();
  const [tab, setTab] = useState<Tab>("templates");
  const [draft, setDraft] = useState(emptyDraft);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [shareSurvey, setShareSurvey] = useState<SurveyRecord | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [qr, setQr] = useState("");
  const [brand, setBrand] = useState<SurveySchoolBrand>({ name: "Your school", logo: null });
  const [qrBusy, setQrBusy] = useState(false);

  const surveysQuery = useQuery({ queryKey: ["school-surveys"], queryFn: async () => (await api.get<SurveyRecord[]>("/surveys")).data });
  const surveys = surveysQuery.data || [];
  const filteredSurveys = useMemo(() => surveys.filter(survey => `${survey.title} ${survey.description}`.toLowerCase().includes(search.toLowerCase())), [surveys, search]);

  useEffect(() => {
    if (!shareSurvey || !subdomain) { setQr(""); return; }
    let cancelled = false;
    setQrBusy(true);
    api.get("/auth/tenant/profile").then(async response => {
      const info = response.data || {};
      const schoolBrand = { name: info.name || info.instituteName || subdomain, logo: info.logo || info.schoolLogo || null };
      if (!cancelled) setBrand(schoolBrand);
      const link = `${window.location.origin}/survey/${encodeURIComponent(subdomain)}/${shareSurvey.id}`;
      const data = await createBrandedSurveyQr(link, schoolBrand.logo);
      if (!cancelled) setQr(data);
    }).catch(async () => {
      const link = `${window.location.origin}/survey/${encodeURIComponent(subdomain)}/${shareSurvey.id}`;
      try { const data = await createBrandedSurveyQr(link); if (!cancelled) setQr(data); } catch { if (!cancelled) setQr(""); }
    }).finally(() => { if (!cancelled) setQrBusy(false); });
    return () => { cancelled = true; };
  }, [shareSurvey, subdomain]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = { title: draft.title.trim(), description: draft.description.trim(), questions: draft.questions };
      if (editingId) return (await api.patch<SurveyRecord>(`/surveys/${editingId}`, payload)).data;
      return (await api.post<SurveyRecord>("/surveys", payload)).data;
    },
    onSuccess: (saved) => {
      queryClient.invalidateQueries({ queryKey: ["school-surveys"] });
      toast.success(editingId ? "Survey updated" : "Survey published");
      setEditingId(saved.id);
      setShareSurvey(saved);
    },
    onError: (error: any) => toast.error(error?.response?.data?.message || "Could not save the survey."),
  });
  const statusMutation = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: SurveyRecord["status"] }) => api.patch(`/surveys/${id}`, { status }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["school-surveys"] }),
    onError: () => toast.error("Could not update the survey status."),
  });
  const archiveMutation = useMutation({
    mutationFn: async (id: string) => api.delete(`/surveys/${id}`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["school-surveys"] }); toast.success("Survey archived"); },
    onError: () => toast.error("Could not archive this survey."),
  });

  const setQuestion = (id: string, update: Partial<SurveyQuestion>) => setDraft(current => ({ ...current, questions: current.questions.map(question => question.id === id ? { ...question, ...update } : question) }));
  const startTemplate = (template: Template) => {
    setDraft({ title: template.title, description: template.description, questions: template.questions.map(question => ({ ...question, id: makeId() })) });
    setEditingId(null);
    setTab("builder");
  };
  const editSurvey = (survey: SurveyRecord) => {
    setDraft({ title: survey.title, description: survey.description, questions: survey.questions.map(question => ({ ...question, options: question.options || [] })) });
    setEditingId(survey.id);
    setTab("builder");
  };
  const addQuestion = (type: SurveyQuestionType) => setDraft(current => ({ ...current, questions: [...current.questions, makeQuestion(type)] }));
  const surveyLink = shareSurvey && subdomain ? `${window.location.origin}/survey/${encodeURIComponent(subdomain)}/${shareSurvey.id}` : "";
  const copyLink = async () => {
    try { await navigator.clipboard.writeText(surveyLink); toast.success("Survey link copied"); }
    catch { toast.error("Copy the link from the field instead."); }
  };

  return <main className="min-h-full bg-[#f5f7fa] px-4 py-6 md:px-8 lg:px-10">
    <div className="mx-auto max-w-[1500px]">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="mb-2 flex items-center gap-2 text-sm text-slate-500"><span>General Settings</span><span>/</span><span className="font-semibold text-[#263650]">Survey Form Creator</span></div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">Survey Form Creator</h1>
          <p className="mt-1 text-sm text-slate-500">Create branded school surveys, collect responses and learn from your community.</p>
        </div>
        <button type="button" onClick={() => { setDraft(emptyDraft()); setEditingId(null); setTab("builder"); }} className="inline-flex h-11 items-center gap-2 rounded-xl bg-[#5c67f2] px-5 text-sm font-semibold text-white shadow-sm hover:bg-[#4e59dc]"><Plus size={18} /> Create survey</button>
      </div>

      <div className="mb-6 flex flex-wrap items-center gap-2 border-b border-slate-200">
        {([ ["builder", "Create new survey", Plus], ["templates", "Choose a template", Sparkles], ["surveys", "My surveys", ClipboardList] ] as const).map(([key, label, Icon]) => <button key={key} type="button" onClick={() => setTab(key)} className={`inline-flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-semibold transition ${tab === key ? "border-[#5c67f2] text-[#4f5fe4]" : "border-transparent text-slate-500 hover:text-slate-800"}`}><Icon size={17} />{label}</button>)}
      </div>

      {tab === "templates" && <section>
        <div className="mb-5 text-center"><h2 className="text-xl font-semibold text-slate-900 md:text-2xl">Choose a category and start with an editable survey</h2><p className="mt-2 text-sm text-slate-500">You can change every question, add your own and match the form to your school.</p></div>
        <div className="rounded-[28px] bg-[#eef1f5] p-4 md:p-6 lg:p-8">
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {templates.map(template => { const Icon = template.icon; return <button key={template.title} type="button" onClick={() => startTemplate(template)} className="group min-h-[180px] rounded-3xl border border-slate-100 bg-white p-6 text-left shadow-[0_1px_2px_rgba(15,23,42,.04)] transition hover:-translate-y-0.5 hover:border-[#cbd3ff] hover:shadow-lg">
              <span className="mb-5 flex h-11 w-11 items-center justify-center rounded-2xl" style={{ backgroundColor: `${template.color}16`, color: template.color }}><Icon size={21} /></span>
              <span className="block text-lg font-semibold text-slate-900">{template.title}</span>
              <span className="mt-2 block text-sm leading-6 text-slate-500">{template.description}</span>
              <span className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-[#5362e9] opacity-0 transition group-hover:opacity-100">Use template <ArrowRight size={14} /></span>
            </button>; })}
          </div>
        </div>
      </section>}

      {tab === "builder" && <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-5 py-4 md:px-7">
          <div className="flex min-w-0 items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600"><ClipboardList size={20} /></div><div><div className="text-xs font-semibold uppercase tracking-[.12em] text-slate-400">Survey editor</div><div className="truncate text-sm font-semibold text-slate-800">{editingId ? "Edit survey" : "New school survey"}</div></div></div>
          <div className="flex items-center gap-2"><button type="button" onClick={() => { setShareSurvey(null); setPreviewOpen(true); }} className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 px-3.5 text-sm font-semibold text-slate-700 hover:border-indigo-200 hover:text-indigo-600"><Eye size={16} /> Preview</button><span className="hidden text-xs text-slate-400 sm:inline">Changes are saved when you publish</span><button type="button" disabled={saveMutation.isPending || !draft.title.trim() || !draft.questions.length} onClick={() => saveMutation.mutate()} className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#5c67f2] px-4 text-sm font-semibold text-white hover:bg-[#4e59dc] disabled:cursor-not-allowed disabled:opacity-50">{saveMutation.isPending ? <Loader2 className="animate-spin" size={16} /> : <Send size={16} />}{editingId ? "Save changes" : "Publish survey"}</button></div>
        </div>
        <div className="grid min-h-[690px] lg:grid-cols-[260px_minmax(0,1fr)]">
          <aside className="border-b border-slate-200 bg-[#fafbfc] p-4 lg:border-b-0 lg:border-r">
            <div className="mb-3 px-1 text-[11px] font-bold uppercase tracking-[.13em] text-slate-400">Question types</div>
            <div className="space-y-1.5">
              {questionTypes.map(({ type, label, detail, icon: Icon }) => <button key={type} type="button" onClick={() => addQuestion(type)} className="flex w-full items-center gap-3 rounded-xl p-3 text-left transition hover:bg-white hover:shadow-sm">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-slate-200 bg-white text-slate-600"><Icon size={17} /></span><span className="min-w-0 flex-1"><span className="block text-sm font-medium text-slate-700">{label}</span><span className="mt-0.5 block text-xs text-slate-400">{detail}</span></span><Plus className="text-slate-400" size={16} />
              </button>)}
            </div>
            <div className="mt-5 rounded-2xl border border-indigo-100 bg-indigo-50/70 p-4"><div className="flex items-center gap-2 text-sm font-semibold text-indigo-900"><Sparkles size={16} /> Build tip</div><p className="mt-2 text-xs leading-5 text-indigo-800/75">Keep the survey focused. Short forms are easier for parents and students to complete.</p></div>
          </aside>

          <div className="min-w-0 bg-[#f6f8fb] p-4 md:p-7">
            <div className="mx-auto max-w-3xl space-y-4">
              <section className="rounded-2xl border border-slate-200 bg-white p-5 md:p-7">
                <label className="mb-2 block text-xs font-semibold uppercase tracking-[.11em] text-slate-400">Survey title</label><input value={draft.title} onChange={event => setDraft(current => ({ ...current, title: event.target.value }))} maxLength={140} placeholder="For example, Parent feedback survey" className="w-full border-0 border-b border-slate-200 bg-transparent px-0 py-2 text-2xl font-semibold text-slate-900 outline-none placeholder:text-slate-300 focus:border-indigo-500" />
                <label className="mb-2 mt-5 block text-xs font-semibold uppercase tracking-[.11em] text-slate-400">Introduction</label><textarea value={draft.description} onChange={event => setDraft(current => ({ ...current, description: event.target.value }))} maxLength={1000} rows={2} placeholder="Tell people what this survey is about and how their feedback will be used." className="w-full resize-y rounded-xl border border-slate-200 px-4 py-3 text-sm leading-6 text-slate-700 outline-none placeholder:text-slate-400 focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50" />
                <div className="mt-4 flex flex-wrap gap-3 text-xs text-slate-400"><span>{draft.questions.length} question{draft.questions.length === 1 ? "" : "s"}</span><span>·</span><span>Approx. {Math.max(1, Math.ceil(draft.questions.length * 0.35))} min</span></div>
              </section>

              {draft.questions.map((question, index) => <article key={question.id} className="rounded-2xl border border-slate-200 bg-white p-5 md:p-6">
                <div className="mb-4 flex items-start gap-3"><span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-indigo-50 text-xs font-bold text-indigo-600">{String(index + 1).padStart(2, "0")}</span><div className="min-w-0 flex-1"><input value={question.label} onChange={event => setQuestion(question.id, { label: event.target.value })} maxLength={300} className="w-full border-0 border-b border-transparent px-0 py-1 text-lg font-medium text-slate-800 outline-none placeholder:text-slate-300 focus:border-indigo-300" placeholder="Type your question here" /></div><button type="button" onClick={() => setDraft(current => ({ ...current, questions: current.questions.filter(item => item.id !== question.id) }))} disabled={draft.questions.length === 1} title="Remove question" className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-500 disabled:cursor-not-allowed disabled:opacity-30"><Trash2 size={17} /></button></div>
                <div className="ml-10 grid gap-3 sm:grid-cols-[minmax(0,220px)_1fr]">
                  <label className="text-xs font-semibold text-slate-500">Answer format<select value={question.type} onChange={event => { const type = event.target.value as SurveyQuestionType; setQuestion(question.id, { type, options: type === "single_choice" || type === "multiple_choice" ? (question.options.length >= 2 ? question.options : ["Option 1", "Option 2"]) : [] }); }} className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50">{questionTypes.map(option => <option key={option.type} value={option.type}>{option.label}</option>)}</select></label>
                  <div className="flex items-end justify-start"><label className="flex h-10 cursor-pointer items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={question.required} onChange={event => setQuestion(question.id, { required: event.target.checked })} className="h-4 w-4 rounded border-slate-300 accent-indigo-600" />Required question</label></div>
                </div>
                {(question.type === "short_text" || question.type === "long_text") && <div className="ml-10 mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-400">{question.type === "short_text" ? "Short answer field" : "Long answer field"}</div>}
                {(question.type === "single_choice" || question.type === "multiple_choice") && <label className="ml-10 mt-4 block text-xs font-semibold text-slate-500">Choices <span className="font-normal text-slate-400">(one per line)</span><textarea value={question.options.join("\n")} onChange={event => setQuestion(question.id, { options: event.target.value.split(/\n/).map(value => value.trim()).filter(Boolean).slice(0, 30) })} rows={Math.min(6, Math.max(2, question.options.length))} className="mt-1.5 w-full resize-y rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-normal text-slate-700 outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50" /></label>}
                {question.type === "rating" && <div className="ml-10 mt-4 flex items-center gap-3"><span className="text-xs text-slate-400">Needs improvement</span>{[1, 2, 3, 4, 5].map(value => <span key={value} className="grid h-9 w-9 place-items-center rounded-full border border-slate-200 text-sm text-slate-500">{value}</span>)}<span className="text-xs text-slate-400">Excellent</span></div>}
                {question.type === "yes_no" && <div className="ml-10 mt-4 flex gap-2"><span className="rounded-full border border-slate-200 px-4 py-2 text-sm text-slate-500">Yes</span><span className="rounded-full border border-slate-200 px-4 py-2 text-sm text-slate-500">No</span></div>}
              </article>)}
              <button type="button" onClick={() => addQuestion("short_text")} className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-indigo-200 bg-white px-4 py-4 text-sm font-semibold text-indigo-600 transition hover:border-indigo-400 hover:bg-indigo-50/40"><Plus size={17} /> Add a question</button>
            </div>
          </div>
        </div>
      </section>}

      {tab === "surveys" && <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm md:p-7">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-4"><div><h2 className="text-xl font-semibold text-slate-900">Your surveys</h2><p className="mt-1 text-sm text-slate-500">Manage live forms, share QR codes and review feedback.</p></div><label className="flex h-10 w-full max-w-xs items-center gap-2 rounded-xl border border-slate-200 px-3 text-slate-400"><Search size={16} /><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search surveys" className="min-w-0 flex-1 text-sm text-slate-700 outline-none placeholder:text-slate-400" /></label></div>
        {surveysQuery.isLoading ? <div className="grid min-h-52 place-items-center text-sm text-slate-500"><Loader2 className="mr-2 animate-spin" size={18} />Loading your surveys…</div> : surveysQuery.isError ? <div className="rounded-2xl border border-red-100 bg-red-50 p-5 text-sm text-red-700">Surveys could not be loaded. Refresh the page and try again.</div> : filteredSurveys.length === 0 ? <div className="grid min-h-64 place-items-center rounded-2xl border border-dashed border-slate-200 text-center"><div><span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-indigo-50 text-indigo-500"><ClipboardList /></span><h3 className="mt-4 font-semibold text-slate-800">{search ? "No matching surveys" : "No surveys yet"}</h3><p className="mt-1 text-sm text-slate-500">Start from a template or create a survey from scratch.</p><button type="button" onClick={() => setTab("templates")} className="mt-4 text-sm font-semibold text-indigo-600">Browse survey templates</button></div></div> : <div className="overflow-x-auto"><table className="w-full min-w-[760px] border-separate border-spacing-0"><thead><tr className="text-left text-[11px] uppercase tracking-[.1em] text-slate-400"><th className="border-b border-slate-100 px-4 py-3">Survey</th><th className="border-b border-slate-100 px-4 py-3">Responses</th><th className="border-b border-slate-100 px-4 py-3">Updated</th><th className="border-b border-slate-100 px-4 py-3">Status</th><th className="border-b border-slate-100 px-4 py-3 text-right">Actions</th></tr></thead><tbody>{filteredSurveys.map(survey => <tr key={survey.id} className="group text-sm hover:bg-slate-50/70"><td className="border-b border-slate-100 px-4 py-4"><div className="font-semibold text-slate-800">{survey.title}</div><div className="mt-1 max-w-[420px] truncate text-xs text-slate-500">{survey.description || `${survey.questions.length} questions`}</div></td><td className="border-b border-slate-100 px-4 py-4"><span className="inline-flex items-center gap-1.5 text-slate-600"><BarChart3 size={15} className="text-indigo-500" />{survey.responseCount || 0}</span></td><td className="border-b border-slate-100 px-4 py-4 text-slate-500">{dateLabel(survey.updatedAt)}</td><td className="border-b border-slate-100 px-4 py-4"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${survey.status === "active" ? "bg-emerald-50 text-emerald-700" : survey.status === "paused" ? "bg-amber-50 text-amber-700" : "bg-slate-100 text-slate-600"}`}>{survey.status}</span></td><td className="border-b border-slate-100 px-4 py-4"><div className="flex justify-end gap-1.5"><button type="button" onClick={() => setShareSurvey(survey)} aria-label={`Share ${survey.title}`} title="Share survey" className="rounded-lg p-2 text-slate-500 hover:bg-indigo-50 hover:text-indigo-600"><QrCode size={17} /></button><button type="button" onClick={() => editSurvey(survey)} aria-label={`Edit ${survey.title}`} title="Edit survey" className="rounded-lg p-2 text-slate-500 hover:bg-indigo-50 hover:text-indigo-600"><FileText size={17} /></button><button type="button" onClick={() => statusMutation.mutate({ id: survey.id, status: survey.status === "active" ? "paused" : "active" })} aria-label={survey.status === "active" ? `Pause ${survey.title}` : `Publish ${survey.title}`} title={survey.status === "active" ? "Pause survey" : "Publish survey"} className="rounded-lg p-2 text-slate-500 hover:bg-amber-50 hover:text-amber-600">{survey.status === "active" ? <CirclePause size={17} /> : <CirclePlay size={17} />}</button><button type="button" onClick={() => { if (window.confirm(`Archive “${survey.title}”?`)) archiveMutation.mutate(survey.id); }} aria-label={`Archive ${survey.title}`} title="Archive survey" className="rounded-lg p-2 text-slate-500 hover:bg-red-50 hover:text-red-600"><Trash2 size={16} /></button></div></td></tr>)}</tbody></table></div>}
      </section>}
    </div>

    {shareSurvey && <div className="fixed inset-0 z-[100] grid place-items-center bg-slate-950/50 p-4 backdrop-blur-sm" onMouseDown={event => { if (event.target === event.currentTarget) setShareSurvey(null); }}><section role="dialog" aria-modal="true" aria-labelledby="survey-share-title" className="w-full max-w-2xl overflow-hidden rounded-3xl bg-white shadow-2xl">
      <div className="flex items-start justify-between border-b border-slate-100 px-6 py-5"><div><div className="text-xs font-bold uppercase tracking-[.12em] text-indigo-500">Share your survey</div><h2 id="survey-share-title" className="mt-1 text-xl font-semibold text-slate-900">{shareSurvey.title}</h2>{shareSurvey.status !== "active" && <p className="mt-1 text-xs font-semibold text-amber-700">This survey is {shareSurvey.status}. Publish it before inviting responses.</p>}</div><button type="button" onClick={() => setShareSurvey(null)} aria-label="Close" className="rounded-xl p-2 text-slate-400 hover:bg-slate-100"><X size={19} /></button></div>
      <div className="grid gap-6 p-6 sm:grid-cols-[1fr_220px]">
        <div><p className="text-sm leading-6 text-slate-500">Share this link with parents, students or staff. Scanning the QR code opens the live survey and places your school logo in the center.</p><label className="mt-5 block text-xs font-semibold text-slate-500">Public survey link</label><div className="mt-2 flex gap-2"><input readOnly value={surveyLink} className="h-11 min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-600 outline-none" /><button type="button" onClick={copyLink} className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-slate-200 text-slate-600 hover:border-indigo-300 hover:text-indigo-600" aria-label="Copy survey link"><Copy size={17} /></button></div><div className="mt-5 flex flex-wrap gap-2"><a href={surveyLink} target="_blank" rel="noreferrer" className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">Open survey <ExternalLink size={15} /></a><a href="/settings/surveys/responses" className="inline-flex h-10 items-center gap-2 rounded-xl bg-indigo-50 px-4 text-sm font-semibold text-indigo-700 hover:bg-indigo-100">View responses <BarChart3 size={15} /></a></div><p className="mt-5 text-xs text-slate-400">Responses collected: <b className="text-slate-600">{shareSurvey.responseCount || 0}</b></p></div>
        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-center"><div className="mb-2 text-xs font-semibold text-slate-500">{brand.name}</div>{qrBusy ? <div className="grid aspect-square place-items-center rounded-xl bg-white"><Loader2 className="animate-spin text-indigo-500" size={24} /></div> : qr ? <img src={qr} alt={`Branded QR code for ${shareSurvey.title}`} className="mx-auto aspect-square w-full rounded-xl bg-white p-1" /> : <div className="grid aspect-square place-items-center rounded-xl bg-white text-xs text-slate-400">QR code unavailable</div>}<a href={qr || undefined} download={`${shareSurvey.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-qr.png`} className={`mt-3 inline-flex items-center gap-1.5 text-xs font-semibold ${qr ? "text-indigo-600 hover:text-indigo-800" : "pointer-events-none text-slate-300"}`}><QrCode size={14} /> Download QR code</a></div>
      </div>
    </section></div>}
    {previewOpen && <SurveyPreview title={draft.title} description={draft.description} questions={draft.questions} onClose={() => setPreviewOpen(false)} />}
  </main>;
}

function SurveyPreview({ title, description, questions, onClose }: { title: string; description: string; questions: SurveyQuestion[]; onClose: () => void }) {
  return <div className="fixed inset-0 z-[110] overflow-y-auto bg-slate-950/60 px-4 py-8 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="survey-preview-title"><div className="mx-auto max-w-3xl overflow-hidden rounded-3xl border border-slate-200 bg-[#f4f7fb] shadow-2xl"><div className="flex items-center justify-between border-b border-slate-100 bg-white px-5 py-4"><div><div className="text-xs font-bold uppercase tracking-[.12em] text-indigo-500">Survey preview</div><div className="mt-1 text-sm font-semibold text-slate-800">How respondents will see your form</div></div><button type="button" onClick={onClose} aria-label="Close preview" className="rounded-xl p-2 text-slate-400 hover:bg-slate-100"><X size={18} /></button></div><div className="p-4 sm:p-7"><div className="overflow-hidden rounded-3xl border border-slate-200 bg-white"><div className="h-2 bg-gradient-to-r from-[#148961] via-[#5c67f2] to-[#76a9ec]" /><div className="border-b border-slate-100 px-5 py-7 sm:px-8"><div className="text-xs font-bold uppercase tracking-[.14em] text-indigo-600">School survey</div><h2 id="survey-preview-title" className="mt-2 text-2xl font-bold text-slate-900">{title || "Untitled survey"}</h2>{description && <p className="mt-3 whitespace-pre-line text-sm leading-6 text-slate-500">{description}</p>}</div><div className="space-y-4 p-4 sm:p-6"><div className="rounded-xl border border-slate-200 bg-slate-50 p-4"><div className="text-xs font-semibold text-slate-600">Name and email <span className="font-normal text-slate-400">(optional)</span></div><div className="mt-2 h-10 rounded-lg border border-slate-200 bg-white" /></div>{questions.map((question, index) => <div key={question.id} className="rounded-xl border border-slate-200 bg-white p-4"><div className="text-sm font-semibold text-slate-800">{index + 1}. {question.label || "Untitled question"}{question.required && <span className="ml-1 text-red-500">*</span>}</div><div className="mt-3">{question.type === "short_text" && <div className="h-10 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-300">Your answer</div>}{question.type === "long_text" && <div className="h-20 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-300">Your answer</div>}{(question.type === "single_choice" || question.type === "multiple_choice") && <div className="space-y-2">{question.options.map(option => <div key={option} className="flex items-center gap-2 text-sm text-slate-600"><span className={`h-4 w-4 border border-slate-300 ${question.type === "single_choice" ? "rounded-full" : "rounded"}`} />{option}</div>)}</div>}{question.type === "rating" && <div className="flex gap-2">{[1, 2, 3, 4, 5].map(value => <span key={value} className="grid h-9 w-9 place-items-center rounded-full border border-slate-200 text-xs text-slate-500">{value}</span>)}</div>}{question.type === "yes_no" && <div className="flex gap-2"><span className="rounded-lg border border-slate-200 px-4 py-2 text-xs text-slate-600">Yes</span><span className="rounded-lg border border-slate-200 px-4 py-2 text-xs text-slate-600">No</span></div>}</div></div>)}<div className="rounded-xl bg-[#2864e8] px-4 py-3 text-center text-sm font-semibold text-white">Submit feedback</div></div></div><div className="py-4 text-center text-xs text-slate-400">Powered by ShuleCloud</div></div></div></div>;
}

