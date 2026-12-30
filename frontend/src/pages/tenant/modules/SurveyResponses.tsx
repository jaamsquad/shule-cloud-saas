import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BarChart3, Download, FileQuestion, Loader2, MessageSquareText, Search, UsersRound } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import api from "@/lib/api";
import type { SurveyRecord, SurveyResponseRecord } from "@/lib/surveys";

type SurveyResponsePayload = { survey: SurveyRecord; responses: SurveyResponseRecord[] };
const displayAnswer = (answer: unknown) => Array.isArray(answer) ? answer.join(", ") : typeof answer === "boolean" ? (answer ? "Yes" : "No") : String(answer ?? "");
const dateTime = (value?: string) => value ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "—";
const csvCell = (value: unknown) => {
  const text = String(value ?? "").replace(/\r?\n/g, " ");
  const safe = /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
};

export default function SurveyResponses() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedId, setSelectedId] = useState(searchParams.get("survey") || "");
  const [search, setSearch] = useState("");
  const surveysQuery = useQuery({ queryKey: ["school-surveys"], queryFn: async () => (await api.get<SurveyRecord[]>("/surveys")).data });
  const surveys = surveysQuery.data || [];

  useEffect(() => {
    if (!selectedId && surveys.length) setSelectedId(surveys[0].id);
  }, [selectedId, surveys]);
  useEffect(() => {
    if (selectedId && searchParams.get("survey") !== selectedId) setSearchParams({ survey: selectedId }, { replace: true });
  }, [selectedId, searchParams, setSearchParams]);

  const responseQuery = useQuery({
    queryKey: ["survey-responses", selectedId],
    queryFn: async () => (await api.get<SurveyResponsePayload>(`/surveys/${selectedId}/responses`)).data,
    enabled: Boolean(selectedId),
  });
  const responses = responseQuery.data?.responses || [];
  const filtered = useMemo(() => responses.filter(response => `${response.respondentName} ${response.respondentEmail} ${Object.values(response.answers).map(displayAnswer).join(" ")}`.toLowerCase().includes(search.toLowerCase())), [responses, search]);
  const survey = responseQuery.data?.survey || surveys.find(item => item.id === selectedId);

  const exportCsv = () => {
    if (!survey || !responses.length) return;
    const columns = ["Submitted at", "Respondent name", "Respondent email", ...survey.questions.map(question => question.label)];
    const rows = responses.map(response => [dateTime(response.submittedAt), response.respondentName, response.respondentEmail, ...survey.questions.map(question => displayAnswer(response.answers[question.id]))]);
    const csv = [columns, ...rows].map(row => row.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${survey.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-responses.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return <main className="min-h-full bg-[#f5f7fa] px-4 py-6 md:px-8 lg:px-10"><div className="mx-auto max-w-[1500px]">
    <div className="mb-6"><div className="mb-2 flex items-center gap-2 text-sm text-slate-500"><span>General Settings</span><span>/</span><span className="font-semibold text-[#263650]">Survey Responses & Feedback</span></div><h1 className="text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">Survey Responses & Feedback</h1><p className="mt-1 text-sm text-slate-500">Review what your school community has shared and export responses for follow-up.</p></div>

    <section className="mb-5 flex flex-wrap items-end justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4 md:p-5">
      <label className="block w-full max-w-xl text-xs font-semibold text-slate-500">Survey<select value={selectedId} onChange={event => setSelectedId(event.target.value)} className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50"><option value="">Select a survey</option>{surveys.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
      <button type="button" disabled={!responses.length} onClick={exportCsv} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 transition hover:border-indigo-200 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-40"><Download size={17} /> Export CSV</button>
    </section>

    {surveysQuery.isLoading ? <div className="grid min-h-56 place-items-center rounded-2xl border border-slate-200 bg-white text-sm text-slate-500"><Loader2 className="mr-2 animate-spin" size={18} />Loading surveys…</div> : surveysQuery.isError ? <div className="rounded-2xl border border-red-100 bg-red-50 p-5 text-sm text-red-700">Survey data could not be loaded. Refresh the page and try again.</div> : surveys.length === 0 ? <div className="grid min-h-64 place-items-center rounded-3xl border border-dashed border-slate-300 bg-white text-center"><div><FileQuestion className="mx-auto text-slate-300" size={34} /><h2 className="mt-3 font-semibold text-slate-800">Create your first survey</h2><p className="mt-1 text-sm text-slate-500">Once responses arrive, you can review them here.</p><a href="/settings/surveys" className="mt-4 inline-flex text-sm font-semibold text-indigo-600">Open Survey Form Creator</a></div></div> : !selectedId ? null : responseQuery.isLoading ? <div className="grid min-h-56 place-items-center rounded-2xl border border-slate-200 bg-white text-sm text-slate-500"><Loader2 className="mr-2 animate-spin" size={18} />Loading responses…</div> : responseQuery.isError ? <div className="rounded-2xl border border-red-100 bg-red-50 p-5 text-sm text-red-700">Responses could not be loaded. Refresh the page and try again.</div> : <>
      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <StatCard icon={MessageSquareText} label="Total responses" value={String(responses.length)} detail="All time" tone="indigo" />
        <StatCard icon={FileQuestion} label="Survey questions" value={String(survey?.questions.length || 0)} detail={survey?.status === "active" ? "Survey is live" : `Survey ${survey?.status || ""}`} tone="blue" />
        <StatCard icon={UsersRound} label="Named responses" value={String(responses.filter(response => response.respondentName || response.respondentEmail).length)} detail="Respondents who shared contact details" tone="green" />
      </div>

      <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 px-5 py-5 md:px-7"><div><h2 className="text-lg font-semibold text-slate-900">{survey?.title}</h2><p className="mt-1 text-sm text-slate-500">Responses are shown newest first.</p></div><label className="flex h-10 w-full max-w-sm items-center gap-2 rounded-xl border border-slate-200 px-3 text-slate-400"><Search size={16} /><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search responses" className="min-w-0 flex-1 text-sm text-slate-700 outline-none placeholder:text-slate-400" /></label></div>
        {responses.length === 0 ? <div className="grid min-h-64 place-items-center px-5 text-center"><div><span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-indigo-50 text-indigo-500"><BarChart3 /></span><h3 className="mt-4 font-semibold text-slate-800">No responses yet</h3><p className="mt-1 max-w-md text-sm leading-6 text-slate-500">Share the survey link or QR code with your school community. New submissions will appear here automatically.</p><a href="/settings/surveys" className="mt-4 inline-flex text-sm font-semibold text-indigo-600">Manage and share surveys</a></div></div> : filtered.length === 0 ? <div className="p-10 text-center text-sm text-slate-500">No responses match that search.</div> : <div className="divide-y divide-slate-100">{filtered.map((response, index) => <article key={response.id} className="px-5 py-5 md:px-7"><div className="flex flex-wrap items-start justify-between gap-3"><div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-full bg-indigo-50 text-sm font-bold text-indigo-600">{(response.respondentName || response.respondentEmail || `R${responses.length - index}`).trim().slice(0, 1).toUpperCase()}</span><div><div className="font-semibold text-slate-800">{response.respondentName || "Anonymous respondent"}</div><div className="mt-0.5 text-xs text-slate-500">{response.respondentEmail || "Contact details not provided"}</div></div></div><div className="text-xs text-slate-400">{dateTime(response.submittedAt)}</div></div><div className="mt-4 grid gap-x-6 gap-y-4 border-t border-slate-100 pt-4 md:grid-cols-2">{(survey?.questions || []).map(question => <div key={question.id} className="min-w-0"><div className="text-xs font-semibold leading-5 text-slate-500">{question.label}</div><div className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-slate-800">{response.answers[question.id] === undefined ? <span className="italic text-slate-300">Not answered</span> : displayAnswer(response.answers[question.id])}</div></div>)}</div></article>)}</div>}
      </section>
    </>}
  </div></main>;
}

function StatCard({ icon: Icon, label, value, detail, tone }: { icon: typeof MessageSquareText; label: string; value: string; detail: string; tone: "indigo" | "blue" | "green" }) {
  const styles = tone === "indigo" ? "bg-indigo-50 text-indigo-600" : tone === "blue" ? "bg-sky-50 text-sky-600" : "bg-emerald-50 text-emerald-600";
  return <div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="flex items-start justify-between"><div><div className="text-xs font-semibold uppercase tracking-[.1em] text-slate-400">{label}</div><div className="mt-2 text-2xl font-bold text-slate-900">{value}</div></div><span className={`grid h-10 w-10 place-items-center rounded-xl ${styles}`}><Icon size={19} /></span></div><div className="mt-2 text-xs text-slate-500">{detail}</div></div>;
}

