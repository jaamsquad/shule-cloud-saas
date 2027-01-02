import { useState } from "react";
import { Search, Save, AlertCircle, Loader2, Users, Lock, Send } from "lucide-react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import api from "@/lib/api";
import { useGrading, type Grading } from "@/lib/grading";
import { toast } from "sonner";
import { PageTitle, PanelCard } from "../../../../../portals/PortalShell";

// Approval-batch status → badge colours (mirrors the HOD Marks Approval tab).
const BATCH_BADGE: Record<string, string> = {
    Approved: "bg-emerald-100 text-emerald-700", Submitted: "bg-blue-100 text-blue-700",
    Returned: "bg-amber-100 text-amber-700", Rejected: "bg-rose-100 text-rose-700",
    Locked: "bg-slate-800 text-white", Draft: "bg-slate-100 text-slate-500",
};

interface MarkEntry {
    _id?: string;
    studentId: string;
    studentName: string;
    admNo?: string;
    subjectId: string;
    subjectName: string;
    examId: string;
    marksObtained: number | string;
    totalMarks: number;
    grade?: string;
    gradePoints?: number;
    remarks?: string;
    attendanceStatus?: "Present" | "Absent" | "Sick";
}

// Grade, points and remark from the configured grading scale for the class being entered.
function autoGrade(marks: number, total: number, g: Grading): { grade: string; points: number; remarks: string } {
    const pct = total > 0 ? (marks / total) * 100 : 0;
    const band = g.gradeOf(pct);
    return { grade: band.grade, points: band.points, remarks: band.remark || "" };
}

export default function ExamMarks() {
    const [selectedExam, setSelectedExam] = useState<any>(null);
    const [selectedClass, setSelectedClass] = useState<any>(null);
    const [selectedStream, setSelectedStream] = useState<any>(null);   // v2 stream (East/South)
    const [selectedSubject, setSelectedSubject] = useState<any>(null);
    const [selectedPaper, setSelectedPaper] = useState<any>(null);
    const [entries, setEntries] = useState<MarkEntry[]>([]);
    const [search, setSearch] = useState("");
    const queryClient = useQueryClient();

    // Determine if current user is a teacher (data isolation)
    const currentUser = (() => { try { return JSON.parse(localStorage.getItem("user") || "{}"); } catch { return {}; } })();
    const isTeacher = (currentUser.role || "").toLowerCase().includes("teacher");
    const teacherName = currentUser.name || "";

    // Exams this person may enter marks for: admins get every exam, teachers only this term's.
    const { data: examsRaw = [] } = useQuery<any[]>({
        queryKey: ["exams_for_marks"],
        queryFn: async () => (await api.get("/academics/exams", { params: { for: "marks" } })).data,
    });
    const { data: marksWindow } = useQuery<any>({
        queryKey: ["marks_window"],
        queryFn: async () => (await api.get("/academics/marks-window")).data,
    });
    const exams = examsRaw;

    // Fetch the full exam detail to get subjectConfigs and missingMarkPolicy
    const { data: examDetail } = useQuery<any>({
        queryKey: ["exam_detail_marks", selectedExam?._id],
        queryFn: async () => (await api.get(`/academics/exams/${selectedExam._id}`)).data,
        enabled: !!selectedExam,
    });
    // subjectConfigs from exam creation — tells us which subjects are examined + their max marks
    const examSubjectConfigs: Array<{ subjectId: string; subjectName: string; maxMarks: number }> =
        examDetail?.subjectConfigs || [];

    // v2 classes (Form 4) + streams (East/South) for the chosen class.
    const { data: classes = [] } = useQuery<any[]>({
        queryKey: ["v2_classes"],
        queryFn: async () => (await api.get("/v2/classes")).data || [],
    });
    const { data: streams = [] } = useQuery<any[]>({
        queryKey: ["v2_streams", selectedClass?._id],
        enabled: !!selectedClass?._id,
        queryFn: async () => (await api.get("/v2/streams", { params: { classId: selectedClass._id } })).data || [],
    });

    const { data: subjectsRaw = [] } = useQuery<any[]>({
        queryKey: ["subjects"],
        queryFn: async () => (await api.get("/subjects")).data,
    });
    // Filter subjects: if exam has subjectConfigs, only show those subjects
    const subjects = (() => {
        let base = isTeacher
            ? subjectsRaw.filter((s: any) =>
                !s.teacherId ||
                s.teacherName?.toLowerCase().includes(teacherName.toLowerCase()) ||
                s.teacherId === currentUser.id
              )
            : subjectsRaw;

        // If the selected exam has configured subjects, restrict to those only
        if (examSubjectConfigs.length > 0) {
            const allowedIds   = new Set(examSubjectConfigs.map(c => c.subjectId));
            const allowedNames = new Set(examSubjectConfigs.map(c => c.subjectName?.toLowerCase()));
            base = base.filter((s: any) =>
                allowedIds.has(s._id?.toString()) ||
                allowedNames.has((s.name || s.subjectName || "").toLowerCase())
            );
        }
        return base;
    })();

    // A subject can be split into weighted papers (General Settings → Subject Paper Ratios);
    // when it has any, a paper must be picked before marks entry — its "out of" then governs
    // this sheet, and the subject's overall score is combined from the ratios automatically.
    const { data: subjectPapers = [] } = useQuery<any[]>({
        queryKey: ["subject_papers", selectedSubject?._id],
        queryFn: async () => (await api.get("/academics/subject-papers", { params: { subjectId: selectedSubject._id } })).data,
        enabled: !!selectedSubject,
    });

    // Get the max marks for the selected subject from exam's subjectConfigs
    const subjectMaxMarks = (() => {
        if (selectedPaper) return selectedPaper.outOf || 100;
        if (!selectedSubject || examSubjectConfigs.length === 0) return 100;
        const cfg = examSubjectConfigs.find(c =>
            c.subjectId === selectedSubject._id?.toString() ||
            c.subjectName?.toLowerCase() === (selectedSubject.name || "").toLowerCase()
        );
        return cfg?.maxMarks || 100;
    })();

    const { data: allStudents = [], isLoading: loadingStudents } = useQuery<any[]>({
        queryKey: ["students"],
        queryFn: async () => (await api.get("/students")).data,
    });

    // The configured grading for the class being entered (class template → class/school criteria → settings).
    const grading = useGrading(selectedClass?._id, selectedClass?.name || selectedClass?.className);


    // Filter students for the selected class + stream. Match by v2 classId/streamId
    // when stored on the student, else fall back to class/stream TEXT.
    const normTxt = (v: any) => String(v ?? "").toLowerCase().replace(/\s+/g, " ").trim();
    const students = selectedClass
        ? allStudents.filter((s: any) => {
            const classOk = s.classId === selectedClass._id ||
                normTxt(s.studentClass || s.currentClass) === normTxt(selectedClass.name || selectedClass.className);
            if (!classOk) return false;
            if (!selectedStream) return true;   // "All streams"
            return String(s.streamId) === String(selectedStream._id) ||
                normTxt(s.stream || s.streamName) === normTxt(selectedStream.name);
          })
        : [];

    const { data: existingMarks = [] } = useQuery<any[]>({
        queryKey: ["exam-marks", selectedExam?._id, selectedClass?._id, selectedSubject?._id],
        queryFn: async () => {
            if (!selectedExam || !selectedClass || !selectedSubject) return [];
            const r = await api.get(`/academics/exam-marks?examId=${selectedExam._id}&classId=${selectedClass._id}&subjectId=${selectedSubject._id}`);
            return r.data;
        },
        enabled: !!selectedExam && !!selectedClass && !!selectedSubject,
    });

    const saveMutation = useMutation({
        mutationFn: async (data: any[]) => {
            return api.post("/academics/exam-marks/bulk", { entries: data });
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ["exam-marks"] });
            toast.success("Marks saved successfully!");
        },
        onError: (e: any) => toast.error(e?.response?.data?.message || "Failed to save marks"),
    });

    // ── Approval status of this (exam × subject) batch, so the teacher sees whether
    //    it's Submitted / Approved / Locked / Returned, and can Submit for approval.
    const subjectName = selectedSubject?.name || selectedSubject?.subjectName || "";
    const { data: batchStatus } = useQuery<{ status?: string; _id?: string } | null>({
        queryKey: ["mark_batch_status", selectedExam?._id, subjectName],
        enabled: !!selectedExam?._id && !!subjectName,
        queryFn: async () => {
            const r = await api.get(`/mark-approvals`, { params: { examId: selectedExam._id, subject: subjectName } });
            const list = Array.isArray(r.data) ? r.data : [];
            return list[0] || null;
        },
    });
    const status = batchStatus?.status || "";
    const isLockedStatus = status === "Approved" || status === "Locked";

    const submitMutation = useMutation({
        mutationFn: async () => api.post("/mark-approvals/submit", {
            examId: selectedExam._id,
            examName: selectedExam.examName || selectedExam.name,
            subject: subjectName,
            className: selectedClass?.name || selectedClass?.className,
        }),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ["mark_batch_status", selectedExam?._id, subjectName] });
            toast.success("Marks submitted to HOD for approval");
        },
        onError: (e: any) => toast.error(e?.response?.data?.message || "Failed to submit"),
    });

    const loadStudents = () => {
        if (!selectedExam || !selectedClass || !selectedSubject || students.length === 0) {
            return toast.error("Ensure exam, class, subject are selected and students are loaded.");
        }
        const mapped = students.map((s: any) => {
        const name = s.studentName || (s.firstName && s.lastName ? `${s.firstName} ${s.lastName}` : null) || s.fullName || s.name || s.admNo || "Student";
            const adm = s.admissionNumber || s.admNo || s.registrationNo || "—";
            const existing = existingMarks.find((m: any) => m.studentId === s._id);
            // When a paper is selected, enter/show that paper's own score, not the subject's
            // already-combined one.
            const paperScore = selectedPaper ? existing?.papers?.[selectedPaper._id] : null;
            if (existing && (!selectedPaper || paperScore)) {
                // Re-calculate grade using the configured scale when loading existing marks
                const m = Number(selectedPaper ? paperScore.marksObtained : existing.marksObtained);
                const t = Number(selectedPaper ? (paperScore.totalMarks || subjectMaxMarks) : existing.totalMarks) || 100;
                const { grade, points, remarks } = autoGrade(m, t, grading);
                return { ...existing, marksObtained: m, totalMarks: t, studentName: name, admNo: adm, grade, gradePoints: points, remarks };
            }
            return {
                studentId: s._id, studentName: name, admNo: adm,
                subjectId: selectedSubject._id, subjectName: selectedSubject.name,
                examId: selectedExam._id, marksObtained: "", totalMarks: subjectMaxMarks,
                grade: "", remarks: "", attendanceStatus: "Present"
            };
        });
        setEntries(mapped);
        toast.success(`Loaded ${mapped.length} students`);
    };

    const updateEntry = (idx: number, field: keyof MarkEntry, value: any) => {
        setEntries(prev => {
            const updated = [...prev];

            // Cap obtained marks so they never exceed the total marks
            if (field === "marksObtained") {
                const totalMarks = Number(updated[idx].totalMarks) || 100;
                const entered    = Number(value);
                if (!isNaN(entered) && entered > totalMarks) {
                    value = totalMarks; // hard cap
                    toast.error(`Obtained cannot exceed max marks (${totalMarks})`, { id: "marks-cap" });
                }
                if (!isNaN(entered) && entered < 0) value = 0;
            }

            updated[idx] = { ...updated[idx], [field]: value };
            if (field === "marksObtained" || field === "totalMarks") {
                // If totalMarks changes, also re-cap any existing obtained value
                if (field === "totalMarks") {
                    const newTotal = Number(value) || 100;
                    const existing = Number(updated[idx].marksObtained);
                    if (!isNaN(existing) && existing > newTotal) {
                        updated[idx].marksObtained = newTotal;
                    }
                }
                const marks = field === "marksObtained" ? Number(value) : Number(updated[idx].marksObtained);
                const total = field === "totalMarks" ? Number(value) : Number(updated[idx].totalMarks);
                if (!isNaN(marks) && !isNaN(total) && total > 0) {
                    const { grade, points, remarks } = autoGrade(marks, total, grading);
                    updated[idx].grade = grade;
                    updated[idx].gradePoints = points;
                    updated[idx].remarks = remarks;
                }
            }
            return updated;
        });
    };

    const handleSave = () => {
        if (!selectedExam || !selectedClass || !selectedSubject) return toast.error("Please select exam, class, and subject first");
        if (entries.length === 0) return toast.error("Load students first before saving.");

        // Include all entries that have marks OR are marked Absent (save with 0)
        const toSave = entries
            .filter(e => e.marksObtained !== "" || e.attendanceStatus === "Absent")
            .map(e => ({
                ...e,
                examId: selectedExam._id,
                subjectId: selectedSubject._id,
                subjectName: selectedSubject.name || selectedSubject.subjectName,
                classId: selectedClass._id,
                className: selectedClass.name || selectedClass.className,
                streamId: selectedStream?._id || null,
                streamName: selectedStream?.name || "",
                // Always store as number; 0 for absent
                marksObtained: e.attendanceStatus === "Absent" ? 0 : Number(e.marksObtained),
                totalMarks: Number(e.totalMarks) || 100,
                ...(selectedPaper ? { paperId: selectedPaper._id, paperLabel: selectedPaper.label } : {}),
            }));

        if (toSave.length === 0) return toast.error("Enter at least one student's marks before saving.");
        saveMutation.mutate(toSave);
    };

    const filtered = entries.filter(e => (e.studentName || "").toLowerCase().includes(search.toLowerCase()) || (e.admNo || "").toLowerCase().includes(search.toLowerCase()));

    const setupReady = selectedExam && selectedClass && selectedSubject && (subjectPapers.length === 0 || selectedPaper);
    const classSubjectPairs = classes.flatMap((classItem: any) => subjects.map((subjectItem: any) => ({
        value: `${classItem._id}::${subjectItem._id}`,
        classItem,
        subjectItem,
    })));
    const selectedClassSubject = selectedClass && selectedSubject ? `${selectedClass._id}::${selectedSubject._id}` : "";

    return (
        <div className="flex-1 min-w-0 min-h-screen bg-[#eef2f6] pb-16">
            <main className="w-full max-w-7xl mx-auto p-4 sm:p-6">
                <PageTitle title="Exam Marks Entry" />
                {marksWindow?.restricted && (
                    <div className="mb-4 flex items-start gap-2 rounded-lg border border-emerald-100 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
                        <Lock className="w-4 h-4 mt-0.5 flex-shrink-0" />
                        <span>You can record marks for <b>{marksWindow.label}</b> exams. Earlier exams are managed by the school administrator.</span>
                    </div>
                )}

                <PanelCard title="Select Exam, Class & Subject">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div>
                            <label className="block text-xs font-bold text-slate-600 mb-1">Exam</label>
                            <select value={selectedExam?._id || ""}
                                onChange={e => {
                                    setSelectedExam(exams.find((o: any) => o._id === e.target.value) || null);
                                    setSelectedClass(null);
                                    setSelectedSubject(null);
                                    setSelectedStream(null);
                                    setSelectedPaper(null);
                                    setEntries([]);
                                }}
                                className="w-full h-10 px-3 border border-black/10 rounded text-sm bg-white">
                                <option value="">— Select exam —</option>
                                {exams.map((o: any) => {
                                    const name = o.examName || o.name || o.label || "Unnamed Exam";
                                    const when = [o.term, o.academicYear].filter(Boolean).join(" ");
                                    return <option key={o._id} value={o._id}>{when ? name + " · " + when : name}</option>;
                                })}
                            </select>
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-slate-600 mb-1">Class &amp; Subject</label>
                            <select value={selectedClassSubject}
                                onChange={e => {
                                    const pair = classSubjectPairs.find((item: any) => item.value === e.target.value);
                                    setSelectedClass(pair?.classItem || null);
                                    setSelectedSubject(pair?.subjectItem || null);
                                    setSelectedStream(null);
                                    setSelectedPaper(null);
                                    setEntries([]);
                                }}
                                className="w-full h-10 px-3 border border-black/10 rounded text-sm bg-white">
                                <option value="">— Select class &amp; subject —</option>
                                {classSubjectPairs.map((item: any) => (
                                    <option key={item.value} value={item.value}>
                                        {item.classItem.name || item.classItem.className || "Class"} — {item.subjectItem.name || item.subjectItem.subjectName || item.subjectItem.label || "Subject"}
                                    </option>
                                ))}
                            </select>
                            {selectedClass && (
                                <div className="mt-3">
                                    <label className="block text-xs font-bold text-slate-600 mb-1">Stream</label>
                                    <select value={selectedStream?._id || ""}
                                        onChange={e => { setSelectedStream(streams.find((o: any) => o._id === e.target.value) || null); setEntries([]); }}
                                        className="w-full h-10 px-3 border border-black/10 rounded text-sm bg-white">
                                        <option value="">All streams</option>
                                        {streams.map((o: any) => <option key={o._id} value={o._id}>{o.name}</option>)}
                                    </select>
                                </div>
                            )}
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-slate-600 mb-1">Out Of</label>
                            <div className="w-full h-10 px-3 border border-black/10 rounded text-sm bg-slate-50 text-slate-600 font-bold flex items-center">
                                {selectedSubject ? `${subjectMaxMarks} marks` : "— select a subject —"}
                            </div>
                            <p className="text-[10px] text-slate-400 mt-1">Set in the exam or paper configuration</p>
                        </div>
                    </div>
                </PanelCard>

                {selectedSubject && subjectPapers.length > 0 && (
                    <PanelCard title="Which paper?">
                        <div className="flex flex-wrap gap-2">
                            {subjectPapers.map((p: any) => (
                                <button key={p._id} onClick={() => { setSelectedPaper(p); setEntries([]); }}
                                    className={"h-9 px-3.5 rounded-lg text-xs font-bold border " + (selectedPaper?._id === p._id ? "bg-[#159a52] text-white border-[#159a52]" : "bg-white text-slate-600 border-black/10")}>
                                    {p.label} <span className="opacity-70">/{p.outOf}</span>
                                </button>
                            ))}
                        </div>
                        <p className="text-[11px] text-slate-400 mt-2">Each paper is marked separately; the subject's overall score is combined automatically from the ratios set in General Settings.</p>
                    </PanelCard>
                )}

                {setupReady && (
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                        <button onClick={loadStudents} className="inline-flex items-center gap-1.5 bg-white text-[#0f5132] text-xs font-bold px-3 py-1.5 rounded border border-black/10 hover:bg-slate-50">
                            <Users className="w-3.5 h-3.5" /> Load Students
                        </button>
                        <div className="relative">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search student…" className="h-10 pl-10 pr-4 border border-black/10 rounded text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#159a52]/40" />
                        </div>
                    </div>
                )}

                {setupReady && (
                    <PanelCard
                        title={(selectedClass?.name || selectedClass?.className || "Class") + " — " + (selectedSubject?.name || selectedSubject?.subjectName || "Subject") + (selectedPaper ? " (" + selectedPaper.label + ")" : "")}
                        action={
                            <div className="flex flex-wrap items-center justify-end gap-2">
                                {status && <span className={"text-[10px] font-black uppercase px-2 py-0.5 rounded-full " + (BATCH_BADGE[status] || "bg-slate-100 text-slate-500")}>{status}</span>}
                                <button disabled={saveMutation.isPending || entries.length === 0 || isLockedStatus} onClick={handleSave}
                                    title={isLockedStatus ? "Locked by HOD — ask them to unlock to edit" : ""}
                                    className="inline-flex items-center gap-1.5 bg-white text-[#0f5132] text-xs font-bold px-3 py-1.5 rounded disabled:opacity-50">
                                    {saveMutation.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : isLockedStatus ? <Lock className="w-3.5 h-3.5" /> : <Save className="w-3.5 h-3.5" />}
                                    {isLockedStatus ? "Locked" : "Save Marks"}
                                </button>
                                {!isLockedStatus && status !== "Submitted" && (
                                    <button disabled={submitMutation.isPending || saveMutation.isPending || entries.length === 0} onClick={() => submitMutation.mutate()}
                                        title="Send these marks to the HOD/admin for approval"
                                        className="inline-flex items-center gap-1.5 bg-[#159a52] text-white text-xs font-bold px-3 py-1.5 rounded disabled:opacity-50">
                                        {submitMutation.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />} Submit for Approval
                                    </button>
                                )}
                            </div>
                        }>
                        {entries.length === 0 ? (
                            <p className="text-center text-slate-400 text-sm py-8">Click “Load Students” to populate the marks sheet.</p>
                        ) : (
                            <>
                                {status === "Submitted" && (
                                    <div className="mb-3 rounded-lg bg-blue-50 border border-blue-100 px-3 py-2 text-[11px] text-blue-700">
                                        These marks are <b>submitted and awaiting approval</b>. Editing them will send the changes for approval again.
                                    </div>
                                )}
                                {(status === "Returned" || status === "Rejected") && (
                                    <div className="mb-3 rounded-lg bg-amber-50 border border-amber-100 px-3 py-2 text-[11px] text-amber-700">
                                        The HOD {status === "Rejected" ? "rejected" : "returned"} these marks. Fix them, then submit for approval again.
                                    </div>
                                )}
                                {isLockedStatus && (
                                    <div className="mb-3 rounded-lg bg-emerald-50 border border-emerald-100 px-3 py-2 text-[11px] text-emerald-700">
                                        These marks are approved and locked. Ask the HOD to unlock them before editing.
                                    </div>
                                )}
                                <p className="mb-3 text-xs text-slate-500">
                                    {filtered.length} student(s) · Grades auto-calculated · Max marks: <b>{subjectMaxMarks}</b>
                                    {examSubjectConfigs.length > 0 && <span className="ml-2 text-emerald-700 font-semibold">From exam configuration</span>}
                                </p>
                                {examSubjectConfigs.length > 0 && !examSubjectConfigs.some(c =>
                                    c.subjectId === selectedSubject?._id?.toString() ||
                                    c.subjectName?.toLowerCase() === (selectedSubject?.name || "").toLowerCase()
                                ) && (
                                    <div className="mb-3 flex items-center gap-1.5 rounded border border-amber-200 bg-amber-50 px-3 py-2">
                                        <AlertCircle className="w-3.5 h-3.5 text-amber-500" />
                                        <span className="text-xs font-semibold text-amber-700">Subject not configured for this exam.</span>
                                    </div>
                                )}
                                <div className="overflow-x-auto">
                                    <table className="w-full text-sm">
                                        <thead>
                                            <tr className="text-left text-slate-500 border-b border-black/10">
                                                <th className="py-2 pr-3">#</th>
                                                <th className="py-2 pr-3">Reg. No</th>
                                                <th className="py-2 pr-3">Student</th>
                                                <th className="py-2 pr-3 w-32">Marks (/{subjectMaxMarks})</th>
                                                <th className="py-2 pr-3">Total</th>
                                                <th className="py-2 pr-3">%</th>
                                                <th className="py-2 pr-3">Grade</th>
                                                <th className="py-2 pr-3">Status</th>
                                                <th className="py-2">Remarks</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {filtered.map((entry, idx) => {
                                                const globalIdx = entries.indexOf(entry);
                                                const pct = entry.totalMarks > 0 && entry.marksObtained !== "" ? Math.round((Number(entry.marksObtained) / entry.totalMarks) * 100) : null;
                                                const isAbsent = entry.attendanceStatus === "Absent";
                                                return (
                                                    <tr key={entry.studentId} className={"border-b border-black/5 hover:bg-slate-50 " + (isAbsent ? "opacity-50" : "")}>
                                                        <td className="py-2 pr-3 text-slate-400">{idx + 1}</td>
                                                        <td className="py-2 pr-3 text-slate-500 font-mono text-xs">{entry.admNo || "—"}</td>
                                                        <td className="py-2 pr-3 font-semibold text-slate-700">{entry.studentName}</td>
                                                        <td className="py-2 pr-3">
                                                            <input type="number" value={entry.marksObtained}
                                                                onChange={e => updateEntry(globalIdx, "marksObtained", e.target.value)} disabled={isAbsent}
                                                                min="0" max={entry.totalMarks} placeholder="—"
                                                                className={"w-20 h-9 px-2 border border-black/10 rounded text-sm focus:outline-none focus:ring-2 focus:ring-[#159a52]/40 disabled:bg-slate-50 disabled:text-slate-400 " + (entry.marksObtained !== "" && Number(entry.marksObtained) >= entry.totalMarks ? "bg-amber-50" : "bg-white")} />
                                                        </td>
                                                        <td className="py-2 pr-3">
                                                            <input type="number" value={entry.totalMarks} onChange={e => updateEntry(globalIdx, "totalMarks", Number(e.target.value))} min="0"
                                                                className="w-16 h-9 px-2 border border-black/10 rounded text-sm focus:outline-none focus:ring-2 focus:ring-[#159a52]/40" />
                                                        </td>
                                                        <td className="py-2 pr-3 text-xs font-semibold text-slate-600">{pct !== null ? pct + "%" : "—"}</td>
                                                        <td className="py-2 pr-3 text-xs font-semibold text-slate-700">{entry.grade || "—"}</td>
                                                        <td className="py-2 pr-3">
                                                            <select value={entry.attendanceStatus || "Present"} onChange={e => updateEntry(globalIdx, "attendanceStatus", e.target.value)}
                                                                className="h-9 px-2 border border-black/10 rounded text-xs bg-white focus:outline-none focus:ring-2 focus:ring-[#159a52]/40">
                                                                <option>Present</option><option>Absent</option><option>Sick</option>
                                                            </select>
                                                        </td>
                                                        <td className="py-2 text-xs text-slate-500">{entry.remarks || "—"}</td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                                <div className="mt-3 border-t border-black/5 pt-3 text-xs text-slate-500">
                                    {entries.filter(e => e.marksObtained !== "").length} / {entries.length} marks entered
                                </div>
                            </>
                        )}
                    </PanelCard>
                )}
            </main>
        </div>
    );
}
