import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { GraduationCap, Upload, CheckCircle2, Loader2, FileText, X, UserRound, UsersRound, MapPin, School, HeartPulse } from "lucide-react";
import { toast } from "sonner";
import api from "@/lib/api";
import { currentTenantSubdomain } from "@/lib/portal";

const BLUE = "#2563EB", NAVY = "#0B1B34", TEAL = "#10B981";

const initialForm = {
  applicantName: "", dob: "", gender: "Male", classApplied: "", boarding: "",
  studentPhone: "", studentEmail: "", birthCertNo: "", upi: "", shaNumber: "", placeOfBirth: "",
  nationality: "Kenyan", religion: "", bloodGroup: "", orphanStatus: "", identificationMark: "", totalSiblings: "", cast: "", osc: "",
  indexNumber: "", kcpeIndex: "", kcpeScore: "", kcpeYear: "", previousBoardRollNo: "",
  previousSchool: "", previousSchoolAddress: "", previousSchoolClass: "", previousSchoolYear: "",
  county: "", address: "", transportZone: "", disease: "",
  parentName: "", parentRelation: "Parent", parentNationalId: "", parentOccupation: "", contactPhone: "", contactEmail: "",
  fatherName: "", fatherNationalId: "", fatherPhone: "", fatherEmail: "", fatherOccupation: "", fatherEducation: "", fatherProfession: "", fatherIncome: "",
  motherName: "", motherNationalId: "", motherPhone: "", motherEmail: "", motherOccupation: "", motherEducation: "", motherProfession: "", motherIncome: "",
  guardianName: "", guardianRelation: "", guardianNationalId: "", guardianPhone: "", guardianEmail: "", guardianOccupation: "",
  notes: "", photoName: "", photo: "", documentName: "", document: "",
};

export default function PublicApplication() {
  const subdomain = currentTenantSubdomain() || "";
  const [submitted, setSubmitted] = useState<any>(null);
  const [form, setForm] = useState(initialForm);

  const { data: school } = useQuery({
    queryKey: ["public_apply_school", subdomain],
    queryFn: async () => (await api.get(`/public/apply/${subdomain}`)).data,
    enabled: !!subdomain,
    retry: false,
  });

  const set = (key: keyof typeof initialForm, value: string) => setForm(current => ({ ...current, [key]: value }));
  const schoolType = String(school?.schoolType || "Mixed");
  const residence = form.boarding || (schoolType === "Boarding" ? "Boarder" : schoolType === "Day" ? "Day Scholar" : "");

  const onUpload = (e: React.ChangeEvent<HTMLInputElement>, target: "photo" | "document") => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (target === "document" && !/(image\/|application\/pdf)/.test(file.type)) { toast.error("Only image or PDF files are allowed for supporting documents"); return; }
    if (target === "photo" && !file.type.startsWith("image/")) { toast.error("Student photo must be an image"); return; }
    if (file.size > 5 * 1024 * 1024) { toast.error("Each file must be under 5MB"); return; }
    const existingData = target === "photo" ? form.document : form.photo;
    const existingBytes = existingData ? Math.floor((existingData.length - existingData.indexOf(",") - 1) * 0.75) : 0;
    if (file.size + existingBytes > 6 * 1024 * 1024) { toast.error("Student photo and supporting document must total 6MB or less"); return; }
    const reader = new FileReader();
    reader.onloadend = () => setForm(current => target === "photo"
      ? { ...current, photo: String(reader.result), photoName: file.name }
      : { ...current, document: String(reader.result), documentName: file.name });
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const submit = useMutation({
    mutationFn: async () => {
      const parents = [
        { relation: "Father", name: form.fatherName, nationalId: form.fatherNationalId, phone: form.fatherPhone, email: form.fatherEmail, occupation: form.fatherOccupation, education: form.fatherEducation, profession: form.fatherProfession, income: form.fatherIncome },
        { relation: "Mother", name: form.motherName, nationalId: form.motherNationalId, phone: form.motherPhone, email: form.motherEmail, occupation: form.motherOccupation, education: form.motherEducation, profession: form.motherProfession, income: form.motherIncome },
        { relation: form.guardianRelation || "Guardian", name: form.guardianName, nationalId: form.guardianNationalId, phone: form.guardianPhone, email: form.guardianEmail, occupation: form.guardianOccupation },
      ].filter(parent => Object.values(parent).some(value => String(value || "").trim()));
      return (await api.post(`/public/apply/${subdomain}`, { ...form, boarding: residence, parents })).data;
    },
    onSuccess: (data: any) => setSubmitted(data),
    onError: (error: any) => toast.error(error.response?.data?.message || "Submission failed"),
  });

  const doSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.applicantName.trim() || !form.classApplied || !form.parentName.trim() || !form.contactPhone.trim()) {
      toast.error("Complete the student name, class, and primary parent or guardian contact");
      return;
    }
    if (schoolType === "Mixed" && !form.boarding) { toast.error("Choose the student's residence"); return; }
    submit.mutate();
  };

  if (!subdomain) return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 text-center px-6">
      <div><p className="text-lg font-black" style={{ color: NAVY }}>Open this page on a school's address</p><p className="text-slate-500 text-sm mt-1">e.g. yourschool.shulecloud.com/application</p></div>
    </div>
  );

  if (submitted) return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 px-6">
      <div className="bg-white rounded-3xl shadow-xl border border-slate-100 p-10 max-w-md text-center">
        <div className="w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4 text-white" style={{ background: TEAL }}><CheckCircle2 className="w-8 h-8" /></div>
        <h1 className="text-2xl font-black mb-2" style={{ color: NAVY }}>Application received!</h1>
        <p className="text-slate-500 text-sm">Your application to <b>{school?.name}</b> has been submitted.</p>
        <p className="mt-3 text-sm font-bold" style={{ color: BLUE }}>Reference: {submitted.applicationNo}</p>
        <p className="text-xs text-slate-400 mt-4">The school will review your application and get back to you.</p>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 py-10 px-4">
      <div className="max-w-4xl mx-auto">
        <div className="text-center mb-8">
          <div className="w-16 h-16 rounded-2xl flex items-center justify-center mx-auto mb-3 text-white overflow-hidden" style={{ background: BLUE }}>
            {school?.logo ? <img src={school.logo} alt="" className="w-full h-full object-cover" /> : <GraduationCap className="w-8 h-8" />}
          </div>
          <h1 className="text-3xl font-black" style={{ color: NAVY }}>{school?.name || "School"}</h1>
          <p className="text-slate-500 text-sm mt-1">Student Application Form</p>
          <p className="text-slate-400 text-xs mt-2">Please provide the learner and family details for the school admission record.</p>
        </div>

        <form onSubmit={doSubmit} className="bg-white rounded-3xl shadow-sm border border-slate-100 p-6 sm:p-8 space-y-8">
          <Section icon={UserRound} title="Student information" description="Learner identity and the class they are applying to." />
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <Field label="Student full name *"><input required value={form.applicantName} onChange={e => set("applicantName", e.target.value)} className={inp} autoComplete="name" /></Field>
            <Field label="Date of birth"><input type="date" value={form.dob} onChange={e => set("dob", e.target.value)} className={inp} /></Field>
            <Field label="Gender"><select value={form.gender} onChange={e => set("gender", e.target.value)} className={inp}><option>Male</option><option>Female</option><option>Other</option></select></Field>
            <Field label="Class applying for *">
              {school?.classes?.length ? (
                <select required value={form.classApplied} onChange={e => set("classApplied", e.target.value)} className={inp}>
                  <option value="">Select class</option>{school.classes.map((className: string) => <option key={className} value={className}>{className}</option>)}
                </select>
              ) : <input required value={form.classApplied} onChange={e => set("classApplied", e.target.value)} placeholder="e.g. Grade 4" className={inp} />}
            </Field>
            <Field label="Student phone"><input type="tel" value={form.studentPhone} onChange={e => set("studentPhone", e.target.value)} placeholder="07XX XXX XXX" className={inp} /></Field>
            <Field label="Student email"><input type="email" value={form.studentEmail} onChange={e => set("studentEmail", e.target.value)} className={inp} /></Field>
            <Field label="Birth certificate number"><input value={form.birthCertNo} onChange={e => set("birthCertNo", e.target.value)} className={inp} /></Field>
            <Field label="NEMIS UPI number"><input value={form.upi} onChange={e => set("upi", e.target.value)} className={inp} /></Field>
            <Field label="SHA number"><input value={form.shaNumber} onChange={e => set("shaNumber", e.target.value)} className={inp} /></Field>
            <Field label="Place of birth"><input value={form.placeOfBirth} onChange={e => set("placeOfBirth", e.target.value)} className={inp} /></Field>
            <Field label="Nationality"><input value={form.nationality} onChange={e => set("nationality", e.target.value)} className={inp} /></Field>
            <Field label="Religion"><input value={form.religion} onChange={e => set("religion", e.target.value)} className={inp} /></Field>
            <Field label="Blood group"><select value={form.bloodGroup} onChange={e => set("bloodGroup", e.target.value)} className={inp}><option value="">Select if known</option>{["A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-"].map(group => <option key={group}>{group}</option>)}</select></Field>
            <Field label="Orphan status"><select value={form.orphanStatus} onChange={e => set("orphanStatus", e.target.value)} className={inp}><option value="">Select if applicable</option><option>No</option><option>Single orphan</option><option>Double orphan</option></select></Field>
            <Field label="Total siblings"><input type="number" min="0" value={form.totalSiblings} onChange={e => set("totalSiblings", e.target.value)} className={inp} /></Field>
            <Field label="Identification mark"><input value={form.identificationMark} onChange={e => set("identificationMark", e.target.value)} className={inp} /></Field>
            <Field label="Cast"><input value={form.cast} onChange={e => set("cast", e.target.value)} className={inp} /></Field>
            <Field label="OSC"><select value={form.osc} onChange={e => set("osc", e.target.value)} className={inp}><option value="">Select if applicable</option><option>Yes</option><option>No</option></select></Field>
            <Field label="KCSE / KJSEA index number"><input value={form.indexNumber} onChange={e => set("indexNumber", e.target.value)} className={inp} /></Field>
            <Field label="KCPE / KPSEA index"><input value={form.kcpeIndex} onChange={e => set("kcpeIndex", e.target.value)} className={inp} /></Field>
            <Field label="KCPE / KPSEA score"><input value={form.kcpeScore} onChange={e => set("kcpeScore", e.target.value)} className={inp} /></Field>
            <Field label="KCPE / KPSEA year"><input type="number" min="1950" max="2100" value={form.kcpeYear} onChange={e => set("kcpeYear", e.target.value)} className={inp} /></Field>
            <Field label="Previous ID / board roll no."><input value={form.previousBoardRollNo} onChange={e => set("previousBoardRollNo", e.target.value)} className={inp} /></Field>
            <Field label="Student photo (optional)">
              <UploadField name={form.photoName} onChange={e => onUpload(e, "photo")} onClear={() => setForm(current => ({ ...current, photo: "", photoName: "" }))} accept="image/*" empty="Upload student photo" />
            </Field>
          </div>

          <div className="border-t border-slate-100 pt-7">
            <Section icon={School} title="Previous school" description="Add the learner's most recent school details, if applicable." />
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 mt-4">
              <Field label="Previous school"><input value={form.previousSchool} onChange={e => set("previousSchool", e.target.value)} className={inp} /></Field>
              <Field label="Last class attended"><input value={form.previousSchoolClass} onChange={e => set("previousSchoolClass", e.target.value)} className={inp} /></Field>
              <Field label="Year left"><input type="number" min="1950" max="2100" value={form.previousSchoolYear} onChange={e => set("previousSchoolYear", e.target.value)} className={inp} /></Field>
              <Field label="Previous school location" className="sm:col-span-2 lg:col-span-3"><input value={form.previousSchoolAddress} onChange={e => set("previousSchoolAddress", e.target.value)} className={inp} /></Field>
            </div>
          </div>

          <div className="border-t border-slate-100 pt-7">
            <Section icon={MapPin} title="Residence and home address" description="Tell the school where the learner lives and their residence arrangement." />
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 mt-4">
              <Field label="Residence *">
                <select required={schoolType === "Mixed"} disabled={schoolType !== "Mixed"} value={residence} onChange={e => set("boarding", e.target.value)} className={inp + " disabled:bg-slate-50 disabled:text-slate-500"}>
                  <option value="">Select residence</option><option value="Day Scholar">Day Scholar</option><option value="Boarder">Boarder</option>
                </select>
                {schoolType !== "Mixed" && <p className="mt-1 text-[10px] text-slate-400">Set by the school ({residence}).</p>}
              </Field>
              <Field label="County"><input value={form.county} onChange={e => set("county", e.target.value)} className={inp} /></Field>
              <Field label="Transport zone (if known)"><input value={form.transportZone} onChange={e => set("transportZone", e.target.value)} className={inp} /></Field>
              <Field label="Home address / village" className="sm:col-span-2 lg:col-span-3"><textarea value={form.address} onChange={e => set("address", e.target.value)} rows={2} className={inp + " h-auto py-3"} /></Field>
            </div>
          </div>

          <div className="border-t border-slate-100 pt-7">
            <Section icon={UsersRound} title="Primary parent or guardian" description="A school contact is required. Provide the main person to contact about this application." />
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 mt-4">
              <Field label="Full name *"><input required value={form.parentName} onChange={e => set("parentName", e.target.value)} className={inp} /></Field>
              <Field label="Relationship to student"><select value={form.parentRelation} onChange={e => set("parentRelation", e.target.value)} className={inp}>{["Parent", "Father", "Mother", "Guardian", "Uncle", "Aunt", "Grandparent", "Other"].map(relation => <option key={relation}>{relation}</option>)}</select></Field>
              <Field label="National ID"><input value={form.parentNationalId} onChange={e => set("parentNationalId", e.target.value)} className={inp} /></Field>
              <Field label="Phone number *"><input type="tel" required value={form.contactPhone} onChange={e => set("contactPhone", e.target.value)} placeholder="07XX XXX XXX" className={inp} autoComplete="tel" /></Field>
              <Field label="Email address"><input type="email" value={form.contactEmail} onChange={e => set("contactEmail", e.target.value)} className={inp} autoComplete="email" /></Field>
              <Field label="Occupation"><input value={form.parentOccupation} onChange={e => set("parentOccupation", e.target.value)} className={inp} /></Field>
            </div>
          </div>

          <div className="border-t border-slate-100 pt-7">
            <Section icon={UsersRound} title="Parent and guardian records" description="Add the available father, mother and guardian details. These can be completed later by the school." />
            <div className="grid lg:grid-cols-2 gap-5 mt-4">
              <ContactCard title="Father details" fields={[
                ["Father name", "fatherName"], ["National ID", "fatherNationalId"], ["Phone", "fatherPhone"], ["Email", "fatherEmail"], ["Occupation", "fatherOccupation"], ["Education", "fatherEducation"], ["Profession", "fatherProfession"], ["Income (optional)", "fatherIncome"],
              ]} form={form} set={set} />
              <ContactCard title="Mother details" fields={[
                ["Mother name", "motherName"], ["National ID", "motherNationalId"], ["Phone", "motherPhone"], ["Email", "motherEmail"], ["Occupation", "motherOccupation"], ["Education", "motherEducation"], ["Profession", "motherProfession"], ["Income (optional)", "motherIncome"],
              ]} form={form} set={set} />
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 mt-5">
              <Field label="Additional guardian name"><input value={form.guardianName} onChange={e => set("guardianName", e.target.value)} className={inp} /></Field>
              <Field label="Relationship"><input value={form.guardianRelation} onChange={e => set("guardianRelation", e.target.value)} placeholder="e.g. Aunt" className={inp} /></Field>
              <Field label="National ID"><input value={form.guardianNationalId} onChange={e => set("guardianNationalId", e.target.value)} className={inp} /></Field>
              <Field label="Phone"><input type="tel" value={form.guardianPhone} onChange={e => set("guardianPhone", e.target.value)} className={inp} /></Field>
              <Field label="Email"><input type="email" value={form.guardianEmail} onChange={e => set("guardianEmail", e.target.value)} className={inp} /></Field>
              <Field label="Occupation"><input value={form.guardianOccupation} onChange={e => set("guardianOccupation", e.target.value)} className={inp} /></Field>
            </div>
          </div>

          <div className="border-t border-slate-100 pt-7">
            <Section icon={HeartPulse} title="Supporting information" description="Share any health or admission notes the school should know." />
            <div className="grid sm:grid-cols-2 gap-4 mt-4">
              <Field label="Disease or health needs"><textarea value={form.disease} onChange={e => set("disease", e.target.value)} rows={2} className={inp + " h-auto py-3"} /></Field>
              <Field label="Additional notes"><textarea value={form.notes} onChange={e => set("notes", e.target.value)} rows={2} className={inp + " h-auto py-3"} /></Field>
              <Field label="Supporting document (image or PDF, max 5MB)">
                <UploadField name={form.documentName} onChange={e => onUpload(e, "document")} onClear={() => setForm(current => ({ ...current, document: "", documentName: "" }))} accept="image/*,application/pdf" empty="Upload birth certificate or report card" />
              </Field>
            </div>
          </div>

          <button type="submit" disabled={submit.isPending} className="w-full h-12 inline-flex items-center justify-center gap-2 font-bold text-white rounded-xl shadow-lg disabled:opacity-50" style={{ background: BLUE }}>
            {submit.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />} Submit Application
          </button>
        </form>
        <p className="text-center text-[11px] text-slate-400 mt-4">Powered by AfeyLabs · ShuleCloud</p>
      </div>
    </div>
  );
}

const inp = "w-full min-h-11 px-4 border border-slate-200 rounded-xl text-sm focus:outline-none focus:border-[#2563EB] disabled:cursor-not-allowed";
function Field({ label, children, className = "" }: { label: string; children: React.ReactNode; className?: string }) {
  return <div className={className}><label className="block text-xs font-bold text-slate-600 mb-1.5">{label}</label>{children}</div>;
}
function Section({ icon: Icon, title, description }: { icon: typeof GraduationCap; title: string; description: string }) {
  return <div className="flex items-start gap-3"><div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 bg-blue-50 text-blue-600"><Icon className="w-4 h-4" /></div><div><h2 className="font-black text-sm text-slate-800">{title}</h2><p className="text-xs text-slate-400 mt-1">{description}</p></div></div>;
}
function UploadField({ name, onChange, onClear, accept, empty }: { name: string; onChange: (event: React.ChangeEvent<HTMLInputElement>) => void; onClear: () => void; accept: string; empty: string }) {
  return name ? (
    <div className="h-11 px-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center gap-2"><FileText className="w-4 h-4 text-blue-600" /><span className="text-xs font-bold text-slate-600 flex-1 truncate">{name}</span><button type="button" onClick={onClear} className="text-slate-400 hover:text-rose-500" aria-label="Remove file"><X className="w-4 h-4" /></button></div>
  ) : (
    <label className="h-11 px-3 rounded-xl border border-dashed border-slate-300 bg-slate-50 hover:border-blue-400 flex items-center gap-2 text-slate-500 text-xs font-bold cursor-pointer"><Upload className="w-4 h-4" />{empty}<input type="file" accept={accept} onChange={onChange} className="hidden" /></label>
  );
}
function ContactCard({ title, fields, form, set }: { title: string; fields: [string, keyof typeof initialForm][]; form: typeof initialForm; set: (key: keyof typeof initialForm, value: string) => void }) {
  return <div className="rounded-2xl border border-slate-100 bg-slate-50/60 p-4"><h3 className="text-xs font-black text-slate-700 mb-3">{title}</h3><div className="grid sm:grid-cols-2 gap-3">{fields.map(([label, key]) => <Field key={key} label={label}><input type={String(key).toLowerCase().includes("email") ? "email" : "text"} value={form[key]} onChange={event => set(key, event.target.value)} className={inp + " bg-white"} /></Field>)}</div></div>;
}
