const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { resolveWhatsAppMenuSelection } = require('../dist/services/whatsapp/menu-selection.js');

describe('ShuleCloud WhatsApp menu selections', () => {
    const options = [
        ['1', 'school_fees', 'fee_balance'],
        ['2', 'student_performance', 'results'],
        ['3', 'attendance', 'attendance'],
        ['4', 'transport', 'transport'],
        ['5', 'announcements', 'announcements'],
        ['6', 'calendar', 'calendar'],
        ['7', 'administration', 'administration'],
    ];

    for (const [number, rowId, action] of options) {
        it(`routes menu option ${number} from text and native row ID`, () => {
            assert.equal(resolveWhatsAppMenuSelection(number), action);
            assert.equal(resolveWhatsAppMenuSelection(rowId), action);
        });
    }

    it('keeps existing statement, admission and staff commands', () => {
        assert.equal(resolveWhatsAppMenuSelection('STATEMENT'), 'fee_statement');
        assert.equal(resolveWhatsAppMenuSelection('ADMISSION'), 'admission');
        assert.equal(resolveWhatsAppMenuSelection('STAFF'), 'staff');
    });
});
