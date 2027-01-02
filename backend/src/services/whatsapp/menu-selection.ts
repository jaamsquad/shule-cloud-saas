/** Resolve native WhatsApp list IDs and the text fallback without changing legacy commands. */
export function resolveWhatsAppMenuSelection(value: string): string {
    if (/^(8|pay|pay fee|pay fees|pay now|pay fee now|pay fees now|pay_fees|pay fees by m-?pesa|m-?pesa payment)$/i.test(value)) return 'pay_fees';
    if (/^(9|admission|admit|enrol|enroll)$/i.test(value)) return 'admission';
    if (/^(1|school_fees|fee balance|balance|school fees)$/i.test(value)) return 'fee_balance';
    if (/^(fee statement|statement)$/i.test(value)) return 'fee_statement';
    if (/^(2|student_performance|results?|exam results?|student performance)$/i.test(value)) return 'results';
    if (/^(3|attendance)$/i.test(value)) return 'attendance';
    if (/^(4|transport|live bus tracking|bus tracking)$/i.test(value)) return 'transport';
    if (/^(5|announcements|school announcements)$/i.test(value)) return 'announcements';
    if (/^(6|calendar|school calendar)$/i.test(value)) return 'calendar';
    if (/^(7|administration|school admin contact|contact school administration)$/i.test(value)) return 'administration';
    if (/^(staff|person|agent|human|talk to (a )?person)$/i.test(value)) return 'staff';
    return '';
}
