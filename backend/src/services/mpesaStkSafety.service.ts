export type StkCompletionSource = 'callback' | 'query';

/** Validate an STK success against the stored request and its tenant. */
export function validateStkCompletion(
    txn: any,
    input: { tenantDbName?: string; source: StkCompletionSource; amount?: unknown },
): { ok: true; amount: number } | { ok: false; reason: 'unknown-tenant' | 'tenant-mismatch' | 'amount-mismatch' } {
    const storedTenant = String(txn?.tenantDbName || '').trim();
    if (!storedTenant) return { ok: false, reason: 'unknown-tenant' };
    const expectedTenant = String(input.tenantDbName || '').trim();
    if (expectedTenant && expectedTenant !== storedTenant) return { ok: false, reason: 'tenant-mismatch' };

    const requestedAmount = Number(txn?.amount);
    if (!Number.isSafeInteger(requestedAmount) || requestedAmount <= 0) return { ok: false, reason: 'amount-mismatch' };
    if (input.source === 'callback' || input.amount !== undefined) {
        const paidAmount = Number(input.amount);
        if (!Number.isSafeInteger(paidAmount) || paidAmount !== requestedAmount) return { ok: false, reason: 'amount-mismatch' };
    }
    return { ok: true, amount: requestedAmount };
}

/** Classify Daraja query responses without converting timeouts into failures. */
export function classifyStkQuery(result: any): 'success' | 'pending' | 'failed' {
    const code = Number(result?.ResultCode);
    if (Number.isFinite(code) && code === 0) return 'success';
    if (!Number.isFinite(code) || result?.ResultCode === undefined || result?.ResultCode === null) return 'pending';
    const description = String(result?.ResultDesc || result?.errorMessage || '');
    if (code === 1037 || /processing|being processed|network timeout|temporarily unavailable|timeout/i.test(description)) return 'pending';
    return 'failed';
}
