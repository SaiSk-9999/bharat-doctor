// Server-sent events. Events carry only a type and ids (never health data);
// screens refetch through authorised APIs, so roles stay enforced server-side.
const clients = new Set();

export function subscribe(req, res, who) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'private, no-store, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(`retry: 3000\nevent: hello\ndata: {"at":${Date.now()}}\n\n`);
  const client = { res, ...who };
  clients.add(client);
  const remove = () => {
    clearInterval(ping);
    clients.delete(client);
  };
  client.close = () => { remove(); res.end(); };
  const ping = setInterval(() => {
    if (client.authorized && !client.authorized()) return client.close();
    res.write(`: ping ${Date.now()}\n\n`);
  }, 25000);
  req.once('close', remove);
}

// Staff and kiosk events require a clinic. Patient events target authorized patient IDs.
export function emit(type, data = {}, scope = {}) {
  const payload = `event: change\ndata: ${JSON.stringify({ type, ...data, at: Date.now() })}\n\n`;
  for (const c of clients) {
    const sameClinic = scope.clinicId != null && c.clinicId === scope.clinicId;
    const targeted = (c.kind === 'staff' && scope.staff && sameClinic)
      || (c.kind === 'patient' && scope.patientIds?.some((id) => c.patientIds.includes(id)))
      || (c.kind === 'kiosk' && scope.kiosk && sameClinic);
    if (!targeted) continue;
    if (c.authorized && !c.authorized()) c.close();
    else c.res.write(payload);
  }
}

// Convenience: tell staff AND the affected patients.
export const emitBoth = (type, data, patientIds, clinicId) => emit(type, data, { patientIds, staff: true, clinicId });
