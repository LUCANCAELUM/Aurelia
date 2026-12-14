import { Component, useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type ErrorInfo, type ReactNode } from 'react';
import {
  LuLayoutDashboard, LuBox, LuRadar, LuChartLine, LuUsers, LuStethoscope, LuAmbulance,
  LuBedDouble, LuClipboardCheck, LuArrowRightLeft, LuFlaskConical, LuScanLine, LuPill,
  LuCalendarDays, LuWallet, LuUserCog, LuShieldCheck, LuSearch, LuSun, LuMoon, LuLogOut,
  LuSparkles, LuMenu, LuUserRound, LuSend, LuKeyRound, LuHeartPulse, LuEye, LuEyeOff,
  LuBuilding2, LuArrowRight, LuRotateCcw, LuTriangleAlert,
} from 'react-icons/lu';
import { get, post, setAuth, clearAuth, errMsg } from './lib/api';
import { AuthCtx, useToasts, toast, type User } from './lib/hooks';
import { Logo3D, StarField, morphLogo } from './Logo';
import { Badge, Btn, Drawer, FormModal, Modal, AiTag, Table } from './ui';
import { Command } from './pages/Command'; import { Twin } from './pages/Twin'; import { Radar } from './pages/Radar'; import { Analytics } from './pages/Analytics';
import { Patients, Patient360 } from './pages/Patients'; import { Workspace } from './pages/Workspace'; import { Emergency } from './pages/Emergency'; import { Beds } from './pages/Beds';
import { Discharge } from './pages/Discharge'; import { Handover } from './pages/Handover'; import { Lab } from './pages/Lab'; import { Radiology } from './pages/Radiology'; import { Pharmacy } from './pages/Pharmacy';
import { Appointments } from './pages/Appointments'; import { Finance } from './pages/Finance'; import { Workforce } from './pages/Workforce'; import { Security } from './pages/Security'; import { Portal } from './pages/Portal';

interface Item { id: string; label: string; icon: any; perm: string | string[]; comp: ComponentType<any> }
const NAV: { group: string; items: Item[] }[] = [
  { group: 'Command', items: [
    { id: 'command', label: 'Command Center', icon: LuLayoutDashboard, perm: 'dashboard:view', comp: Command }, { id: 'twin', label: 'Digital Twin', icon: LuBox, perm: 'twin:view', comp: Twin },
    { id: 'radar', label: 'Predictive Radar', icon: LuRadar, perm: 'radar:view', comp: Radar }, { id: 'analytics', label: 'Analytics', icon: LuChartLine, perm: 'analytics:view', comp: Analytics } ] },
  { group: 'Clinical', items: [
    { id: 'patients', label: 'Patients', icon: LuUsers, perm: 'patients:read', comp: Patients }, { id: 'workspace', label: 'Clinical Workspace', icon: LuStethoscope, perm: 'emr:read', comp: Workspace },
    { id: 'emergency', label: 'Emergency', icon: LuAmbulance, perm: 'ed:read', comp: Emergency }, { id: 'beds', label: 'Beds & Wards', icon: LuBedDouble, perm: 'beds:read', comp: Beds },
    { id: 'discharge', label: 'Discharge', icon: LuClipboardCheck, perm: ['discharge:rw', 'fin:pay'], comp: Discharge }, { id: 'handover', label: 'Handover', icon: LuArrowRightLeft, perm: 'handover:rw', comp: Handover },
    { id: 'lab', label: 'Laboratory', icon: LuFlaskConical, perm: 'lab:read', comp: Lab }, { id: 'radiology', label: 'Radiology', icon: LuScanLine, perm: 'rad:read', comp: Radiology },
    { id: 'pharmacy', label: 'Pharmacy', icon: LuPill, perm: 'pharm:read', comp: Pharmacy }, { id: 'appointments', label: 'Appointments & Queue', icon: LuCalendarDays, perm: 'appt:read', comp: Appointments } ] },
  { group: 'Business', items: [{ id: 'finance', label: 'Finance', icon: LuWallet, perm: 'fin:read', comp: Finance }, { id: 'workforce', label: 'Workforce', icon: LuUserCog, perm: 'hr:read', comp: Workforce }] },
  { group: 'Platform', items: [{ id: 'security', label: 'Security', icon: LuShieldCheck, perm: 'security:view', comp: Security }] },
  { group: 'My care', items: [{ id: 'portal', label: 'My Health', icon: LuHeartPulse, perm: 'portal:self', comp: Portal }] },
];

const STAFF_DEMO = ['superadmin', 'hospadmin', 'director', 'doctor', 'nurse', 'pharmacist', 'labsci', 'radiologist', 'reception', 'cashier', 'accountant', 'hr'];
const FACILITIES = [
  { code: 'AURELIA-MAIN', name: 'Aurelia Flagship Referral Hospital', region: 'Main Medical Campus' },
  { code: 'AURELIA-WEST', name: 'Aurelia Westlands Outpatient & Day Surgery', region: 'Westlands Wing' },
  { code: 'AURELIA-MCH', name: 'Aurelia Maternal & Child Wing', region: 'Specialist Centre' },
];
const BRANCHES = ['Main Campus', 'Outpatient Annex', 'Emergency & Trauma Wing', 'Diagnostic & Imaging Centre'];

const parse = () => { const [id = '', arg = ''] = location.hash.replace(/^#\/?/, '').split('/'); return { id, arg }; };

class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string; onRecover?: () => void }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error('AURELIA boundary caught:', error, info.componentStack); }
  componentDidUpdate(prevProps: { resetKey?: string }) { if (prevProps.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null }); }
  render() {
    if (!this.state.error) return this.props.children;
    return <div className="err-card">
      <div className="row gap8" style={{ color: 'var(--crit)', marginBottom: 8 }}><LuTriangleAlert size={20} /><h2>Module temporarily interrupted</h2></div>
      <p className="mute" style={{ margin: '0 0 14px', fontSize: 13.5 }}>An unexpected rendering issue occurred in this view. Your session and clinical data remain safe.</p>
      <div className="mono err" style={{ marginBottom: 14, wordBreak: 'break-word' }}>{this.state.error.message || 'Render error'}</div>
      <div className="row gap8"><Btn variant="primary" onClick={() => this.setState({ error: null })}><LuRotateCcw /> Reload module</Btn>{this.props.onRecover && <Btn onClick={() => { this.setState({ error: null }); this.props.onRecover?.(); }}>Return home</Btn>}</div>
    </div>;
  }
}

export function App() {
  const [phase, setPhase] = useState<'boot' | 'login' | 'app'>('boot'), [user, setUser] = useState<User | null>(null), [bootDone, setBootDone] = useState(!!sessionStorage.getItem('au-boot')), [checked, setChecked] = useState(false);
  const [theme, setTheme] = useState(() => { try { return localStorage.getItem('au-theme') || 'light'; } catch { return 'light'; } });
  const [must, setMust] = useState(false), [idleMin, setIdleMin] = useState(20);
  useEffect(() => { document.documentElement.dataset.theme = theme; try { localStorage.setItem('au-theme', theme); } catch {} }, [theme]);
  useEffect(() => { get('/api/auth/me').then((r) => { setAuth(r.csrf); setUser(r.user); setIdleMin(r.idleMinutes ?? 20); }).catch(() => { clearAuth(); }).finally(() => setChecked(true)); }, []);
  useEffect(() => { if (!bootDone || !checked) return; setPhase(user ? 'app' : 'login'); }, [bootDone, checked, user]);
  useEffect(() => { const f = () => { clearAuth(); setUser(null); }; window.addEventListener('au-unauth', f); return () => window.removeEventListener('au-unauth', f); }, []);
  const finishBoot = useCallback(() => { sessionStorage.setItem('au-boot', '1'); setBootDone(true); }, []);
  const handleLogout = useCallback(async () => { try { await post('/api/auth/logout'); } catch {} clearAuth(); setUser(null); }, []);
  const toasts = useToasts();
  return <ErrorBoundary onRecover={() => { location.hash = ''; }}>
    {phase === 'boot' && <Boot onDone={finishBoot} />}
    {phase === 'login' && <Login theme={theme} setTheme={setTheme} onLogin={(r) => { setAuth(r.csrf, r.sessionToken); setUser(r.user); setMust(!!r.mustChangePassword); setIdleMin(20); location.hash = ''; }} />}
    {phase === 'app' && user && <Shell user={user} theme={theme} setTheme={setTheme} idleMin={idleMin} forceChange={must} onLogout={handleLogout} />}
    <div className="toasts" aria-live="polite">{toasts.map((t) => <div key={t.id} className={`toast ${t.tone}`}>{t.msg}</div>)}</div>
  </ErrorBoundary>;
}

function Boot({ onDone }: { onDone: () => void }) {
  useEffect(() => { const t = setTimeout(onDone, 2800); return () => clearTimeout(t); }, [onDone]);
  return <div className="stage" onClick={onDone} role="presentation"><StarField /><div style={{ position: 'relative', textAlign: 'center' }}><Logo3D size={280} intro /><div className="bootword"><b>AURELIA</b><span>BY <em style={{ color: '#fbbf24', fontStyle: 'normal' }}>ABUYA</em> · HOSPITAL OPERATING SYSTEM</span></div><div className="bootword" style={{ animationDelay: '1.1s', marginTop: 10 }}><span>ONE INTELLIGENCE. ONE HOSPITAL. INFINITE POSSIBILITIES.</span></div><div className="pbar" style={{ margin: '16px auto 0' }}><i /></div></div></div>;
}

function Login({ onLogin, theme, setTheme }: { onLogin: (r: any) => void; theme: string; setTheme: (t: string) => void }) {
  const savedCode = (() => { try { return localStorage.getItem('au-facility-code') || ''; } catch { return ''; } })();
  const [step, setStep] = useState<'facility' | 'auth'>(savedCode ? 'auth' : 'facility');
  const [facility, setFacility] = useState(savedCode || 'AURELIA-MAIN');
  const [rememberFac, setRememberFac] = useState(!!savedCode);
  const [branch, setBranch] = useState('Main Campus');
  const [portal, setPortal] = useState<'staff' | 'patient'>('staff');
  const [u, setU] = useState(''), [p, setP] = useState(''), [showPw, setShowPw] = useState(false);
  const [otp, setOtp] = useState(''), [needOtp, setNeed] = useState(false), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [demo, setDemo] = useState(false);

  useEffect(() => { get('/api/ping').then((r) => setDemo(!!r.demo)).catch(() => {}); }, []);

  const resolvedFac = FACILITIES.find((f) => f.code === facility.trim().toUpperCase()) || {
    code: facility.trim().toUpperCase() || 'AURELIA-MAIN',
    name: `${facility.trim().toUpperCase() || 'AURELIA-MAIN'} Health Campus`,
    region: 'Network Facility',
  };

  const confirmFacility = (codeOverride?: string) => {
    const code = (codeOverride ?? facility).trim().toUpperCase();
    if (!code) { setErr('Enter a facility access code'); return; }
    setFacility(code);
    setErr('');
    try {
      if (rememberFac) localStorage.setItem('au-facility-code', code);
      else localStorage.removeItem('au-facility-code');
    } catch {}
    setStep('auth');
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      try {
        if (rememberFac) localStorage.setItem('au-facility-code', resolvedFac.code);
        else localStorage.removeItem('au-facility-code');
      } catch {}
      onLogin(await post('/api/auth/login', {
        username: u, password: p, otp: needOtp ? otp : undefined,
        facility: resolvedFac.code, branch,
      }));
    } catch (x: any) {
      if (x.code === 'mfa_required') { setNeed(true); setErr(''); }
      else setErr(errMsg(x));
    } finally { setBusy(false); }
  };

  return <div className="stage">
    <StarField />
    <div style={{ position: 'fixed', top: 16, right: 18, zIndex: 5 }}>
      <Btn size="sm" aria-label="Toggle theme" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
        {theme === 'dark' ? <LuSun /> : <LuMoon />} {theme === 'dark' ? 'Daylight' : 'Slate'}
      </Btn>
    </div>
    <div className="login">
      <div className="hero col" style={{ alignItems: 'flex-start' }}>
        <Logo3D size={250} cycleMs={5200} />
        <h1>AURELIA</h1>
        <div className="byline">by <em>Abuya</em></div>
        <div className="tag">INTEGRATED HOSPITAL MANAGEMENT INFORMATION SYSTEM</div>
        <div className="hero-meta">Zero-trust RBAC · AES-256-GCM records · Hash-chained clinical audit</div>
      </div>

      {step === 'facility' ? (
        <div className="lcard col" role="region" aria-label="Facility access">
          <div className="row between">
            <div className="row">
              <Logo3D size={42} mini cycleMs={5200} />
              <div><h2>Facility Gateway</h2><div className="mute" style={{ fontSize: 12 }}>Step 1 of 2 · Verify hospital campus access code</div></div>
            </div>
          </div>

          <label className="f">Facility Access Code
            <input autoFocus value={facility} onChange={(e) => setFacility(e.target.value.toUpperCase())} placeholder="e.g. AURELIA-MAIN" />
          </label>

          <div className="fac-list">
            <div className="mute" style={{ fontSize: 11.5, fontWeight: 600 }}>Registered facilities</div>
            {FACILITIES.map((f) => (
              <button type="button" key={f.code} className={`fac-btn ${facility === f.code ? 'on' : ''}`} onClick={() => confirmFacility(f.code)}>
                <div><div style={{ fontWeight: 600, fontSize: 13 }}>{f.name}</div><div className="mute" style={{ fontSize: 11.5 }}>{f.region}</div></div>
                <span className="mono">{f.code}</span>
              </button>
            ))}
          </div>

          <label className="row gap8" style={{ fontSize: 12.5, color: 'var(--mute)', cursor: 'pointer' }}>
            <input type="checkbox" checked={rememberFac} onChange={(e) => setRememberFac(e.target.checked)} />
            Remember this facility code on this workstation
          </label>

          {err && <div className="err" role="alert">{err}</div>}
          <Btn variant="primary" type="button" onClick={() => confirmFacility()}>Continue to Sign-In <LuArrowRight /></Btn>
        </div>
      ) : (
        <form className="lcard col" onSubmit={submit} aria-label="Sign in">
          <div className="row between">
            <div className="row">
              <Logo3D size={42} mini cycleMs={5200} />
              <div><h2>Secure Sign-In</h2><div className="mute" style={{ fontSize: 12 }}>Step 2 of 2 · Authorised access is audited</div></div>
            </div>
          </div>

          <div className="fac-banner">
            <div className="row gap8">
              <LuBuilding2 size={16} style={{ color: 'var(--cobalt)' }} />
              <div><div style={{ fontWeight: 600 }}>{resolvedFac.name}</div><div className="mute mono" style={{ fontSize: 11 }}>{resolvedFac.code}</div></div>
            </div>
            <button type="button" className="btn sm" onClick={() => { setStep('facility'); setErr(''); }}>Change</button>
          </div>

          <div className="portal-seg" role="tablist" aria-label="Portal type">
            <button type="button" role="tab" aria-selected={portal === 'staff'} className={portal === 'staff' ? 'on' : ''} onClick={() => { setPortal('staff'); if (u === 'patient') { setU(''); setP(''); } }}>Staff & Clinician Portal</button>
            <button type="button" role="tab" aria-selected={portal === 'patient'} className={portal === 'patient' ? 'on' : ''} onClick={() => { setPortal('patient'); if (demo) { setU('patient'); setP('Aurelia!Demo2026'); } }}>Patient Portal</button>
          </div>

          <div className="grid g2" style={{ gap: 10 }}>
            <label className="f">Branch / Unit
              <select value={branch} onChange={(e) => setBranch(e.target.value)} aria-label="Branch">
                {BRANCHES.map((b) => <option key={b} value={b}>{b}</option>)}
              </select>
            </label>
            <label className="f">Username
              <input autoFocus autoComplete="username" value={u} onChange={(e) => setU(e.target.value)} placeholder={portal === 'patient' ? 'patient' : 'clinician username'} required />
            </label>
          </div>

          <label className="f">Password
            <div className="pw-wrap">
              <input type={showPw ? 'text' : 'password'} autoComplete="current-password" value={p} onChange={(e) => setP(e.target.value)} required />
              <button type="button" className="eye-btn" onClick={() => setShowPw(!showPw)} aria-label={showPw ? 'Hide password' : 'Show password'}>
                {showPw ? <LuEyeOff size={16} /> : <LuEye size={16} />}
              </button>
            </div>
          </label>

          {needOtp && <label className="f">Authenticator code<input inputMode="numeric" maxLength={6} autoFocus value={otp} onChange={(e) => setOtp(e.target.value)} placeholder="6-digit code" required /></label>}
          {err && <div className="err" role="alert">{err}</div>}
          <Btn variant="primary" type="submit" busy={busy}>{needOtp ? 'Verify & enter' : 'Sign in to AURELIA'}</Btn>

          {demo && (
            <div style={{ borderTop: '1px solid var(--line)', paddingTop: 10 }}>
              <div className="mute" style={{ fontSize: 11, marginBottom: 6 }}>DEMO MODE · password: <span className="mono">Aurelia!Demo2026</span></div>
              <div className="row wrap gap4">
                {(portal === 'patient' ? ['patient'] : STAFF_DEMO).map((d) => (
                  <button type="button" key={d} className={`chip ${u === d ? 'on' : ''}`} onClick={() => { setU(d); setP('Aurelia!Demo2026'); setNeed(false); }}>{d}</button>
                ))}
              </div>
            </div>
          )}
        </form>
      )}
    </div>
  </div>;
}

function Shell({ user, theme, setTheme, idleMin, onLogout, forceChange }: { user: User; theme: string; setTheme: (t: string) => void; idleMin: number; onLogout: () => void; forceChange: boolean }) {
  const can = useCallback((p: string | string[]) => (Array.isArray(p) ? p : [p]).some((x) => user.permissions.includes(x)), [user]);
  const [route, setRoute] = useState(parse()), [palette, setPalette] = useState(false), [ai, setAi] = useState(false), [menu, setMenu] = useState(false), [acct, setAcct] = useState(forceChange), [warn, setWarn] = useState(false);
  const items = useMemo(() => NAV.map((g) => ({ ...g, items: g.items.filter((i) => can(i.perm)) })).filter((g) => g.items.length), [can]);
  const first = items[0]?.items[0]?.id;
  useEffect(() => { const h = () => { setRoute(parse()); morphLogo(); }; addEventListener('hashchange', h); return () => removeEventListener('hashchange', h); }, []);
  useEffect(() => { const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(true); } }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, []);
  const last = useRef(Date.now());
  useEffect(() => {
    const bump = () => { last.current = Date.now(); setWarn(false); };
    const ev = ['pointerdown', 'keydown']; ev.forEach((e) => addEventListener(e, bump));
    const safeIdle = Number.isFinite(idleMin) && idleMin > 0 ? idleMin : 20;
    const t = setInterval(() => { const idle = (Date.now() - last.current) / 60000; if (idle >= safeIdle) onLogout(); else if (idle >= safeIdle - 1) setWarn(true); }, 15000);
    return () => { ev.forEach((e) => removeEventListener(e, bump)); clearInterval(t); };
  }, [idleMin, onLogout]);
  const go = useCallback((r: string) => { location.hash = '/' + r; setMenu(false); }, []);
  const cur = route.id === 'patient' ? { comp: Patient360, id: 'patients', label: 'Patients' } : items.flatMap((g) => g.items).find((i) => i.id === route.id) ?? (items.flatMap((g) => g.items).find((i) => i.id === first));
  const curGroup = items.find((g) => g.items.some((i) => i.id === cur?.id));
  const hasSub = !!route.arg && (route.id === 'patient' || route.id === 'workspace' || route.id === 'analytics');
  const Page: any = cur?.comp;
  return <AuthCtx.Provider value={{ user, can, logout: onLogout, go, refresh: () => {} }}>
    <div className="app">
      <nav className={`side ${menu ? 'open' : ''}`} aria-label="Primary">
        <div className="brand"><Logo3D size={44} mini reactToNav /><div><b>AURELIA</b><small>by <em>Abuya</em> · HEALTH OS</small></div></div>
        {items.map((g) => <div key={g.group}><div className="navgrp">{g.group}</div>{g.items.map((i) => <button key={i.id} className={`nav ${cur?.id === i.id ? 'on' : ''}`} onClick={() => go(i.id)}><i.icon size={17} />{i.label}</button>)}</div>)}
        <div style={{ flex: 1 }} />
        <div className="mute" style={{ fontSize: 11, padding: '10px 8px', borderTop: '1px solid var(--line)', marginTop: 8 }}>
          <div style={{ fontWeight: 600, color: 'var(--text)' }}>{user.facility || 'AURELIA-MAIN'} · <span className="mono">{user.mflCode || 'MFL-13084'}</span></div>
          <div>{user.branch || 'Main Campus'}</div>
        </div>
      </nav>
      <div className="main">
        <header className="top">
          <button className="btn sm menu-btn" aria-label="Menu" onClick={() => setMenu(!menu)}><LuMenu /></button>
          <nav className="crumb" aria-label="Breadcrumb">
            <button type="button" className="crumb-btn" title="Return to facility home" onClick={() => go(first || '')}>{user.facilityName || 'Aurelia Flagship'}</button>
            <span className="crumb-sep" aria-hidden="true">/</span>
            <button type="button" className="crumb-btn" title={can('analytics:view') ? 'Compare all Aurelia branches' : 'Return to home'} onClick={() => go(can('analytics:view') ? 'analytics/facilities' : (first || ''))}>{user.branch || 'Main Campus'}</button>
            {curGroup && <>
              <span className="crumb-sep" aria-hidden="true">/</span>
              <button type="button" className="crumb-btn" title={`Go to ${curGroup.group} department`} onClick={() => go(curGroup.items[0].id)}>{curGroup.group}</button>
            </>}
            <span className="crumb-sep" aria-hidden="true">/</span>
            {hasSub ? (
              <>
                <button type="button" className="crumb-btn" title={`Back to ${cur?.label}`} onClick={() => go(cur?.id || '')}>{cur?.label || 'Workspace'}</button>
                <span className="crumb-sep" aria-hidden="true">/</span>
                <strong aria-current="page">{route.id === 'patient' ? `Patient #${route.arg}` : route.arg === 'facilities' ? 'Facility Analytics' : `Record #${route.arg}`}</strong>
              </>
            ) : (
              <strong aria-current="page">{cur?.label || 'Workspace'}</strong>
            )}
          </nav>
          <div className="grow" />
          {can('search:use') && <button className="searchbtn" onClick={() => setPalette(true)} aria-label="Universal search"><LuSearch /> Search patients, orders, staff…<kbd>Ctrl K</kbd></button>}
          {can('assistant:use') && <Btn size="sm" onClick={() => setAi(true)}><LuSparkles /> Intelligence</Btn>}
          <button className="btn sm" aria-label="Toggle theme" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <LuSun /> : <LuMoon />}</button>
          <button className="btn sm" onClick={() => setAcct(true)} aria-label="Account"><LuUserRound /> <span className="nowrap">{user.name} · {user.roleLabel}</span></button>
          <button className="btn sm" aria-label="Sign out" onClick={onLogout}><LuLogOut /></button>
        </header>
        {warn && <div className="warnbox" style={{ margin: '8px 24px 0' }} role="alert">You will be signed out in under a minute due to inactivity.</div>}
        <main className="content">
          <ErrorBoundary resetKey={route.id + route.arg} onRecover={() => go(first || '')}>
            <div className="page" key={route.id + route.arg}>{Page ? <Page arg={route.arg} /> : <div className="empty">No modules are available for your role.</div>}</div>
          </ErrorBoundary>
        </main>
      </div>
      {can('assistant:use') && <button className="fab" onClick={() => setAi(true)} aria-label="Open AURELIA Intelligence"><LuSparkles size={22} /></button>}
    </div>
    {palette && <Palette onClose={() => setPalette(false)} items={items.flatMap((g) => g.items)} can={can} />}
    {ai && <Assistant onClose={() => setAi(false)} />}
    {acct && <Account onClose={() => setAcct(false)} forced={forceChange} />}
  </AuthCtx.Provider>;
}

function Palette({ onClose, items, can }: { onClose: () => void; items: Item[]; can: (p: string) => boolean }) {
  const [q, setQ] = useState(''), [res, setRes] = useState<any[]>([]), [busy, setBusy] = useState(false);
  useEffect(() => {
    if (q.trim().length < 2 || !can('search:use')) { setRes([]); setBusy(false); return; }
    setBusy(true);
    const t = setTimeout(() => get('/api/search?q=' + encodeURIComponent(q)).then((r) => setRes(r.groups || [])).catch(() => {}).finally(() => setBusy(false)), 200);
    return () => clearTimeout(t);
  }, [q, can]);
  const nav = items.filter((i) => !q || i.label.toLowerCase().includes(q.toLowerCase()));
  const open = (r: string) => { location.hash = '/' + r; onClose(); };
  return <div className="overlay" style={{ alignItems: 'flex-start', paddingTop: '10vh' }} onMouseDown={(e) => e.target === e.currentTarget && onClose()}><div className="modal wide" role="dialog" aria-label="Universal search" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
    <div className="row"><LuSearch /><input autoFocus placeholder="Search patients (name / MRN), lab barcodes, accession no., drugs, staff, invoices…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { const f = res[0]?.items[0]; if (f) open(f.route); else if (nav[0]) open(nav[0].id); } }} />{busy && <span className="spin" />}</div>
    <div className="mute" style={{ fontSize: 11.5, margin: '8px 2px' }}>Permission-aware: only data your role may access is searched.</div>
    <div style={{ maxHeight: '55vh', overflow: 'auto' }}>
      {res.map((g) => <div key={g.type}><div className="navgrp">{g.type}</div>{g.items.map((i: any) => <button key={g.type + i.id} className="nav" onClick={() => open(i.route)}><div><div>{i.title}</div><div className="mute" style={{ fontSize: 11.5 }}>{i.sub}</div></div></button>)}</div>)}
      <div className="navgrp">Go to</div>{nav.map((i) => <button key={i.id} className="nav" onClick={() => open(i.id)}><i.icon size={16} />{i.label}</button>)}</div></div></div>;
}

const CHIPS = ['Show me patients awaiting discharge', 'Which wards are approaching capacity?', "Summarize today's emergency department activity", 'Find outstanding laboratory results', 'Show me expiring pharmacy inventory'];
function Assistant({ onClose }: { onClose: () => void }) {
  const { go, user } = useAuthLocal();
  const [msgs, setMsgs] = useState<any[]>([{ role: 'ai', text: `Hello ${user.name.split(' ')[0]}. I'm AURELIA INTELLIGENCE. I only retrieve information your role (${user.roleLabel}) is permitted to see.` }]), [q, setQ] = useState(''), [busy, setBusy] = useState(false), end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth' }); }, [msgs]);
  const ask = async (text: string) => { if (!text.trim()) return; setMsgs((m) => [...m, { role: 'me', text }]); setQ(''); setBusy(true); try { const r = await post('/api/ai/chat', { query: text }); setMsgs((m) => [...m, { role: 'ai', ...r, text: r.answer }]); } catch (e) { setMsgs((m) => [...m, { role: 'ai', text: errMsg(e) }]); } finally { setBusy(false); } };
  return <Drawer title={<span className="row"><LuSparkles /> AURELIA INTELLIGENCE <Badge tone="violet">demo mode</Badge></span>} onClose={onClose}>
    <div className="col" style={{ flex: 1, overflow: 'auto', padding: 16 }}>{msgs.map((m, i) => <div key={i} className={`msg ${m.role}`}>{m.role === 'ai' && m.label && <div style={{ marginBottom: 6 }}><AiTag /></div>}<div>{m.text}</div>
      {m.table && <div style={{ marginTop: 8, maxHeight: 260, overflow: 'auto' }}><Table cols={m.table.columns.map((c: string, ci: number) => ({ key: String(ci), head: c, render: (r: any) => r[ci] }))} rows={m.table.rows.map((r: any, i: number) => Object.assign([...r], { id: i }))} /></div>}
      {m.actions?.map((a: any) => <Btn key={a.route} size="sm" style={{ marginTop: 8 }} onClick={() => { go(a.route); onClose(); }}>{a.label}</Btn>)}
      {m.denied && <div style={{ marginTop: 6 }}><Badge tone="crit">Access denied · audited</Badge></div>}</div>)}
      {busy && <div className="msg ai"><span className="spin" /></div>}<div ref={end} /></div>
    <div style={{ padding: 14, borderTop: '1px solid var(--line)' }}><div className="row wrap gap4" style={{ marginBottom: 10 }}>{CHIPS.map((c) => <button key={c} className="chip" onClick={() => ask(c)}>{c}</button>)}</div>
      <form className="row" onSubmit={(e) => { e.preventDefault(); ask(q); }}><input placeholder="Ask about hospital operations…" value={q} onChange={(e) => setQ(e.target.value)} maxLength={300} aria-label="Ask AURELIA Intelligence" /><Btn variant="primary" type="submit" aria-label="Send"><LuSend /></Btn></form>
      <div className="mute" style={{ fontSize: 10.5, marginTop: 8 }}>Demo mode: rule-based, deterministic, fully audited. Integration point for an external model: server/src/ai.ts (LlmProvider).</div></div></Drawer>;
}
import { useAuth as useAuthLocal } from './lib/hooks';

function Account({ onClose, forced }: { onClose: () => void; forced: boolean }) {
  const { user, logout } = useAuthLocal(); const [step, setStep] = useState<'main' | 'pw' | 'mfa'>(forced ? 'pw' : 'main'), [setup, setSetup] = useState<any>(null), [mfa, setMfa] = useState(user.mfa_enabled);
  if (step === 'pw') return <FormModal title="Change password" fields={[{ name: 'current', label: 'Current password', type: 'password', required: true }, { name: 'next', label: 'New password', type: 'password', required: true, hint: '12+ characters with upper-case, lower-case and a digit. Other sessions are signed out.' }]} onSubmit={async (v) => { await post('/api/auth/password', v); toast('Password changed'); }} onClose={onClose} submit="Change password" />;
  if (step === 'mfa' && !mfa) return <FormModal title="Enable multi-factor authentication" intro={setup ? <div className="col"><div className="mute">Add this key to an authenticator app (TOTP, SHA-1, 6 digits, 30 s), then enter the current code.</div><div className="mono" style={{ wordBreak: 'break-all', padding: 10, border: '1px dashed var(--line)', borderRadius: 10 }}>{setup.secret}</div></div> : <Btn variant="primary" onClick={async () => setSetup(await post('/api/auth/mfa/setup'))}>Generate secret</Btn>} fields={setup ? [{ name: 'code', label: '6-digit code', required: true }] : []} onSubmit={async (v) => { await post('/api/auth/mfa/enable', v); setMfa(true); toast('MFA enabled'); }} onClose={onClose} submit="Verify & enable" />;
  if (step === 'mfa' && mfa) return <FormModal title="Disable MFA" fields={[{ name: 'password', label: 'Confirm password', type: 'password', required: true }]} onSubmit={async (v) => { await post('/api/auth/mfa/disable', v); toast('MFA disabled', 'warn'); }} onClose={onClose} submit="Disable" />;
  return <Modal title="My account" onClose={onClose}><div className="col"><div className="row between"><div><b>{user.name}</b><div className="mute">{user.username} · {user.department || '—'} · {user.facility || 'AURELIA-MAIN'} ({user.branch || 'Main Campus'})</div></div><Badge tone="violet">{user.roleLabel}</Badge></div><div className="mute">{user.permissions.length} fine-grained permissions granted to this role.</div>
    <div className="row wrap"><Btn onClick={() => setStep('pw')}><LuKeyRound /> Change password</Btn><Btn onClick={() => setStep('mfa')}>{mfa ? 'Disable MFA' : 'Set up MFA'} <Badge tone={mfa ? 'ok' : 'warn'}>{mfa ? 'on' : 'off'}</Badge></Btn><Btn variant="danger" onClick={logout}>Sign out</Btn></div></div></Modal>;
}
