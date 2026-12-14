import { useEffect, useState } from 'react';
import { LuBedDouble, LuAmbulance, LuActivity, LuHeartPulse, LuUsers, LuTriangleAlert, LuWallet, LuScissors, LuClock, LuBuilding2, LuCircleAlert, LuArrowRight } from 'react-icons/lu';
import { useApi, useAuth } from '../lib/hooks';
import { money } from '../lib/api';
import { Badge, Btn, Card, Kpi, Loading, PageHead, Progress, Empty } from '../ui';
import { Donut, Funnel, LineChart } from '../charts';

const trend = (a: number[]) => { const h = Math.floor(a.length / 2), m = (x: number[]) => x.reduce((s, v) => s + v, 0) / (x.length || 1), p = m(a.slice(0, h)); return p ? Math.round(((m(a.slice(h)) - p) / p) * 100) : 0; };
function Clock() { const [t, setT] = useState(new Date()); useEffect(() => { const i = setInterval(() => setT(new Date()), 1000); return () => clearInterval(i); }, []); return <div className="clock">{t.toLocaleTimeString()}</div>; }

export function Command() {
  const [range, setRange] = useState(30), [dept, setDept] = useState('all'), { go, can, user } = useAuth();
  const { data: d, error, loading, reload } = useApi<any>(`/api/dashboard?range=${range}&dept=${encodeURIComponent(dept)}`, { poll: 30000 });
  const q = useApi<any>('/api/queue', { poll: 20000 });
  const recent14 = (d?.series ?? []).slice(-14);
  const lastAdm = recent14.length ? recent14[recent14.length - 1].admissions : null;

  return <><PageHead title="Executive Command Center" sub="Real-time hospital operations · live data refreshes every 30 s">
    <div className="row gap4">{[7, 30, 90].map((r) => <button key={r} className={`chip ${range === r ? 'on' : ''}`} onClick={() => setRange(r)}>{r} d</button>)}</div>
    <select style={{ width: 190 }} value={dept} onChange={(e) => setDept(e.target.value)} aria-label="Department filter"><option value="all">All departments</option>{(d?.departments ?? []).map((x: string) => <option key={x}>{x}</option>)}</select><Btn size="sm" onClick={() => { reload(); q.reload(); }}>Refresh</Btn></PageHead>
  <Loading loading={loading && !d} error={error}>{d && <div className="col" style={{ gap: 16 }}>
    <div className="hero-banner">
      <div>
        <div className="mute" style={{ fontSize: 11.5, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase' }}>
          {user.facilityName || 'AURELIA OPERATIONS'} · {user.branch || 'Main Campus'}
        </div>
        <h1 style={{ marginTop: 4 }}>{new Date().getHours() < 12 ? 'Good morning' : new Date().getHours() < 18 ? 'Good afternoon' : 'Good evening'}, {user.name.split(' ')[0]}</h1>
        <div className="submeta">
          {d.kpis.critical_alerts ? `${d.kpis.critical_alerts} critical alert(s) need attention` : 'No critical alerts'} · {d.kpis.ed_waiting} in ED waiting · {d.kpis.beds_available} beds ready · {d.bottlenecks.length} predicted bottleneck(s)
        </div>
      </div>
      <div style={{ textAlign: 'right' }}><Clock /><div className="mute" style={{ fontSize: 12 }}>{new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}</div></div>
    </div>

    {q.data?.stages && (
      <Card title="Live Patient Queue & Movement" right={can('appt:read') && <Btn size="sm" onClick={() => go('appointments')}>Open queue board <LuArrowRight /></Btn>} tilt={false}>
        <div className="q-stages">
          {q.data.stages.map((s: any) => (
            <button key={s.id} type="button" className="q-stage" onClick={() => can('appt:read') && go('appointments')}>
              <div className="n">{s.count}</div>
              <div className="l">{s.label}</div>
            </button>
          ))}
        </div>
      </Card>
    )}

    <div className="grid g4">
      <Kpi label="Patients admitted" icon={<LuUsers />} value={d.kpis.admitted} spark={d.series.map((x: any) => x.admissions)} delta={trend(d.series.map((x: any) => x.admissions))} sub={`${d.dept === 'all' ? 'hospital-wide' : d.dept}`} onClick={() => can('beds:read') && go('beds')} />
      <Kpi label="Emergency active" icon={<LuAmbulance />} value={d.kpis.ed_active} spark={d.series.map((x: any) => x.ed_visits)} delta={trend(d.series.map((x: any) => x.ed_visits))} sub={`${d.kpis.ed_waiting} waiting for a clinician`} onClick={() => can('ed:read') && go('emergency')} />
      <Kpi label="Bed occupancy" icon={<LuBedDouble />} value={d.kpis.occupancy_pct} spark={d.series.map((x: any) => x.occupancy)} delta={trend(d.series.map((x: any) => x.occupancy))} suffix="%" sub={`${d.kpis.beds_available} of ${d.kpis.beds_total} beds available`} />
      <Kpi label="ICU utilisation" icon={<LuHeartPulse />} value={d.kpis.icu_pct} suffix="%" sub={`${d.kpis.icu_occupied}/${d.kpis.icu_total} ICU & CCU beds`} />
      <Kpi label="Operating theatres free" icon={<LuScissors />} value={d.kpis.theatres_available} sub={`of ${d.kpis.theatres_total} theatres`} />
      <Kpi label="Staff on duty now" icon={<LuClock />} value={d.kpis.staff_on_duty} sub={`${d.kpis.staff_rostered_today} rostered today · ${d.kpis.staff_total} total`} />
      <Kpi label="Critical alerts" icon={<LuTriangleAlert />} value={d.kpis.critical_alerts} sub="unacknowledged / escalated" />
      {d.kpis.revenue_30d != null ? <Kpi label="Revenue (30 d)" icon={<LuWallet />} value={d.kpis.revenue_30d} spark={d.series.map((x: any) => x.revenue)} delta={trend(d.series.map((x: any) => x.revenue))} format={(n) => money(n)} sub={`Outstanding ${money(d.kpis.outstanding_balances)}`} onClick={() => can('fin:read') && go('finance')} /> : <Kpi label="Beds available" icon={<LuBedDouble />} value={d.kpis.beds_available} sub="ready for assignment" />}
    </div>

    <div className="grid g32">
      <Card title="Admissions, discharges & ED visits" right={<span className="mute" style={{ fontSize: 12 }}>{range} days</span>} tilt={false}><LineChart height={250} labels={d.series.map((s: any) => s.date)} series={[{ name: 'Admissions', data: d.series.map((s: any) => s.admissions), area: true }, { name: 'Discharges', data: d.series.map((s: any) => s.discharges) }, { name: 'ED visits ÷ 4', data: d.series.map((s: any) => Math.round(s.ed_visits / 4)), color: '#d97706' }]} /></Card>
      <Card title={<><LuCircleAlert /> Critical alerts</>} right={<Badge tone="crit">{d.alerts.filter((a: any) => a.severity === 'critical').length} critical</Badge>} tilt={false}><div className="stack" style={{ maxHeight: 290, overflow: 'auto' }}>{d.alerts.length ? d.alerts.map((a: any, i: number) => <div key={i} className="row" style={{ alignItems: 'flex-start', cursor: 'pointer' }} onClick={() => go(a.route)}><Badge tone={a.severity === 'critical' ? 'crit' : 'warn'}>{a.severity}</Badge><div><div style={{ fontWeight: 600, fontSize: 13 }}>{a.title}</div><div className="mute" style={{ fontSize: 12 }}>{a.detail}</div></div></div>) : <Empty text="No active alerts" />}</div></Card>
    </div>

    <div className="grid g3">
      <Card title="Capacity" tilt={false}><div className="row" style={{ justifyContent: 'space-around' }}><Donut label="Beds" value={d.kpis.occupancy_pct} total={100} sub="occupancy" /><Donut label="ICU" value={d.kpis.icu_pct} total={100} color="#be123c" sub="ICU" /></div></Card>
      <Card title="Patient flow · last 24 h" tilt={false}><Funnel steps={d.flow} /></Card>
      <Card title="Predictive Hospital Radar" right={can('radar:view') && <Btn size="sm" onClick={() => go('radar')}>Open</Btn>} tilt={false}><div className="stack">{d.bottlenecks.length ? d.bottlenecks.map((b: any) => <div key={b.id}><div className="row between"><b style={{ fontSize: 13 }}>{b.title}</b><Badge tone={b.severity === 'high' ? 'crit' : b.severity === 'medium' ? 'warn' : 'info'}>{b.severity}</Badge></div><div className="mute" style={{ fontSize: 12 }}>{b.why}</div></div>) : <Empty text="No bottlenecks predicted" />}</div></Card>
    </div>

    <div className="grid g32">
      <Card title="Predictive resource demand · next 7 days" right={<span className="mute" style={{ fontSize: 12 }}>7-day projection</span>} tilt={false}>
        <LineChart height={230} labels={[...recent14.map((s: any) => s.date), ...d.demand.admissions.map((f: any) => f.date)]} split={recent14.length ? recent14.length - 1 : undefined}
          series={[{ name: 'Admissions (actual)', data: [...recent14.map((s: any) => s.admissions), ...d.demand.admissions.map(() => null)] }, { name: 'Admissions (forecast)', dash: true, color: '#4f46e5', data: [...recent14.map((_: any, i: number) => (i === recent14.length - 1 ? lastAdm : null)), ...d.demand.admissions.map((f: any) => f.v)] }]}
          band={{ lo: [...Array(recent14.length).fill(null), ...d.demand.admissions.map((f: any) => f.lo)], hi: [...Array(recent14.length).fill(null), ...d.demand.admissions.map((f: any) => f.hi)] }} />
        <div className="mute" style={{ fontSize: 11.5 }}>{d.note} Projected bed occupancy next week: {d.demand.occupancy.map((o: any) => Math.round(o.v) + '%').join(' · ')}</div></Card>
      <Card title={<><LuBuilding2 /> Department performance</>} tilt={false}><div className="stack" style={{ maxHeight: 300, overflow: 'auto' }}>{d.departments_perf.map((p: any) => <div key={p.department}><div className="row between" style={{ fontSize: 13 }}><b>{p.department}</b><span className="mute tnum">{p.patients} pts · LOS {p.avg_los_days} d · load {p.workload_pct}%{p.revenue_30d != null ? ` · ${money(p.revenue_30d)}` : ''}</span></div><Progress pct={p.occupancy_pct} tone={p.occupancy_pct >= 90 ? 'crit' : p.occupancy_pct >= 80 ? 'warn' : undefined} /></div>)}</div></Card>
    </div>

    {d.series[0]?.revenue != null && <Card title="Revenue vs expenses" right={<span className="mute" style={{ fontSize: 12 }}>demonstration data</span>} tilt={false}><LineChart height={200} fmt={(n) => `$${Math.round(n / 1000)}k`} labels={d.series.map((s: any) => s.date)} series={[{ name: 'Revenue', data: d.series.map((s: any) => s.revenue), area: true, color: '#047857' }, { name: 'Expenses', data: d.series.map((s: any) => s.expenses), color: '#be123c' }]} /></Card>}
    <div className="mute" style={{ fontSize: 11.5 }}><LuActivity size={11} /> {d.note}</div>
  </div>}</Loading></>;
}
