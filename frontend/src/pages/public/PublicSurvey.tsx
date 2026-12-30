import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, Loader2 } from "lucide-react";
import { useParams } from "react-router-dom";
import api from "@/lib/api";
import type { SurveyAnswer, SurveyQuestion, SurveyRecord, SurveySchoolBrand } from "@/lib/surveys";

type PublicSurveyData = { survey: SurveyRecord; school: SurveySchoolBrand };

export default function PublicSurvey() {
  const { subdomain = "", surveyId = "" } = useParams();
  const [answers, setAnswers] = useState<Record<string, SurveyAnswer>>({});
  const [pageIndex, setPageIndex] = useState(0);
  const [error, setError] = useState("");
  const query = useQuery({
    queryKey: ["public-survey", subdomain, surveyId],
    queryFn: async () => (await api.get<PublicSurveyData>(`/public/surveys/${encodeURIComponent(subdomain)}/${encodeURIComponent(surveyId)}`)).data,
    enabled: Boolean(subdomain && surveyId),
    retry: 1,
  });
  const submit = useMutation({
    mutationFn: async () => api.post(`/public/surveys/${encodeURIComponent(subdomain)}/${encodeURIComponent(surveyId)}/responses`, { respondentName: "", respondentEmail: "", answers }),
    onError: (requestError: any) => setError(requestError?.response?.data?.message || "We could not submit your response. Please try again."),
  });
  useEffect(() => { setPageIndex(0); setAnswers({}); setError(""); }, [subdomain, surveyId]);

  if (query.isLoading) return <main className="grid min-h-screen place-items-center bg-[#ededed] px-5"><div className="flex items-center gap-3 border border-slate-200 bg-white px-5 py-4 text-sm text-slate-600"><Loader2 className="animate-spin" size={18} />Loading survey…</div></main>;
  if (query.isError || !query.data) return <main className="grid min-h-screen place-items-center bg-[#ededed] px-5"><section className="w-full max-w-xl border border-slate-200 bg-white p-8 text-center"><h1 className="text-xl font-semibold text-slate-900">Survey unavailable</h1><p className="mt-2 text-sm leading-6 text-slate-600">This survey may have been closed, or the link may be out of date. Contact the school for a current link.</p></section></main>;
  if (submit.isSuccess) return <main className="grid min-h-screen place-items-center bg-[#ededed] px-5 py-10"><section className="w-full max-w-xl border border-slate-200 bg-white p-8 text-center md:p-12"><CheckCircle2 className="mx-auto text-emerald-700" size={30} /><h1 className="mt-4 text-2xl font-semibold text-slate-900">Thank you for sharing your feedback</h1><p className="mt-3 text-sm leading-6 text-slate-600">Your response has been sent to {query.data.school.name}.</p></section></main>;

  const survey = query.data.survey;
  const pageNumbers = survey.pagesEnabled ? [...new Set(survey.questions.map(question => question.page || 0))].sort((a, b) => a - b) : [0];
  const activePageIndex = Math.min(pageIndex, Math.max(pageNumbers.length - 1, 0));
  const activePage = pageNumbers[activePageIndex] ?? 0;
  const visibleQuestions = survey.pagesEnabled ? survey.questions.filter(question => (question.page || 0) === activePage) : survey.questions;
  const answered = (question: SurveyQuestion) => {
    const answer = answers[question.id];
    return answer !== undefined && answer !== "" && !(Array.isArray(answer) && answer.length === 0);
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const missing = visibleQuestions.find(question => question.required && !answered(question));
    if (missing) {
      setError(`Please answer “${missing.label}”.`);
      document.getElementById(`question-${missing.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    setError("");
    if (activePageIndex < pageNumbers.length - 1) {
      setPageIndex(activePageIndex + 1);
      document.getElementById("survey-form-top")?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    submit.mutate();
  };
  const setAnswer = (questionId: string, value: SurveyAnswer) => { setError(""); setAnswers(current => ({ ...current, [questionId]: value })); };
  const progress = survey.pagesEnabled ? ((activePageIndex + 1) / pageNumbers.length) * 100 : 100;

  return <main className="min-h-screen bg-[#ededed] px-3 py-6 text-[#202b3b] sm:px-5 sm:py-9">
    <form id="survey-form-top" onSubmit={onSubmit} className="mx-auto w-full max-w-[620px] border border-[#d8d8d8] bg-white shadow-sm">
      <header className="border-b border-[#dedede] px-5 py-4 text-center">
        <div className="text-sm font-medium text-slate-700">{survey.title}</div>
        <div className="mt-1 text-xs text-slate-500">{query.data.school.name}</div>
      </header>
      <div className="px-5 py-5 sm:px-8">
        {survey.pagesEnabled && <div className="mb-5 border-b border-dashed border-slate-300 pb-4">
          <div className="mb-2 flex justify-between text-xs text-slate-500"><span>Page {activePageIndex + 1} of {pageNumbers.length}</span><span>{Math.round(progress)}%</span></div>
          <div className="h-1.5 bg-slate-200"><div className="h-full bg-slate-700 transition-[width]" style={{ width: `${progress}%` }} /></div>
        </div>}
        {survey.description && <p className="mb-5 whitespace-pre-line text-sm leading-6 text-slate-600">{survey.description}</p>}
        <div>
          {visibleQuestions.map(question => <QuestionField key={question.id} question={question} value={answers[question.id]} onChange={value => setAnswer(question.id, value)} />)}
        </div>
        {error && <div role="alert" className="mt-4 border border-red-300 bg-red-50 px-3 py-2.5 text-sm text-red-700">{error}</div>}
        <div className="mt-6 flex flex-col items-center gap-3 border-t border-[#dedede] pt-5">
          <div className="flex w-full justify-between gap-3">
            {survey.pagesEnabled && activePageIndex > 0 ? <button type="button" onClick={() => { setPageIndex(activePageIndex - 1); setError(""); document.getElementById("survey-form-top")?.scrollIntoView({ behavior: "smooth", block: "start" }); }} className="h-10 border border-slate-400 px-5 text-sm text-slate-700 hover:bg-slate-50">Previous</button> : <span />}
            <button type="submit" disabled={submit.isPending} className="inline-flex h-10 min-w-24 items-center justify-center gap-2 bg-black px-6 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60">{submit.isPending ? <><Loader2 size={15} className="animate-spin" />Sending…</> : activePageIndex < pageNumbers.length - 1 ? "Next" : "Submit"}</button>
          </div>
          <div className="text-center text-[10px] text-slate-500">Never share any password-related information in this form.</div>
        </div>
      </div>
      <footer className="border-t border-[#dedede] px-5 py-4 text-center text-[10px] text-slate-500">Powered by ShuleCloud</footer>
    </form>
  </main>;
}

function QuestionField({ question, value, onChange }: { question: SurveyQuestion; value?: SurveyAnswer; onChange: (value: SurveyAnswer) => void }) {
  const field = "mt-2 h-10 w-full max-w-md border border-slate-400 bg-white px-3 text-sm text-slate-800 outline-none focus:border-slate-700";
  return <section id={`question-${question.id}`} className="scroll-mt-6 border-b border-dashed border-slate-300 py-4 last:border-b-0">
    <h2 className="text-sm font-medium leading-6 text-slate-800">{question.label}{question.required && <span className="ml-1 text-red-600">*</span>}</h2>
    <div className="mt-3">
      {question.type === "short_text" && <input required={question.required} value={typeof value === "string" ? value : ""} onChange={event => onChange(event.target.value)} placeholder="Your answer" maxLength={500} className={field} />}
      {question.type === "long_text" && <textarea required={question.required} value={typeof value === "string" ? value : ""} onChange={event => onChange(event.target.value)} placeholder="Your answer" rows={4} maxLength={4000} className={`${field} h-auto resize-y py-2.5`} />}
      {question.type === "single_choice" && <div className="space-y-2">{question.options.map((option, index) => <label key={`${question.id}-${index}`} className="flex cursor-pointer items-center gap-2 text-sm text-slate-700"><input type="radio" name={question.id} required={question.required} checked={value === option} onChange={() => onChange(option)} className="accent-slate-700" />{option}</label>)}</div>}
      {question.type === "multiple_choice" && <div className="space-y-2">{question.options.map((option, index) => { const selected = Array.isArray(value) ? value : []; return <label key={`${question.id}-${index}`} className="flex cursor-pointer items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={selected.includes(option)} onChange={event => onChange(event.target.checked ? [...selected, option] : selected.filter(item => item !== option))} className="accent-slate-700" />{option}</label>; })}</div>}
      {question.type === "rating" && <div><div className="flex justify-between text-[11px] text-slate-500"><span>Needs improvement</span><span>Excellent</span></div><div className="mt-2 flex justify-between gap-2 sm:max-w-md">{[1, 2, 3, 4, 5].map(rating => <label key={rating} className="flex cursor-pointer flex-col items-center gap-1 text-xs text-slate-600"><input type="radio" name={question.id} required={question.required} checked={value === rating} onChange={() => onChange(rating)} className="sr-only" /><span className={`grid h-9 w-9 place-items-center rounded-full border text-sm ${value === rating ? "border-slate-900 bg-slate-900 text-white" : "border-slate-400 bg-white"}`}>{rating}</span></label>)}</div></div>}
      {question.type === "yes_no" && <div className="flex gap-4">{[true, false].map(option => <label key={String(option)} className="flex cursor-pointer items-center gap-2 text-sm text-slate-700"><input type="radio" name={question.id} required={question.required} checked={value === option} onChange={() => onChange(option)} className="accent-slate-700" />{option ? "Yes" : "No"}</label>)}</div>}
    </div>
  </section>;
}
