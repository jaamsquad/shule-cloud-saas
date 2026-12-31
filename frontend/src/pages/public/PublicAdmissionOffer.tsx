import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Download, GraduationCap, LoaderCircle } from 'lucide-react';
import api from '@/lib/api';
import { downloadHtmlAsPdf } from '@/lib/pdfDoc';

const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char] as string));
const dateLabel = (value: unknown) => {
    if (!value) return '';
    const date = new Date(String(value));
    return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
};

export default function PublicAdmissionOffer() {
    const { school = '', token = '' } = useParams();
    const { data, isLoading, isError } = useQuery({
        queryKey: ['public_admission_offer', school, token],
        queryFn: async () => (await api.get(`/public/admission-offers/${encodeURIComponent(school)}/${encodeURIComponent(token)}`)).data,
        enabled: !!school && !!token,
        retry: false,
    });

    const download = () => {
        if (!data) return;
        const s = data.school || {};
        const a = data.application || {};
        const contacts = [s.address, s.phone ? `Tel: ${s.phone}` : '', s.email].filter(Boolean);
        const schoolName = s.name || 'School';
        const studentName = a.applicantName || 'Student';
        const className = a.className || 'the requested class';
        const approval = a.approval || {};
        const html = `<!doctype html><html><head><meta charset="utf-8"><title>Letter of Offer - ${esc(studentName)}</title><style>
          @page{size:A4;margin:16mm}*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
          body{font-family:Arial,Helvetica,sans-serif;color:#1e293b;font-size:13px;line-height:1.65;margin:0}
          .header{display:flex;align-items:center;gap:16px;padding-bottom:14px;border-bottom:3px solid #1e3a8a}.logo{width:78px;height:68px;object-fit:contain}.school h1{margin:0;color:#10213d;font-size:21px;text-transform:uppercase}.school p{margin:1px 0;color:#475569;font-size:11px}
          .reference{display:flex;justify-content:space-between;margin:22px 0}.title{text-align:center;color:#1e3a8a;font-size:18px;letter-spacing:1.4px;text-transform:uppercase;border-top:1px solid #dbe3ee;border-bottom:1px solid #dbe3ee;padding:10px;margin:18px 0}
          .details{background:#f8fafc;border-left:4px solid #1e3a8a;padding:12px 16px;margin:18px 0}.details p{margin:4px 0}.label{display:inline-block;width:150px;color:#64748b}
          .signatures{display:flex;gap:40px;margin-top:55px}.sig{flex:1;border-top:1px solid #1e293b;padding-top:5px;font-size:11px}.signimg{max-height:58px;max-width:180px;object-fit:contain}.stampimg{max-height:72px;max-width:100px;object-fit:contain;margin-left:12px}
        </style></head><body>
          <header class="header">${s.logo ? `<img class="logo" src="${esc(s.logo)}" alt="School logo">` : ''}<div class="school"><h1>${esc(schoolName)}</h1>${contacts.map((line: string) => `<p>${esc(line)}</p>`).join('')}</div></header>
          <div class="reference"><span><b>Admission No:</b> ${esc(a.admissionNumber || '—')}</span><span><b>Date:</b> ${esc(dateLabel(a.admittedAt))}</span></div>
          <p>Dear ${esc(a.parentName || 'Parent / Guardian')},</p>
          <h2 class="title">Letter of Offer</h2>
          <p>We are pleased to offer <b>${esc(studentName)}</b> admission to <b>${esc(schoolName)}</b> for <b>${esc(className)}</b>. Please use the admission number above in future communication with the school.</p>
          <section class="details"><p><span class="label">Student</span><b>${esc(studentName)}</b></p>${a.dob ? `<p><span class="label">Date of birth</span>${esc(dateLabel(a.dob))}</p>` : ''}<p><span class="label">Class requested / offered</span><b>${esc(className)}</b></p><p><span class="label">Admission number</span><b>${esc(a.admissionNumber || '—')}</b></p></section>
          <p>Please contact the school office if you need assistance completing the admission process. We look forward to welcoming ${esc(a.firstName || studentName)} to our school community.</p>
          <div class="signatures"><div class="sig">${s.signature ? `<img class="signimg" src="${esc(s.signature)}" alt="">` : ''}${s.stamp ? `<img class="stampimg" src="${esc(s.stamp)}" alt="">` : ''}<br><b>${esc(s.signerName || approval.by || '')}</b><br>${esc(s.signerTitle || approval.title || 'Principal')}, ${esc(schoolName)}${approval.signedAt ? `<br>Approved on ${esc(dateLabel(approval.signedAt))}` : ''}</div><div class="sig">Parent / guardian acceptance<br>Name and date</div></div>
        </body></html>`;
        void downloadHtmlAsPdf(`Letter of Offer - ${studentName}`, html, `Letter-of-Offer-${studentName}`);
    };

    return <main className="min-h-screen bg-slate-100 px-4 py-10 sm:py-16">
        <section className="mx-auto max-w-2xl overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-xl">
            <div className="border-b border-slate-100 bg-slate-50 px-6 py-8 text-center sm:px-10">
                {data?.school?.logo ? <img src={data.school.logo} alt={`${data.school.name} logo`} className="mx-auto mb-4 h-16 max-w-32 object-contain" /> : <GraduationCap className="mx-auto mb-4 h-12 w-12 text-indigo-600" />}
                <h1 className="text-2xl font-black text-slate-900">{data?.school?.name || 'Admission offer'}</h1>
                <p className="mt-2 text-sm text-slate-500">Your admission offer is ready.</p>
            </div>
            <div className="p-6 sm:p-10">
                {isLoading ? <div className="flex items-center justify-center gap-3 py-10 text-slate-500"><LoaderCircle className="h-5 w-5 animate-spin" /> Loading your offer letter…</div> : isError || !data ? <div className="rounded-2xl bg-amber-50 p-5 text-sm text-amber-900">This offer link is invalid or has expired. Please contact the school office for a new link.</div> : <>
                    <h2 className="text-center text-lg font-black uppercase tracking-widest text-indigo-900">Letter of Offer</h2>
                    <p className="mt-6 text-sm leading-7 text-slate-700">Congratulations, <b>{data.application.applicantName}</b> has been admitted to <b>{data.school.name}</b>.</p>
                    <div className="mt-5 grid gap-4 rounded-2xl bg-slate-50 p-5 sm:grid-cols-2">
                        <div><span className="block text-xs font-bold uppercase text-slate-400">Admission number</span><b className="mt-1 block text-slate-900">{data.application.admissionNumber || '—'}</b></div>
                        <div><span className="block text-xs font-bold uppercase text-slate-400">Class offered</span><b className="mt-1 block text-slate-900">{data.application.className || '—'}</b></div>
                    </div>
                    <button onClick={download} className="mt-7 flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3.5 font-bold text-white hover:bg-indigo-700"><Download className="h-5 w-5" /> Download letter of offer (PDF)</button>
                    <p className="mt-4 text-center text-xs text-slate-400">Keep your admission number for future school communication.</p>
                </>}
            </div>
        </section>
    </main>;
}
