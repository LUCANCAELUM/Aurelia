import { useState } from 'react';
import { LuFlaskConical, LuScanBarcode, LuPlus } from 'react-icons/lu';
import { useApi, useAuth } from '../lib/hooks';
import { post, ago } from '../lib/api';
import { Badge, Btn, Card, FormModal, Kpi, Loading, PageHead, Table, statusTone, useAction } from '../ui';
import { Bars } from '../charts';
import { OrderLabModal } from './shared';

const FLOW = ['ordered', 'collected', 'received', 'analysed', 'resulted', 'verified'];
export function Lab() {
  const { can, go } = useAuth(), [st, setSt] = useState(''), [q, setQ] = useState('');
  const { data: d, error, loading, reload } = useApi<any>(`/api/lab/orders?status=${st}&q=${encodeURIComponent(q)}`, { poll: 20000 }), an = useApi<any>('/api/lab/analytics'), a = useAction(() => { reload(); an.reload(); });
  const [m, setM] = useState<any>(null);
  return <><PageHead title="Laboratory" sub="Barcode-gated specimen tracking · automatic flagging · critical-result escalation">{can('lab:order') && <Btn variant="primary" onClick={() => setM({ t: 'order' })}><LuPlus /> Order test</Btn>}</PageHead>
    <Loading loading={loading && !d} error={error}>{d && <>
      <div className="grid g4" style={{ marginBottom: 14 }}><Kpi label="Awaiting collection" value={d.counts.ordered} icon={<LuFlaskConical />} /><Kpi label="In analysis" value={d.counts.received + d.counts.analysed} color="#8b5cf6" /><Kpi label="Awaiting verification" value={d.counts.resulted} color="#fbbf24" /><Kpi label="Critical unacknowledged" value={an.data?.critical_unacked ?? 0} color="#fb7185" /></div>
      <div className="grid g32"><Card title="Worklist" tilt={false}><div className="row wrap" style={{ marginBottom: 10 }}><input style={{ maxWidth: 220 }} placeholder="Barcode / patient / test" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search lab" />{['', ...FLOW].map((s) => <button key={s} className={`chip ${st === s ? 'on' : ''}`} onClick={() => setSt(s)}>{s || 'all'}</button>)}</div>
        <Table rows={d.orders} empty="No orders" cols={[{ key: 'barcode', head: 'Barcode', render: (r: any) => <span className="mono">{r.barcode}</span> }, { key: 'patient', head: 'Patient', render: (r: any) => <a onClick={() => can('patients:read') && go('patient/' + r.patient_id)} style={{ cursor: 'pointer' }}>{r.patient}</a> }, { key: 'test_name', head: 'Test', render: (r: any) => <>{r.test_name} {r.priority !== 'routine' && <Badge tone={r.priority === 'stat' ? 'crit' : 'warn'}>{r.priority}</Badge>}</> }, { key: 'status', head: 'Status', render: (r: any) => <><Badge tone={statusTone(r.status)}>{r.status}</Badge>{r.overdue && <Badge tone="warn">TAT</Badge>}</> }, { key: 'value', head: 'Result', render: (r: any) => (r.value == null ? <span className="mute">{ago(r.ordered_at)}</span> : <span className={r.critical ? 'crit' : ''}><b>{r.value}</b> {r.unit} {r.flag !== 'N' && <Badge tone={r.critical ? 'crit' : 'warn'} pulse={r.critical_unacked}>{r.flag}</Badge>}</span>) },
          { key: 'act', head: '', render: (r: any) => <div className="row gap4">
            {can('lab:process') && ['ordered', 'collected', 'received'].includes(r.status) && r.status !== 'analysed' && <Btn size="sm" onClick={() => setM({ t: 'scan', r })}><LuScanBarcode /> {r.status === 'ordered' ? 'Collect' : r.status === 'collected' ? 'Receive' : 'Analyse'}</Btn>}
            {can('lab:process') && ['received', 'analysed'].includes(r.status) && <Btn size="sm" variant="primary" onClick={() => setM({ t: 'result', r })}>Enter result</Btn>}
            {can('lab:verify') && r.status === 'resulted' && <Btn size="sm" variant="primary" busy={a.busy === 'v' + r.id} onClick={() => a.run('v' + r.id, () => post(`/api/lab/orders/${r.id}/verify`), 'Verified')}>Verify</Btn>}
            {r.critical_unacked && can(['lab:order', 'lab:verify']) && <Btn size="sm" variant="danger" onClick={() => setM({ t: 'ack', r })}>Acknowledge critical</Btn>}</div> }]} /></Card>
        <div className="col"><Card title="Turnaround vs target">{(an.data?.by_priority ?? []).map((p: any) => <div key={p.priority} className="row between" style={{ padding: '4px 0' }}><span style={{ textTransform: 'capitalize' }}>{p.priority}</span><span>{p.avg_tat} min <span className="mute">/ {p.target}</span> <Badge tone={p.met ? 'ok' : 'crit'}>{p.met ? 'met' : 'missed'}</Badge></span></div>)}</Card>
          <Card title="Abnormal rate by test"><Bars horizontal height={200} data={(an.data?.by_test ?? []).slice(0, 7).map((t: any) => ({ label: t.test_name, value: t.abnormal_pct, color: '#8b5cf6' }))} fmt={(n) => n + '%'} /></Card></div></div></>}</Loading>
    {m?.t === 'order' && <OrderLabModal onClose={() => setM(null)} onDone={() => { reload(); an.reload(); }} />}
    {m?.t === 'scan' && <FormModal title={`Scan specimen · ${m.r.test_name}`} intro="Scan or type the specimen barcode; a mismatch is rejected and audited." fields={[{ name: 'barcode', label: 'Barcode', required: true, placeholder: m.r.barcode }]} onSubmit={async (v) => { await post(`/api/lab/orders/${m.r.id}/advance`, { barcode: v.barcode }); reload(); }} onClose={() => setM(null)} submit="Confirm" />}
    {m?.t === 'result' && <FormModal title={`Result · ${m.r.test_name}`} fields={[{ name: 'value', label: `Value (${m.r.unit})`, type: 'number', required: true }, { name: 'comment', label: 'Comment' }]} onSubmit={async (v) => { const r = await post(`/api/lab/orders/${m.r.id}/result`, { value: Number(v.value), comment: v.comment || undefined }); if (r.critical) (await import('../lib/hooks')).toast('CRITICAL RESULT — task raised for the clinical team', 'crit'); reload(); an.reload(); }} onClose={() => setM(null)} />}
    {m?.t === 'ack' && <FormModal title="Acknowledge critical result" fields={[{ name: 'note', label: 'Action taken', type: 'textarea', required: true, placeholder: 'e.g. Called ward; repeat sample requested' }]} onSubmit={async (v) => { await post(`/api/lab/orders/${m.r.id}/ack-critical`, v); reload(); an.reload(); }} onClose={() => setM(null)} />}</>;
}
