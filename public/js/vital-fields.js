// One field vocabulary for manual entry, voice previews, and consultation.
export const VITAL_FIELDS = [
  ['bp_sys', 'BP top', 'mmHg'], ['bp_dia', 'BP bottom', 'mmHg'],
  ['sugar', 'Blood sugar', 'mg/dL'], ['weight', 'Weight', 'kg'],
  ['pulse', 'Pulse', 'bpm'], ['temperature_c', 'Temperature', '°C'],
  ['spo2', 'Oxygen saturation', '%'], ['respiratory_rate', 'Respiratory rate', 'breaths/min'],
  ['height_cm', 'Height', 'cm'],
];

export function recordedVitals(v) {
  const readings=VITAL_FIELDS.filter(([key])=>!key.startsWith('bp_') && v?.[key]!=null)
    .map(([key,label,unit])=>[label,`${v[key]} ${unit}`]);
  if (v?.bp_sys!=null && v?.bp_dia!=null) readings.unshift(['BP',`${v.bp_sys}/${v.bp_dia} mmHg`]);
  return readings;
}
