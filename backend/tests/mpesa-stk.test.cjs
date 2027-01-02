const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef';
const stk = require('../dist/services/mpesa.service.js');
const safety = require('../dist/services/mpesaStkSafety.service.js');
const accounts = require('../dist/services/mpesaAccounts.service.js');
const completion = require('../dist/services/mpesaStkCompletion.service.js');

describe('Daraja STK request construction', () => {
    it('formats timestamps in East Africa time as YYYYMMDDHHmmss', () => {
        assert.equal(stk.formatDarajaTimestamp(new Date('2027-01-02T09:34:56.000Z')), '20270102123456');
    });

    it('builds PayBill requests with the PayBill shortcode as Party B', () => {
        const config = {
            env: 'sandbox', base: 'https://sandbox.safaricom.co.ke', key: 'key', secret: 'secret',
            shortcode: '123456', passkey: 'pass', txType: 'CustomerPayBillOnline', callbackBase: 'https://example.test',
        };
        const payload = stk.buildStkPushPayload(config, {
            phone: '0712345678', amount: 200, accountRef: 'ADM001', callbackUrl: 'https://example.test/callback',
        }, '20270102123456');

        assert.equal(payload.BusinessShortCode, '123456');
        assert.equal(payload.PartyB, '123456');
        assert.equal(payload.TransactionType, 'CustomerPayBillOnline');
        assert.equal(payload.PartyA, '254712345678');
        assert.equal(payload.Password, Buffer.from('123456pass20270102123456').toString('base64'));
    });

    it('builds Buy Goods requests with the configured Till as Party B', () => {
        const config = {
            env: 'sandbox', base: 'https://sandbox.safaricom.co.ke', key: 'key', secret: 'secret',
            shortcode: '998877', tillNumber: '445566', passkey: 'pass', txType: 'CustomerBuyGoodsOnline', callbackBase: 'https://example.test',
        };
        const payload = stk.buildStkPushPayload(config, {
            phone: '254712345678', amount: 200, accountRef: 'ADM001', callbackUrl: 'https://example.test/callback',
        }, '20270102123456');

        assert.equal(payload.BusinessShortCode, '998877');
        assert.equal(payload.PartyB, '445566');
        assert.equal(payload.TransactionType, 'CustomerBuyGoodsOnline');
    });

    it('maps legacy Till form fields to STK values without changing legacy C2B fields', () => {
        const legacy = {
            env: 'sandbox', shortcode: '445566', tillNumber: '998877', passkey: 'pass',
            txType: 'CustomerBuyGoodsOnline', consumerKey: 'key', consumerSecret: 'secret', enabled: true,
        };
        const config = accounts.toConfig(legacy);
        const payload = stk.buildStkPushPayload(config, {
            phone: '0712345678', amount: 200, accountRef: 'ADM001', callbackUrl: 'https://example.test/callback',
        }, '20270102123456');
        assert.equal(config.shortcode, '445566');
        assert.equal(config.tillNumber, '998877');
        assert.equal(payload.BusinessShortCode, '998877');
        assert.equal(payload.PartyB, '445566');
    });

    it('rejects invalid amounts, phones, transaction types, and an unconfigured Till', () => {
        const config = {
            env: 'sandbox', base: 'https://sandbox.safaricom.co.ke', key: 'key', secret: 'secret',
            shortcode: '123456', passkey: 'pass', txType: 'CustomerPayBillOnline', callbackBase: 'https://example.test',
        };
        const params = { phone: '0712345678', amount: 200, accountRef: 'ADM001', callbackUrl: 'https://example.test/callback' };
        assert.throws(() => stk.buildStkPushPayload(config, { ...params, amount: 0 }, '20270102123456'), /amount/i);
        assert.throws(() => stk.buildStkPushPayload(config, { ...params, amount: 1.5 }, '20270102123456'), /amount/i);
        assert.throws(() => stk.buildStkPushPayload(config, { ...params, phone: '123' }, '20270102123456'), /phone/i);
        assert.throws(() => stk.buildStkPushPayload({ ...config, txType: 'Unknown' }, params, '20270102123456'), /transaction type/i);
        assert.throws(() => stk.buildStkPushPayload({ ...config, txType: 'CustomerBuyGoodsOnline' }, params, '20270102123456'), /Till/i);
        assert.throws(() => stk.buildStkPushPayload({ ...config, shortcode: '12A456' }, params, '20270102123456'), /Shortcode/i);
        assert.throws(() => stk.buildStkPushPayload({ ...config, key: '' }, params, '20270102123456'), /configured/i);
    });

    it('uses the environment host, OAuth Basic auth, then sends a Bearer STK request', async () => {
        const originalFetch = global.fetch;
        const seen = [];
        global.fetch = async (url, options = {}) => {
            seen.push({ url: String(url), options });
            if (String(url).includes('/oauth/')) return new Response(JSON.stringify({ access_token: 'test-token', expires_in: 3600 }), { status: 200 });
            return new Response(JSON.stringify({ ResponseCode: '0', MerchantRequestID: 'merchant-1', CheckoutRequestID: 'checkout-1', CustomerMessage: 'Prompt sent' }), { status: 200 });
        };
        try {
            const config = {
                env: 'sandbox', base: 'https://sandbox.safaricom.co.ke', key: 'oauth-key-unique', secret: 'oauth-secret-unique',
                shortcode: '123456', passkey: 'pass', txType: 'CustomerPayBillOnline', callbackBase: 'https://example.test',
            };
            const result = await stk.stkPush(config, { phone: '0712345678', amount: 200, accountRef: 'ADM001', callbackUrl: 'https://example.test/callback' });
            assert.equal(result.checkoutRequestId, 'checkout-1');
            assert.equal(seen[0].url, 'https://sandbox.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials');
            assert.equal(seen[0].options.headers.Authorization, `Basic ${Buffer.from('oauth-key-unique:oauth-secret-unique').toString('base64')}`);
            assert.equal(seen[1].url, 'https://sandbox.safaricom.co.ke/mpesa/stkpush/v1/processrequest');
            assert.equal(seen[1].options.headers.Authorization, 'Bearer test-token');
            assert.equal(JSON.parse(seen[1].options.body).Amount, 200);
        } finally { global.fetch = originalFetch; }
    });

    it('does not retry invalid OAuth credentials or expose secrets in the error', async () => {
        const originalFetch = global.fetch;
        let requests = 0;
        global.fetch = async () => { requests++; return new Response(JSON.stringify({ errorMessage: 'Invalid app credentials' }), { status: 401 }); };
        try {
            await assert.rejects(() => stk.getAccessToken({ env: 'sandbox', base: 'https://sandbox.safaricom.co.ke', key: 'bad-key-unique', secret: 'bad-secret-unique' }), error => {
                assert.match(error.message, /Invalid app credentials/);
                assert.equal(error.message.includes('bad-secret-unique'), false);
                return true;
            });
            assert.equal(requests, 1);
        } finally { global.fetch = originalFetch; }
    });

    it('maps Safaricom merchant and passkey rejections to safe configuration diagnostics', () => {
        assert.match(stk.stkResultMessage(4999, 'Merchant does not exist'), /Business Shortcode approved/i);
        assert.match(stk.stkResultMessage(2029, 'Invalid password'), /Passkey/i);
        assert.equal(stk.stkResultMessage(1032, 'Request cancelled by user'), 'Payment cancelled by the user.');
    });
});

describe('STK completion safety', () => {
    const txn = { checkoutRequestId: 'ws-test-1', tenantDbName: 'school_alpha', amount: 200 };

    it('refuses a checkout belonging to another school', () => {
        assert.deepEqual(safety.validateStkCompletion(txn, { tenantDbName: 'school_beta', source: 'callback', amount: 200 }), {
            ok: false, reason: 'tenant-mismatch',
        });
    });

    it('refuses a callback amount that differs from the requested amount', () => {
        assert.deepEqual(safety.validateStkCompletion(txn, { tenantDbName: 'school_alpha', source: 'callback', amount: 201 }), {
            ok: false, reason: 'amount-mismatch',
        });
    });

    it('accepts a matching callback and uses stored amount for a confirmed query', () => {
        assert.deepEqual(safety.validateStkCompletion(txn, { tenantDbName: 'school_alpha', source: 'callback', amount: 200 }), {
            ok: true, amount: 200,
        });
        assert.deepEqual(safety.validateStkCompletion(txn, { tenantDbName: 'school_alpha', source: 'query' }), {
            ok: true, amount: 200,
        });
    });

    it('keeps an unconfirmed or pending query from marking the payment successful', () => {
        assert.equal(safety.classifyStkQuery({ ResultCode: 0 }), 'success');
        assert.equal(safety.classifyStkQuery({ ResultCode: 1037, ResultDesc: 'Request is being processed' }), 'pending');
        assert.equal(safety.classifyStkQuery({ ResultCode: 1032, ResultDesc: 'Request cancelled by user' }), 'failed');
        assert.equal(safety.classifyStkQuery({ errorMessage: 'Network timeout' }), 'pending');
    });
});

describe('STK completion persistence', () => {
    it('applies a confirmed payment once and records only the supplied receipt', async () => {
        const txn = {
            _id: 'txn-1', checkoutRequestId: 'ws-test-1', tenantDbName: 'school_alpha',
            studentId: 'student-1', studentName: 'A Student', registrationNo: 'ADM1',
            invoiceId: 'invoice-1', amount: 200, purpose: 'fees', status: 'pending', applied: false,
        };
        const payments = [];
        const meta = {
            collection(name) {
                assert.equal(name, 'mpesa_transactions');
                return {
                    findOne: async query => query.checkoutRequestId ? txn : txn,
                    updateOne: async (filter, update) => {
                        if (filter.applied?.$ne === true && filter.status?.$in && !filter.status.$in.includes(txn.status)) return { modifiedCount: 0 };
                        if (filter.applied?.$ne === true && txn.applied === true) return { modifiedCount: 0 };
                        Object.assign(txn, update.$set || {});
                        if (update.$unset) for (const key of Object.keys(update.$unset)) delete txn[key];
                        return { modifiedCount: 1 };
                    },
                };
            },
        };
        const tenantDb = {
            collection(name) {
                if (name === 'students') return { findOne: async () => ({ _id: 'student-1', studentName: 'A Student' }) };
                if (name === 'invoices') return { findOne: async () => ({ _id: 'invoice-1', studentId: 'student-1', amount: 500, paid_amount: 0, balance: 500 }) };
                if (name === 'payments') return {
                    findOne: async query => payments.find(p => query.$or.some(or => Object.entries(or).every(([key, value]) => p[key] === value))) || null,
                    updateOne: async (query, update) => {
                        const row = payments.find(p => p._id === query._id);
                        if (row) Object.assign(row, update.$set || {});
                        return { modifiedCount: row ? 1 : 0 };
                    },
                    updateMany: async () => ({ modifiedCount: 0 }),
                };
                throw new Error(`Unexpected tenant collection ${name}`);
            },
        };
        let applyCalls = 0;
        const deps = {
            meta,
            getTenantDb: () => tenantDb,
            applyMpesaPayment: async (_db, payment) => {
                applyCalls++;
                payments.push({ _id: 'payment-1', studentId: payment.studentId, amount: payment.amount, transactionId: payment.receipt, mpesaCode: payment.receipt });
            },
        };
        const input = { source: 'callback', amount: 200, receipt: 'QWE12345', tenantDbName: 'school_alpha' };

        assert.equal((await completion.completeStkPayment('ws-test-1', input, deps)).status, 'completed');
        assert.equal((await completion.completeStkPayment('ws-test-1', input, deps)).status, 'completed');
        assert.equal(applyCalls, 1);
        assert.equal(txn.applied, true);
        assert.equal(txn.mpesaReceipt, 'QWE12345');
        assert.equal(payments[0].stkCheckoutRequestId, 'ws-test-1');
        assert.equal(payments[0].transactionId, 'QWE12345');
    });

    it('refuses cross-school and amount-mismatched callbacks before applying a fee', async () => {
        const txn = { _id: 'txn-2', checkoutRequestId: 'ws-test-2', tenantDbName: 'school_alpha', amount: 200, purpose: 'fees', status: 'pending', applied: false };
        let applied = 0;
        const meta = { collection: () => ({
            findOne: async () => txn,
            updateOne: async (_filter, update) => { Object.assign(txn, update.$set || {}); return { modifiedCount: 1 }; },
        }) };
        const deps = { meta, getTenantDb: () => ({ collection: () => ({ findOne: async () => null }) }), applyMpesaPayment: async () => { applied++; } };
        assert.equal((await completion.completeStkPayment('ws-test-2', { source: 'callback', tenantDbName: 'school_beta', amount: 200 }, deps)).reason, 'tenant-mismatch');
        assert.equal((await completion.completeStkPayment('ws-test-2', { source: 'callback', tenantDbName: 'school_alpha', amount: 201 }, deps)).reason, 'amount-mismatch');
        assert.equal(applied, 0);
    });

    it('returns unknown for an unknown checkout and records failed callbacks without a payment', async () => {
        const emptyMeta = { collection: () => ({ findOne: async () => null }) };
        assert.equal((await completion.completeStkPayment('missing', { source: 'callback', amount: 1 }, { meta: emptyMeta })).status, 'unknown');
        const txn = { _id: 'txn-3', checkoutRequestId: 'ws-test-3', tenantDbName: 'school_alpha', amount: 1, status: 'pending', applied: false };
        const meta = { collection: () => ({
            findOne: async () => txn,
            updateOne: async (_filter, update) => { Object.assign(txn, update.$set || {}); return { modifiedCount: 1 }; },
        }) };
        assert.equal((await completion.failStkPayment('ws-test-3', { resultCode: 1032, resultDesc: 'Request cancelled by user' }, { meta })).status, 'failed');
        assert.equal(txn.applied, false);
        assert.match(txn.resultDesc, /cancelled/i);
    });

    it('confirms an STK configuration test without creating a student fee payment', async () => {
        const txn = { _id: 'txn-test', checkoutRequestId: 'ws-test-only', tenantDbName: 'school_alpha', amount: 1, purpose: 'configuration_test', status: 'pending', applied: false };
        const meta = { collection: () => ({
            findOne: async () => txn,
            updateOne: async (_filter, update) => { Object.assign(txn, update.$set || {}); return { modifiedCount: 1 }; },
        }) };
        const result = await completion.completeStkPayment('ws-test-only', { source: 'callback', amount: 1, receipt: 'TEST12345' }, {
            meta, getTenantDb: () => ({ collection: () => { throw new Error('A config test must not touch student collections'); } }),
        });
        assert.equal(result.status, 'completed');
        assert.equal(txn.applied, true);
        assert.equal(txn.mpesaReceipt, 'TEST12345');
    });
});

describe('M-PESA account secret storage', () => {
    it('encrypts merchant credentials in Mongo and returns only masked values', async () => {
        const { ObjectId } = require('mongodb');
        const accountId = new ObjectId();
        let stored = null;
        const db = {
            collection(name) {
                assert.equal(name, 'mpesa_accounts');
                return {
                    find: () => ({ sort() { return this; }, toArray: async () => stored ? [stored] : [] }),
                    insertOne: async document => { stored = { ...document, _id: accountId }; return { insertedId: accountId }; },
                    updateMany: async () => ({ modifiedCount: 0 }),
                    findOne: async () => stored,
                };
            },
        };
        const account = await accounts.createAccount(db, {
            name: 'Test account', env: 'sandbox', shortcode: '123456', tillNumber: '445566',
            txType: 'CustomerBuyGoodsOnline', consumerKey: 'consumer-key-secret',
            consumerSecret: 'consumer-secret-secret', passkey: 'passkey-secret',
        });
        assert.notEqual(stored.consumerKey, 'consumer-key-secret');
        assert.match(stored.consumerKey, /^shulecloud-mpesa:v1:/);
        assert.equal(account.consumerKey, 'consumer-key-secret');
        const safe = accounts.maskAccount(account);
        assert.equal(JSON.stringify(safe).includes('consumer-key-secret'), false);
        assert.equal(JSON.stringify(safe).includes('consumer-secret-secret'), false);
        assert.equal(accounts.toConfig(account).secret, 'consumer-secret-secret');
    });
});

describe('Safaricom response and callback parsing', () => {
    it('parses successful callback metadata without inventing a receipt', () => {
        const parsed = stk.parseStkCallback({
            CheckoutRequestID: 'ws-test-1', ResultCode: 0,
            CallbackMetadata: { Item: [
                { Name: 'Amount', Value: 200 },
                { Name: 'MpesaReceiptNumber', Value: 'QWE12345' },
                { Name: 'PhoneNumber', Value: 254712345678 },
            ] },
        });
        assert.equal(parsed.amount, 200);
        assert.equal(parsed.mpesaReceiptNumber, 'QWE12345');
        assert.equal(parsed.phoneNumber, 254712345678);
    });
});

describe('C2B regression contracts', () => {
    let c2b;
    let mongo;
    let originalGetMetaDb;
    let originalGetTenantDb;
    let state;

    before(() => {
        mongo = require('../dist/lib/mongodb.js');
        originalGetMetaDb = mongo.getMetaDb;
        originalGetTenantDb = mongo.getTenantDb;
    });

    after(() => {
        if (mongo) {
            mongo.getMetaDb = originalGetMetaDb;
            mongo.getTenantDb = originalGetTenantDb;
        }
    });

    const cursor = rows => ({ sort() { return this; }, toArray: async () => rows });

    it('still accepts a valid C2B confirmation for a configured shortcode', async () => {
        const tenantDb = {
            collection(name) {
                assert.equal(name, 'mpesa_accounts');
                return { find: () => cursor([{ shortcode: '123456', tillNumber: '445566' }]), updateOne: async () => ({ modifiedCount: 1 }) };
            },
        };
        const meta = {
            collection(name) {
                assert.equal(name, 'Tenant');
                return { find: () => cursor([{ databaseName: 'school_alpha', subdomain: 'alpha' }]) };
            },
        };
        mongo.getMetaDb = () => meta;
        mongo.getTenantDb = name => { assert.equal(name, 'school_alpha'); return tenantDb; };
        c2b = require('../dist/services/c2bInbox.service.js');

        assert.deepEqual(await c2b.validateC2B({ BusinessShortCode: '123456', TransAmount: '200' }), {
            ResultCode: 0, ResultDesc: 'Accepted',
        });
    });

    it('still returns the existing duplicate result for a repeated C2B TransID', async () => {
        const existing = { _id: 'existing', duplicateCount: 2 };
        state = { updates: 0, inserts: 0 };
        const meta = {
            collection(name) {
                assert.equal(name, 'c2b_inbox');
                return {
                    findOne: async () => existing,
                    updateOne: async () => { state.updates++; },
                    insertOne: async () => { state.inserts++; },
                };
            },
        };
        mongo.getMetaDb = () => meta;

        const result = await c2b.ingestC2B({ TransID: 'qwe12345' }, {});
        assert.deepEqual(result, { id: 'existing', duplicate: true });
        assert.equal(state.updates, 1);
        assert.equal(state.inserts, 0);
    });
});
