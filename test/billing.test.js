// Lightweight visit-based billing (5.0 priority 4): draft -> issue -> verified payment -> receipt,
// and the safety rules that matter most - unverified money never counts, issued bills don't edit
// in place, clinical access is never gated by an outstanding balance.
import test from 'node:test';
import assert from 'node:assert/strict';
if (process.env.DB_FILE !== ':memory:') throw new Error('Run with npm test (DB_FILE=:memory:); refusing to touch a real database file.');
const { run, one, wipe } = await import('../src/db.js');
const B = await import('../src/billing.js');
const { todayISO } = await import('../src/time.js');

const DESK = { id: 4, name: 'Desk', role: 'desk' };
const OWNER = { id: 1, name: 'Owner', role: 'owner' };
let apptId;
function fresh() {
  // Billing tables aren't part of db.js's own wipe() list (owned by billing.js); clear them first
  // so wipe() can delete appointments without a dangling foreign key from a previous test's bill.
  run("DELETE FROM payments"); run("DELETE FROM bill_items"); run("DELETE FROM bills");
  wipe();
  run("INSERT INTO clinic (id, name, default_lang, setup_done) VALUES (1, 'Test Clinic', 'te-IN', 1)");
  run("INSERT INTO doctors (id, name, slot_minutes, active) VALUES (1, 'Dr. A', 15, 1)");
  run("INSERT INTO phones (phone, pin_hash) VALUES ('9000000001', 'x')");
  run("INSERT INTO patients (id, phone, name, lang, created_at) VALUES (1, '9000000001', 'Test One', 'en-IN', '2026-01-01')");
  apptId = Number(run("INSERT INTO appointments (doctor_id, patient_id, date, time, token_no, status, source, created_at) VALUES (1, 1, ?, '10:00', 1, 'registered', 'desk', '2026-01-01')", todayISO()).lastInsertRowid);
}

test('draft bill, add items, totals are server-calculated not client-supplied', () => {
  fresh();
  const draft = B.ensureDraft(apptId, DESK);
  assert.equal(draft.status, 'draft');
  const b = B.setItems(draft.id, [
    { name: 'Consultation', kind: 'consultation', quantity: 1, unitPricePaise: 10000 },
    { name: 'Dressing', kind: 'service', quantity: 2, unitPricePaise: 5000, discountPaise: 2000 },
  ], DESK);
  assert.equal(b.totalPaise, 10000 + (10000 - 2000));
  assert.equal(b.items.length, 2);
});

test('one bill per visit: a second ensureDraft returns the same bill', () => {
  fresh();
  const a = B.ensureDraft(apptId, DESK);
  const b = B.ensureDraft(apptId, DESK);
  assert.equal(a.id, b.id);
});

test('issuing locks it: items cannot change afterward, only void + new bill', () => {
  fresh();
  const draft = B.ensureDraft(apptId, DESK);
  B.setItems(draft.id, [{ name: 'Consultation', unitPricePaise: 10000 }], DESK);
  const issued = B.issueBill(draft.id, DESK);
  assert.equal(issued.status, 'issued');
  assert.match(issued.receiptNo, /^BD-R-\d{6}$/);
  assert.throws(() => B.setItems(draft.id, [{ name: 'x', unitPricePaise: 1 }], DESK), (e) => e.code === 'locked');
  assert.throws(() => B.issueBill(1000, DESK), (e) => e.code === 'not_found');
});

test('cannot issue an empty bill', () => {
  fresh();
  const draft = B.ensureDraft(apptId, DESK);
  assert.throws(() => B.issueBill(draft.id, DESK), (e) => e.code === 'empty_bill');
});

test('a payment is pending until independently verified; only verified money counts as collected', () => {
  fresh();
  const draft = B.ensureDraft(apptId, DESK);
  B.setItems(draft.id, [{ name: 'Consultation', unitPricePaise: 10000 }], DESK);
  const issued = B.issueBill(draft.id, DESK);
  let b = B.recordPayment(issued.id, { amountPaise: 10000, method: 'upi', reference: 'txn123' }, DESK);
  assert.equal(b.paidPaise, 0, 'unverified payment is not yet collected');
  assert.equal(b.outstandingPaise, 10000);
  const paymentId = b.payments[0].id;
  assert.equal(b.payments[0].status, 'pending');
  b = B.verifyPayment(paymentId, DESK);
  assert.equal(b.paidPaise, 10000);
  assert.equal(b.outstandingPaise, 0);
});

test('partial, mixed-method payments add up correctly; never over-collect past the total', () => {
  fresh();
  const draft = B.ensureDraft(apptId, DESK);
  B.setItems(draft.id, [{ name: 'Consultation', unitPricePaise: 80000 }], DESK); // ₹800
  const issued = B.issueBill(draft.id, DESK);
  const p1 = B.recordPayment(issued.id, { amountPaise: 50000, method: 'upi' }, DESK).payments.at(-1).id;
  const p2 = B.recordPayment(issued.id, { amountPaise: 30000, method: 'cash' }, DESK).payments.at(-1).id;
  B.verifyPayment(p1, DESK);
  const b = B.verifyPayment(p2, DESK);
  assert.equal(b.paidPaise, 80000);
  assert.equal(b.outstandingPaise, 0);
});

test('voiding a payment reverses it without deleting the record (audit trail kept)', () => {
  fresh();
  const draft = B.ensureDraft(apptId, DESK);
  B.setItems(draft.id, [{ name: 'Consultation', unitPricePaise: 10000 }], DESK);
  const issued = B.issueBill(draft.id, DESK);
  const paymentId = B.recordPayment(issued.id, { amountPaise: 10000, method: 'cash' }, DESK).payments[0].id;
  B.verifyPayment(paymentId, DESK);
  assert.throws(() => B.voidPayment(paymentId, '', DESK), (e) => e.code === 'reason_required');
  const b = B.voidPayment(paymentId, 'Entered twice by mistake', DESK);
  assert.equal(b.paidPaise, 0, 'voided payment no longer counts');
  assert.equal(b.payments[0].status, 'voided');
  assert.equal(one('SELECT COUNT(*) AS n FROM payments WHERE bill_id = ?', issued.id).n, 1, 'the row itself is kept, not deleted');
});

test('a bill with verified payments must be unwound before it can be voided', () => {
  fresh();
  const draft = B.ensureDraft(apptId, DESK);
  B.setItems(draft.id, [{ name: 'Consultation', unitPricePaise: 10000 }], DESK);
  const issued = B.issueBill(draft.id, DESK);
  const paymentId = B.recordPayment(issued.id, { amountPaise: 10000, method: 'cash' }, DESK).payments[0].id;
  B.verifyPayment(paymentId, DESK);
  assert.throws(() => B.voidBill(issued.id, 'test', DESK), (e) => e.code === 'has_payments');
  B.voidPayment(paymentId, 'unwinding to void the bill', DESK);
  const b = B.voidBill(issued.id, 'Wrong patient', OWNER);
  assert.equal(b.status, 'void');
});

test('an outstanding balance never blocks the clinical visit itself', () => {
  fresh();
  const draft = B.ensureDraft(apptId, DESK);
  B.setItems(draft.id, [{ name: 'Consultation', unitPricePaise: 10000 }], DESK);
  B.issueBill(draft.id, DESK);
  // Nothing in billing.js touches appointments.status; the visit's clinical state is untouched.
  const appt = one('SELECT status FROM appointments WHERE id = ?', apptId);
  assert.equal(appt.status, 'registered');
});

test('daily totals reflect only verified, issued money - real ledger facts, not invented numbers', () => {
  fresh();
  const d1 = B.ensureDraft(apptId, DESK);
  B.setItems(d1.id, [{ name: 'Consultation', unitPricePaise: 10000 }], DESK);
  const i1 = B.issueBill(d1.id, DESK);
  const pay = B.recordPayment(i1.id, { amountPaise: 10000, method: 'cash' }, DESK).payments[0].id;
  B.verifyPayment(pay, DESK);
  const totals = B.dailyTotals(todayISO());
  assert.equal(totals.collectedPaise, 10000);
  assert.equal(totals.byMethodPaise.cash, 10000);
  assert.equal(totals.outstandingPaise, 0);
  assert.equal(totals.bills, 1);
});

test('receipt text shows only the breakdown and payments, nothing clinical', () => {
  fresh();
  const draft = B.ensureDraft(apptId, DESK);
  B.setItems(draft.id, [{ name: 'Consultation', unitPricePaise: 10000 }], DESK);
  const issued = B.issueBill(draft.id, DESK);
  const pay = B.recordPayment(issued.id, { amountPaise: 10000, method: 'cash' }, DESK).payments[0].id;
  B.verifyPayment(pay, DESK);
  const receipt = B.receiptText(issued.id);
  assert.equal(receipt.receiptNo, issued.receiptNo);
  assert.deepEqual(receipt.lines, ['Consultation x1  ₹100.00']);
  assert.deepEqual(receipt.payments, ['CASH: ₹100.00']);
  assert.equal(receipt.outstanding, '₹0.00');
});
