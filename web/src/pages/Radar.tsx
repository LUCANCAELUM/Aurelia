import { LuRadar, LuLightbulb } from 'react-icons/lu';
import { useApi, useAuth } from '../lib/hooks';
import { post } from '../lib/api';
import { Badge, Btn, Card, Empty, Loading, PageHead, useAction } from '../ui';

export function Radar() {
  const { data: d, error, loading, reload } = useApi<any>('/api/radar', { poll: 20000 }), { go, can } = useAuth(), a = useAction(reload);
  const tone = (s: string) => (s === 'high' ? 'crit' : s === 'medium' ? 'warn' : 'info') as any;
  return <><PageHead title={<span className="row"><LuRadar /> Predictive Hospital Radar</span>} sub="Bottlenecks detected before they bite · Hospital Resource Brain proposes actions you can apply"><Btn size="sm" onClick={reload}>Recompute</Btn></PageHead>
    <Loading loading={loading && !d} error={error}>{d && <div className="grid g32">
      <div className="col"><Card title="Predicted bottlenecks" right={<Badge tone="violet">{d.risks.length} signals</Badge>}>{d.risks.length ? <div className="stack">{d.risks.map((r: any) => <div key={r.id} className="card" style={{ background: 'var(--surface2)', borderColor: r.severity === 'high' ? 'rgba(251,113,133,.5)' : undefined }}><div className="row between"><b>{r.title}</b><div className="row gap4">{r.eta_hours != null && <Badge tone="warn">≈ {r.eta_hours} h</Badge>}<Badge tone={tone(r.severity)} pulse={r.severity === 'high'}>{r.severity}</Badge></div></div><div style={{ marginTop: 4 }}>{r.why}</div><div className="mute" style={{ fontSize: 12, marginTop: 2 }}>Evidence: {r.evidence}</div><div className="row between" style={{ marginTop: 8 }}><span style={{ fontSize: 12.5 }}>➜ {r.action}</span><Btn size="sm" onClick={() => go(r.route)}>Open</Btn></div></div>)}</div> : <Empty text="No bottlenecks predicted — operations look balanced" />}</Card></div>
      <div className="col">
        <Card title={<><LuLightbulb /> Resource Brain · actions</>}>{d.suggestions.length ? <div className="stack">{d.suggestions.map((s: any, i: number) => <div key={i}><div style={{ fontWeight: 600, fontSize: 13 }}>{s.title}</div><div className="mute" style={{ fontSize: 12 }}>{s.reason}</div><Btn size="sm" variant="primary" style={{ marginTop: 6 }} disabled={!can('beds:write')} busy={a.busy === 's' + i} title={can('beds:write') ? '' : 'Requires bed-management permission'} onClick={() => a.run('s' + i, () => post('/api/radar/apply', s), 'Bed assigned and ED visit closed')}>Apply</Btn></div>)}</div> : <Empty text="No actionable suggestions right now" />}</Card>
        <Card title="Under-utilised resources">{d.resources.length ? <div className="stack">{d.resources.map((r: any, i: number) => <div key={i}><div className="row"><Badge tone="ok">{r.kind}</Badge><b style={{ fontSize: 13 }}>{r.title}</b></div><div className="mute" style={{ fontSize: 12 }}>{r.detail}</div></div>)}</div> : <Empty text="Everything is well used" />}</Card>
        <div className="mute" style={{ fontSize: 11 }}>{d.basis} · computed {new Date(d.generated_at).toLocaleTimeString()}</div></div></div>}</Loading></>;
}
