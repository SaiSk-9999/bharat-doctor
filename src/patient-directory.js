// Clinic-scoped, paginated operational patient directory (no clinical details in list).
import { all, one, json } from './db.js';
import { todayISO } from './time.js';
import { validPhone } from './patients.js';
import { AppError } from './schedule.js';

const PAGE_SIZE = 24;
const visitJoin = 'JOIN doctors d ON d.id = a.doctor_id AND d.clinic_id = a.clinic_id';
const summary = `WITH visits AS (
  SELECT a.patient_id, COUNT(*) AS visitCount, MAX(CASE WHEN a.date = ? AND a.status NOT IN ('cancelled','no_show') THEN 1 ELSE 0 END) AS visitingToday
  FROM appointments a ${visitJoin} WHERE a.clinic_id = ? GROUP BY a.patient_id
)`;
const base = 'FROM patients p LEFT JOIN visits v ON p.id = v.patient_id WHERE p.clinic_id = ?';
const shape = p => ({ id:p.id, name:p.name, age:p.age, gender:p.gender, lang:p.lang, createdAt:p.created_at,
  phoneLast4:validPhone(p.phone) ? p.phone.slice(-4) : null, demoGuest: String(p.phone || '').startsWith('demo-guest:'),
  visitCount:p.visitCount || 0, visitingToday:!!p.visitingToday });

export function directory(clinicId, query = {}) {
  const today = todayISO();
  const params = [today, clinicId, clinicId];
  const totals = one(`${summary} SELECT COUNT(*) total, COALESCE(SUM(v.visitingToday),0) today,
    COALESCE(SUM(CASE WHEN v.visitCount > 1 THEN 1 ELSE 0 END),0) AS "returning" ${base}`, ...params);
  const q = String(query.q || '').trim().slice(0,80);
  const digits = q.replace(/\D/g, '');
  const where = [];
  if (q) {
    if (validPhone(digits)) { where.push('p.phone = ?'); params.push(digits); }
    else if (/^\d{4}$/.test(q)) { where.push("length(p.phone) = 10 AND substr(p.phone,-4) = ?"); params.push(q); }
    else { where.push('instr(lower(p.name), lower(?)) > 0'); params.push(q); }
  }
  if (query.filter === 'today') where.push('v.visitingToday = 1');
  if (query.filter === 'returning') where.push('v.visitCount > 1');
  const suffix = where.length ? ' AND ' + where.join(' AND ') : '';
  const count = one(`${summary} SELECT COUNT(*) n ${base}${suffix}`, ...params).n;
  const page = Math.max(1, Math.min(Math.ceil(count / PAGE_SIZE) || 1, Math.floor(Number(query.page) || 1)));
  const order = query.sort === 'name' ? 'p.name COLLATE NOCASE, p.id' : 'p.created_at DESC, p.id DESC';
  const people = all(`${summary} SELECT p.id,p.name,p.age,p.gender,p.lang,p.phone,p.created_at,v.visitCount,v.visitingToday ${base}${suffix} ORDER BY ${order} LIMIT ? OFFSET ?`,
    ...params, PAGE_SIZE, (page - 1) * PAGE_SIZE).map(shape);
  return { people, totals, count, page, pageSize: PAGE_SIZE };
}

export function directoryDetail(clinicId, id, pageInput) {
  const p = one('SELECT * FROM patients WHERE id = ? AND clinic_id = ?', id, clinicId);
  if (!p) throw new AppError('not_found','Patient not found.',404);
  const from = `FROM appointments a ${visitJoin} WHERE a.patient_id = ? AND a.clinic_id = ?`;
  const count = one(`SELECT COUNT(*) n ${from}`, id, clinicId).n;
  const page = Math.max(1,Math.min(Math.ceil(count / PAGE_SIZE) || 1, Math.floor(Number(pageInput) || 1)));
  const visits = all(`SELECT a.id,a.date,a.time,a.status,a.token_no,d.name doctor ${from} ORDER BY a.date DESC,a.time DESC,a.id DESC LIMIT ? OFFSET ?`,
    id,clinicId,PAGE_SIZE,(page-1)*PAGE_SIZE);
  return { person: { ...shape({...p,visitCount:count}), phone: validPhone(p.phone) ? p.phone : null,
    medicines:json(p.medicines,[]), allergies:p.allergies, allergies_status:p.allergies_status }, visits, count, page, pageSize:PAGE_SIZE };
}
