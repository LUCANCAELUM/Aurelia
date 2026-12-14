import { useState } from 'react';
import { LuShieldCheck, LuShieldAlert, LuLink, LuDownload } from 'react-icons/lu';
import { useApi, useAuth, toast } from '../lib/hooks';
import { get, post, patch, fmtDT, errMsg } from '../lib/api';
import { Badge, Btn, Card, FormModal, Kpi, Loading, PageHead, Table, Tabs, useAction } from '../ui';
import { Bars } from '../charts';

function dlFile(name: string, content: string, mime: string) {
  const b = new Blob([content], { type: mime }), u = URL.createObjectURL(b), a = document.createElement('a');
  a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(u);
}

export function Security() {
  const { can, user } = useAuth(), adm = can('security:admin'), [tab, setTab] = useState('over'), [m, setM] = useState<any>(null), [f, setF] = useState({ action: '', outcome: '' });
  const ov = useApi<any>('/api/security/overview', { poll: 30000 }), au = useApi<any>(tab === 'audit' ? `/api/security/audit?limit=100&action=${encodeURIComponent(f.action)}&outcome=${f.outcome}` : null), se = useApi<any>(tab === 'sess' ? '/api/security/sessions' : null), us = useApi<any>(can('users:admin') && tab === 'users' ? '/api/admin/users' : null), rt = useApi<any>(tab === 'data' ? '/api/security/retention' : null), cs = useApi<any>(tab === 'data' ? '/api/security/consents' : null), gv = useApi<any>(tab === 'gov' ? '/api/security/compliance' : null);
  const a = useAction(() => { ov.reload(); se.reload(); us.reload(); rt.reload(); gv.reload(); });
  const [chain, setChain] = useState<any>(null);
  const verify = async () => { try { const r = await get('/api/security/audit/verify'); setChain(r); toast(r.ok ? `Audit chain intact · ${r.checked} entries` : 'AUDIT CHAIN BROKEN', r.ok ? 'ok' : 'crit'); } catch (e) { toast(errMsg(e), 'crit'); } };
  const k = ov.data?.kpis ?? {};
  const exportReturnCsv = () => {
    const sr = gv.data?.statutoryReturn; if (!sr) return;
    const rows = [
      ['section', 'code_or_key', 'label', 'value'],
      ['FACILITY', sr.facility_code, 'Facility Name', sr.facility_name],
      ['FACILITY', sr.mfl_code, 'Facility Tier', sr.facility_level],
      ['FACILITY', sr.period, 'Reporting Period', sr.generated_at],
      ...Object.entries(sr.metrics).map(([mk, mv]) => ['ACTIVITY', mk, mk.replace(/_/g, ' '), String(mv)]),
      ...sr.morbidity_icd10.map((x: any) => ['MORBIDITY_ICD10', x.icd10, x.name, String(x.cases)]),
    ];
    const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    dlFile(`MOH-KHIS-Return-${sr.mfl_code}-${sr.period}.csv`, csv, 'text/csv;charset=utf-8');
    toast('Statutory MOH/KHIS CSV return downloaded');
  };
  return <><PageHead title="Security & Governance" sub="Access monitoring · immutable audit chain · statutory government compliance · retention"><Btn onClick={verify}><LuLink /> Verify audit chain</Btn></PageHead>
    <Tabs value={tab} onChange={setTab} tabs={[{ id: 'over', label: 'Posture' }, { id: 'gov', label: 'Government Compliance' }, { id: 'audit', label: 'Audit log' }, { id: 'sess', label: 'Sessions' }, ...(can('users:admin') ? [{ id: 'users', label: 'Users & roles' }] : []), { id: 'data', label: 'Retention & consent' }]} />
    {chain && <div className={chain.ok ? 'warnbox' : 'err'} style={{ margin: '10px 0' }}>{chain.ok ? `✔ Hash chain verified over ${chain.checked} entries.` : `✘ Chain broken at entry ${chain.broken_at ?? '?'} — investigate immediately.`}</div>}
    {tab === 'over' && <Loading loading={ov.loading && !ov.data} error={ov.error}>{ov.data && <>
      <div className="grid g4" style={{ marginBottom: 14 }}>{Object.entries(k).slice(0, 4).map(([key, v], i) => <Kpi key={key} label={key.replace(/_/g, ' ')} value={Number(v)} color={i < 2 && Number(v) > 0 ? '#fbbf24' : undefined} icon={i === 0 ? <LuShieldAlert /> : undefined} />)}</div>
      <div className="grid g32"><Card title="Security posture" tilt={false}><div className="stack">{ov.data.posture.map((p: any) => <div key={p.check} className="row between" style={{ gap: 12 }}><div><div style={{ fontSize: 13.5 }}>{p.check}</div><div className="mute" style={{ fontSize: 11.5 }}>{p.detail}</div></div><Badge tone={p.ok ? 'ok' : 'warn'}>{p.ok ? 'pass' : 'action'}</Badge></div>)}</div></Card>
        <div className="col"><Card title="Audit events · last 24h"><Bars height={150} data={ov.data.timeline.map((t: any) => ({ label: String(t.hour), value: t.events, color: t.denied ? '#fb7185' : '#22d3ee' }))} /></Card>
          <Card title="Unusual access (>12 records/h)">{ov.data.anomalies.length ? ov.data.anomalies.map((x: any) => <div key={x.username} className="row between"><span>{x.username} <span className="mute">({x.role})</span></span><Badge tone="warn">{x.patients} patients</Badge></div>) : <div className="mute">None detected</div>}</Card></div></div>
      <Card title="Recent denied / failed events" style={{ marginTop: 14 }}><Table rows={ov.data.recent_denied} empty="None" cols={[{ key: 'ts', head: 'Time', render: (r: any) => fmtDT(r.ts) }, { key: 'username', head: 'User' }, { key: 'action', head: 'Action' }, { key: 'ip', head: 'IP' }]} /></Card></>}</Loading>}
    {tab === 'gov' && <Loading loading={gv.loading && !gv.data} error={gv.error}>{gv.data && <div className="col" style={{ gap: 14 }}>
      <div className="grid g4">
        <Kpi label="Statutory readiness" value={gv.data.scorePct} suffix="%" sub={`${gv.data.passed}/${gv.data.total} controls passed`} />
        <Kpi label="Facility MFL Code" value={gv.data.statutoryReturn.mfl_code} sub={gv.data.statutoryReturn.facility_level} />
        <Kpi label="ICD-10 morbidity codes" value={gv.data.statutoryReturn.morbidity_icd10.length} sub="grouped diagnoses" />
        <Kpi label="Break-glass events" value={gv.data.statutoryReturn.metrics.break_glass_events} sub="audited emergency overrides" />
      </div>
      <Card title="Ministry of Health / Statutory Compliance Matrix" tilt={false} right={<div className="row gap8"><Btn size="sm" onClick={exportReturnCsv}><LuDownload /> Export MOH Return (CSV)</Btn><Btn size="sm" variant="primary" onClick={() => dlFile(`AURELIA-Compliance-${gv.data.statutoryReturn.period}.json`, JSON.stringify(gv.data, null, 2), 'application/json')}><LuDownload /> Export Audit JSON</Btn></div>}>
        <Table rows={gv.data.checks} cols={[
          { key: 'domain', head: 'Regulatory Domain', render: (r: any) => <span style={{ fontWeight: 600 }}>{r.domain}</span> },
          { key: 'control', head: 'Required Control' },
          { key: 'detail', head: 'Live Verification Evidence', render: (r: any) => <span className="mute" style={{ fontSize: 12 }}>{r.detail}</span> },
          { key: 'ok', head: 'Status', render: (r: any) => <Badge tone={r.ok ? 'ok' : 'warn'}>{r.ok ? 'pass' : 'action'}</Badge> },
        ]} />
      </Card>
      <div className="grid g2">
        <Card title={`MOH / KHIS Monthly Activity (${gv.data.statutoryReturn.period})`} tilt={false}>
          <Table rows={Object.entries(gv.data.statutoryReturn.metrics).map(([key, val]) => ({ key, label: key.replace(/_/g, ' '), val }))} cols={[
            { key: 'label', head: 'Statutory Indicator', render: (r: any) => <span style={{ textTransform: 'capitalize' }}>{r.label}</span> },
            { key: 'val', head: 'Count', align: 'right', render: (r: any) => <span className="mono">{String(r.val)}</span> },
          ]} />
        </Card>
        <Card title="ICD-10 Morbidity Summary" tilt={false}>
          <Table rows={gv.data.statutoryReturn.morbidity_icd10} empty="No coded diagnoses" cols={[
            { key: 'icd10', head: 'ICD-10', render: (r: any) => <span className="mono">{r.icd10}</span> },
            { key: 'name', head: 'Condition' },
            { key: 'cases', head: 'Cases', align: 'right', render: (r: any) => <span className="mono">{r.cases}</span> },
          ]} />
        </Card>
      </div>
    </div>}</Loading>}
    {tab === 'audit' && <Card tilt={false}><div className="row wrap" style={{ marginBottom: 10 }}><input style={{ maxWidth: 220 }} placeholder="Action prefix e.g. auth." value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })} aria-label="Action filter" />{['', 'ok', 'denied', 'fail'].map((o) => <button key={o} className={`chip ${f.outcome === o ? 'on' : ''}`} onClick={() => setF({ ...f, outcome: o })}>{o || 'all outcomes'}</button>)}</div><div className="mute" style={{ fontSize: 11.5, marginBottom: 6 }}>Entries carry codes and IDs only — no clinical content. Each row's hash covers the previous row's hash; UPDATE/DELETE are blocked by database triggers.</div>
      <Loading loading={au.loading && !au.data} error={au.error}><Table rows={au.data?.entries ?? []} cols={[{ key: 'seq', head: '#' }, { key: 'ts', head: 'Time', render: (r: any) => fmtDT(r.ts) }, { key: 'username', head: 'User' }, { key: 'action', head: 'Action', render: (r: any) => <span className="mono">{r.action}</span> }, { key: 'entity', head: 'Entity', render: (r: any) => `${r.entity ?? ''}${r.entity_id ? '#' + r.entity_id : ''}` }, { key: 'outcome', head: 'Outcome', render: (r: any) => <Badge tone={r.outcome === 'ok' ? 'ok' : 'crit'}>{r.outcome}</Badge> }, { key: 'hash', head: 'Hash', render: (r: any) => <span className="mono mute">{r.hash}</span> }]} /></Loading></Card>}
    {tab === 'sess' && <Card tilt={false}><Loading loading={se.loading && !se.data} error={se.error}><Table rows={se.data?.sessions ?? []} cols={[{ key: 'username', head: 'User' }, { key: 'role', head: 'Role' }, { key: 'created_at', head: 'Started', render: (r: any) => fmtDT(r.created_at) }, { key: 'last_seen', head: 'Last seen', render: (r: any) => fmtDT(r.last_seen) }, { key: 'ip', head: 'IP' }, { key: 'a', head: '', render: (r: any) => adm && (r.username === user.username ? <Badge>this session</Badge> : <Btn size="sm" variant="danger" onClick={() => a.run('r' + r.ref, () => post('/api/security/sessions/revoke', { ref: r.ref }), 'Session revoked')}>Revoke</Btn>) }]} /></Loading></Card>}
    {tab === 'users' && <Card tilt={false} right={<Btn size="sm" variant="primary" onClick={() => setM({ t: 'user' })}>Add user</Btn>}><Loading loading={us.loading && !us.data} error={us.error}><Table rows={us.data?.users ?? []} cols={[{ key: 'username', head: 'Username', render: (r: any) => <span className="mono">{r.username}</span> }, { key: 'name', head: 'Name' }, { key: 'role', head: 'Role', render: (r: any) => <Badge tone="violet">{(r.role || '').replace(/_/g, ' ')}</Badge> }, { key: 'mfa', head: 'MFA', render: (r: any) => (r.mfa_enabled ? <Badge tone="ok">on</Badge> : <Badge>off</Badge>) }, { key: 'st', head: 'State', render: (r: any) => (r.locked_until && r.locked_until > new Date().toISOString() ? <Badge tone="crit">locked</Badge> : r.active ? <Badge tone="ok">active</Badge> : <Badge tone="mute">disabled</Badge>) },
      { key: 'a', head: '', render: (r: any) => <div className="row gap4"><Btn size="sm" onClick={() => a.run('u' + r.id, () => patch(`/api/admin/users/${r.id}`, { active: !r.active }), r.active ? 'Disabled' : 'Enabled')}>{r.active ? 'Disable' : 'Enable'}</Btn><Btn size="sm" onClick={() => a.run('k' + r.id, () => patch(`/api/admin/users/${r.id}`, { unlock: true }), 'Unlocked')}>Unlock</Btn></div> }]} /></Loading></Card>}
    {tab === 'data' && <div className="grid g2"><Card title="Retention review">{(rt.data?.policies ?? []).map((p: any) => <div key={p.entity} className="row between" style={{ padding: '4px 0' }}><span className="mono">{p.entity}</span><span>{p.retention_years}y · <Badge tone={p.past_retention ? 'warn' : 'ok'}>{p.past_retention} past</Badge></span></div>)}<div className="mute" style={{ fontSize: 11.5, margin: '8px 0' }}>{rt.data?.note}</div>{adm && <div className="row gap8"><Btn size="sm" onClick={() => a.run('pg', () => post('/api/security/retention/purge-sessions'), (r) => `Purged ${r.purged} old sessions`)}>Purge old sessions</Btn><Btn size="sm" variant="primary" onClick={() => a.run('bk', () => post('/api/security/backup'), (r) => `Backup written: ${r.file}`)}>Create backup now</Btn></div>}</Card>
      <Card title="Consent coverage">{(cs.data?.summary ?? []).map((c: any) => <div key={c.type} className="row between" style={{ padding: '4px 0' }}><span style={{ textTransform: 'capitalize' }}>{(c.type || '').replace(/_/g, ' ')}</span><span>{c.granted}/{c.total}</span></div>)}</Card></div>}
    {m?.t === 'user' && <FormModal title="Add user" intro={<div className="mute" style={{ fontSize: 12 }}>The new user must change this password at first sign-in. Minimum 12 characters.</div>} fields={[{ name: 'username', label: 'Username', required: true }, { name: 'name', label: 'Full name', required: true }, { name: 'email', label: 'Email', type: 'email', required: true }, { name: 'role', label: 'Role', type: 'select', options: ['hospital_admin', 'medical_director', 'doctor', 'nurse', 'pharmacist', 'lab_scientist', 'radiologist', 'receptionist', 'cashier', 'accountant', 'hr_officer'] }, { name: 'department', label: 'Department' }, { name: 'password', label: 'Temporary password', type: 'password', required: true }]} onSubmit={async (v) => { await post('/api/admin/users', v); us.reload(); }} onClose={() => setM(null)} />}
    <span hidden><LuShieldCheck /></span></>;
}
