import { useEffect, useState } from 'react';
import { get, post, errMsg } from '../lib/api';
import { useApi, useAuth, toast } from '../lib/hooks';
import { Badge, Btn, FormModal, Modal, type FieldDef } from '../ui';

export function usePatientOptions() { const { can } = useAuth(); const { data } = useApi<{ patients: any[] }>(can('patients:read') ? '/api/patients' : null); return (data?.patients ?? []).map((p) => ({ value: p.id, label: `${p.last_name}, ${p.first_name} · ${p.mrn}` })); }

export function PrescribeModal({ patientId, onClose, onDone }: { patientId?: number; onClose: () => void; onDone?: () => void }) {
  const pts = usePatientOptions(), inv = useApi<any>('/api/pharmacy/inventory'), [pid, setPid] = useState<number | ''>(patientId ?? ''), [drug, setDrug] = useState<number | ''>(''), [f, setF] = useState({ dose: '', route: 'oral', frequency: 'once daily', duration_days: 5 });
  const [warnings, setWarnings] = useState<any[]>([]), [override, setOverride] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  useEffect(() => { setWarnings([]); if (pid && drug) post('/api/pharmacy/check', { patient_id: Number(pid), drug_id: Number(drug) }).then((r) => setWarnings(r.warnings)).catch(() => {}); }, [pid, drug]);
  const needs = warnings.some((w) => ['severe', 'major', 'contraindicated'].includes(w.severity));
  const submit = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); setErr(''); try { await post('/api/pharmacy/prescriptions', { patient_id: Number(pid), drug_id: Number(drug), ...f, duration_days: Number(f.duration_days), override_reason: override || undefined }); toast('Prescription sent to pharmacy for verification'); onDone?.(); onClose(); } catch (x) { setErr(errMsg(x).startsWith('[') ? 'Safety warnings require a documented override reason (10+ characters).' : errMsg(x)); } finally { setBusy(false); } };
  return <Modal title="New prescription (clinician decision support)" onClose={onClose} wide><form className="col" onSubmit={submit}>
    <div className="grid g2"><label className="f">Patient<select value={pid} onChange={(e) => setPid(Number(e.target.value))} required disabled={!!patientId}><option value="">Select…</option>{pts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
      <label className="f">Drug<select value={drug} onChange={(e) => setDrug(Number(e.target.value))} required><option value="">Select…</option>{(inv.data?.drugs ?? []).map((d: any) => <option key={d.id} value={d.id}>{d.name}{d.controlled ? ' ◆controlled' : ''}</option>)}</select></label>
      <label className="f">Dose<input required value={f.dose} onChange={(e) => setF({ ...f, dose: e.target.value })} placeholder="e.g. 500 mg" /></label>
      <label className="f">Route<select value={f.route} onChange={(e) => setF({ ...f, route: e.target.value })}>{['oral', 'IV', 'IM', 'SC', 'inhaled', 'topical'].map((x) => <option key={x}>{x}</option>)}</select></label>
      <label className="f">Frequency<select value={f.frequency} onChange={(e) => setF({ ...f, frequency: e.target.value })}>{['once daily', 'twice daily', 'three times daily', 'as required'].map((x) => <option key={x}>{x}</option>)}</select></label>
      <label className="f">Duration (days)<input type="number" min={1} max={90} value={f.duration_days} onChange={(e) => setF({ ...f, duration_days: Number(e.target.value) })} /></label></div>
    {pid && drug && (warnings.length ? <div className="warnbox"><b>Safety checks ({warnings.length})</b>{warnings.map((w, i) => <div key={i} style={{ marginTop: 6 }}><Badge tone={w.severity === 'moderate' ? 'warn' : 'crit'}>{w.type} · {w.severity}</Badge> {w.note}</div>)}<div className="mute" style={{ fontSize: 11, marginTop: 6 }}>Demonstration knowledge base — verify against a licensed drug database.</div></div> : <Badge tone="ok">No allergy or interaction conflicts found</Badge>)}
    {needs && <label className="f">Override reason (required, audited)<textarea value={override} onChange={(e) => setOverride(e.target.value)} minLength={10} required placeholder="Document why the benefit outweighs the risk and the monitoring plan" /></label>}
    {err && <div className="err" role="alert">{err}</div>}<div className="row" style={{ justifyContent: 'flex-end' }}><Btn type="button" onClick={onClose}>Cancel</Btn><Btn type="submit" variant="primary" busy={busy}>{needs ? 'Prescribe with override' : 'Prescribe'}</Btn></div></form></Modal>;
}

export function OrderLabModal({ patientId, onClose, onDone }: { patientId?: number; onClose: () => void; onDone?: () => void }) {
  const pts = usePatientOptions(), cat = useApi<any>('/api/lab/catalog');
  const fields: FieldDef[] = [...(patientId ? [] : [{ name: 'patient_id', label: 'Patient', type: 'select' as const, options: pts, required: true }]), { name: 'test_code', label: 'Test', type: 'select', options: (cat.data?.tests ?? []).map((t: any) => ({ value: t.code, label: `${t.name} (${t.unit})` })) }, { name: 'priority', label: 'Priority', type: 'select', options: ['routine', 'urgent', 'stat'] }];
  if (!cat.data || (!patientId && !pts.length)) return null;
  return <FormModal title="Order laboratory test" fields={fields} onSubmit={async (v) => { const r = await post('/api/lab/orders', { patient_id: patientId, ...v }); toast(`Ordered · barcode ${r.barcode}`); onDone?.(); }} onClose={onClose} submit="Place order" />;
}
export function OrderImagingModal({ patientId, onClose, onDone }: { patientId?: number; onClose: () => void; onDone?: () => void }) {
  const pts = usePatientOptions(); if (!patientId && !pts.length) return null;
  return <FormModal title="Request imaging study" fields={[...(patientId ? [] : [{ name: 'patient_id', label: 'Patient', type: 'select' as const, options: pts, required: true }]), { name: 'modality', label: 'Modality', type: 'select', options: ['XR', 'CT', 'MRI', 'US'] }, { name: 'body_part', label: 'Body part', required: true, placeholder: 'e.g. Chest' }, { name: 'priority', label: 'Priority', type: 'select', options: ['routine', 'urgent'] }, { name: 'indication', label: 'Clinical indication', type: 'textarea', required: true }]} onSubmit={async (v) => { const r = await post('/api/radiology/orders', { patient_id: patientId, ...v }); toast(`Requested · accession ${r.accession}`); onDone?.(); }} onClose={onClose} submit="Send request" />;
}
export const initials = (n: string) => (n || '').split(/\s+/).filter(Boolean).map((x) => x[0]).slice(0, 2).join('').toUpperCase();
export { get };
