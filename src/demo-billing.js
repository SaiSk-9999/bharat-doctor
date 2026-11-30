// Fictional demo ledger fixture only. Called exclusively on a fresh demo database;
// no actual transaction is performed and no existing clinic ledger is changed.
import { config } from './config.js';
import { all, one } from './db.js';
import { todayISO } from './time.js';
import { ensureDraft, setItems, issueBill, recordPayment, verifyPayment } from './billing.js';

export function seedDemoReceipts() {
  if (!config.demoMode || !one("SELECT 1 FROM clinic WHERE id=1 AND name='Rao Family Clinic' AND real_data=0")) return 0;
  if (one('SELECT 1 FROM bills WHERE clinic_id=1 LIMIT 1')) return 0;
  const visits = all("SELECT id FROM appointments WHERE clinic_id=1 AND date=? AND status NOT IN ('cancelled','no_show') ORDER BY (status='done') DESC, time, id LIMIT 5", todayISO());
  const actor = { name: 'Fictional demo seed', role: 'owner', clinic_id: 1 };
  for (const visit of visits) {
    const draft=ensureDraft(visit.id, 1, actor);
    setItems(draft.id, 1, [{ name:'Demo OPD fee (fictional)', kind:'service', quantity:1, unitPricePaise:30000 }], actor);
    issueBill(draft.id, 1, actor);
    const bill=recordPayment(draft.id, 1, { amountPaise:30000, method:'cash', reference:'FICTIONAL DEMO ONLY' }, actor);
    verifyPayment(bill.payments.at(-1).id, 1, actor);
  }
  return visits.length;
}
