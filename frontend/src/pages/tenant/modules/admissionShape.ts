/** Applications come from two places — the public application form (applicantName, contactPhone…) and staff entering one
 *  (firstName, lastName, parentPhone…). This reads either into one shape so every screen shows the details correctly. */
export interface AdmissionView {
    id: string; name: string; firstName: string; lastName: string; gender: string; dob: string; classApplied: string; previousSchool: string;
    parentName: string; relation: string; phone: string; email: string; address: string; notes: string;
    appNo: string; date: any; status: string; source: string; document: string; documentName: string;
    approval?: { by: string; title: string; signedAt: string }; studentId?: string; provisionalStudentId?: string; enrolledClass?: string;
    [key: string]: any;
}

export function normAdmission(a: any): AdmissionView {
    const full = String(a.applicantName || `${a.firstName || ""} ${a.lastName || ""}` || "").trim();
    const [first, ...rest] = full.split(/\s+/);
    return {
        id: String(a._id || ""), name: full || "Applicant", firstName: a.firstName || first || "", lastName: a.lastName || rest.join(" "),
        gender: a.gender || "", dob: a.dob || "", classApplied: a.classApplied || "", previousSchool: a.previousSchool || "",
        parentName: a.parentName || a.guardianName || "", relation: a.parentRelation || "", phone: a.parentPhone || a.contactPhone || "", email: a.parentEmail || a.contactEmail || "",
        address: a.address || "", notes: a.notes || "", appNo: a.applicationNo || a.admissionNumber || "", date: a.applicationDate || a.createdAt,
        status: a.status || "Pending", source: a.source || "", document: a.document || "", documentName: a.documentName || "",
        boarding: a.boarding || "", studentPhone: a.studentPhone || "", studentEmail: a.studentEmail || "",
        birthCertNo: a.birthCertNo || "", upi: a.upi || "", shaNumber: a.shaNumber || "", placeOfBirth: a.placeOfBirth || "",
        nationality: a.nationality || "", religion: a.religion || "", bloodGroup: a.bloodGroup || "", orphanStatus: a.orphanStatus || "", cast: a.cast || "", osc: a.osc || "",
        indexNumber: a.indexNumber || "", kcpeIndex: a.kcpeIndex || "", kcpeScore: a.kcpeScore || "", kcpeYear: a.kcpeYear || "", previousBoardRollNo: a.previousBoardRollNo || "",
        identificationMark: a.identificationMark || "", totalSiblings: a.totalSiblings || "", county: a.county || "",
        previousSchoolAddress: a.previousSchoolAddress || "", previousSchoolClass: a.previousSchoolClass || "", previousSchoolYear: a.previousSchoolYear || "", transportZone: a.transportZone || "", disease: a.disease || "",
        approval: a.approval, studentId: a.studentId, provisionalStudentId: a.provisionalStudentId, enrolledClass: a.enrolledClass,
    };
}
