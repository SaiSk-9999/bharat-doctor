// Patient phone verification (OTP) behind a provider interface.
// OTP_MODE=demo: the code is the last 4 digits of the patient's own mobile number (founder decision, 29 Nov 2026).
// Allowed only while the clinic is NOT marked real_data: anyone who knows a phone number knows its last 4 digits,
// so this is not real verification.
// OTP_MODE=sms / whatsapp: real providers plug in here later (SMS needs TRAI DLT registration); the screens don't change.
import crypto from 'node:crypto';
import { db, one, run, audit } from './db.js';
import { otpMode } from './config.js';
import { AppError } from './schedule.js';

db.exec(`CREATE TABLE IF NOT EXISTS otp_challenges (
  id TEXT PRIMARY KEY, phone TEXT NOT NULL, purpose TEXT NOT NULL, code_hash TEXT, ip TEXT,
  attempts INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
  verified_at INTEGER, proof TEXT, proof_expires_at INTEGER, used_at INTEGER,
  clinic_id INTEGER NOT NULL DEFAULT 1 REFERENCES clinic(id)
);
CREATE INDEX IF NOT EXISTS otp_phone ON otp_challenges(phone, created_at);`);

// Proofs from before tenant binding must never be redeemed.
if (!db.prepare('PRAGMA table_info(otp_challenges)').all().some((c) => c.name === 'clinic_id')) {
  db.exec('ALTER TABLE otp_challenges ADD COLUMN clinic_id INTEGER NOT NULL DEFAULT 1 REFERENCES clinic(id); DELETE FROM otp_challenges;');
}

export const demoCode = (phone) => String(phone).slice(-4);
const CODE_MS = 10 * 60 * 1000;      // a code is valid for 10 minutes
const PROOF_MS = 15 * 60 * 1000;     // after verifying, 15 minutes to finish sign-up or PIN reset
const MAX_VERIFY = 5;                // wrong codes per challenge
const SEND_PER_PHONE_HOUR = 5;
const SEND_PER_IP_HOUR = 20;
export const PURPOSES = ['signin', 'reset'];
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const mask = (phone) => phone.replace(/\d(?=\d{4})/g, '•');

// Each provider: send(phone, code) delivers the code; code() makes one. Demo sends nothing.
const providers = {
  demo: { code: (phone) => demoCode(phone), send: () => ({ hint: 'Demo clinic: the code is the last 4 digits of your mobile number.' }) },
  sms: { code: () => String(crypto.randomInt(0, 10000)).padStart(4, '0'), send: () => { throw new AppError('otp_unavailable', 'Text-message codes are not set up yet. Please ask the front desk.', 503); } },
  whatsapp: { code: () => String(crypto.randomInt(0, 10000)).padStart(4, '0'), send: () => { throw new AppError('otp_unavailable', 'WhatsApp codes are not set up yet. Please ask the front desk.', 503); } },
};

export const clinicHasRealData = (clinicId = 1) => !!one('SELECT real_data FROM clinic WHERE id = ?', clinicId)?.real_data;

// What the app and the owner see about the current OTP setup.
export function otpStatus(clinicId = 1) {
  const mode = otpMode();
  const real = clinicHasRealData(clinicId);
  return { mode, demo: mode === 'demo', realData: real, usable: !!providers[mode] && !(mode === 'demo' && real) };
}

function provider(clinicId = 1) {
  if (!one('SELECT 1 FROM clinic WHERE id = ?', clinicId)) throw new AppError('not_found', 'Clinic not found.', 404);
  const mode = otpMode();
  const p = providers[mode];
  if (!p) throw new AppError('otp_unavailable', 'Phone verification is not set up on this server.', 503);
  if (mode === 'demo' && clinicHasRealData(clinicId)) {
    throw new AppError('otp_unavailable', 'Sign-up by phone is not available yet. Please ask the front desk.', 503);
  }
  return { mode, ...p };
}

export function startOtp(phone, purpose, ip = '', clinicId = 1) {
  if (!/^[6-9]\d{9}$/.test(phone)) throw new AppError('bad_phone', 'Enter your 10-digit mobile number.');
  if (!PURPOSES.includes(purpose)) throw new AppError('bad_purpose', 'Unknown request.');
  const p = provider(clinicId);
  const hourAgo = Date.now() - 3600_000;
  if (one('SELECT COUNT(*) AS n FROM otp_challenges WHERE phone = ? AND clinic_id = ? AND created_at > ?', phone, clinicId, hourAgo).n >= SEND_PER_PHONE_HOUR
    || (ip && one('SELECT COUNT(*) AS n FROM otp_challenges WHERE ip = ? AND created_at > ?', ip, hourAgo).n >= SEND_PER_IP_HOUR)) {
    throw new AppError('otp_limit', 'Too many codes requested. Please try again in an hour, or ask the front desk.', 429, { retryInSec: 3600 });
  }
  const code = p.code(phone);
  const sent = p.send(phone, code) || {};
  const id = crypto.randomBytes(16).toString('base64url');
  const now = Date.now();
  run('INSERT INTO otp_challenges (id, phone, purpose, code_hash, ip, created_at, expires_at, clinic_id) VALUES (?,?,?,?,?,?,?,?)', id, phone, purpose, sha(`${id}:${code}`), ip || null, now, now + CODE_MS, clinicId);
  return { challengeId: id, mode: p.mode, demoHint: p.mode === 'demo' ? sent.hint : null, expiresInSec: CODE_MS / 1000, phoneMasked: mask(phone) };
}

// Checks the code. Success returns a one-time proof used to finish sign-up, sign-in or PIN reset.
export function verifyOtp(challengeId, code, clinicId = 1) {
  provider(clinicId); // refuses demo codes if the clinic was marked real_data after the code was sent
  const c = one('SELECT * FROM otp_challenges WHERE id = ? AND clinic_id = ?', String(challengeId || ''), clinicId);
  if (!c || c.used_at) throw new AppError('otp_invalid', 'This code request is no longer valid. Please ask for a new code.', 410);
  if (c.expires_at < Date.now()) throw new AppError('otp_expired', 'This code has expired. Please ask for a new one.', 410);
  if (c.attempts >= MAX_VERIFY) throw new AppError('otp_locked', 'Too many wrong codes. Please ask for a new code.', 423);
  if (c.verified_at) throw new AppError('otp_invalid', 'This code was already used. Please ask for a new one.', 410);
  if (!/^\d{4}$/.test(String(code || '')) || sha(`${c.id}:${code}`) !== c.code_hash) {
    run('UPDATE otp_challenges SET attempts = attempts + 1 WHERE id = ?', c.id);
    const left = MAX_VERIFY - c.attempts - 1;
    throw new AppError('otp_wrong', left > 0 ? `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Too many wrong codes. Please ask for a new code.', 401, { triesLeft: left });
  }
  const proof = crypto.randomBytes(18).toString('base64url');
  run('UPDATE otp_challenges SET verified_at = ?, proof = ?, proof_expires_at = ? WHERE id = ?', Date.now(), sha(proof), Date.now() + PROOF_MS, c.id);
  return { proof, phone: c.phone, purpose: c.purpose };
}

// Uses a proof exactly once. Returns the verified phone.
export function consumeProof(proof, purpose, clinicId = 1) {
  provider(clinicId);
  const c = one('SELECT * FROM otp_challenges WHERE proof = ? AND clinic_id = ?', sha(String(proof || '')), clinicId);
  if (!c || c.used_at || c.purpose !== purpose || c.proof_expires_at < Date.now()) {
    throw new AppError('otp_proof', 'Your phone check has expired. Please verify your number again.', 401);
  }
  run('UPDATE otp_challenges SET used_at = ? WHERE id = ?', Date.now(), c.id);
  return c.phone;
}

// Peek without using it (to know whether the phone is new before showing the profile form).
export function proofPhone(proof, purpose, clinicId = 1) {
  provider(clinicId);
  const c = one('SELECT phone, purpose, used_at, proof_expires_at FROM otp_challenges WHERE proof = ? AND clinic_id = ?', sha(String(proof || '')), clinicId);
  return c && !c.used_at && c.purpose === purpose && c.proof_expires_at > Date.now() ? c.phone : null;
}

export function logOtp(action, phone) {
  audit({ name: 'Patient app', role: 'patient' }, action, 'phone', null, null, { phone: mask(phone), mode: otpMode() });
}
