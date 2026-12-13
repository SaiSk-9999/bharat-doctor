// Lightweight visit-based billing (5.0 priority 4): draft -> issue -> verified payment -> receipt,
// and the safety rules that matter most - unverified money never counts, issued bills don't edit
// in place, clinical access is never gated by an outstanding balance, and every lookup is scoped
// to the caller's own clinic (5.0 priority 1's first tenant-isolation test).
import test from 'node:test';
import assert from 'node:assert/strict';
if (process.env.DB_FILE !== ':memory:') throw new Error('Run with npm test (DB_FILE=:memory:); refusing to touch a real database file.');
const { run, one, wipe } = await import('../src/db.js');
const B = await import('../src/billing.js');
const { todayISO } = await import('../src/time.js');

const CLINIC = 1;
const DESK = { id: 4, name: 'Desk', role: 'desk' };
const OWNER = { id: 1, name: 'Owner', role: 'owner' };
let apptId;
function fresh() {
  wipe();
  run("INSERT INTO clinic (id, name, default_lang, setup_done) VALUES (1, 'Test Clinic', 'te-IN', 1)");
  run("INSERT INTO doctors (id, name, slot_minutes, active, clinic_id) VALUES (1, 'Dr. A', 15, 1, 1)");
  run("INSERT INTO phones (phone, pin_hash) VALUES ('9000000001', 'x')");
  run("INSERT INTO patients (id, phone, name, lang, created_at, clinic_id) VALUES (1, '9000000001', 'Test One', 'en-IN', '2026-01-01', 1)");
  apptId = Number(run("INSERT INTO appointments (doctor_id, patient_id, date, time, token_no, status, source, created_at, clinic_id) VALUES (1, 1, ?, '10:00', 1, 'registered', 'desk', '2026-01-01', 1)", todayISO()).lastInsertRowid);
}

test('draft bill, add items, totals are server-calculated not client-supplied', () => {
  fresh();
  const draft = B.ensureDraft(apptId, CLINIC, DESK);
  assert.equal(draft.status, 'draft');
  const b = B.setItems(draft.id, CLINIC, [
    { name: 'Consultation', kind: 'consultation', quantity: 1, unitPricePaise: 10000 },
    { name: 'Dressing', kind: 'service', quantity: 2, unitPricePaise: 5000, discountPaise: 2000 },
  ], DESK);
  assert.equal(b.totalPaise, 10000 + (10000 - 2000));
  assert.equal(b.items.length, 2);
});

test('one bill per visit: a second ensureDraft returns the same bill', () => {
  fresh();
  const a = B.ensureDraft(apptId, CLINIC, DESK);
  const b = B.ensureDraft(apptId, CLINIC, DESK);
  assert.equal(a.id, b.id);
});

test('issuing locks it: items cannot change afterward, only void + new bill', () => {
  fresh();
  const draft = B.ensureDraft(apptId, CLINIC, DESK);
  B.setItems(draft.id, CLINIC, [{ name: 'Consultation', unitPricePaise: 10000 }], DESK);
  const issued = B.issueBill(draft.id, CLINIC, DESK);
  assert.equal(issued.status, 'issued');
  assert.match(issued.receiptNo, /^BD-1-R-\d{6}$/);
  assert.throws(() => B.setItems(draft.id, CLINIC, [{ name: 'x', unitPricePaise: 1 }], DESK), (e) => e.code === 'locked');
  assert.throws(() => B.issueBill(1000, CLINIC, DESK), (e) => e.code === 'not_found');
});

test('cannot issue an empty bill', () => {
  fresh();
  const draft = B.ensureDraft(apptId, CLINIC, DESK);
  assert.throws(() => B.issueBill(draft.id, CLINIC, DESK), (e) => e.code === 'empty_bill');
});

test('a payment is pending until independently verified; only verified money counts as collected', () => {
  fresh();
  const draft = B.ensureDraft(apptId, CLINIC, DESK);
  B.setItems(draft.id, CLINIC, [{ name: 'Consultation', unitPricePaise: 10000 }], DESK);
  const issued = B.issueBill(draft.id, CLINIC, DESK);
  let b = B.recordPayment(issued.id, CLINIC, { amountPaise: 10000, method: 'upi', reference: 'txn123' }, DESK);
  assert.equal(b.paidPaise, 0, 'unverified payment is not yet collected');
  assert.equal(b.outstandingPaise, 10000);
  const paymentId = b.payments[0].id;
  assert.equal(b.payments[0].status, 'pending');
  b = B.verifyPayment(paymentId, CLINIC, DESK);
  assert.equal(b.paidPaise, 10000);
  assert.equal(b.outstandingPaise, 0);
});

test('partial, mixed-method payments add up correctly; never over-collect past the total', () => {
  fresh();
  const draft = B.ensureDraft(apptId, CLINIC, DESK);
  B.setItems(draft.id, CLINIC, [{ name: 'Consultation', unitPricePaise: 80000 }], DESK); // ₹800
  const issued = B.issueBill(draft.id, CLINIC, DESK);
  const p1 = B.recordPayment(issued.id, CLINIC, { amountPaise: 50000, method: 'upi' }, DESK).payments.at(-1).id;
  const p2 = B.recordPayment(issued.id, CLINIC, { amountPaise: 30000, method: 'cash' }, DESK).payments.at(-1).id;
  B.verifyPayment(p1, CLINIC, DESK);
  const b = B.verifyPayment(p2, CLINIC, DESK);
  assert.equal(b.paidPaise, 80000);
  assert.equal(b.outstandingPaise, 0);
});

test('payment revision is idempotent through verify, reserves pending amounts and rejects stale writers', () => {
  fresh();
  const draft = B.ensureDraft(apptId, CLINIC, DESK);
  B.setItems(draft.id, CLINIC, [{ name: 'Consultation', unitPricePaise: 10000 }], DESK);
  const issued = B.issueBill(draft.id, CLINIC, DESK);
  const first = { amountPaise: 4000, method: 'cash', expectedRevision: issued.paymentRevision };
  const pending = B.recordPayment(issued.id, CLINIC, first, DESK);
  assert.deepEqual(B.recordPayment(issued.id, CLINIC, first, DESK).payments, pending.payments);
  assert.equal(pending.pendingPaise, 4000);
  assert.equal(pending.availablePaise, 6000);
  assert.throws(() => B.recordPayment(issued.id, CLINIC, { ...first, amountPaise: 2000 }, DESK), { code: 'payment_changed' });
  assert.throws(() => B.recordPayment(issued.id, CLINIC, { amountPaise: 7000, method: 'upi' }, DESK), { code: 'payment_balance' });
  assert.throws(() => B.recordPayment(issued.id, CLINIC, { amountPaise: 4000, method: 'cash' }, DESK), { code: 'duplicate_payment' });
  const verified = B.verifyPayment(pending.payments[0].id, CLINIC, OWNER);
  assert.deepEqual(B.recordPayment(issued.id, CLINIC, first, DESK).payments, verified.payments);
  assert.throws(() => B.voidPayment(verified.payments[0].id, CLINIC, 'test', DESK, { pendingOnly: true }), { code: 'payment_changed' });
  const second = B.recordPayment(issued.id, CLINIC, { amountPaise: 4000, method: 'cash', expectedRevision: verified.paymentRevision }, DESK);
  const cancelled = B.voidPayment(second.payments[1].id, CLINIC, 'Fictional cancellation', DESK, { pendingOnly: true });
  assert.equal(cancelled.payments[1].status, 'voided');
  assert.equal(cancelled.availablePaise, 6000);
  assert.equal(B.dailyTotals(todayISO(), CLINIC).collectedPaise, 4000);
});

test('voiding a payment reverses it without deleting the record (audit trail kept)', () => {
  fresh();
  const draft = B.ensureDraft(apptId, CLINIC, DESK);
  B.setItems(draft.id, CLINIC, [{ name: 'Consultation', unitPricePaise: 10000 }], DESK);
  const issued = B.issueBill(draft.id, CLINIC, DESK);
  const paymentId = B.recordPayment(issued.id, CLINIC, { amountPaise: 10000, method: 'cash' }, DESK).payments[0].id;
  B.verifyPayment(paymentId, CLINIC, DESK);
  assert.throws(() => B.voidPayment(paymentId, CLINIC, '', DESK), (e) => e.code === 'reason_required');
  const b = B.voidPayment(paymentId, CLINIC, 'Entered twice by mistake', DESK);
  assert.equal(b.paidPaise, 0, 'voided payment no longer counts');
  assert.equal(b.payments[0].status, 'voided');
  assert.equal(one('SELECT COUNT(*) AS n FROM payments WHERE bill_id = ?', issued.id).n, 1, 'the row itself is kept, not deleted');
});

test('a bill with verified payments must be unwound before it can be voided', () => {
  fresh();
  const draft = B.ensureDraft(apptId, CLINIC, DESK);
  B.setItems(draft.id, CLINIC, [{ name: 'Consultation', unitPricePaise: 10000 }], DESK);
  const issued = B.issueBill(draft.id, CLINIC, DESK);
  const paymentId = B.recordPayment(issued.id, CLINIC, { amountPaise: 10000, method: 'cash' }, DESK).payments[0].id;
  B.verifyPayment(paymentId, CLINIC, DESK);
  assert.throws(() => B.voidBill(issued.id, CLINIC, 'test', DESK), (e) => e.code === 'has_payments');
  B.voidPayment(paymentId, CLINIC, 'unwinding to void the bill', DESK);
  const b = B.voidBill(issued.id, CLINIC, 'Wrong patient', OWNER);
  assert.equal(b.status, 'void');
});

test('an outstanding balance never blocks the clinical visit itself', () => {
  fresh();
  const draft = B.ensureDraft(apptId, CLINIC, DESK);
  B.setItems(draft.id, CLINIC, [{ name: 'Consultation', unitPricePaise: 10000 }], DESK);
  B.issueBill(draft.id, CLINIC, DESK);
  // Nothing in billing.js touches appointments.status; the visit's clinical state is untouched.
  const appt = one('SELECT status FROM appointments WHERE id = ?', apptId);
  assert.equal(appt.status, 'registered');
});

test('daily totals reflect only verified, issued money - real ledger facts, not invented numbers', () => {
  fresh();
  const d1 = B.ensureDraft(apptId, CLINIC, DESK);
  B.setItems(d1.id, CLINIC, [{ name: 'Consultation', unitPricePaise: 10000 }], DESK);
  const i1 = B.issueBill(d1.id, CLINIC, DESK);
  const pay = B.recordPayment(i1.id, CLINIC, { amountPaise: 10000, method: 'cash' }, DESK).payments[0].id;
  B.verifyPayment(pay, CLINIC, DESK);
  const totals = B.dailyTotals(todayISO(), CLINIC);
  assert.equal(totals.collectedPaise, 10000);
  assert.equal(totals.byMethodPaise.cash, 10000);
  assert.equal(totals.outstandingPaise, 0);
  assert.equal(totals.bills, 1);
});

test('daily totals use the clinic day across midnight in India', () => {
  fresh();
  const draft = B.ensureDraft(apptId, CLINIC, DESK);
  B.setItems(draft.id, CLINIC, [{ name: 'Consultation', unitPricePaise: 10000 }], DESK);
  const bill = B.issueBill(draft.id, CLINIC, DESK);
  const payment = B.recordPayment(bill.id, CLINIC, { amountPaise: 10000, method: 'cash' }, DESK).payments[0];
  B.verifyPayment(payment.id, CLINIC, DESK);
  const timestamp = '2026-11-29T18:31:00.000Z';
  run('UPDATE bills SET issued_at = ? WHERE id = ?', '2026-11-29T17:00:00.000Z', bill.id);
  run('UPDATE payments SET verified_at = ? WHERE id = ?', timestamp, payment.id);
  assert.equal(B.dailyTotals('2026-11-29', CLINIC).collectedPaise, 0);
  const next = B.dailyTotals('2026-11-30', CLINIC);
  assert.equal(next.collectedPaise, 10000);
  assert.equal(next.bills, 0);
  assert.equal(next.byMethodPaise.cash, 10000);
});

test('receipt text shows only the breakdown and payments, nothing clinical', () => {
  fresh();
  const draft = B.ensureDraft(apptId, CLINIC, DESK);
  B.setItems(draft.id, CLINIC, [{ name: 'Consultation', unitPricePaise: 10000 }], DESK);
  const issued = B.issueBill(draft.id, CLINIC, DESK);
  const pay = B.recordPayment(issued.id, CLINIC, { amountPaise: 10000, method: 'cash' }, DESK).payments[0].id;
  B.verifyPayment(pay, CLINIC, DESK);
  const receipt = B.receiptText(issued.id, CLINIC);
  assert.equal(receipt.receiptNo, issued.receiptNo);
  assert.deepEqual(receipt.lines, ['Consultation x1  ₹100.00']);
  assert.deepEqual(receipt.payments, ['CASH: ₹100.00']);
  assert.equal(receipt.outstanding, '₹0.00');
});

// ---------- Two-clinic adversarial isolation (5.0 priority 1 acceptance gate) ----------
test('Clinic B cannot see, bill, pay, verify, void or receipt Clinic A’s bill through any billing function - a wrong clinicId reads as not found, never leaks', () => {
  fresh();
  const CLINIC_B = 2;
  run("INSERT INTO clinic (id, name, default_lang, setup_done) VALUES (2, 'Clinic B', 'en-IN', 1)");
  run("INSERT INTO doctors (id, name, slot_minutes, active, clinic_id) VALUES (2, 'Dr. B', 15, 1, 2)");
  run("INSERT INTO phones (phone, pin_hash, clinic_id) VALUES ('9000000002', 'x', 2)");
  run("INSERT INTO patients (id, phone, name, lang, created_at, clinic_id) VALUES (2, '9000000002', 'Test Two', 'en-IN', '2026-01-01', 2)");
  const apptB = Number(run("INSERT INTO appointments (doctor_id, patient_id, date, time, token_no, status, source, created_at, clinic_id) VALUES (2, 2, ?, '11:00', 1, 'registered', 'desk', '2026-01-01', 2)", todayISO()).lastInsertRowid);

  // Clinic A's own bill, for comparison.
  const billA = B.ensureDraft(apptId, CLINIC, DESK);
  B.setItems(billA.id, CLINIC, [{ name: 'Consultation', unitPricePaise: 10000 }], DESK);
  const issuedA = B.issueBill(billA.id, CLINIC, DESK);
  const payA = B.recordPayment(issuedA.id, CLINIC, { amountPaise: 10000, method: 'cash' }, DESK).payments[0].id;

  // Clinic B staff cannot start a bill on Clinic A's appointment at all.
  assert.throws(() => B.ensureDraft(apptId, CLINIC_B, DESK), (e) => e.code === 'not_found');
  // Nor read, edit, issue, pay, verify, void, or receipt Clinic A's bill/payment, by guessing the id.
  assert.equal(B.getBill(billA.id, CLINIC_B), null);
  assert.equal(B.billForAppointment(apptId, CLINIC_B), null);
  assert.throws(() => B.setItems(billA.id, CLINIC_B, [{ name: 'x', unitPricePaise: 1 }], DESK), (e) => e.code === 'not_found');
  assert.throws(() => B.issueBill(billA.id, CLINIC_B, DESK), (e) => e.code === 'not_found');
  assert.throws(() => B.recordPayment(issuedA.id, CLINIC_B, { amountPaise: 1, method: 'cash' }, DESK), (e) => e.code === 'not_found');
  assert.throws(() => B.verifyPayment(payA, CLINIC_B, DESK), (e) => e.code === 'not_found');
  assert.throws(() => B.voidPayment(payA, CLINIC_B, 'test', DESK), (e) => e.code === 'not_found');
  assert.throws(() => B.voidBill(issuedA.id, CLINIC_B, 'test', DESK), (e) => e.code === 'not_found');
  assert.equal(B.receiptText(issuedA.id, CLINIC_B), null);
  assert.equal(B.getBill(payA, CLINIC_B), null); // (payment id reused as a bill id guess - still nothing)

  // Clinic A's payment is still untouched and still only pending (B's void attempt did nothing).
  const stillA = B.getBill(issuedA.id, CLINIC);
  assert.equal(stillA.payments[0].status, 'pending');

  // Clinic B's own bill on its own appointment works normally, and never shows up in Clinic A's totals.
  const billB = B.ensureDraft(apptB, CLINIC_B, DESK);
  B.setItems(billB.id, CLINIC_B, [{ name: 'Consultation', unitPricePaise: 30000 }], DESK);
  const issuedB = B.issueBill(billB.id, CLINIC_B, DESK);
  assert.match(issuedB.receiptNo, /^BD-2-R-\d{6}$/, 'per-clinic receipt sequence, not shared with Clinic A');
  const payB = B.recordPayment(issuedB.id, CLINIC_B, { amountPaise: 30000, method: 'upi' }, DESK).payments[0].id;
  B.verifyPayment(payB, CLINIC_B, DESK);

  B.verifyPayment(payA, CLINIC, DESK); // now actually verify A's payment, as A
  const totalsA = B.dailyTotals(todayISO(), CLINIC);
  const totalsB = B.dailyTotals(todayISO(), CLINIC_B);
  assert.equal(totalsA.collectedPaise, 10000, "Clinic A's total is exactly its own money");
  assert.equal(totalsB.collectedPaise, 30000, "Clinic B's total is exactly its own money, never A's");
});

test('demo reset clears billed visits and their dependent rows', () => {
  fresh();
  const draft = B.ensureDraft(apptId, CLINIC, DESK);
  B.setItems(draft.id, CLINIC, [{ name: 'Consultation', unitPricePaise: 10000 }], DESK);
  const bill = B.issueBill(draft.id, CLINIC, DESK);
  B.recordPayment(bill.id, CLINIC, { amountPaise: 10000, method: 'cash' }, DESK);
  wipe();
  for (const table of ['payments', 'bill_items', 'bills', 'appointments']) {
    assert.equal(one(`SELECT count(*) AS n FROM ${table}`).n, 0);
  }
});
