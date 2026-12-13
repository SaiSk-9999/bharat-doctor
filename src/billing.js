// Lightweight visit-based billing (Bharat Doctor 5.0, Phase 1, priority 4). Not a pharmacy/lab ERP:
// one bill per visit, server-calculated amounts in integer paise, immutable once issued, payments
// verified by staff before counting as collected. A prescription never auto-generates a charge -
// only services/medicines the desk actually confirms as performed/dispensed.
//
// Clinic-scoped (5.0 priority 1): every function that acts on an existing bill or payment takes
// the caller's clinicId (always the authenticated staff member's own clinic - never a value taken
// from the request body) and enforces it in the query itself, so a bill belonging to another
// clinic is invisible, not just hidden in the UI - a wrong clinicId reads as "not found", never
// leaking whether the row exists.
import { all, audit, db, nowISO, one, run, tx } from './db.js';
import { AppError } from './schedule.js';

db.exec(`
CREATE TABLE IF NOT EXISTS bills (
  id INTEGER PRIMARY KEY,
  clinic_id INTEGER NOT NULL DEFAULT 1 REFERENCES clinic(id),
  appointment_id INTEGER NOT NULL REFERENCES appointments(id),
  patient_id INTEGER NOT NULL REFERENCES patients(id),
  receipt_no TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issued','void')),
  total_paise INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at TEXT NOT NULL,
  issued_by TEXT, issued_at TEXT,
  void_reason TEXT, voided_by TEXT, voided_at TEXT
);
CREATE INDEX IF NOT EXISTS bills_appt ON bills(appointment_id);
CREATE INDEX IF NOT EXISTS bills_clinic ON bills(clinic_id);
CREATE TABLE IF NOT EXISTS bill_items (
  id INTEGER PRIMARY KEY, bill_id INTEGER NOT NULL REFERENCES bills(id),
  name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'service' CHECK (kind IN ('consultation','service','medicine')),
  quantity INTEGER NOT NULL DEFAULT 1, unit_price_paise INTEGER NOT NULL, discount_paise INTEGER NOT NULL DEFAULT 0,
  line_total_paise INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY, bill_id INTEGER NOT NULL REFERENCES bills(id),
  amount_paise INTEGER NOT NULL, method TEXT NOT NULL CHECK (method IN ('cash','upi','card','other')),
  reference TEXT, status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','voided')),
  verified_by TEXT, verified_at TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL,
  void_reason TEXT
);
`);
if (!all('PRAGMA table_info(payments)').some((column) => column.name === 'request_key')) {
  db.exec('ALTER TABLE payments ADD COLUMN request_key TEXT');
}
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS payments_request ON payments(bill_id, request_key) WHERE request_key IS NOT NULL');

const rupees = (paise) => `₹${(paise / 100).toFixed(2)}`;
const shapeItem = (i) => ({ id: i.id, name: i.name, kind: i.kind, quantity: i.quantity, unitPricePaise: i.unit_price_paise, discountPaise: i.discount_paise, lineTotalPaise: i.line_total_paise });
const shapePayment = (p) => ({ id: p.id, amountPaise: p.amount_paise, method: p.method, reference: p.reference, status: p.status, verifiedBy: p.verified_by, verifiedAt: p.verified_at, createdAt: p.created_at });
const paymentRevision = (payments) => payments.map((p) => `${p.id}:${p.status}`).join(',') || 'initial';

function collected(billId) {
  return all("SELECT amount_paise FROM payments WHERE bill_id = ? AND status = 'verified'", billId).reduce((s, r) => s + r.amount_paise, 0);
}

function shapeBill(b) {
  if (!b) return null;
  const items = all('SELECT * FROM bill_items WHERE bill_id = ? ORDER BY id', b.id).map(shapeItem);
  const payments = all('SELECT * FROM payments WHERE bill_id = ? ORDER BY id', b.id).map(shapePayment);
  const paid = collected(b.id);
  const pending = payments.filter((p) => p.status === 'pending').reduce((total, p) => total + p.amountPaise, 0);
  return {
    id: b.id, clinicId: b.clinic_id, appointmentId: b.appointment_id, patientId: b.patient_id, receiptNo: b.receipt_no, status: b.status,
    totalPaise: b.total_paise, paidPaise: paid, outstandingPaise: Math.max(0, b.total_paise - paid),
    pendingPaise: pending, availablePaise: Math.max(0, b.total_paise - paid - pending),
    paymentRevision: paymentRevision(payments),
    items, payments, createdAt: b.created_at, issuedAt: b.issued_at, voidReason: b.void_reason,
  };
}
// Every lookup is scoped by clinicId in the WHERE clause itself - a bill that exists but belongs
// to a different clinic reads exactly like one that doesn't exist.
const billRow = (billId, clinicId) => one('SELECT * FROM bills WHERE id = ? AND clinic_id = ?', billId, clinicId);
const paymentRow = (paymentId, clinicId) => one('SELECT p.* FROM payments p JOIN bills b ON b.id = p.bill_id WHERE p.id = ? AND b.clinic_id = ?', paymentId, clinicId);

// One bill per visit. Returns the existing draft/issued bill if there already is one. clinicId is
// always the caller's own clinic (from their staff session) - the appointment must belong to it,
// or this refuses exactly as if the appointment didn't exist, never revealing it belongs to someone else.
export function ensureDraft(appointmentId, clinicId, actor) {
  const appt = one('SELECT id, patient_id, clinic_id FROM appointments WHERE id = ? AND clinic_id = ?', appointmentId, clinicId);
  if (!appt) throw new AppError('not_found', 'Visit not found.', 404);
  const existing = one("SELECT id FROM bills WHERE appointment_id = ? AND clinic_id = ? AND status != 'void'", appointmentId, clinicId);
  if (existing) return shapeBill(billRow(existing.id, clinicId));
  const now = nowISO();
  const id = Number(run('INSERT INTO bills (clinic_id, appointment_id, patient_id, created_by, created_at) VALUES (?,?,?,?,?)',
    clinicId, appointmentId, appt.patient_id, actor.name, now).lastInsertRowid);
  audit(actor, 'bill.create', 'bill', id, null, { appointmentId });
  return shapeBill(billRow(id, clinicId));
}

const money = (n) => { const v = Math.round(Number(n)); if (!Number.isFinite(v) || v < 0) throw new AppError('bad_amount', 'Enter a valid amount.'); return v; };

// Replaces the whole item list (same pattern as prescriptions' saveDraft). Only while draft:
// once issued a bill is an immutable snapshot - void and start a new one instead of editing it.
export function setItems(billId, clinicId, items, actor) {
  return tx(() => {
    const b = billRow(billId, clinicId);
    if (!b) throw new AppError('not_found', 'Bill not found.', 404);
    if (b.status !== 'draft') throw new AppError('locked', 'This bill is issued. Void it and start a new one to change it.', 409);
    run('DELETE FROM bill_items WHERE bill_id = ?', billId);
    let total = 0;
    for (const it of items || []) {
      const name = String(it.name || '').trim().slice(0, 120);
      if (!name) throw new AppError('bad_item', 'Every line needs a name.');
      const kind = ['consultation', 'service', 'medicine'].includes(it.kind) ? it.kind : 'service';
      const qty = Math.max(1, Math.round(Number(it.quantity) || 1));
      const unit = money(it.unitPricePaise);
      const discount = Math.min(qty * unit, money(it.discountPaise || 0));
      const lineTotal = qty * unit - discount;
      total += lineTotal;
      run('INSERT INTO bill_items (bill_id, name, kind, quantity, unit_price_paise, discount_paise, line_total_paise) VALUES (?,?,?,?,?,?,?)',
        billId, name, kind, qty, unit, discount, lineTotal);
    }
    run('UPDATE bills SET total_paise = ? WHERE id = ?', total, billId);
    audit(actor, 'bill.items', 'bill', billId, { total_paise: b.total_paise }, { total_paise: total, lines: (items || []).length });
    return shapeBill(billRow(billId, clinicId));
  });
}

// Per-clinic receipt sequence, not a single global counter - so Clinic A's volume never leaks
// into Clinic B's receipt numbers and two clinics don't collide.
function nextReceiptNo(clinicId) {
  const n = (one("SELECT COUNT(*) AS n FROM bills WHERE receipt_no IS NOT NULL AND clinic_id = ?", clinicId).n || 0) + 1;
  return `BD-${clinicId}-R-${String(n).padStart(6, '0')}`;
}

// Locks the bill as an immutable snapshot and assigns its receipt number. Clinical care is never
// blocked by this - issuing (or not issuing) a bill has no effect on the visit's clinical state.
export function issueBill(billId, clinicId, actor) {
  return tx(() => {
    const b = billRow(billId, clinicId);
    if (!b) throw new AppError('not_found', 'Bill not found.', 404);
    if (b.status === 'issued') return shapeBill(b); // idempotent
    if (b.status !== 'draft') throw new AppError('locked', 'This bill was voided.', 409);
    if (!all('SELECT 1 FROM bill_items WHERE bill_id = ?', billId).length) throw new AppError('empty_bill', 'Add at least one line before issuing.');
    const receiptNo = nextReceiptNo(clinicId);
    run('UPDATE bills SET status = ?, receipt_no = ?, issued_by = ?, issued_at = ? WHERE id = ?', 'issued', receiptNo, actor.name, nowISO(), billId);
    audit(actor, 'bill.issue', 'bill', billId, null, { receiptNo, total_paise: b.total_paise });
    return shapeBill(billRow(billId, clinicId));
  });
}

// Records a payment. Unverified until staff independently confirms the money actually arrived
// (cash in hand, or the UPI/merchant account shows it) - a patient's claim or screenshot alone is
// never enough. Unverified payments never count toward "collected".
export function recordPayment(billId, clinicId, { amountPaise, method, reference = null, expectedRevision }, actor) {
  return tx(() => {
    const b = billRow(billId, clinicId);
    if (!b) throw new AppError('not_found', 'Bill not found.', 404);
    if (b.status !== 'issued') throw new AppError('locked', 'Issue the bill before recording a payment.', 409);
    if (!['cash', 'upi', 'card', 'other'].includes(method)) throw new AppError('bad_method', 'Choose a payment method.');
    const amt = money(amountPaise);
    if (amt <= 0) throw new AppError('bad_amount', 'Enter an amount greater than zero.');
    const ref = String(reference || '').trim().slice(0, 80) || null;
    const current = shapeBill(b);
    const key = expectedRevision ?? null;
    if (key !== null) {
      if (typeof key !== 'string' || !key) throw new AppError('bad_request', 'Invalid payment revision.');
      const previous = one('SELECT amount_paise, method, reference FROM payments WHERE bill_id = ? AND request_key = ?', billId, key);
      if (previous && previous.amount_paise === amt && previous.method === method && previous.reference === ref) return current;
      if (key !== current.paymentRevision) throw new AppError('payment_changed', 'The payment list changed. Review it before recording again.', 409);
    }
    if (current.payments.some((p) => p.method === method &&
      (ref ? p.reference === ref && p.status !== 'voided' : p.status === 'pending' && !p.reference && p.amountPaise === amt))) {
      throw new AppError('duplicate_payment', 'A matching payment is already recorded. Review the payment list.', 409);
    }
    if (amt > current.availablePaise) throw new AppError('payment_balance', 'Amount exceeds the balance available after pending payments.', 409);
    const id = Number(run('INSERT INTO payments (bill_id, amount_paise, method, reference, created_by, created_at, request_key) VALUES (?,?,?,?,?,?,?)',
      billId, amt, method, ref, actor.name, nowISO(), key).lastInsertRowid);
    audit(actor, 'payment.record', 'payment', id, null, { billId, amount_paise: amt, method });
    return shapeBill(billRow(billId, clinicId));
  });
}

// The independent-verification step itself: staff confirms the cash is in hand / the UPI app
// shows it landed, only then does it count as collected.
export function verifyPayment(paymentId, clinicId, actor) {
  return tx(() => {
    const p = paymentRow(paymentId, clinicId);
    if (!p) throw new AppError('not_found', 'Payment not found.', 404);
    if (p.status !== 'pending') return shapeBill(billRow(p.bill_id, clinicId)); // idempotent
    const bill = billRow(p.bill_id, clinicId);
    if (bill.status !== 'issued' || p.amount_paise > bill.total_paise - collected(bill.id)) {
      throw new AppError('payment_balance', 'Verifying this entry would exceed the bill total. Review the payment list.', 409);
    }
    run('UPDATE payments SET status = ?, verified_by = ?, verified_at = ? WHERE id = ?', 'verified', actor.name, nowISO(), paymentId);
    audit(actor, 'payment.verify', 'payment', paymentId, null, { amount_paise: p.amount_paise, method: p.method });
    return shapeBill(billRow(p.bill_id, clinicId));
  });
}

// Reverses a payment (mistaken entry, refund). Never deletes the row - the audit trail stays.
export function voidPayment(paymentId, clinicId, reason, actor, { pendingOnly = false } = {}) {
  return tx(() => {
    const p = paymentRow(paymentId, clinicId);
    if (!p) throw new AppError('not_found', 'Payment not found.', 404);
    if (p.status === 'voided') return shapeBill(billRow(p.bill_id, clinicId));
    if (pendingOnly && p.status !== 'pending') throw new AppError('payment_changed', 'This payment was already verified. Review the ledger before reversing it.', 409);
    const why = String(reason || '').trim().slice(0, 200);
    if (!why) throw new AppError('reason_required', 'Say why this payment is being voided.');
    run('UPDATE payments SET status = ?, void_reason = ? WHERE id = ?', 'voided', why, paymentId);
    audit(actor, 'payment.void', 'payment', paymentId, { status: p.status }, { reason: why });
    return shapeBill(billRow(p.bill_id, clinicId));
  });
}

export function voidBill(billId, clinicId, reason, actor) {
  return tx(() => {
    const b = billRow(billId, clinicId);
    if (!b) throw new AppError('not_found', 'Bill not found.', 404);
    if (b.status === 'void') return shapeBill(b);
    if (collected(billId) > 0) throw new AppError('has_payments', 'Void every verified payment on this bill first.', 409);
    const why = String(reason || '').trim().slice(0, 200);
    if (!why) throw new AppError('reason_required', 'Say why this bill is being voided.');
    run('UPDATE bills SET status = ?, void_reason = ?, voided_by = ?, voided_at = ? WHERE id = ?', 'void', why, actor.name, nowISO(), billId);
    audit(actor, 'bill.void', 'bill', billId, { status: b.status }, { reason: why });
    return shapeBill(billRow(billId, clinicId));
  });
}

export const getBill = (billId, clinicId) => shapeBill(billRow(billId, clinicId));
export const billForAppointment = (appointmentId, clinicId) => {
  const b = one("SELECT id FROM bills WHERE appointment_id = ? AND clinic_id = ? AND status != 'void'", appointmentId, clinicId);
  return b ? shapeBill(billRow(b.id, clinicId)) : null;
};

export function billingVisits(date, clinicId) {
  return all(`SELECT a.id, a.token_no, a.time, p.name AS patient, b.status AS billStatus,
      b.total_paise AS totalPaise, b.receipt_no AS receiptNo,
      coalesce((SELECT sum(amount_paise) FROM payments WHERE bill_id = b.id AND status = 'verified'), 0) AS paidPaise,
      (SELECT count(*) FROM payments WHERE bill_id = b.id AND status = 'pending') AS pending
    FROM appointments a JOIN patients p ON p.id = a.patient_id AND p.clinic_id = a.clinic_id
    JOIN doctors d ON d.id = a.doctor_id AND d.clinic_id = a.clinic_id
    LEFT JOIN bills b ON b.id = (SELECT id FROM bills WHERE appointment_id = a.id AND clinic_id = a.clinic_id ORDER BY status = 'void', id DESC LIMIT 1)
    WHERE a.clinic_id = ? AND a.date = ? AND (a.status NOT IN ('cancelled', 'no_show') OR b.id IS NOT NULL)
    ORDER BY a.time, a.id`, clinicId, date);
}

// Owner's "Today" glance: verified collections by method, and outstanding across issued bills -
// real ledger facts for this clinic only, never invented numbers and never another clinic's.
export function dailyTotals(dateISO, clinicId) {
  const bills = all("SELECT id, total_paise FROM bills WHERE status = 'issued' AND clinic_id = ? AND date(issued_at, '+05:30') = date(?)", clinicId, dateISO);
  const byMethod = { cash: 0, upi: 0, card: 0, other: 0 };
  let outstandingTotal = 0;
  for (const b of bills) {
    const paid = collected(b.id);
    outstandingTotal += Math.max(0, b.total_paise - paid);
  }
  for (const p of all("SELECT method, amount_paise FROM payments p JOIN bills b ON b.id = p.bill_id WHERE p.status = 'verified' AND b.status = 'issued' AND b.clinic_id = ? AND date(p.verified_at, '+05:30') = date(?)", clinicId, dateISO)) {
    byMethod[p.method] = (byMethod[p.method] || 0) + p.amount_paise;
  }
  return { date: dateISO, bills: bills.length, collectedPaise: Object.values(byMethod).reduce((total, amount) => total + amount, 0), outstandingPaise: outstandingTotal, byMethodPaise: byMethod };
}

export function unpaidBills(clinicId) {
  return one(`SELECT count(*) AS count, coalesce(sum(total_paise - paid), 0) AS outstandingPaise
    FROM (SELECT total_paise,
      coalesce((SELECT sum(amount_paise) FROM payments WHERE bill_id = b.id AND status = 'verified'), 0) AS paid
      FROM bills b WHERE clinic_id = ? AND status = 'issued')
    WHERE paid < total_paise`, clinicId);
}

export function receiptText(billId, clinicId) {
  const b = shapeBill(billRow(billId, clinicId));
  if (!b || b.status !== 'issued') return null;
  const lines = b.items.map((i) => `${i.name} x${i.quantity}  ${rupees(i.lineTotalPaise)}`);
  const pays = b.payments.filter((p) => p.status === 'verified').map((p) => `${p.method.toUpperCase()}: ${rupees(p.amountPaise)}`);
  return { receiptNo: b.receiptNo, lines, total: rupees(b.totalPaise), payments: pays, outstanding: rupees(b.outstandingPaise) };
}
