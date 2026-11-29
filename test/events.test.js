import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { emit, emitBoth, subscribe } from '../src/events.js';

test('live events stay within the issuing clinic and targeted patient sessions', (t) => {
  const connect = (who) => {
    const req = new EventEmitter();
    const messages = [];
    subscribe(req, { writeHead() {}, write: (message) => messages.push(message) }, who);
    t.after(() => req.emit('close'));
    return messages;
  };
  const staffA = connect({ kind: 'staff', clinicId: 1 });
  const staffB = connect({ kind: 'staff', clinicId: 2 });
  const kioskA = connect({ kind: 'kiosk', clinicId: 1 });
  const kioskB = connect({ kind: 'kiosk', clinicId: 2 });
  const patientA = connect({ kind: 'patient', patientIds: [1] });
  const patientB = connect({ kind: 'patient', patientIds: [2] });

  emitBoth('appointments', { doctorId: 8 }, [2], 2);
  emit('handoff', {}, { kiosk: true, clinicId: 2 });
  emit('alert', {}, { staff: true });

  assert.equal(staffA.length, 1);
  assert.equal(kioskA.length, 1);
  assert.equal(patientA.length, 1);
  assert.equal(staffB.length, 2);
  assert.match(staffB[1], /"doctorId":8/);
  assert.equal(kioskB.length, 2);
  assert.match(kioskB[1], /"type":"handoff"/);
  assert.equal(patientB.length, 2);
  assert.match(patientB[1], /"type":"appointments"/);
});

test('revoked live sessions close before a subsequent event is delivered', () => {
  const req = new EventEmitter();
  const messages = [];
  let authorized = true;
  let ended = false;
  subscribe(req, {
    writeHead() {},
    write: (message) => messages.push(message),
    end: () => { ended = true; },
  }, { kind: 'staff', clinicId: 1, authorized: () => authorized });
  try {
    emit('appointments', {}, { staff: true, clinicId: 1 });
    assert.equal(messages.length, 2);
    authorized = false;
    emit('appointments', {}, { staff: true, clinicId: 1 });
    assert.equal(messages.length, 2);
    assert.equal(ended, true);
  } finally {
    req.emit('close');
  }
});
