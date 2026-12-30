import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowRight, ArrowUp, BarChart3, Check, CirclePause, CirclePlay, ClipboardList, Copy, ExternalLink, Eye, FileText, Loader2, Plus, QrCode, Search, Send, Star, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import api from "@/lib/api";
import { currentTenantSubdomain } from "@/lib/portal";
import { API_ORIGIN } from "@/lib/config";
import { createBrandedSurveyQr } from "@/lib/brandedSurveyQr";
import type { SurveyQuestion, SurveyQuestionType, SurveyRecord, SurveySchoolBrand } from "@/lib/surveys";

type Tab = "builder" | "templates" | "surveys";
type Template = { title: string; description: string; kind: "survey" | "feedback"; questions: Array<Pick<SurveyQuestion, "label" | "type" | "required" | "options">> };

const templates: Template[] = [
  { title: "Customer satisfaction", description: "Understand how families and visitors experience your school.", kind: "feedback", questions: [
    { label: "How satisfied are you with your experience with our school?", type: "rating", required: true, options: [] },
    { label: "What did you contact or visit the school about?", type: "single_choice", required: true, options: ["Admissions", "Fees and payments", "Teaching and learning", "Student support", "Other"] },
    { label: "What went well?", type: "long_text", required: false, options: [] },
    { label: "What could we improve?", type: "long_text", required: false, options: [] },
  ] },
  { title: "Parent and guardian feedback", description: "Gather feedback on communication, learning and student support.", kind: "feedback", questions: [
    { label: "How clear and timely is school communication?", type: "rating", required: true, options: [] },
    { label: "Which area would you like us to improve?", type: "multiple_choice", required: true, options: ["Learning progress updates", "Communication", "Student wellbeing", "Fees information", "School events"] },
    { label: "How can we better support your child?", type: "long_text", required: false, options: [] },
  ] },
  { title: "Education and learning experience", description: "Learn what helps students feel supported and ready to learn.", kind: "survey", questions: [
    { label: "Do you feel supported in your learning?", type: "yes_no", required: true, options: [] },
    { label: "Rate the learning experience this term.", type: "rating", required: true, options: [] },
    { label: "What would make learning better for you?", type: "long_text", required: false, options: [] },
  ] },
  { title: "School event feedback", description: "Collect practical feedback after meetings, events and activities.", kind: "feedback", questions: [
    { label: "Which event are you giving feedback about?", type: "short_text", required: true, options: [] },
    { label: "How would you rate the event overall?", type: "rating", required: true, options: [] },
    { label: "What should we keep or change for next time?", type: "long_text", required: false, options: [] },
  ] },
  { title: "Staff experience", description: "Give staff a clear, confidential way to share workplace feedback.", kind: "feedback", questions: [
    { label: "How supported do you feel in your role?", type: "rating", required: true, options: [] },
    { label: "Which area needs attention?", type: "single_choice", required: true, options: ["Resources", "Communication", "Workload", "Professional development", "Other"] },
    { label: "Share any suggestions for school leadership.", type: "long_text", required: false, options: [] },
  ] },
  { title: "Quick suggestion box", description: "A short, open form for ideas and concerns from your community.", kind: "feedback", questions: [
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
const makeQuestion = (type: SurveyQuestionType = "short_text", page = 0): SurveyQuestion => ({ id: makeId(), label: "Type your question here", type, required: false, page, options: type === "single_choice" || type === "multiple_choice" ? ["Option 1", "Option 2"] : [] });
const emptyDraft = (): Omit<SurveyRecord, "id" | "createdAt" | "updatedAt" | "status"> => ({ title: "", description: "", kind: "survey", pagesEnabled: false, questions: [makeQuestion()] });
const dateLabel = (value?: string) => value ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(value)) : "Just now";
const surveyLogoUrl = (source: string | null) => source && /^\/?uploads\//.test(source) ? `${API_ORIGIN}/${source.replace(/^\/+/, "")}` : source;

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
  const [printPosterOpen, setPrintPosterOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [qr, setQr] = useState("");
  const [brand, setBrand] = useState<SurveySchoolBrand>({ name: "Your school", logo: null, phone: "", email: "", address: "" });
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
      const schoolBrand = { name: info.name || info.instituteName || subdomain, logo: info.logo || info.schoolLogo || null, phone: info.phone || info.mobile || info.contactPhone || "", email: info.email || info.contactEmail || "", address: info.address || info.physicalAddress || info.postalAddress || "" };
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
      if (draft.title.trim().length < 3) throw new Error("Enter a survey title with at least 3 characters.");
      const blankQuestion = draft.questions.find(question => !question.label.trim());
      if (blankQuestion) throw new Error("Every question needs a label.");
      const invalidChoices = draft.questions.find(question => (question.type === "single_choice" || question.type === "multiple_choice") && (question.options.length < 2 || question.options.some(option => !option.trim())));
      if (invalidChoices) throw new Error("Complete every choice line and include at least two choices.");
      const payload = { title: draft.title.trim(), description: draft.description.trim(), kind: draft.kind || "survey", pagesEnabled: draft.pagesEnabled === true, questions: draft.questions };
      if (editingId) return (await api.patch<SurveyRecord>(`/surveys/${editingId}`, payload)).data;
      return (await api.post<SurveyRecord>("/surveys", payload)).data;
    },
    onSuccess: (saved) => {
      queryClient.invalidateQueries({ queryKey: ["school-surveys"] });
      toast.success(editingId ? "Survey updated" : "Survey published");
      setEditingId(saved.id);
      setShareSurvey(saved);
    },
    onError: (error: any) => toast.error(error?.response?.data?.message || error?.message || "Could not save the survey."),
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
    setDraft({ title: template.title, description: template.description, kind: template.kind, pagesEnabled: false, questions: template.questions.map(question => ({ ...question, id: makeId(), page: 0 })) });
    setEditingId(null);
    setTab("builder");
  };
  const editSurvey = (survey: SurveyRecord) => {
    setDraft({ title: survey.title, description: survey.description, kind: survey.kind || "survey", pagesEnabled: survey.pagesEnabled === true, questions: survey.questions.map(question => ({ ...question, page: question.page || 0, options: question.options || [] })) });
    setEditingId(survey.id);
    setTab("builder");
  };
  const addQuestion = (type: SurveyQuestionType) => setDraft(current => {
    if (current.questions.length >= 40) { toast.error("A survey can have up to 40 questions."); return current; }
    return { ...current, questions: [...current.questions, makeQuestion(type, Math.max(0, ...current.questions.map(question => question.page || 0)))] };
  });
  const addChoiceAfter = (questionId: string, choiceIndex: number) => setDraft(current => ({ ...current, questions: current.questions.map(question => {
    if (question.id !== questionId || question.options.length >= 30) return question;
    const options = [...question.options]; options.splice(choiceIndex + 1, 0, ""); return { ...question, options };
  }) }));
  const updateChoice = (questionId: string, choiceIndex: number, value: string) => setDraft(current => ({ ...current, questions: current.questions.map(question => question.id === questionId ? { ...question, options: question.options.map((option, index) => index === choiceIndex ? value : option) } : question) }));
  const removeChoice = (questionId: string, choiceIndex: number) => setDraft(current => ({ ...current, questions: current.questions.map(question => question.id === questionId && question.options.length > 2 ? { ...question, options: question.options.filter((_, index) => index !== choiceIndex) } : question) }));
  const moveQuestion = (questionId: string, offset: -1 | 1) => setDraft(current => {
    const index = current.questions.findIndex(question => question.id === questionId);
    const nextIndex = index + offset;
    if (index < 0 || nextIndex < 0 || nextIndex >= current.questions.length) return current;
    const pageAtPosition = current.questions.map(question => question.page || 0);
    const questions = [...current.questions];
    [questions[index], questions[nextIndex]] = [questions[nextIndex], questions[index]];
    return { ...current, questions: questions.map((question, position) => ({ ...question, page: pageAtPosition[position] })) };
  });
  const duplicateQuestion = (questionId: string) => setDraft(current => {
    const index = current.questions.findIndex(question => question.id === questionId);
    if (index < 0 || current.questions.length >= 40) return current;
    const copy = { ...current.questions[index], id: makeId(), options: [...current.questions[index].options] };
    return { ...current, questions: [...current.questions.slice(0, index + 1), copy, ...current.questions.slice(index + 1)] };
  });
  const insertPageBreak = (afterIndex: number) => setDraft(current => {
    const lastPage = Math.max(0, ...current.questions.map(question => question.page || 0));
    if (lastPage >= 19) { toast.error("A survey can have up to 20 pages."); return current; }
    return { ...current, pagesEnabled: true, questions: current.questions.map((question, index) => index > afterIndex ? { ...question, page: (question.page || 0) + 1 } : question) };
  });
  const removePageBreak = (fromIndex: number) => setDraft(current => {
    const previousPage = current.questions[fromIndex - 1]?.page || 0;
    return { ...current, questions: current.questions.map((question, index) => index >= fromIndex && (question.page || 0) > previousPage ? { ...question, page: (question.page || 0) - 1 } : question) };
  });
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
        {([ ["builder", "Create new survey"], ["templates", "Choose a template"], ["surveys", "My surveys"] ] as const).map(([key, label]) => <button key={key} type="button" onClick={() => setTab(key)} className={`border-b-2 px-4 py-3 text-sm font-semibold transition ${tab === key ? "border-[#5c67f2] text-[#4f5fe4]" : "border-transparent text-slate-500 hover:text-slate-800"}`}>{label}</button>)}
      </div>

      {tab === "templates" && <section>
        <div className="mb-5 text-center"><h2 className="text-xl font-semibold text-slate-900 md:text-2xl">Choose a template to start your form</h2><p className="mt-2 text-sm text-slate-500">Every title, introduction and question stays editable.</p></div>
        <div className="rounded-2xl bg-[#f2f2f2] p-4 md:p-6 lg:p-8">
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {templates.map(template => <button key={template.title} type="button" onClick={() => startTemplate(template)} className="group min-h-[160px] rounded-2xl border border-slate-200 bg-white p-6 text-left transition hover:border-slate-400 hover:bg-slate-50">
              <span className="block text-lg font-medium text-slate-900">{template.title}</span>
              <span className="mt-3 block text-sm leading-6 text-slate-600">{template.description}</span>
              <span className="mt-4 inline-flex items-center gap-1 text-sm text-slate-500 group-hover:text-slate-900">Use template <ArrowRight size={14} /></span>
            </button>)}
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
            <div className="mt-5 rounded-xl border border-slate-200 bg-white p-4"><div className="text-sm font-semibold text-slate-800">Survey tip</div><p className="mt-2 text-xs leading-5 text-slate-500">Keep questions clear and focused so families and students can respond quickly.</p></div>
          </aside>

          <div className="min-w-0 bg-[#f6f8fb] p-4 md:p-7">
            <div className="mx-auto max-w-3xl space-y-4">
              <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
                <div><div className="text-sm font-semibold text-slate-800">Form layout</div><p className="mt-0.5 text-xs text-slate-500">Choose one page or add page breaks between questions.</p></div>
                <div className="flex rounded-lg border border-slate-200 p-1 text-xs font-semibold">
                  <button type="button" aria-pressed={!draft.pagesEnabled} onClick={() => setDraft(current => ({ ...current, pagesEnabled: false, questions: current.questions.map(question => ({ ...question, page: 0 })) }))} className={`rounded-md px-3 py-2 ${!draft.pagesEnabled ? "bg-slate-800 text-white" : "text-slate-600 hover:bg-slate-50"}`}>Single page</button>
                  <button type="button" aria-pressed={!!draft.pagesEnabled} onClick={() => setDraft(current => ({ ...current, pagesEnabled: true }))} className={`rounded-md px-3 py-2 ${draft.pagesEnabled ? "bg-slate-800 text-white" : "text-slate-600 hover:bg-slate-50"}`}>Multiple pages</button>
                </div>
              </section>
              <section className="rounded-2xl border border-slate-200 bg-white p-5 md:p-7">
                <label className="mb-2 block text-xs font-semibold uppercase tracking-[.11em] text-slate-400">Form type</label><select value={draft.kind || "survey"} onChange={event => setDraft(current => ({ ...current, kind: event.target.value as "survey" | "feedback" }))} className="mb-5 h-10 w-full max-w-xs rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 outline-none focus:border-slate-500"><option value="survey">Survey</option><option value="feedback">Feedback</option></select>
                <label className="mb-2 block text-xs font-semibold uppercase tracking-[.11em] text-slate-400">Survey title</label><input value={draft.title} onChange={event => setDraft(current => ({ ...current, title: event.target.value }))} maxLength={140} placeholder="For example, Parent feedback survey" className="w-full border-0 border-b border-slate-200 bg-transparent px-0 py-2 text-2xl font-semibold text-slate-900 outline-none placeholder:text-slate-300 focus:border-indigo-500" />
                <label className="mb-2 mt-5 block text-xs font-semibold uppercase tracking-[.11em] text-slate-400">Introduction</label><textarea value={draft.description} onChange={event => setDraft(current => ({ ...current, description: event.target.value }))} maxLength={1000} rows={2} placeholder="Tell people what this survey is about and how their feedback will be used." className="w-full resize-y rounded-xl border border-slate-200 px-4 py-3 text-sm leading-6 text-slate-700 outline-none placeholder:text-slate-400 focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50" />
                <div className="mt-4 flex flex-wrap gap-3 text-xs text-slate-400"><span>{draft.questions.length} question{draft.questions.length === 1 ? "" : "s"}</span><span>·</span><span>Approx. {Math.max(1, Math.ceil(draft.questions.length * 0.35))} min</span></div>
              </section>

              {draft.questions.map((question, index) => <div key={question.id}>
                {draft.pagesEnabled && index > 0 && (question.page || 0) !== (draft.questions[index - 1].page || 0) && <div className="my-3 flex items-center gap-3"><span className="h-px flex-1 bg-slate-300" /><span className="text-xs font-semibold text-slate-500">Page {(question.page || 0) + 1}</span><button type="button" onClick={() => removePageBreak(index)} className="text-xs text-slate-500 underline hover:text-slate-900">Remove page break</button><span className="h-px flex-1 bg-slate-300" /></div>}
                <article className="rounded-2xl border border-slate-200 bg-white p-5 md:p-6">
                <div className="mb-4 flex items-start gap-3"><span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-slate-100 text-xs font-bold text-slate-600">{index + 1}</span><div className="min-w-0 flex-1"><input value={question.label} onChange={event => setQuestion(question.id, { label: event.target.value })} maxLength={300} className="w-full border-0 border-b border-transparent px-0 py-1 text-lg font-medium text-slate-800 outline-none placeholder:text-slate-300 focus:border-slate-400" placeholder="Type your question here" /></div><div className="flex shrink-0 items-center gap-0.5"><button type="button" disabled={index === 0} onClick={() => moveQuestion(question.id, -1)} title="Move question up" aria-label="Move question up" className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30"><ArrowUp size={16} /></button><button type="button" disabled={index === draft.questions.length - 1} onClick={() => moveQuestion(question.id, 1)} title="Move question down" aria-label="Move question down" className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30"><ArrowDown size={16} /></button><button type="button" disabled={draft.questions.length >= 40} onClick={() => duplicateQuestion(question.id)} title="Duplicate question" aria-label="Duplicate question" className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30"><Copy size={16} /></button><button type="button" onClick={() => setDraft(current => ({ ...current, questions: current.questions.filter(item => item.id !== question.id) }))} disabled={draft.questions.length === 1} title="Remove question" aria-label="Remove question" className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-500 disabled:cursor-not-allowed disabled:opacity-30"><Trash2 size={17} /></button></div></div>
                <div className="ml-10 grid gap-3 sm:grid-cols-[minmax(0,220px)_1fr]">
                  <label className="text-xs font-semibold text-slate-500">Answer format<select value={question.type} onChange={event => { const type = event.target.value as SurveyQuestionType; setQuestion(question.id, { type, options: type === "single_choice" || type === "multiple_choice" ? (question.options.length >= 2 ? question.options : ["Option 1", "Option 2"]) : [] }); }} className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50">{questionTypes.map(option => <option key={option.type} value={option.type}>{option.label}</option>)}</select></label>
                  <div className="flex items-end justify-start"><label className="flex h-10 cursor-pointer items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={question.required} onChange={event => setQuestion(question.id, { required: event.target.checked })} className="h-4 w-4 rounded border-slate-300 accent-indigo-600" />Required question</label></div>
                </div>
                {(question.type === "short_text" || question.type === "long_text") && <div className="ml-10 mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-400">{question.type === "short_text" ? "Short answer field" : "Long answer field"}</div>}
                {(question.type === "single_choice" || question.type === "multiple_choice") && <div className="ml-10 mt-4"><div className="mb-2 text-xs font-semibold text-slate-500">Choices</div><div className="space-y-2">{question.options.map((option, choiceIndex) => <div key={`${question.id}-choice-${choiceIndex}`} className="flex items-center gap-2"><span className={`h-4 w-4 shrink-0 border border-slate-400 ${question.type === "single_choice" ? "rounded-full" : "rounded-sm"}`} /><input value={option} onChange={event => updateChoice(question.id, choiceIndex, event.target.value)} maxLength={120} placeholder={`Choice ${choiceIndex + 1}`} className="h-10 min-w-0 flex-1 rounded-lg border border-slate-300 px-3 text-sm text-slate-700 outline-none focus:border-slate-500" /><button type="button" disabled={question.options.length >= 30} onClick={() => addChoiceAfter(question.id, choiceIndex)} title="Add another choice line" aria-label="Add another choice line" className="grid h-9 w-9 place-items-center rounded-lg border border-slate-300 text-slate-600 hover:bg-slate-50 disabled:opacity-40"><Plus size={16} /></button><button type="button" disabled={question.options.length <= 2} onClick={() => removeChoice(question.id, choiceIndex)} title="Remove choice" aria-label="Remove choice" className="grid h-9 w-9 place-items-center rounded-lg border border-slate-300 text-slate-500 hover:bg-slate-50 disabled:opacity-30"><X size={15} /></button></div>)}</div><p className="mt-2 text-[11px] text-slate-400">Add another line with +. At least two choices are required.</p></div>}
                {question.type === "rating" && <div className="ml-10 mt-4 flex items-center gap-3"><span className="text-xs text-slate-400">Needs improvement</span>{[1, 2, 3, 4, 5].map(value => <span key={value} className="grid h-9 w-9 place-items-center rounded-full border border-slate-200 text-sm text-slate-500">{value}</span>)}<span className="text-xs text-slate-400">Excellent</span></div>}
                {question.type === "yes_no" && <div className="ml-10 mt-4 flex gap-2"><span className="rounded-full border border-slate-200 px-4 py-2 text-sm text-slate-500">Yes</span><span className="rounded-full border border-slate-200 px-4 py-2 text-sm text-slate-500">No</span></div>}
                </article>
                {draft.pagesEnabled && index < draft.questions.length - 1 && (question.page || 0) === (draft.questions[index + 1].page || 0) && <button type="button" onClick={() => insertPageBreak(index)} className="mx-auto my-2 flex items-center gap-2 rounded-full border border-dashed border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-500 hover:border-slate-500 hover:text-slate-800">Add page break</button>}
              </div>)}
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
      <div className="flex items-start justify-between border-b border-slate-100 px-6 py-5"><div><div className="text-xs font-bold uppercase tracking-[.12em] text-indigo-500">Share your {shareSurvey.kind === "feedback" ? "feedback form" : "survey"}</div><h2 id="survey-share-title" className="mt-1 text-xl font-semibold text-slate-900">{shareSurvey.title}</h2>{shareSurvey.status !== "active" && <p className="mt-1 text-xs font-semibold text-amber-700">This survey is {shareSurvey.status}. Publish it before inviting responses.</p>}</div><button type="button" onClick={() => { setShareSurvey(null); setPrintPosterOpen(false); }} aria-label="Close" className="rounded-xl p-2 text-slate-400 hover:bg-slate-100"><X size={19} /></button></div>
      <div className="grid gap-6 p-6 sm:grid-cols-[1fr_220px]">
        <div><p className="text-sm leading-6 text-slate-500">Share the public link or print an A4 poster with a large QR code. The school logo is placed at its centre.</p><label className="mt-5 block text-xs font-semibold text-slate-500">Public {shareSurvey.kind === "feedback" ? "feedback" : "survey"} link</label><div className="mt-2 flex gap-2"><input readOnly value={surveyLink} className="h-11 min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-600 outline-none" /><button type="button" onClick={copyLink} className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-slate-200 text-slate-600 hover:border-indigo-300 hover:text-indigo-600" aria-label="Copy survey link"><Copy size={17} /></button></div><div className="mt-5 flex flex-wrap gap-2"><a href={surveyLink} target="_blank" rel="noreferrer" className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">Open form <ExternalLink size={15} /></a><a href="/settings/surveys/responses" className="inline-flex h-10 items-center gap-2 rounded-xl bg-indigo-50 px-4 text-sm font-semibold text-indigo-700 hover:bg-indigo-100">View responses <BarChart3 size={15} /></a></div><p className="mt-5 text-xs text-slate-400">Responses collected: <b className="text-slate-600">{shareSurvey.responseCount || 0}</b></p></div>
        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-center"><div className="mb-2 text-xs font-semibold text-slate-500">{brand.name}</div>{qrBusy ? <div className="grid aspect-square place-items-center rounded-xl bg-white"><Loader2 className="animate-spin text-indigo-500" size={24} /></div> : qr ? <img src={qr} alt={`Branded QR code for ${shareSurvey.title}`} className="mx-auto aspect-square w-full rounded-xl bg-white p-1" /> : <div className="grid aspect-square place-items-center rounded-xl bg-white text-xs text-slate-400">QR code unavailable</div>}<a href={qr || undefined} download={`${shareSurvey.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-qr.png`} className={`mt-3 inline-flex items-center gap-1.5 text-xs font-semibold ${qr ? "text-indigo-600 hover:text-indigo-800" : "pointer-events-none text-slate-300"}`}><QrCode size={14} /> Download QR code</a><button type="button" disabled={!qr || qrBusy} onClick={() => setPrintPosterOpen(true)} className="mt-3 flex h-10 w-full items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40">Print A4 poster</button></div>
      </div>
    </section></div>}
    {shareSurvey && printPosterOpen && qr && <div className="fixed inset-0 z-[120] overflow-y-auto bg-slate-200 p-4 sm:p-8">
      <style>{`@page{size:A4;margin:0}@media print{body *{visibility:hidden!important}#survey-a4-poster,#survey-a4-poster *{visibility:visible!important}#survey-a4-poster{position:fixed!important;inset:0!important;width:210mm!important;height:297mm!important;max-width:none!important;margin:0!important;padding:18mm!important;border:0!important;box-shadow:none!important}.survey-print-controls{display:none!important}}`}</style>
      <div className="survey-print-controls mx-auto mb-4 flex max-w-[680px] items-center justify-between gap-3 rounded-xl bg-white px-4 py-3 shadow-sm"><span className="text-sm font-semibold text-slate-700">A4 print preview</span><div className="flex gap-2"><button type="button" onClick={() => window.print()} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white">Print poster</button><button type="button" onClick={() => setPrintPosterOpen(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700">Close</button></div></div>
      <article id="survey-a4-poster" className="mx-auto flex min-h-[297mm] w-full max-w-[210mm] flex-col items-center justify-center border border-slate-200 bg-white px-8 py-12 text-center shadow-lg sm:px-14">
        {brand.logo && <img src={surveyLogoUrl(brand.logo) || undefined} alt="" className="mb-5 h-20 w-20 object-contain" />}
        <div className="text-sm font-semibold uppercase tracking-[.18em] text-slate-500">{shareSurvey.kind === "feedback" ? "School feedback" : "School survey"}</div>
        <div className="mt-6 text-xs font-semibold uppercase tracking-[.16em] text-slate-500">School details</div>
        <h1 className="mt-4 max-w-full break-words text-4xl font-bold text-slate-900">{brand.name}</h1>
        <h2 className="mt-3 max-w-full break-words text-2xl font-medium text-slate-700">{shareSurvey.title}</h2>
        {(brand.address || brand.phone || brand.email) && <div className="mt-4 space-y-1 text-sm text-slate-600">{brand.address && <p>{brand.address}</p>}{brand.phone && <p>{brand.phone}</p>}{brand.email && <p>{brand.email}</p>}</div>}
        {shareSurvey.description && <p className="mt-5 max-w-xl whitespace-pre-line text-base leading-7 text-slate-600">{shareSurvey.description}</p>}
        <img src={qr} alt={`QR code for ${shareSurvey.title}`} className="my-8 aspect-square w-[115mm] max-w-[72vw] object-contain" />
        <p className="max-w-xl text-2xl font-semibold leading-relaxed text-slate-900">{shareSurvey.kind === "feedback" ? "Scan to give us your feedback for our services" : "Scan the QR code to take the survey"}</p>
        <p className="mt-5 break-all text-sm text-slate-500">{surveyLink}</p>
      </article>
    </div>}
    {previewOpen && <SurveyPreview title={draft.title} description={draft.description} questions={draft.questions} pagesEnabled={!!draft.pagesEnabled} onClose={() => setPreviewOpen(false)} />}
  </main>;
}

function SurveyPreview({ title, description, questions, pagesEnabled, onClose }: { title: string; description: string; questions: SurveyQuestion[]; pagesEnabled: boolean; onClose: () => void }) {
  const pages = pagesEnabled ? [...new Set(questions.map(question => question.page || 0))].sort((a, b) => a - b) : [0];
  const [pageIndex, setPageIndex] = useState(0);
  const page = pages[Math.min(pageIndex, pages.length - 1)] || 0;
  const visibleQuestions = pagesEnabled ? questions.filter(question => (question.page || 0) === page) : questions;
  return <div className="fixed inset-0 z-[110] overflow-y-auto bg-black/45 p-4 sm:p-8" role="dialog" aria-modal="true" aria-labelledby="survey-preview-title"><div className="mx-auto max-w-3xl border border-slate-300 bg-[#ededed] p-4 shadow-2xl sm:p-7">
    <div className="mb-4 flex items-center justify-between gap-4 bg-white px-4 py-3"><div><div className="text-xs font-semibold text-slate-500">Survey preview</div><div className="mt-1 text-sm font-medium text-slate-800">How respondents will see the form</div></div><button type="button" onClick={onClose} aria-label="Close preview" className="p-2 text-slate-500 hover:bg-slate-100"><X size={18} /></button></div>
    <article className="mx-auto max-w-[620px] border border-slate-300 bg-white">
      <header className="border-b border-slate-300 px-5 py-4 text-center text-sm font-medium text-slate-700">{title || "Untitled survey"}</header>
      <div className="px-5 py-5">
        <div className="mb-4 text-center text-sm font-medium text-slate-800">{pagesEnabled ? `Page ${pageIndex + 1} of ${pages.length}` : title || "Survey"}</div>
        {description && pageIndex === 0 && <p className="mb-4 text-sm leading-6 text-slate-600">{description}</p>}
        {visibleQuestions.map(question => <div key={question.id} className="border-b border-dashed border-slate-300 py-4 last:border-0"><div className="text-sm text-slate-800">{question.label || "Untitled question"}{question.required && <span className="text-red-600"> *</span>}</div><div className="mt-3">{question.type === "short_text" && <div className="h-9 w-full max-w-md border border-slate-400" />}{question.type === "long_text" && <div className="h-20 w-full max-w-md border border-slate-400" />}{(question.type === "single_choice" || question.type === "multiple_choice") && <div className="space-y-2">{question.options.map((option, index) => <div key={`${question.id}-${index}`} className="flex items-center gap-2 text-sm text-slate-700"><span className={`h-4 w-4 border border-slate-500 ${question.type === "single_choice" ? "rounded-full" : "rounded-sm"}`} />{option}</div>)}</div>}{question.type === "rating" && <div className="flex max-w-md justify-between">{[1, 2, 3, 4, 5].map(value => <span key={value} className="grid h-9 w-9 place-items-center rounded-full border border-slate-400 text-sm">{value}</span>)}</div>}{question.type === "yes_no" && <div className="flex gap-4 text-sm text-slate-700">○ Yes <span>○ No</span></div>}</div></div>)}
        <div className="mt-5 flex justify-between border-t border-slate-300 pt-4">{pagesEnabled && pageIndex > 0 ? <button type="button" onClick={() => setPageIndex(pageIndex - 1)} className="border border-slate-400 px-4 py-2 text-sm">Previous</button> : <span />}{pagesEnabled && pageIndex < pages.length - 1 ? <button type="button" onClick={() => setPageIndex(pageIndex + 1)} className="bg-black px-5 py-2 text-sm text-white">Next</button> : <span className="bg-black px-5 py-2 text-sm text-white">Submit</span>}</div>
      </div>
      <footer className="border-t border-slate-300 py-3 text-center text-[10px] text-slate-500">Powered by ShuleCloud</footer>
    </article>
  </div></div>;
}

