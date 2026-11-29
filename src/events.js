// Server-sent events. Events carry only a type and ids (never health data);
// screens refetch through authorised APIs, so roles stay enforced server-side.
const clients = new Set();

export function subscribe(req, res, who) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(`retry: 3000\nevent: hello\ndata: {"at":${Date.now()}}\n\n`);
  const client = { res, ...who };
  clients.add(client);
  const ping = setInterval(() => res.write(`: ping ${Date.now()}\n\n`), 25000);
  req.on('close', () => {
    clearInterval(ping);
    clients.delete(client);
  });
}

// Staff and kiosk events require a clinic. Patient events target authorized patient IDs.
export function emit(type, data = {}, scope = {}) {
  const payload = `event: change\ndata: ${JSON.stringify({ type, ...data, at: Date.now() })}\n\n`;
  for (const c of clients) {
    const sameClinic = scope.clinicId != null && c.clinicId === scope.clinicId;
    if (c.kind === 'staff' && scope.staff && sameClinic) c.res.write(payload);
    else if (c.kind === 'patient' && scope.patientIds?.some((id) => c.patientIds.includes(id))) c.res.write(payload);
    else if (c.kind === 'kiosk' && scope.kiosk && sameClinic) c.res.write(payload);
  }
}

// Convenience: tell staff AND the affected patients.
export const emitBoth = (type, data, patientIds, clinicId) => emit(type, data, { patientIds, staff: true, clinicId });
