import { useState } from 'react';
import { LuCalendarPlus, LuBell, LuActivity } from 'react-icons/lu';
import { useApi, useAuth } from '../lib/hooks';
import { post, fmtDT } from '../lib/api';
import { Badge, Btn, Card, Empty, FormModal, Modal, Kpi, Loading, PageHead, Table, Tabs, statusTone, useAction } from '../ui';
import { usePatientOptions } from './shared';

const today = () => new Date().toISOString().slice(0, 10);
export function Appointments() {
  const { can, go } = useAuth(), [date, setDate] = useState(today()), [dep, setDep] = useState(''), [tab, setTab] = useState('day'), [stageFilter, setStageFilter] = useState(''), [m, setM] = useState<any>(null);
  const { data: d, error, loading, reload } = useApi<any>(`/api/appointments?date=${date}&department=${encodeURIComponent(dep)}`, { poll: 30000 });
  const q = useApi<any>(tab === 'queue' ? `/api/queue?department=${encodeURIComponent(dep)}&stage=${encodeURIComponent(stageFilter)}` : null, { poll: 15000 });
  const docs = useApi<any>('/api/appointments/doctors'), pts = usePatientOptions(), a = useAction(() => { reload(); q.reload(); });
  const w = can('appt:write');

  return <><PageHead title="Appointments & Patient Queue" sub="Live patient movement tracking · conflict-free booking · waiting list · reminders">{w && <><Btn onClick={() => setM({ t: 'wait' })}>Add to waiting list</Btn><Btn variant="primary" onClick={() => setM({ t: 'book' })}><LuCalendarPlus /> Book</Btn></>}</PageHead>
    <div className="row wrap" style={{ marginBottom: 12 }}><input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={{ width: 'auto' }} aria-label="Date" /><select value={dep} onChange={(e) => setDep(e.target.value)} style={{ width: 'auto' }} aria-label="Department"><option value="">All departments</option>{(d?.departments ?? []).map((x: string) => <option key={x}>{x}</option>)}</select></div>
    <Loading loading={loading && !d} error={error}>{d && <>
      <div className="grid g4" style={{ marginBottom: 14 }}><Kpi label="Booked" value={d.appointments.length} /><Kpi label="Checked in" value={d.appointments.filter((x: any) => x.status === 'checked_in').length} /><Kpi label="Completed" value={d.appointments.filter((x: any) => x.status === 'completed').length} /><Kpi label="Waiting list" value={d.waiting_list.length} /></div>
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'day', label: 'Schedule' }, { id: 'queue', label: 'Patient Queue & Movement' }, { id: 'wait', label: `Waiting list (${d.waiting_list.length})` }, { id: 'rem', label: 'Reminders' }]} />
      {tab === 'day' && <Card tilt={false}><Table rows={d.appointments} empty="No appointments on this day" cols={[{ key: 't', head: 'Time', render: (r: any) => <span className="mono">{r.starts_at.slice(11, 16)}</span> }, { key: 'patient', head: 'Patient', render: (r: any) => <a style={{ cursor: 'pointer' }} onClick={() => can('patients:read') && go('patient/' + r.patient_id)}>{r.patient}</a> }, { key: 'doctor', head: 'Doctor' }, { key: 'department', head: 'Dept' }, { key: 'reason', head: 'Reason' }, { key: 'status', head: 'Status', render: (r: any) => <Badge tone={statusTone(r.status)}>{r.status.replace('_', ' ')}</Badge> },
        { key: 'a', head: '', render: (r: any) => w && <div className="row gap4">{r.status === 'scheduled' && <><Btn size="sm" onClick={() => a.run('ci' + r.id, () => post(`/api/appointments/${r.id}/checkin`), 'Checked in')}>Check in</Btn><Btn size="sm" onClick={() => setM({ t: 'resched', r })}>Reschedule</Btn><Btn size="sm" variant="danger" onClick={() => a.run('x' + r.id, () => post(`/api/appointments/${r.id}/cancel`), 'Cancelled')}>Cancel</Btn></>}{r.status === 'checked_in' && <Btn size="sm" variant="primary" onClick={() => a.run('c' + r.id, () => post(`/api/appointments/${r.id}/complete`), 'Completed')}>Complete</Btn>}</div> }]} /></Card>}
      {tab === 'queue' && <div className="col">
        <Loading loading={q.loading && !q.data} error={q.error}>{q.data && <>
          <div className="q-stages">
            {q.data.stages.map((s: any) => (
              <button key={s.id} type="button" className={`q-stage ${stageFilter === s.id ? 'on' : ''}`} onClick={() => setStageFilter(stageFilter === s.id ? '' : s.id)}>
                <div className="n">{s.count}</div>
                <div className="l">{s.label}</div>
              </button>
            ))}
          </div>
          <Card title={<><LuActivity /> Active Patient Movement</>} right={<span className="mute" style={{ fontSize: 12 }}>{stageFilter ? `Filtered: ${stageFilter} · ` : ''}{q.data.total} active entries</span>} tilt={false}>
            <Table rows={q.data.items} empty="No patients currently in this queue stage" cols={[
              { key: 'mrn', head: 'MRN', render: (r: any) => <span className="mono">{r.mrn}</span> },
              { key: 'patient', head: 'Patient', render: (r: any) => <a style={{ cursor: 'pointer' }} onClick={() => can('patients:read') && go('patient/' + r.patient_id)}>{r.patient}</a> },
              { key: 'stage', head: 'Stage', render: (r: any) => <Badge tone="info">{r.stage}</Badge> },
              { key: 'department', head: 'Unit' },
              { key: 'detail', head: 'Activity' },
              { key: 'status', head: 'Status', render: (r: any) => <Badge tone={statusTone(r.status)}>{r.status.replace('_', ' ')}</Badge> },
              { key: 'wait_min', head: 'Wait', align: 'right', render: (r: any) => <span className="mono">{r.wait_min} min</span> },
              { key: 'act', head: '', render: (r: any) => <Btn size="sm" onClick={() => go(r.route)}>Open</Btn> },
            ]} />
          </Card>
        </>}</Loading>
      </div>}
      {tab === 'wait' && <Card tilt={false}>{d.waiting_list.length === 0 ? <Empty text="Waiting list is empty" /> : <Table rows={d.waiting_list} cols={[{ key: 'patient', head: 'Patient' }, { key: 'department', head: 'Dept' }, { key: 'priority', head: 'Priority', render: (r: any) => <Badge tone={r.priority === 'urgent' ? 'warn' : 'mute'}>{r.priority}</Badge> }, { key: 'note', head: 'Note' }, { key: 'a', head: '', render: (r: any) => w && <Btn size="sm" variant="primary" onClick={() => setM({ t: 'promote', r })}>Book slot</Btn> }]} />}</Card>}
      {tab === 'rem' && <Card title="Reminder queue" icon={<LuBell />} right={w && <Btn size="sm" onClick={() => a.run('rem', () => post('/api/appointments/reminders/run'), (r) => `${r.sent ?? 0} reminder(s) processed (simulated channel)`)}>Run queue now</Btn>} tilt={false}><div className="mute" style={{ fontSize: 12, marginBottom: 8 }}>SMS/email delivery is simulated in this build — no messages leave the system.</div><Table rows={d.reminders} empty="No reminders" cols={[{ key: 'patient', head: 'Patient' }, { key: 'starts_at', head: 'Appointment', render: (r: any) => fmtDT(r.starts_at) }, { key: 'channel', head: 'Channel' }, { key: 'status', head: 'Status', render: (r: any) => <Badge tone={statusTone(r.status)}>{r.status}</Badge> }]} /></Card>}</>}</Loading>
    {m && (m.t === 'book' || m.t === 'resched' || m.t === 'promote') && <Slot m={m} docs={docs.data?.doctors ?? []} pts={pts} onClose={() => setM(null)} onDone={reload} />}
    {m?.t === 'wait' && <FormModal title="Add to waiting list" fields={[{ name: 'patient_id', label: 'Patient', type: 'select', options: pts, required: true }, { name: 'department', label: 'Department', type: 'select', options: d?.departments ?? [] }, { name: 'priority', label: 'Priority', type: 'select', options: ['routine', 'urgent'] }, { name: 'note', label: 'Note' }]} onSubmit={async (v) => { await post('/api/appointments/waiting', { ...v, patient_id: Number(v.patient_id) }); reload(); }} onClose={() => setM(null)} />}</>;
}
function Slot({ m, docs, pts, onClose, onDone }: any) {
  const [staff, setStaff] = useState<number>(m.r?.staff_id ?? 0), [date, setDate] = useState(today()), av = useApi<any>(staff ? `/api/appointments/availability?staff_id=${staff}&date=${date}` : null), [slot, setSlot] = useState(''), [pid, setPid] = useState(m.r?.patient_id ?? 0), [reason, setReason] = useState('Consultation'), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const go = async () => { setBusy(true); setErr(''); const iso = `${date}T${slot}:00.000Z`; try { if (m.t === 'book') await post('/api/appointments', { patient_id: Number(pid), staff_id: staff, starts_at: iso, reason }); else if (m.t === 'resched') await post(`/api/appointments/${m.r.id}/reschedule`, { staff_id: staff, starts_at: iso }); else await post(`/api/appointments/waiting/${m.r.id}/promote`, { staff_id: staff, starts_at: iso }); onDone(); onClose(); } catch (e: any) { setErr(e.message || 'Failed'); } finally { setBusy(false); } };
  return <Modal title={m.t === 'book' ? 'Book appointment' : m.t === 'resched' ? 'Reschedule' : 'Book from waiting list'} onClose={onClose}><div className="stack">
    {m.t === 'book' && <><label className="lbl">Patient</label><select value={pid} onChange={(e) => setPid(Number(e.target.value))} aria-label="Patient"><option value={0}>Select…</option>{pts.map((p: any) => <option key={p.value} value={p.value}>{p.label}</option>)}</select><label className="lbl">Reason</label><input value={reason} onChange={(e) => setReason(e.target.value)} /></>}
    <label className="lbl">Doctor</label><select value={staff} onChange={(e) => { setStaff(Number(e.target.value)); setSlot(''); }} aria-label="Doctor"><option value={0}>Select…</option>{docs.map((x: any) => <option key={x.id} value={x.id}>{x.name} · {x.department}</option>)}</select>
    <label className="lbl">Date</label><input type="date" min={today()} value={date} onChange={(e) => { setDate(e.target.value); setSlot(''); }} />
    <label className="lbl">Free slots</label><div className="row wrap gap4">{(av.data?.slots ?? []).map((s: string) => <button key={s} type="button" className={`chip ${slot === s ? 'on' : ''}`} onClick={() => setSlot(s)}>{s}</button>)}{staff > 0 && av.data && av.data.slots.length === 0 && <span className="mute">No free slots</span>}</div>
    {err && <div className="err">{err}</div>}<Btn variant="primary" type="button" disabled={!slot || !staff || (m.t === 'book' && !pid)} busy={busy} onClick={go}>Confirm</Btn></div></Modal>;
}
