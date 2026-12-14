import { useEffect, useRef, useState } from 'react';
import { LuSparkles, LuPenLine, LuFileJson, LuPill, LuFlaskConical, LuScan, LuActivity, LuHeartPulse, LuGauge, LuWind, LuPause, LuPlay, LuCamera, LuPlus, LuTriangleAlert } from 'react-icons/lu';
import { useApi, useAuth, toast } from '../lib/hooks';
import { get, post, patch, fmtDT, errMsg } from '../lib/api';
import { AiTag, Badge, Btn, Card, Empty, FormModal, Loading, Modal, News, PageHead, Tabs, VerifiedTag, cx, statusTone, useAction } from '../ui';
import { LineChart, Spark } from '../charts';
import { OrderImagingModal, OrderLabModal, PrescribeModal, usePatientOptions } from './shared';

const txt = (x: any) => (typeof x === 'string' ? x : [x?.title, x?.detail ?? x?.note ?? x?.text].filter(Boolean).join(' — '));

interface TelemetrySample {
  hr: number;
  sbp: number;
  dbp: number;
  rr: number;
  temp: number;
  spo2: number;
  map: number;
  pulse_pressure: number;
  news2: { score: number; level: string; response: string };
  delta: { hr: number; sbp: number; dbp: number; spo2: number };
  alarms: { code: string; param: 'hr' | 'bp' | 'spo2'; severity: 'critical' | 'warning'; message: string }[];
  thresholds: { hr: [number, number]; sbp: [number, number]; dbp: [number, number]; spo2: [number, number] };
  source: string;
  server_ts: string;
}

function waveValue(kind: 'ecg' | 'art' | 'pleth', phase: number): number {
  const f = ((phase % 1) + 1) % 1;
  if (kind === 'ecg') {
    if (f > 0.12 && f < 0.22) return 0.16 * Math.sin(((f - 0.12) / 0.1) * Math.PI); // P wave
    if (f >= 0.28 && f < 0.31) return -0.18 * Math.sin(((f - 0.28) / 0.03) * Math.PI); // Q dip
    if (f >= 0.31 && f < 0.36) return 0.95 * Math.sin(((f - 0.31) / 0.05) * Math.PI); // R spike
    if (f >= 0.36 && f < 0.4) return -0.32 * Math.sin(((f - 0.36) / 0.04) * Math.PI); // S dip
    if (f > 0.5 && f < 0.68) return 0.24 * Math.sin(((f - 0.5) / 0.18) * Math.PI); // T wave
    return 0;
  }
  if (kind === 'art') {
    if (f < 0.18) return Math.sin((f / 0.18) * (Math.PI / 2)) * 0.92;
    if (f < 0.38) return 0.92 - ((f - 0.18) / 0.2) * 0.42;
    if (f < 0.46) return 0.5 + Math.sin(((f - 0.38) / 0.08) * Math.PI) * 0.12; // dicrotic notch
    return 0.5 * Math.pow(Math.max(0, 1 - (f - 0.46) / 0.54), 1.4);
  }
  // plethysmograph
  if (f < 0.26) return Math.sin((f / 0.26) * (Math.PI / 2)) * 0.88;
  return 0.88 * Math.pow(Math.max(0, 1 - (f - 0.26) / 0.74), 1.7) + (f > 0.45 && f < 0.58 ? 0.08 * Math.sin(((f - 0.45) / 0.13) * Math.PI) : 0);
}

function TelemetryWave({ kind, rate, color, live }: { kind: 'ecg' | 'art' | 'pleth'; rate: number; color: string; live: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const rateRef = useRef(rate);
  rateRef.current = rate;

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    let raf = 0;
    const start = performance.now();

    const draw = (nowMs: number) => {
      const ctx = cv.getContext('2d');
      if (!ctx) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = cv.clientWidth || 240, h = cv.clientHeight || 42;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.round(w * dpr);
        cv.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // Subtle clinical monitor grid
      ctx.strokeStyle = 'rgba(148,163,184,0.1)';
      ctx.lineWidth = 1;
      for (let gx = 0; gx < w; gx += 20) { ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, h); ctx.stroke(); }
      ctx.beginPath(); ctx.moveTo(0, h * 0.5); ctx.lineTo(w, h * 0.5); ctx.stroke();

      const elapsed = live && !reduced ? (nowMs - start) / 1000 : 0.4;
      const beatsPerSec = Math.max(0.5, Math.min(3.4, (rateRef.current || 72) / 60));
      const baseY = kind === 'ecg' ? h * 0.62 : h * 0.78;
      const amp = kind === 'ecg' ? h * 0.44 : h * 0.58;
      const cyclesAcross = 2.6;

      ctx.strokeStyle = color;
      ctx.lineWidth = 1.7;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let x = 0; x <= w; x += 2) {
        const phase = (x / w) * cyclesAcross - elapsed * beatsPerSec;
        const y = baseY - waveValue(kind, phase) * amp;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      if (live && !reduced) {
        const headX = ((elapsed * 68) % w);
        const headPhase = (headX / w) * cyclesAcross - elapsed * beatsPerSec;
        const headY = baseY - waveValue(kind, headPhase) * amp;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(headX, headY, 2.8, 0, Math.PI * 2);
        ctx.fill();
        raf = requestAnimationFrame(draw);
      }
    };

    draw(performance.now());
    return () => { if (raf) cancelAnimationFrame(raf); };
  }, [kind, color, live]);

  return <canvas ref={ref} className="tel-wave" aria-hidden="true" />;
}

function LiveVitalsMonitor({ patientId, canWrite, refreshKey, onRecordManual, onCaptured }: {
  patientId: number;
  canWrite: boolean;
  refreshKey: number;
  onRecordManual: () => void;
  onCaptured: () => void;
}) {
  const [live, setLive] = useState(true);
  const [tel, setTel] = useState<TelemetrySample | null>(null);
  const [baseline, setBaseline] = useState<any>(null);
  const [hasBaseline, setHasBaseline] = useState(true);
  const [buf, setBuf] = useState<{ hr: number; sbp: number; dbp: number; spo2: number }[]>([]);
  const [busySnap, setBusySnap] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setTel(null);
    setBaseline(null);
    setBuf([]);
    setErr(null);
  }, [patientId]);

  useEffect(() => {
    let cancelled = false;
    const pull = async () => {
      try {
        const res = await get<any>(`/api/patients/${patientId}/vitals/telemetry?live=${live ? '1' : '0'}`);
        if (cancelled) return;
        setTel(res.telemetry);
        setBaseline(res.baseline);
        setHasBaseline(Boolean(res.has_baseline));
        setErr(null);
        setBuf((prev) => {
          const seed = prev.length
            ? prev
            : (res.history ?? []).slice(-18).map((h: any) => ({ hr: h.hr, sbp: h.sbp, dbp: h.dbp, spo2: h.spo2 }));
          return [...seed, { hr: res.telemetry.hr, sbp: res.telemetry.sbp, dbp: res.telemetry.dbp, spo2: res.telemetry.spo2 }].slice(-24);
        });
      } catch (x: any) {
        if (!cancelled) setErr(errMsg(x));
      }
    };
    pull();
    if (!live) return () => { cancelled = true; };
    const timer = setInterval(pull, 2000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [patientId, live, refreshKey]);

  const captureSnapshot = async () => {
    if (!tel || busySnap) return;
    setBusySnap(true);
    try {
      const r = await post<any>(`/api/patients/${patientId}/vitals`, {
        hr: tel.hr,
        sbp: tel.sbp,
        dbp: tel.dbp,
        rr: tel.rr,
        temp: tel.temp,
        spo2: tel.spo2,
      });
      toast(`Telemetry snapshot saved · NEWS2 ${r.news2?.score ?? tel.news2.score}`);
      onCaptured();
    } catch (x) {
      toast(errMsg(x), 'crit');
    } finally {
      setBusySnap(false);
    }
  };

  const alarmFor = (param: 'hr' | 'bp' | 'spo2') => {
    const hits = (tel?.alarms ?? []).filter((a) => a.param === param);
    return hits.some((a) => a.severity === 'critical') ? 'crit' : hits.length ? 'warn' : '';
  };
  const fmtDelta = (d: number, unit = '') => (d > 0 ? `+${d}${unit}` : d < 0 ? `${d}${unit}` : `0${unit}`);

  return (
    <Card
      className="tel-card"
      tilt={false}
      title={
        <span className="row gap8 wrap">
          <LuActivity style={{ color: 'var(--cyan)' }} />
          <span>Vital signs telemetry monitor</span>
          <span className={cx('tel-live', !live && 'paused')}>
            <span className="tel-dot" />
            {live ? 'LIVE · 2s' : 'PAUSED'}
          </span>
          {tel && <News n={tel.news2} />}
        </span>
      }
      right={
        <div className="row gap8 wrap">
          <Btn size="sm" onClick={() => setLive((v) => !v)}>
            {live ? <><LuPause /> Pause</> : <><LuPlay /> Resume</>}
          </Btn>
          {canWrite && tel && (
            <Btn size="sm" variant="ok" busy={busySnap} onClick={captureSnapshot}>
              <LuCamera /> Capture snapshot
            </Btn>
          )}
          {canWrite && (
            <Btn size="sm" variant="primary" onClick={onRecordManual}>
              <LuPlus /> Record manual
            </Btn>
          )}
        </div>
      }
    >
      {err && <div className="err" style={{ marginBottom: 10 }}>{err}</div>}
      {tel && tel.alarms.length > 0 && (
        <div className="tel-alarms" role="status" aria-live="polite">
          {tel.alarms.map((a) => (
            <Badge key={a.code} tone={a.severity === 'critical' ? 'crit' : 'warn'}>
              <LuTriangleAlert /> {a.message}
            </Badge>
          ))}
        </div>
      )}
      {!tel ? (
        <div className="mute" style={{ fontSize: 12.5 }}>Connecting bedside telemetry stream…</div>
      ) : (
        <>
          <div className="grid g3">
            <div className={cx('tel-channel', alarmFor('hr'))}>
              <div className="row between">
                <span className="tel-label"><LuHeartPulse style={{ color: '#fb7185' }} /> Heart rate · ECG II</span>
                <Badge tone={alarmFor('hr') === 'crit' ? 'crit' : alarmFor('hr') === 'warn' ? 'warn' : 'ok'}>
                  {alarmFor('hr') ? 'Alert' : 'Normal'}
                </Badge>
              </div>
              <div className="row between" style={{ alignItems: 'baseline' }}>
                <div className="tel-val" style={{ color: alarmFor('hr') === 'crit' ? 'var(--crit)' : '#fb7185' }}>
                  {tel.hr}<span className="tel-unit">bpm</span>
                </div>
                <span className="mono mute">Δ {fmtDelta(tel.delta.hr)} · 60–100</span>
              </div>
              <TelemetryWave kind="ecg" rate={tel.hr} color="#34d399" live={live} />
              <div className="row between">
                <span className="mute" style={{ fontSize: 11.5 }}>Trend ({buf.length} samples)</span>
                <Spark data={buf.map((x) => x.hr)} color="#fb7185" w={92} h={22} />
              </div>
            </div>

            <div className={cx('tel-channel', alarmFor('bp'))}>
              <div className="row between">
                <span className="tel-label"><LuGauge style={{ color: '#22d3ee' }} /> Blood pressure · NIBP</span>
                <Badge tone={alarmFor('bp') === 'crit' ? 'crit' : alarmFor('bp') === 'warn' ? 'warn' : 'ok'}>
                  MAP {tel.map}
                </Badge>
              </div>
              <div className="row between" style={{ alignItems: 'baseline' }}>
                <div className="tel-val" style={{ color: alarmFor('bp') === 'crit' ? 'var(--crit)' : 'var(--cobalt)' }}>
                  {tel.sbp}/{tel.dbp}<span className="tel-unit">mmHg</span>
                </div>
                <span className="mono mute">PP {tel.pulse_pressure} · 90–140</span>
              </div>
              <TelemetryWave kind="art" rate={tel.hr} color="#38bdf8" live={live} />
              <div className="row between">
                <span className="mute" style={{ fontSize: 11.5 }}>Sys trend ({fmtDelta(tel.delta.sbp)})</span>
                <Spark data={buf.map((x) => x.sbp)} color="#22d3ee" w={92} h={22} />
              </div>
            </div>

            <div className={cx('tel-channel', alarmFor('spo2'))}>
              <div className="row between">
                <span className="tel-label"><LuWind style={{ color: '#818cf8' }} /> Oxygen saturation · SpO₂</span>
                <Badge tone={alarmFor('spo2') === 'crit' ? 'crit' : alarmFor('spo2') === 'warn' ? 'warn' : 'ok'}>
                  {tel.spo2 >= 95 ? 'Target ≥95%' : 'Hypoxia'}
                </Badge>
              </div>
              <div className="row between" style={{ alignItems: 'baseline' }}>
                <div className="tel-val" style={{ color: alarmFor('spo2') === 'crit' ? 'var(--crit)' : 'var(--violet)' }}>
                  {tel.spo2}<span className="tel-unit">%</span>
                </div>
                <span className="mono mute">RR {tel.rr}/m · T {tel.temp}°C</span>
              </div>
              <TelemetryWave kind="pleth" rate={tel.hr} color="#a5b4fc" live={live} />
              <div className="row between">
                <span className="mute" style={{ fontSize: 11.5 }}>Δ {fmtDelta(tel.delta.spo2, '%')} · Trend</span>
                <Spark data={buf.map((x) => x.spo2)} color="#8b5cf6" w={92} h={22} />
              </div>
            </div>
          </div>
          <div className="row between wrap" style={{ marginTop: 10, fontSize: 11.5 }}>
            <span className="mute">
              {tel.source} · {hasBaseline && baseline ? `Baseline recorded ${fmtDT(baseline.recorded_at)}` : 'No prior manual observation recorded'}
            </span>
            <span className="mono mute">
              Updated {new Date(tel.server_ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </span>
          </div>
        </>
      )}
    </Card>
  );
}

export function Workspace({ arg }: { arg: string }) {
  const { can, go } = useAuth(), pts = usePatientOptions(), id = Number(arg);
  if (!id) return <><PageHead title="Clinical Workspace" sub="Everything for one patient on one screen" /><Card><div style={{ maxWidth: 420 }}><label className="lbl">Choose a patient</label><select defaultValue="" onChange={(e) => e.target.value && go('workspace/' + e.target.value)} aria-label="Patient"><option value="">Select…</option>{pts.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}</select></div></Card></>;
  return <WS id={id} can={can} go={go} />;
}

function WS({ id, can, go }: any) {
  const emr = useApi<any>(`/api/patients/${id}/emr`), pat = useApi<any>(`/api/patients/${id}`), ai = useApi<any>(can('ai:clinical') ? `/api/ai/patient/${id}` : null);
  const [tab, setTab] = useState('notes'), [m, setM] = useState<any>(null), [draft, setDraft] = useState<any>(null), [vitRefresh, setVitRefresh] = useState(0);
  const reloadAll = () => { emr.reload(); pat.reload(); ai.reload(); setVitRefresh((x) => x + 1); }, a = useAction(reloadAll);
  const p = pat.data?.patient, e = emr.data, v = e?.vitals?.[0];
  const mkDraft = async (type: string) => { try { setDraft(await post(`/api/ai/patient/${id}/draft`, { type })); } catch (x) { toast(errMsg(x), 'crit'); } };
  const useDraft = () => { setM({ t: 'note', body: draft.body, ai: true, kind: draft.kind === 'discharge' ? 'discharge' : draft.kind }); setDraft(null); };
  return <Loading loading={(emr.loading && !e) || (pat.loading && !p)} error={emr.error || pat.error}>{e && p && <>
    <PageHead title={<>{p.first_name} {p.last_name} <span className="mono mute" style={{ fontSize: 14 }}>{p.mrn}</span></>} sub={<span className="row gap8 wrap">{p.age}y {p.sex} · {pat.data.current ? `${pat.data.current.ward} ${pat.data.current.bed}` : p.status}<News n={v?.news2} /></span>}>
      <Btn onClick={() => go('patient/' + id)}>360° profile</Btn>
      {can('pharm:prescribe') && <Btn onClick={() => setM({ t: 'rx' })}><LuPill /> Prescribe</Btn>}{can('lab:order') && <Btn onClick={() => setM({ t: 'lab' })}><LuFlaskConical /> Lab</Btn>}{can('rad:order') && <Btn onClick={() => setM({ t: 'img' })}><LuScan /> Imaging</Btn>}
      <Btn onClick={async () => { const b = await get(`/api/patients/${id}/fhir`); setM({ t: 'fhir', b }); }}><LuFileJson /> FHIR</Btn></PageHead>
    {e.allergies.length > 0 && <div className="warnbox" style={{ marginBottom: 12, borderColor: 'rgba(251,113,133,.5)' }}><b>Allergies:</b> {e.allergies.map((x: any) => <Badge key={x.id} tone="crit">{x.substance}</Badge>)}</div>}
    <LiveVitalsMonitor
      patientId={id}
      canWrite={can('emr:write')}
      refreshKey={vitRefresh}
      onRecordManual={() => setM({ t: 'vit' })}
      onCaptured={reloadAll}
    />
    <div className="grid g32"><div className="col">
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'notes', label: `Notes (${e.notes.length})` }, { id: 'vitals', label: 'Vitals' }, { id: 'meds', label: `Medication (${e.medications.length})` }, { id: 'results', label: 'Results' }, { id: 'audit', label: 'Access trail' }]} />
      {tab === 'notes' && <Card title="Clinical notes" right={<>{can('emr:write') && <Btn size="sm" variant="primary" onClick={() => setM({ t: 'note' })}><LuPenLine /> New note</Btn>}</>} tilt={false}>{e.notes.length === 0 && <Empty />}<div className="stack">{e.notes.map((n: any) => <div key={n.id} className="lcard"><div className="row between wrap"><div className="row gap4"><Badge tone="violet">{n.kind}</Badge>{n.ai_assisted ? <AiTag /> : null}{n.signed_at ? <Badge tone="ok">signed · {n.signed_by}</Badge> : <Badge tone="warn">draft</Badge>}</div><span className="mute" style={{ fontSize: 11.5 }}>{n.author} · {fmtDT(n.created_at)}</span></div><div style={{ whiteSpace: 'pre-wrap', fontSize: 13, margin: '8px 0' }}>{n.body}</div>
        {!n.signed_at && <div className="row gap4">{can('emr:write') && <Btn size="sm" onClick={() => setM({ t: 'edit', n })}>Edit</Btn>}{can('emr:sign') && <Btn size="sm" variant="primary" busy={a.busy === 'n' + n.id} onClick={() => a.run('n' + n.id, () => post(`/api/notes/${n.id}/sign`), 'Note signed')}>Sign</Btn>}</div>}</div>)}</div></Card>}
      {tab === 'vitals' && <Card title="Vital signs" right={can('emr:write') && <Btn size="sm" variant="primary" onClick={() => setM({ t: 'vit' })}>Record</Btn>} tilt={false}>{e.vitals.length > 1 && <LineChart height={190} labels={[...e.vitals].reverse().map((x: any) => new Date(x.recorded_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))} series={[{ name: 'HR', data: [...e.vitals].reverse().map((x: any) => x.hr), color: '#fb7185' }, { name: 'Systolic', data: [...e.vitals].reverse().map((x: any) => x.sbp), color: '#22d3ee' }, { name: 'SpO₂', data: [...e.vitals].reverse().map((x: any) => x.spo2), color: '#8b5cf6' }]} />}
        <div className="tscroll"><table className="tbl"><thead><tr><th>Time</th><th>HR</th><th>BP</th><th>RR</th><th>T</th><th>SpO₂</th><th>NEWS2</th></tr></thead><tbody>{e.vitals.slice(0, 10).map((x: any) => <tr key={x.id}><td>{fmtDT(x.recorded_at)}</td><td>{x.hr}</td><td>{x.sbp}/{x.dbp}</td><td>{x.rr}</td><td>{x.temp}</td><td>{x.spo2}</td><td><News n={x.news2} /></td></tr>)}</tbody></table></div></Card>}
      {tab === 'meds' && <Card title="Medication orders" tilt={false}>{e.medications.length ? <div className="stack">{e.medications.map((r: any) => <div key={r.id} className="row between"><span><b>{r.drug}</b> {r.dose} · {r.frequency} · {r.duration_days}d{r.controlled ? <Badge tone="violet">CD</Badge> : null}</span><Badge tone={statusTone(r.status)}>{r.status}</Badge></div>)}</div> : <Empty text="No medication orders (or your role cannot view them)" />}</Card>}
      {tab === 'results' && <div className="grid g2"><Card title="Laboratory">{e.labs.map((l: any) => <div key={l.id} className="row between" style={{ padding: '3px 0' }}><span>{l.test_name}</span><span>{l.value == null ? <span className="mute">{l.status}</span> : <>{l.value} {l.unit} {l.flag !== 'N' && <Badge tone={l.flag.length === 2 ? 'crit' : 'warn'}>{l.flag}</Badge>}</>}</span></div>)}{!e.labs.length && <Empty />}</Card>
        <Card title="Imaging">{e.imaging.map((i: any) => <div key={i.id} style={{ padding: '4px 0' }}><div className="row between"><b>{i.modality} {i.body_part}</b><Badge tone={statusTone(i.status)}>{i.status}</Badge></div>{i.impression && <div className="mute" style={{ fontSize: 12 }}>{i.impression}</div>}</div>)}{!e.imaging.length && <Empty />}</Card></div>}
      {tab === 'audit' && <Card title="Who accessed this record" tilt={false}><div className="stack">{e.trail.map((t: any, i: number) => <div key={i} className="row between" style={{ fontSize: 12.5 }}><span>{t.username} <span className="mute">({t.role})</span> · {t.action}</span><span className="mute">{fmtDT(t.ts)} {t.outcome !== 'ok' && <Badge tone="crit">{t.outcome}</Badge>}</span></div>)}</div></Card>}</div>
      <div className="col">{ai.data && <Card title={<><LuSparkles /> AURELIA INTELLIGENCE</>} right={<AiTag />} className="ai-box" tilt={false}>
        <div className="mute" style={{ fontSize: 11.5, marginBottom: 8 }}>{ai.data.ai.disclaimer} Mode: {ai.data.mode}.</div>
        <div style={{ fontSize: 13, marginBottom: 10 }}>{ai.data.ai.summary.text}</div>
        {ai.data.ai.risks.map((r: any) => <div key={r.key} style={{ marginBottom: 6 }}><Badge tone={r.level === 'high' ? 'crit' : r.level === 'medium' ? 'warn' : 'info'}>{r.title}</Badge><div className="mute" style={{ fontSize: 11.5 }}>{r.detail}</div></div>)}
        {ai.data.ai.checks.map((c: any, i: number) => <div key={i} style={{ fontSize: 12.5, color: 'var(--warn)' }}>⚠ {c.note}</div>)}
        {ai.data.ai.suggestions.length > 0 && <><div className="lbl" style={{ marginTop: 10 }}>For clinician consideration</div><ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5 }}>{ai.data.ai.suggestions.map((s: any, i: number) => <li key={i}>{txt(s)}</li>)}</ul></>}
        {can('emr:write') && <div className="row gap4 wrap" style={{ marginTop: 12 }}>{['progress', 'consult', 'discharge'].map((t) => <Btn key={t} size="sm" onClick={() => mkDraft(t)}>Draft {t}</Btn>)}</div>}</Card>}
        <Card title="Verified record" right={<VerifiedTag />}><div className="stack" style={{ fontSize: 13 }}><div><span className="mute">Conditions</span><div>{e.conditions.map((c: any) => c.name).join(', ') || '—'}</div></div>{v && <div><span className="mute">Latest vitals</span><div>HR {v.hr} · BP {v.sbp}/{v.dbp} · RR {v.rr} · T {v.temp} · SpO₂ {v.spo2}%</div></div>}</div></Card></div></div>
    {draft && <Modal wide title={<>AI draft · {draft.kind} <AiTag /></>} onClose={() => setDraft(null)}><div className="warnbox" style={{ marginBottom: 10 }}>{draft.disclaimer} This is an unsigned starting point; you must edit and take responsibility for the final note.</div><pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 13, maxHeight: 360, overflow: 'auto' }}>{draft.body}</pre><div className="row gap8" style={{ marginTop: 12 }}><Btn variant="primary" onClick={useDraft}>Open in note editor</Btn><Btn onClick={() => setDraft(null)}>Discard</Btn></div></Modal>}
    {m?.t === 'note' && <FormModal wide title={m.ai ? 'Review AI-assisted note' : 'New clinical note'} fields={[{ name: 'kind', label: 'Type', type: 'select', options: ['progress', 'consult', 'nursing', 'procedure', 'discharge'], def: m.kind }, { name: 'body', label: 'Note', type: 'textarea', required: true, def: m.body }]} onSubmit={async (v) => { await post(`/api/patients/${id}/notes`, { kind: v.kind, body: v.body, ai_assisted: !!m.ai }); reloadAll(); }} onClose={() => setM(null)} submit="Save draft" />}
    {m?.t === 'edit' && <FormModal wide title="Edit draft note" fields={[{ name: 'body', label: 'Note', type: 'textarea', required: true, def: m.n.body }]} onSubmit={async (v) => { await patch(`/api/notes/${m.n.id}`, v); reloadAll(); }} onClose={() => setM(null)} />}
    {m?.t === 'vit' && <FormModal title="Record vital signs" fields={[{ name: 'hr', label: 'Heart rate', type: 'number', required: true, def: 80 }, { name: 'sbp', label: 'Systolic', type: 'number', required: true, def: 120 }, { name: 'dbp', label: 'Diastolic', type: 'number', required: true, def: 75 }, { name: 'rr', label: 'Resp. rate', type: 'number', required: true, def: 16 }, { name: 'temp', label: 'Temp °C', type: 'number', required: true, def: 36.8 }, { name: 'spo2', label: 'SpO₂ %', type: 'number', required: true, def: 98 }]} onSubmit={async (v) => { await post(`/api/patients/${id}/vitals`, Object.fromEntries(Object.entries(v).map(([k, x]) => [k, Number(x)]))); reloadAll(); }} onClose={() => setM(null)} />}
    {m?.t === 'rx' && <PrescribeModal patientId={id} onClose={() => setM(null)} onDone={reloadAll} />}{m?.t === 'lab' && <OrderLabModal patientId={id} onClose={() => setM(null)} onDone={reloadAll} />}{m?.t === 'img' && <OrderImagingModal patientId={id} onClose={() => setM(null)} onDone={reloadAll} />}
    {m?.t === 'fhir' && <Modal wide title="FHIR R4 bundle (export-ready)" onClose={() => setM(null)}><div className="mute" style={{ fontSize: 12, marginBottom: 6 }}>Generated from the record; this build exposes a read-only export, not a FHIR server.</div><pre className="mono" style={{ fontSize: 11, maxHeight: 420, overflow: 'auto' }}>{JSON.stringify(m.b, null, 2)}</pre></Modal>}</>}</Loading>;
}
