import { ObjectId } from 'mongodb';
import { Db } from 'mongodb';
import { getMetaDb, getTenantDb } from '../lib/mongodb';
import { applyMpesaPayment, stkResultMessage } from './mpesa.service';
import { validateStkCompletion, StkCompletionSource } from './mpesaStkSafety.service';
import { creditWallet } from './wallet.service';
import { creditSmsWallet } from './smsWallet.service';

export interface StkCompletionInput {
    source: StkCompletionSource;
    tenantDbName?: string;
    amount?: unknown;
    receipt?: string | null;
    phone?: string | number | null;
    resultCode?: number | string;
    resultDesc?: string;
}

type CompletionDeps = {
    meta?: Db;
    getTenantDb?: (name: string) => Db;
    applyMpesaPayment?: typeof applyMpesaPayment;
    creditWallet?: typeof creditWallet;
    creditSmsWallet?: typeof creditSmsWallet;
};

const normalizedReceipt = (value: unknown) => String(value || '').trim().toUpperCase();
const idString = (value: any) => String(value?._id ?? value ?? '').trim();

async function findInvoice(db: Db, id: string) {
    if (!id) return null;
    const objectId = ObjectId.isValid(id) ? new ObjectId(id) : null;
    return db.collection<any>('invoices').findOne({ $or: [{ _id: objectId || id }, { _id: id }] });
}

function invoiceBalance(invoice: any): number | null {
    const total = Number(invoice?.total_due ?? invoice?.amount ?? invoice?.totalAmount);
    const paid = Number(invoice?.paid_amount ?? invoice?.amount_paid ?? invoice?.amountPaid ?? 0);
    const storedBalance = Number(invoice?.balance);
    if (Number.isFinite(storedBalance)) return Math.max(0, storedBalance);
    if (Number.isFinite(total) && total > 0) return Math.max(0, total - (Number.isFinite(paid) ? paid : 0));
    return null;
}

async function loadStudent(db: Db, studentId: string) {
    if (!studentId) return null;
    const objectId = ObjectId.isValid(studentId) ? new ObjectId(studentId) : null;
    return db.collection<any>('students').findOne({ $or: [{ _id: objectId || studentId }, { _id: studentId }] });
}

async function patchReceipt(db: Db, checkoutRequestId: string, receipt: string) {
    if (!receipt) return;
    await db.collection('payments').updateMany(
        { $or: [{ stkCheckoutRequestId: checkoutRequestId }, { transactionId: checkoutRequestId }, { mpesaCode: checkoutRequestId }] },
        { $set: { stkCheckoutRequestId: checkoutRequestId, mpesaCode: receipt, mpesaReceipt: receipt, transactionId: receipt, reference: receipt, receipt_no: `MP${receipt}`, receiptPending: false } },
    ).catch(() => undefined);
}

async function notifyWhatsApp(db: Db, txn: any, result: { status: 'completed' | 'failed'; receipt?: string | null; message?: string }) {
    if (!txn.whatsappSource) return;
    const { notifyWhatsAppPaymentResult } = await import('./whatsapp/automation.service');
    await notifyWhatsAppPaymentResult(db, txn, result);
}

/**
 * Apply one verified STK success. `applied` is claimed atomically in the Meta
 * DB, while the tenant DB name is taken only from the original request row.
 * Callers with tenant context must also pass that expected tenant name.
 */
export async function completeStkPayment(checkoutRequestId: string, input: StkCompletionInput, deps: CompletionDeps = {}) {
    const meta = deps.meta || getMetaDb();
    const txn = await meta.collection('mpesa_transactions').findOne({ checkoutRequestId });
    if (!txn) return { status: 'unknown' as const };

    const validation = validateStkCompletion(txn, {
        tenantDbName: input.tenantDbName,
        source: input.source,
        amount: input.amount,
    });
    if (!validation.ok) {
        if (validation.reason === 'amount-mismatch') {
            await meta.collection('mpesa_transactions').updateOne(
                { _id: txn._id, applied: { $ne: true } },
                { $set: { status: 'review', resultDesc: 'Safaricom success amount did not match the requested amount.', resultCode: input.resultCode, completedAt: new Date() } },
            );
        }
        return { status: 'review' as const, reason: validation.reason };
    }

    const receipt = normalizedReceipt(input.receipt);
    if (txn.applied === true) {
        if (receipt && txn.mpesaReceipt && normalizedReceipt(txn.mpesaReceipt) !== receipt) {
            return { status: 'review' as const, reason: 'receipt-mismatch' };
        }
        if (receipt) {
            await meta.collection('mpesa_transactions').updateOne({ _id: txn._id }, { $set: { mpesaReceipt: receipt, receiptPending: false } });
            const tenantName = String(txn.tenantDbName || '');
            if (tenantName && (txn.purpose || 'fees') === 'fees') await patchReceipt((deps.getTenantDb || getTenantDb)(tenantName), checkoutRequestId, receipt);
        }
        return { status: 'completed' as const, receipt: receipt || txn.mpesaReceipt || null, receiptPending: !receipt && !txn.mpesaReceipt };
    }

    const tenantDbName = String(txn.tenantDbName || '').trim();
    if (!tenantDbName) return { status: 'review' as const, reason: 'unknown-tenant' };
    const claim = await meta.collection('mpesa_transactions').updateOne(
        { _id: txn._id, applied: { $ne: true }, $or: [
            { status: { $in: ['pending', 'initiated'] } },
            { status: 'verification_pending' },
            { status: 'processing', completionStartedAt: { $lte: new Date(Date.now() - 120_000) } },
        ] },
        { $set: { status: 'processing', completionSource: input.source, completionStartedAt: new Date() } },
    );
    if (!claim.modifiedCount) {
        const latest = await meta.collection('mpesa_transactions').findOne({ _id: txn._id });
        if (latest?.applied) return completeStkPayment(checkoutRequestId, input, { ...deps, meta });
        return { status: latest?.status === 'failed' ? 'failed' as const : 'pending' as const };
    }

    try {
        const tenantDb = (deps.getTenantDb || getTenantDb)(tenantDbName);
        let studentId = String(txn.studentId || '');
        let studentName = String(txn.studentName || '');
        let registrationNo = String(txn.registrationNo || '');
        if (txn.purpose !== 'sms' && txn.purpose !== 'configuration_test') {
            const student = await loadStudent(tenantDb, studentId);
            const invoice = txn.invoiceId ? await findInvoice(tenantDb, String(txn.invoiceId)) : null;
            if (txn.invoiceId && !invoice) {
                await meta.collection('mpesa_transactions').updateOne({ _id: txn._id, status: 'processing' }, { $set: { status: 'review', resultDesc: 'The requested invoice was not found in this school.' } });
                return { status: 'review' as const, reason: 'invoice-not-found' };
            }
            if (invoice) {
                const invoiceStudent = idString(invoice.studentId || invoice.student_id);
                if (studentId && invoiceStudent && studentId !== invoiceStudent) {
                    await meta.collection('mpesa_transactions').updateOne({ _id: txn._id, status: 'processing' }, { $set: { status: 'review', resultDesc: 'The requested invoice belongs to a different student.' } });
                    return { status: 'review' as const, reason: 'invoice-student-mismatch' };
                }
                if (!studentId) studentId = invoiceStudent;
                const balance = invoiceBalance(invoice);
                if (balance !== null && validation.amount > balance) {
                    await meta.collection('mpesa_transactions').updateOne({ _id: txn._id, status: 'processing' }, { $set: { status: 'review', resultDesc: 'The payment exceeds the invoice balance.' } });
                    return { status: 'review' as const, reason: 'amount-exceeds-balance' };
                }
            }
            if (!studentId || (!student && !invoice)) {
                await meta.collection('mpesa_transactions').updateOne({ _id: txn._id, status: 'processing' }, { $set: { status: 'review', resultDesc: 'The student could not be verified in this school.' } });
                return { status: 'review' as const, reason: 'student-not-found' };
            }
            studentName = studentName || String(student?.studentName || student?.name || '');
            registrationNo = registrationNo || String(student?.registrationNo || student?.admNo || student?.admissionNo || '');
        }

        const paymentReference = receipt || checkoutRequestId;
        if (txn.purpose === 'sms') {
            await (deps.creditSmsWallet || creditSmsWallet)(tenantDb, txn.smsCount, {
                source: 'M-PESA', reference: paymentReference, description: `Topped up with KSH ${validation.amount}`,
            });
        } else if (txn.purpose === 'wallet') {
            await (deps.creditWallet || creditWallet)(tenantDb, studentId, validation.amount, {
                source: 'M-PESA', reference: paymentReference, by: 'mpesa',
            });
        } else if (txn.purpose !== 'configuration_test') {
            const payments = tenantDb.collection('payments');
            const existingPayment = await payments.findOne({
                $or: [
                    { stkCheckoutRequestId: checkoutRequestId },
                    { transactionId: paymentReference },
                    ...(receipt ? [{ mpesaCode: receipt }] : []),
                ],
            });
            if (existingPayment) {
                const existingStudent = String(existingPayment.studentId || existingPayment.student_id || '');
                if (Number(existingPayment.amount || existingPayment.amount_paid) !== validation.amount || (existingStudent && studentId && existingStudent !== studentId)) {
                    await meta.collection('mpesa_transactions').updateOne({ _id: txn._id, status: 'processing' }, { $set: { status: 'review', resultDesc: 'An existing payment record conflicts with this STK transaction.' } });
                    return { status: 'review' as const, reason: 'payment-conflict' };
                }
            } else {
                await (deps.applyMpesaPayment || applyMpesaPayment)(tenantDb, {
                    studentId, studentName, registrationNo, invoiceId: txn.invoiceId,
                    amount: validation.amount, receipt: paymentReference, phone: String(input.phone || txn.phone || ''),
                });
            }
            const savedPayment = existingPayment || await payments.findOne({ $or: [{ transactionId: paymentReference }, { mpesaCode: paymentReference }] });
            if (!savedPayment) throw new Error('Fee payment record was not saved.');
            const paymentUpdate: any = { stkCheckoutRequestId: checkoutRequestId, receiptPending: !receipt };
            if (receipt) Object.assign(paymentUpdate, { mpesaCode: receipt, mpesaReceipt: receipt, reference: receipt, transactionId: receipt });
            else Object.assign(paymentUpdate, { mpesaCode: null, receipt_no: `STK-${checkoutRequestId}` });
            await payments.updateOne({ _id: savedPayment._id }, { $set: paymentUpdate, ...(receipt ? {} : { $unset: { mpesaReceipt: '' } }) });
        }

        await meta.collection('mpesa_transactions').updateOne(
            { _id: txn._id, status: 'processing', applied: { $ne: true } },
            { $set: {
                status: 'completed', applied: true, mpesaReceipt: receipt || txn.mpesaReceipt || null,
                receiptPending: !receipt, resultCode: input.resultCode ?? 0, resultDesc: input.resultDesc || 'Payment successful.',
                completedAt: new Date(), reconciledVia: input.source,
            } },
        );
        await notifyWhatsApp(tenantDb, txn, { status: 'completed', receipt: receipt || null });
        return { status: 'completed' as const, receipt: receipt || null, receiptPending: !receipt };
    } catch (error: any) {
        await meta.collection('mpesa_transactions').updateOne(
            { _id: txn._id, status: 'processing', applied: { $ne: true } },
            { $set: { status: 'pending', lastCompletionError: String(error?.message || 'STK completion failed').slice(0, 240), completionRetryAt: new Date() } },
        ).catch(() => undefined);
        console.error('[M-PESA] STK completion failed:', JSON.stringify({ checkoutRequestId, reason: String(error?.message || 'unknown').slice(0, 180) }));
        return { status: 'pending' as const };
    }
}

export async function failStkPayment(checkoutRequestId: string, input: { tenantDbName?: string; resultCode?: number | string; resultDesc?: string }, deps: CompletionDeps = {}) {
    const meta = deps.meta || getMetaDb();
    const txn = await meta.collection('mpesa_transactions').findOne({ checkoutRequestId });
    if (!txn) return { status: 'unknown' as const };
    if (input.tenantDbName && input.tenantDbName !== txn.tenantDbName) return { status: 'unknown' as const };
    const updated = await meta.collection('mpesa_transactions').updateOne(
        { _id: txn._id, applied: { $ne: true }, status: { $in: ['pending', 'initiated', 'verification_pending'] } },
        { $set: { status: 'failed', resultCode: input.resultCode, resultDesc: stkResultMessage(input.resultCode ?? '', input.resultDesc), completedAt: new Date() } },
    );
    if (updated.modifiedCount && txn.whatsappSource && txn.tenantDbName) {
        const tenantDb = (deps.getTenantDb || getTenantDb)(String(txn.tenantDbName));
        await notifyWhatsApp(tenantDb, txn, { status: 'failed', message: stkResultMessage(input.resultCode ?? '', input.resultDesc) });
    }
    return { status: updated.modifiedCount ? 'failed' as const : txn.status as any };
}
