// Free-tier durability: leads mirror to Postgres and restore after a "restart" (Part 0 follow-up).
// Needs a real Postgres reachable at LEADS_DATABASE_URL — skips cleanly without one (CI/local devs
// without Docker still get a normal test run; this one just won't execute).
import test from 'node:test';
import assert from 'node:assert/strict';
if (process.env.DB_FILE !== ':memory:') throw new Error('Run with npm test (DB_FILE=:memory:); refusing to touch a real database file.');

const TEST_PG = process.env.LEADS_DATABASE_URL;
if (!TEST_PG) {
  test('leads backup: skipped (no LEADS_DATABASE_URL in this run)', () => {});
} else {
  const { wipe, all, run } = await import('../src/db.js');
  const L = await import('../src/leads.js');
  const BODY = (over = {}) => ({
    clinic_name: 'Test Backup Clinic', contact_name: 'Asha', mobile: '9876500001', city: 'Hyderabad', locality: 'Kukatpally',
    doctors: '1', daily_patients: '<30', contact_pref: 'call', consent: true, ...over,
  });

  test('a registered lead is mirrored, and survives the local table being wiped', async () => {
    wipe();
    run('DELETE FROM leads'); run('DELETE FROM lead_activity');
    const { ref } = L.registerLead(BODY());
    await new Promise((r) => setTimeout(r, 400)); // let the fire-and-forget mirror write land
    // Simulate a restart: the ephemeral SQLite file is gone, same as a real Render restart.
    run('DELETE FROM lead_activity'); run('DELETE FROM leads');
    assert.equal(all('SELECT 1 FROM leads').length, 0);
    await L.restoreLeadsFromBackup();
    const after = L.listLeads();
    assert.equal(after.total, 1);
    assert.equal(after.leads[0].ref, ref);
    assert.equal(after.leads[0].clinic_name, 'Test Backup Clinic');
  });

  test('a stage change is also mirrored, so the founder’s pipeline survives a restart too', async () => {
    wipe();
    run('DELETE FROM leads'); run('DELETE FROM lead_activity');
    const { ref } = L.registerLead(BODY({ mobile: '9876500002' }));
    const id = L.listLeads().leads.find((l) => l.ref === ref).id;
    L.updateLead(id, { stage: 'contacted', notes: 'Called, interested' });
    await new Promise((r) => setTimeout(r, 400));
    run('DELETE FROM lead_activity'); run('DELETE FROM leads');
    await L.restoreLeadsFromBackup();
    const after = L.listLeads();
    assert.equal(after.leads[0].stage, 'contacted');
    assert.equal(after.leads[0].notes, 'Called, interested');
  });

  test('restore is a no-op once the local table already has rows (never duplicates on a normal reload)', async () => {
    wipe();
    run('DELETE FROM leads'); run('DELETE FROM lead_activity');
    L.registerLead(BODY({ mobile: '9876500003' }));
    await new Promise((r) => setTimeout(r, 400));
    await L.restoreLeadsFromBackup(); // local table is non-empty: should do nothing
    assert.equal(L.listLeads().total, 1);
  });
}
