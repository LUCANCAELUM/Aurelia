import { useEffect, useState } from 'react';
import { useApi } from '../lib/hooks';
import { money } from '../lib/api';
import { Badge, Card, Kpi, Loading, PageHead, Table, Tabs } from '../ui';
import { Bars, LineChart } from '../charts';

export function Analytics({ arg }: { arg?: string }) {
  const [range, setRange] = useState(60);
  const [tab, setTab] = useState(arg === 'facilities' ? 'facilities' : 'forecasts');
  useEffect(() => { if (arg === 'facilities') setTab('facilities'); else if (!arg) setTab((t) => (t === 'facilities' ? 'forecasts' : t)); }, [arg]);

  const { data: d, error, loading } = useApi<any>(tab === 'forecasts' ? `/api/analytics?range=${range}` : null);
  const fac = useApi<any>(tab === 'facilities' ? `/api/analytics/facilities?range=${range}` : null);

  const s = d?.series ?? [], lab = (xs: any[]) => xs.map((x) => String(x.date ?? '').slice(5)), fc = (k: string, hist: string) => { const pts = d?.forecasts?.[k] ?? []; const f = { points: pts.map((p: any) => ({ ...p, value: p.v })) }; const h = s.map((x: any) => x[hist] ?? null); const lastH = h.length ? h[h.length - 1] : null; return { labels: [...lab(s), ...f.points.map((p: any) => String(p.date ?? '').slice(5))], series: [{ name: 'Actual', data: [...h, ...f.points.map(() => null)], color: '#0284c7', area: true }, { name: 'Forecast', data: [...(h.length ? [...h.slice(0, -1).map(() => null), lastH] : []), ...f.points.map((p: any) => p.value)], color: '#005eb8', dash: true }], band: { lo: [...h.map(() => null), ...f.points.map((p: any) => p.lo)], hi: [...h.map(() => null), ...f.points.map((p: any) => p.hi)] }, split: Math.max(0, h.length - 1) }; };

  return <><PageHead title="Analytics & Branch Intelligence" sub="Hospital-wide trends · cross-branch outpatient & emergency comparison · 14-day projections"><div className="row gap4">{[7, 30, 60, 90].map((r) => <button key={r} className={`chip ${range === r ? 'on' : ''}`} onClick={() => setRange(r)}>{r} d</button>)}</div></PageHead>
    <Tabs value={tab} onChange={setTab} tabs={[{ id: 'forecasts', label: 'Trends & Forecasts' }, { id: 'facilities', label: 'Facility & Branch Analytics' }]} />

    {tab === 'forecasts' && <Loading loading={loading && !d} error={error}>{d && <>
      <div className="warnbox" style={{ marginBottom: 14 }}><Badge tone="violet">DEMO DATA</Badge> {d.note}</div>
      <div className="grid g4" style={{ marginBottom: 14 }}><Kpi label="Avg occupancy" value={d.efficiency.avg_occupancy_pct} suffix="%" /><Kpi label="Door-to-doctor (median)" value={d.efficiency.door_to_doctor_median_min ?? 0} suffix=" min" color="#005eb8" /><Kpi label="Claim approval rate" value={d.efficiency.claim_approval_rate_pct ?? 0} suffix="%" color="#047857" /><Kpi label="Overtime hours" value={d.efficiency.overtime_hours ?? 0} color="#b45309" /></div>
      <div className="grid g2">{[['Admissions forecast', 'admissions', 'admissions'], ['ED arrivals forecast', 'ed_visits', 'ed_visits'], ['Bed demand (occupancy %)', 'bed_demand', 'occupancy'], ['Revenue forecast', 'revenue', 'revenue']].map(([t, k, h]) => { const c = fc(k, h); return <Card key={k} title={t} tilt={false}><LineChart height={210} labels={c.labels} series={c.series} band={c.band} split={c.split} fmt={k === 'revenue' ? (n) => money(n) : undefined} /><div className="mute" style={{ fontSize: 11 }}>Weekday-seasonal + trend projection; shaded band = 80% interval</div></Card>; })}</div>
      <div className="grid g3" style={{ marginTop: 14 }}><Card title="ED arrivals by weekday"><Bars height={190} data={d.ed_by_weekday.map((x: any) => ({ label: x.day, value: x.visits, color: '#0284c7' }))} /></Card><Card title="Ward utilisation"><Bars horizontal height={190} fmt={(n) => n + '%'} data={d.ward_utilisation.map((x: any) => ({ label: x.name, value: x.pct, color: x.pct > 90 ? '#be123c' : '#005eb8' }))} /></Card><Card title="Staff workload by dept"><Bars horizontal height={190} fmt={(n) => n + '%'} data={d.staff_workload.map((x: any) => ({ label: x.department, value: x.workload, color: x.workload > 85 ? '#b45309' : '#047857' }))} /></Card></div>
      <div className="grid g2" style={{ marginTop: 14 }}><Card title="Pharmacy consumption by class"><Bars horizontal height={220} data={d.pharmacy.map((x: any) => ({ label: x.drug_class, value: x.units, color: '#0284c7' }))} /></Card><Card title="Laboratory turnaround (min)"><Bars height={220} data={d.efficiency.lab_tat.map((x: any) => ({ label: x.priority, value: x.tat, sub: `${x.n} tests`, color: '#4f46e5' }))} /></Card></div></>}</Loading>}

    {tab === 'facilities' && <Loading loading={fac.loading && !fac.data} error={fac.error}>{fac.data && <div className="col" style={{ gap: 14 }}>
      <div className="warnbox"><Badge tone="info">MULTI-BRANCH VIEW</Badge> {fac.data.note}</div>
      <div className="grid g4">
        <Kpi label="Outpatient appointments" value={fac.data.totals.outpatient_total} sub={`${fac.data.totals.outpatient_completed} completed (${range}d)`} />
        <Kpi label="Emergency visits" value={fac.data.totals.ed_visits} color="#be123c" sub={`${fac.data.totals.ed_active} currently active`} />
        <Kpi label="Median ED door-to-doc" value={fac.data.totals.ed_door_to_doc_min} suffix=" min" color="#005eb8" sub="network average" />
        <Kpi label="Active waitlist" value={fac.data.totals.waitlist_total} color="#b45309" sub="across all branches" />
      </div>
      <div className="grid g2">
        <Card title="Outpatient volume by branch" tilt={false}><Bars horizontal height={190} data={fac.data.branches.map((b: any) => ({ label: b.branch, value: b.outpatient_total, sub: `${b.outpatient_completed} completed`, color: '#005eb8' }))} /></Card>
        <Card title="Emergency arrivals by branch" tilt={false}><Bars horizontal height={190} data={fac.data.branches.map((b: any) => ({ label: b.branch, value: b.ed_visits, sub: `${b.ed_high_acuity} high-acuity · ${b.ed_door_to_doc_min}m wait`, color: '#be123c' }))} /></Card>
      </div>
      <Card title="Branch-by-Branch Outpatient & Emergency Comparison" tilt={false}>
        <Table rows={fac.data.branches} cols={[
          { key: 'name', head: 'Facility & Branch', render: (b: any) => <div><b>{b.name}</b><div className="mute mono" style={{ fontSize: 11 }}>{b.code} · {b.mfl_code} · {b.branch}</div></div> },
          { key: 'tier', head: 'Tier' },
          { key: 'op', head: 'Outpatient', align: 'right', render: (b: any) => <span className="tnum">{b.outpatient_total} <span className="mute">({b.outpatient_completed} done · {b.outpatient_waitlist} wait)</span></span> },
          { key: 'ed', head: 'Emergency', align: 'right', render: (b: any) => <span className="tnum">{b.ed_visits} <span className="mute">({b.ed_active} active · {b.ed_high_acuity} ESI 1–2)</span></span> },
          { key: 'dtd', head: 'ED Door-to-Doc', align: 'right', render: (b: any) => <span className="mono">{b.ed_door_to_doc_min} min</span> },
          { key: 'occ', head: 'Bed Occupancy', align: 'right', render: (b: any) => (b.beds_total ? <Badge tone={b.occupancy_pct >= 90 ? 'crit' : b.occupancy_pct >= 80 ? 'warn' : 'ok'}>{b.occupancy_pct}% ({b.beds_occupied}/{b.beds_total})</Badge> : <span className="mute">Day Clinic</span>) },
        ]} />
      </Card>
      <Card title="Outpatient Visits by Clinical Department" tilt={false}>
        <Table rows={fac.data.by_department} empty="No outpatient appointments in window" cols={[
          { key: 'department', head: 'Department', render: (r: any) => <b>{r.department}</b> },
          { key: 'total', head: 'Booked', align: 'right', render: (r: any) => <span className="mono">{r.total}</span> },
          { key: 'checked_in', head: 'Checked In', align: 'right', render: (r: any) => <span className="mono">{r.checked_in ?? 0}</span> },
          { key: 'completed', head: 'Completed', align: 'right', render: (r: any) => <span className="mono">{r.completed ?? 0}</span> },
        ]} />
      </Card>
    </div>}</Loading>}
  </>;
}
