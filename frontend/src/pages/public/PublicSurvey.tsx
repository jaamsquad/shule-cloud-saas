import { useState } from "react";
import type { FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, GraduationCap, Loader2, ShieldCheck, Star } from "lucide-react";
import { useParams } from "react-router-dom";
import api from "@/lib/api";
import { API_ORIGIN } from "@/lib/config";
import type { SurveyAnswer, SurveyQuestion, SurveyRecord, SurveySchoolBrand } from "@/lib/surveys";

type PublicSurveyData = { survey: SurveyRecord; school: SurveySchoolBrand };

export default function PublicSurvey() {
  const { subdomain = "", surveyId = "" } = useParams();
  const [respondentName, setRespondentName] = useState("");
  const [respondentEmail, setRespondentEmail] = useState("");
  const [answers, setAnswers] = useState<Record<string, SurveyAnswer>>({});
  const [error, setError] = useState("");
  const query = useQuery({
    queryKey: ["public-survey", subdomain, surveyId],
    queryFn: async () => (await api.get<PublicSurveyData>(`/public/surveys/${encodeURIComponent(subdomain)}/${encodeURIComponent(surveyId)}`)).data,
    enabled: Boolean(subdomain && surveyId),
    retry: 1,
  });
  const submit = useMutation({
    mutationFn: async () => api.post(`/public/surveys/${encodeURIComponent(subdomain)}/${encodeURIComponent(surveyId)}/responses`, { respondentName, respondentEmail, answers }),
    onError: (requestError: any) => setError(requestError?.response?.data?.message || "We could not submit your response. Please try again."),
  });
  const data = query.data;
  const rawSchoolLogo = data?.school?.logo || null;
  const schoolLogo = rawSchoolLogo && /^\/?uploads\//.test(rawSchoolLogo) ? `${API_ORIGIN}/${rawSchoolLogo.replace(/^\/+/, "")}` : rawSchoolLogo;
  const setAnswer = (questionId: string, value: SurveyAnswer) => { setError(""); setAnswers(current => ({ ...current, [questionId]: value })); };
  const isAnswered = (question: SurveyQuestion) => {
    const answer = answers[question.id];
    return answer !== undefined && answer !== "" && !(Array.isArray(answer) && answer.length === 0);
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const missing = (data?.survey.questions || []).find(question => question.required && !isAnswered(question));
    if (missing) { setError(`Please answer “${missing.label}”.`); document.getElementById(`question-${missing.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }); return; }
    setError("");
    submit.mutate();
  };

  if (query.isLoading) return <main className="grid min-h-screen place-items-center bg-[#f4f7fb] px-5"><div className="flex items-center gap-3 rounded-2xl bg-white px-5 py-4 text-sm text-slate-500 shadow-sm"><Loader2 className="animate-spin text-indigo-600" size={19} />Loading survey…</div></main>;
  if (query.isError || !data) return <main className="grid min-h-screen place-items-center bg-[#f4f7fb] px-5"><section className="max-w-md rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-sm"><div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-slate-100 text-slate-500"><GraduationCap size={26} /></div><h1 className="mt-5 text-xl font-semibold text-slate-900">Survey unavailable</h1><p className="mt-2 text-sm leading-6 text-slate-500">This survey may have been closed, or the link may be out of date. Contact the school for a current link.</p></section></main>;
  if (submit.isSuccess) return <main className="grid min-h-screen place-items-center bg-[#f4f7fb] px-5 py-10"><section className="w-full max-w-xl rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-sm md:p-12"><div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-emerald-50 text-emerald-600"><CheckCircle2 size={32} /></div><h1 className="mt-5 text-2xl font-bold text-slate-900">Thank you for sharing your feedback</h1><p className="mx-auto mt-3 max-w-md text-sm leading-6 text-slate-500">Your response has been sent to {data.school.name}. Your feedback helps the school make better decisions.</p><div className="mt-7 flex items-center justify-center gap-2 text-xs font-medium text-slate-400"><ShieldCheck size={15} />Your response was submitted securely</div></section></main>;

  const survey = data.survey;
  return <main className="min-h-screen bg-[#f4f7fb] px-4 py-8 sm:px-6 md:py-12">
    <div className="mx-auto max-w-4xl">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3 px-1">
        <div className="flex min-w-0 items-center gap-3"><span className="relative grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-xl bg-[#202b3b] text-white">{schoolLogo ? <><GraduationCap size={24} /><img src={schoolLogo} alt="" onError={event => { event.currentTarget.style.display = "none"; }} className="absolute inset-0 h-full w-full rounded-xl border border-slate-200 bg-white object-contain p-1.5" /></> : <GraduationCap size={24} />}</span><div className="min-w-0"><div className="truncate text-sm font-bold text-slate-900">{data.school.name}</div><div className="text-xs text-slate-500">School feedback</div></div></div><span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-500"><ShieldCheck size={14} className="text-emerald-600" />Secure form</span>
      </header>

      <form onSubmit={onSubmit} className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-[0_15px_45px_rgba(25,48,80,.08)]">
        <div className="h-2 bg-gradient-to-r from-[#148961] via-[#5c67f2] to-[#76a9ec]" />
        <div className="border-b border-slate-100 px-5 py-7 sm:px-8 md:px-12 md:py-9"><div className="mb-3 text-xs font-bold uppercase tracking-[.15em] text-indigo-600">School survey</div><h1 className="text-2xl font-bold leading-tight text-slate-900 md:text-3xl">{survey.title}</h1>{survey.description && <p className="mt-3 max-w-2xl whitespace-pre-line text-sm leading-7 text-slate-500">{survey.description}</p>}<p className="mt-4 text-xs text-slate-400"><span className="font-semibold text-slate-600">{survey.questions.length}</span> questions · Most people finish in {Math.max(1, Math.ceil(survey.questions.length * 0.35))} minutes</p></div>

        <div className="space-y-6 px-5 py-6 sm:px-8 md:px-12 md:py-8">
          <section className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4 sm:p-5"><div className="mb-3 text-sm font-semibold text-slate-800">About you <span className="font-normal text-slate-400">(optional)</span></div><div className="grid gap-4 sm:grid-cols-2"><label className="block text-xs font-semibold text-slate-600">Name<input value={respondentName} onChange={event => setRespondentName(event.target.value)} maxLength={120} autoComplete="name" placeholder="Your name" className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50" /></label><label className="block text-xs font-semibold text-slate-600">Email<input type="email" value={respondentEmail} onChange={event => setRespondentEmail(event.target.value)} maxLength={254} autoComplete="email" placeholder="you@example.com" className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50" /></label></div></section>

          {survey.questions.map((question, index) => <QuestionField key={question.id} question={question} index={index} value={answers[question.id]} onChange={value => setAnswer(question.id, value)} />)}

          {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
          <div className="flex flex-col items-stretch justify-between gap-4 border-t border-slate-100 pt-6 sm:flex-row sm:items-center"><p className="text-xs leading-5 text-slate-400">By submitting, you agree to share this feedback with {data.school.name}.</p><button type="submit" disabled={submit.isPending} className="inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#2864e8] px-6 text-sm font-bold text-white shadow-sm transition hover:bg-[#1f53c9] disabled:cursor-wait disabled:opacity-60">{submit.isPending ? <><Loader2 className="animate-spin" size={17} />Submitting…</> : <>Submit feedback <CheckCircle2 size={17} /></>}</button></div>
        </div>
      </form>
      <footer className="py-6 text-center text-xs text-slate-400">Powered by <span className="font-semibold text-slate-500">ShuleCloud</span></footer>
    </div>
  </main>;
}

function QuestionField({ question, index, value, onChange }: { question: SurveyQuestion; index: number; value?: SurveyAnswer; onChange: (value: SurveyAnswer) => void }) {
  const baseInput = "mt-2 w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50";
  return <section id={`question-${question.id}`} className="scroll-mt-6 rounded-2xl border border-slate-200 p-4 sm:p-5 md:p-6">
    <div className="mb-4 flex items-start gap-3"><span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-indigo-50 text-xs font-bold text-indigo-600">{index + 1}</span><h2 className="pt-0.5 text-base font-semibold leading-6 text-slate-800">{question.label}{question.required && <span className="ml-1 text-red-500">*</span>}</h2></div>
    <div className="ml-10">
      {question.type === "short_text" && <input required={question.required} value={typeof value === "string" ? value : ""} onChange={event => onChange(event.target.value)} placeholder="Your answer" maxLength={500} className={baseInput} />}
      {question.type === "long_text" && <textarea required={question.required} value={typeof value === "string" ? value : ""} onChange={event => onChange(event.target.value)} placeholder="Share your thoughts…" rows={4} maxLength={4000} className={`${baseInput} resize-y`} />}
      {question.type === "single_choice" && <div className="space-y-2">{question.options.map(option => <label key={option} className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-3 text-sm transition ${value === option ? "border-indigo-300 bg-indigo-50/60 text-indigo-800" : "border-slate-200 text-slate-700 hover:border-slate-300"}`}><input type="radio" name={question.id} required={question.required} checked={value === option} onChange={() => onChange(option)} className="h-4 w-4 accent-indigo-600" />{option}</label>)}</div>}
      {question.type === "multiple_choice" && <div className="space-y-2">{question.options.map(option => { const selected = Array.isArray(value) ? value : []; return <label key={option} className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-3 text-sm transition ${selected.includes(option) ? "border-indigo-300 bg-indigo-50/60 text-indigo-800" : "border-slate-200 text-slate-700 hover:border-slate-300"}`}><input type="checkbox" checked={selected.includes(option)} onChange={event => onChange(event.target.checked ? [...selected, option] : selected.filter(item => item !== option))} className="h-4 w-4 rounded accent-indigo-600" />{option}</label>; })}</div>}
      {question.type === "rating" && <div><div className="flex items-center justify-between text-xs text-slate-400"><span>Needs improvement</span><span>Excellent</span></div><div className="mt-2 flex flex-wrap items-center gap-2 sm:gap-3">{[1, 2, 3, 4, 5].map(rating => <button key={rating} type="button" onClick={() => onChange(rating)} aria-label={`Rate ${rating} out of 5`} aria-pressed={value === rating} className={`grid h-11 w-11 place-items-center rounded-full border text-sm font-semibold transition ${value === rating ? "border-indigo-500 bg-indigo-600 text-white shadow-sm" : "border-slate-200 bg-white text-slate-600 hover:border-indigo-300"}`}>{rating}</button>)}<Star size={17} className="ml-1 text-amber-400" /></div></div>}
      {question.type === "yes_no" && <div className="flex gap-2">{[true, false].map(option => <button key={String(option)} type="button" aria-pressed={value === option} onClick={() => onChange(option)} className={`rounded-xl border px-5 py-2.5 text-sm font-semibold transition ${value === option ? "border-indigo-500 bg-indigo-600 text-white" : "border-slate-200 text-slate-600 hover:border-indigo-300"}`}>{option ? "Yes" : "No"}</button>)}</div>}
    </div>
  </section>;
}

