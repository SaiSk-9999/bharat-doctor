// Lightweight visit-based billing (Bharat Doctor 5.0, Phase 1, priority 4). Not a pharmacy/lab ERP:
// one bill per visit, server-calculated amounts in integer paise, immutable once issued, payments
// verified by staff before counting as collected. A prescription never auto-generates a charge -
// only services/medicines the desk actually confirms as performed/dispensed.
import { all, audit, db, nowISO, one, run, tx } from './db.js';
import { AppError } from './schedule.js';

db.exec(`
CREATE TABLE IF NOT EXISTS bills (
  id INTEGER PRIMARY KEY,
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

const rupees = (paise) => `₹${(paise / 100).toFixed(2)}`;
const shapeItem = (i) => ({ id: i.id, name: i.name, kind: i.kind, quantity: i.quantity, unitPricePaise: i.unit_price_paise, discountPaise: i.discount_paise, lineTotalPaise: i.line_total_paise });
const shapePayment = (p) => ({ id: p.id, amountPaise: p.amount_paise, method: p.method, reference: p.reference, status: p.status, verifiedBy: p.verified_by, verifiedAt: p.verified_at, createdAt: p.created_at });

function collected(billId) {
  return all("SELECT amount_paise FROM payments WHERE bill_id = ? AND status = 'verified'", billId).reduce((s, r) => s + r.amount_paise, 0);
}

function shapeBill(billId) {
  const b = one('SELECT * FROM bills WHERE id = ?', billId);
  if (!b) return null;
  const items = all('SELECT * FROM bill_items WHERE bill_id = ? ORDER BY id', billId).map(shapeItem);
  const payments = all('SELECT * FROM payments WHERE bill_id = ? ORDER BY id', billId).map(shapePayment);
  const paid = collected(billId);
  return {
    id: b.id, appointmentId: b.appointment_id, patientId: b.patient_id, receiptNo: b.receipt_no, status: b.status,
    totalPaise: b.total_paise, paidPaise: paid, outstandingPaise: Math.max(0, b.total_paise - paid),
    items, payments, createdAt: b.created_at, issuedAt: b.issued_at, voidReason: b.void_reason,
  };
}

// One bill per visit. Returns the existing draft/issued bill if there already is one.
export function ensureDraft(appointmentId, actor) {
  const appt = one('SELECT id, patient_id FROM appointments WHERE id = ?', appointmentId);
  if (!appt) throw new AppError('not_found', 'Visit not found.', 404);
  const existing = one("SELECT id FROM bills WHERE appointment_id = ? AND status != 'void'", appointmentId);
  if (existing) return shapeBill(existing.id);
  const now = nowISO();
  const id = Number(run('INSERT INTO bills (appointment_id, patient_id, created_by, created_at) VALUES (?,?,?,?)',
    appointmentId, appt.patient_id, actor.name, now).lastInsertRowid);
  audit(actor, 'bill.create', 'bill', id, null, { appointmentId });
  return shapeBill(id);
}

const money = (n) => { const v = Math.round(Number(n)); if (!Number.isFinite(v) || v < 0) throw new AppError('bad_amount', 'Enter a valid amount.'); return v; };

// Replaces the whole item list (same pattern as prescriptions' saveDraft). Only while draft:
// once issued a bill is an immutable snapshot - void and start a new one instead of editing it.
export function setItems(billId, items, actor) {
  return tx(() => {
    const b = one('SELECT * FROM bills WHERE id = ?', billId);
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
    return shapeBill(billId);
  });
}

function nextReceiptNo() {
  const n = (one('SELECT COUNT(*) AS n FROM bills WHERE receipt_no IS NOT NULL').n || 0) + 1;
  return `BD-R-${String(n).padStart(6, '0')}`;
}

// Locks the bill as an immutable snapshot and assigns its receipt number. Clinical care is never
// blocked by this - issuing (or not issuing) a bill has no effect on the visit's clinical state.
export function issueBill(billId, actor) {
  return tx(() => {
    const b = one('SELECT * FROM bills WHERE id = ?', billId);
    if (!b) throw new AppError('not_found', 'Bill not found.', 404);
    if (b.status === 'issued') return shapeBill(billId); // idempotent
    if (b.status !== 'draft') throw new AppError('locked', 'This bill was voided.', 409);
    if (!all('SELECT 1 FROM bill_items WHERE bill_id = ?', billId).length) throw new AppError('empty_bill', 'Add at least one line before issuing.');
    const receiptNo = nextReceiptNo();
    run('UPDATE bills SET status = ?, receipt_no = ?, issued_by = ?, issued_at = ? WHERE id = ?', 'issued', receiptNo, actor.name, nowISO(), billId);
    audit(actor, 'bill.issue', 'bill', billId, null, { receiptNo, total_paise: b.total_paise });
    return shapeBill(billId);
  });
}

// Records a payment. Unverified until staff independently confirms the money actually arrived
// (cash in hand, or the UPI/merchant account shows it) - a patient's claim or screenshot alone is
// never enough. Unverified payments never count toward "collected".
export function recordPayment(billId, { amountPaise, method, reference = null }, actor) {
  return tx(() => {
    const b = one('SELECT * FROM bills WHERE id = ?', billId);
    if (!b) throw new AppError('not_found', 'Bill not found.', 404);
    if (b.status === 'void') throw new AppError('voided', 'This bill was voided.', 409);
    if (!['cash', 'upi', 'card', 'other'].includes(method)) throw new AppError('bad_method', 'Choose a payment method.');
    const amt = money(amountPaise);
    if (amt <= 0) throw new AppError('bad_amount', 'Enter an amount greater than zero.');
    const id = Number(run('INSERT INTO payments (bill_id, amount_paise, method, reference, created_by, created_at) VALUES (?,?,?,?,?,?)',
      billId, amt, method, reference ? String(reference).slice(0, 80) : null, actor.name, nowISO()).lastInsertRowid);
    audit(actor, 'payment.record', 'payment', id, null, { billId, amount_paise: amt, method });
    return shapeBill(billId);
  });
}

// The independent-verification step itself: staff confirms the cash is in hand / the UPI app
// shows it landed, only then does it count as collected.
export function verifyPayment(paymentId, actor) {
  return tx(() => {
    const p = one('SELECT * FROM payments WHERE id = ?', paymentId);
    if (!p) throw new AppError('not_found', 'Payment not found.', 404);
    if (p.status !== 'pending') return shapeBill(p.bill_id); // idempotent
    run('UPDATE payments SET status = ?, verified_by = ?, verified_at = ? WHERE id = ?', 'verified', actor.name, nowISO(), paymentId);
    audit(actor, 'payment.verify', 'payment', paymentId, null, { amount_paise: p.amount_paise, method: p.method });
    return shapeBill(p.bill_id);
  });
}

// Reverses a payment (mistaken entry, refund). Never deletes the row - the audit trail stays.
export function voidPayment(paymentId, reason, actor) {
  return tx(() => {
    const p = one('SELECT * FROM payments WHERE id = ?', paymentId);
    if (!p) throw new AppError('not_found', 'Payment not found.', 404);
    if (p.status === 'voided') return shapeBill(p.bill_id);
    const why = String(reason || '').trim().slice(0, 200);
    if (!why) throw new AppError('reason_required', 'Say why this payment is being voided.');
    run('UPDATE payments SET status = ?, void_reason = ? WHERE id = ?', 'voided', why, paymentId);
    audit(actor, 'payment.void', 'payment', paymentId, { status: p.status }, { reason: why });
    return shapeBill(p.bill_id);
  });
}

export function voidBill(billId, reason, actor) {
  return tx(() => {
    const b = one('SELECT * FROM bills WHERE id = ?', billId);
    if (!b) throw new AppError('not_found', 'Bill not found.', 404);
    if (b.status === 'void') return shapeBill(billId);
    if (collected(billId) > 0) throw new AppError('has_payments', 'Void every verified payment on this bill first.', 409);
    const why = String(reason || '').trim().slice(0, 200);
    if (!why) throw new AppError('reason_required', 'Say why this bill is being voided.');
    run('UPDATE bills SET status = ?, void_reason = ?, voided_by = ?, voided_at = ? WHERE id = ?', 'void', why, actor.name, nowISO(), billId);
    audit(actor, 'bill.void', 'bill', billId, { status: b.status }, { reason: why });
    return shapeBill(billId);
  });
}

export const getBill = (billId) => shapeBill(billId);
export const billForAppointment = (appointmentId) => { const b = one("SELECT id FROM bills WHERE appointment_id = ? AND status != 'void'", appointmentId); return b ? shapeBill(b.id) : null; };

// Owner's "Today" glance: verified collections by method, and outstanding across issued bills -
// real ledger facts, never invented numbers.
export function dailyTotals(dateISO) {
  const bills = all("SELECT id, total_paise FROM bills WHERE status = 'issued' AND date(issued_at) = date(?)", dateISO);
  const byMethod = { cash: 0, upi: 0, card: 0, other: 0 };
  let collectedTotal = 0;
  let outstandingTotal = 0;
  for (const b of bills) {
    const paid = collected(b.id);
    collectedTotal += paid;
    outstandingTotal += Math.max(0, b.total_paise - paid);
  }
  for (const p of all("SELECT method, amount_paise FROM payments p JOIN bills b ON b.id = p.bill_id WHERE p.status = 'verified' AND date(p.verified_at) = date(?)", dateISO)) {
    byMethod[p.method] = (byMethod[p.method] || 0) + p.amount_paise;
  }
  return { date: dateISO, bills: bills.length, collectedPaise: collectedTotal, outstandingPaise: outstandingTotal, byMethodPaise: byMethod };
}

export function receiptText(billId) {
  const b = shapeBill(billId);
  if (!b || b.status !== 'issued') return null;
  const lines = b.items.map((i) => `${i.name} x${i.quantity}  ${rupees(i.lineTotalPaise)}`);
  const pays = b.payments.filter((p) => p.status === 'verified').map((p) => `${p.method.toUpperCase()}: ${rupees(p.amountPaise)}`);
  return { receiptNo: b.receiptNo, lines, total: rupees(b.totalPaise), payments: pays, outstanding: rupees(b.outstandingPaise) };
}
