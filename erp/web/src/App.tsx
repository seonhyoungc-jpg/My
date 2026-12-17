import type { Session } from '@supabase/supabase-js'
import { FormEvent, useEffect, useState } from 'react'
import { HashRouter, Link, Route, Routes, useLocation } from 'react-router-dom'
import { RequestButton } from './components/RequestButton'
import { ShortcutBar } from './components/Shortcuts'
import { LOCAL_DEV, supabase } from './lib/db'
import { GroupBuysPage } from './pages/GroupBuys'
import { CompanyPage, PartnersPage, ProductsPage } from './pages/Masters'
import { BalancesPage, LedgerPage, PaymentsPage } from './pages/Money'
import { DashboardPage } from './pages/Dashboard'
import { InvoicesPage, StatsPage } from './pages/Reports'
import { SmartstorePage } from './pages/Smartstore'
import { StockPage, TracePage } from './pages/Stock'
import { TradeFormPage } from './pages/TradeForm'
import { TradeListPage, TradePrintPage } from './pages/Trades'

/** 위쪽 메뉴: 매일 쓰는 것만. 가끔 쓰는 것은 "더보기"에 */
const MAIN: [string, string][] = [
  ['/', '홈'],
  ['/trades/new?kind=매출', '매출 입력'],
  ['/trades/new?kind=매입', '매입 입력'],
  ['/trades', '거래 내역'],
  ['/balances', '미수금'],
  ['/stock', '재고'],
  ['/products', '상품'],
  ['/partners', '거래처'],
  ['/stats', '통계'],
]
const MORE: [string, string][] = [
  ['/payments', '입금 · 출금 기록'],
  ['/smartstore', '스마트스토어 주문'],
  ['/groupbuys', '공구'],
  ['/trace', '이력번호'],
  ['/ledger', '거래처별 장부'],
  ['/invoices', '세금계산서'],
  ['/company', '회사 정보'],
]

/** 지금 화면이 이 메뉴인가? (?kind=매출 같은 것까지 비교) */
function isOn(to: string, path: string, search: string) {
  const [p, qs] = to.split('?')
  if (qs) return path === p && decodeURIComponent(search).includes(qs)
  if (p === '/' || p === '/trades') return path === p
  return path === p || path.startsWith(p + '/')
}

function Shell({ email }: { email: string | null }) {
  const loc = useLocation()
  const [open, setOpen] = useState(false)
  const [more, setMore] = useState(false)
  useEffect(() => { setOpen(false); setMore(false) }, [loc.pathname, loc.search])
  const on = (to: string) => isOn(to, loc.pathname, loc.search)

  if (loc.pathname.startsWith('/print/')) {
    return <Routes><Route path="/print/trade/:id" element={<TradePrintPage />} /></Routes>
  }
  return (
    <div className="shell">
      <header className="topbar">
        <button className="menu-btn" onClick={() => setOpen(!open)} aria-label="메뉴">☰</button>
        <Link to="/" className="logo">🐑 born&amp;co <span>유통관리</span></Link>
        <nav className="topnav">
          {MAIN.map(([to, label]) => <Link key={to} to={to} className={on(to) ? 'on' : ''}>{label}</Link>)}
          <div className="more-wrap">
            <button className={`more-btn ${MORE.some(([t]) => on(t)) ? 'on' : ''}`} onClick={() => setMore(!more)}>더보기 ▾</button>
            {more && (
              <div className="more-menu" onMouseLeave={() => setMore(false)}>
                {MORE.map(([to, label]) => <Link key={to} to={to} className={on(to) ? 'on' : ''}>{label}</Link>)}
              </div>
            )}
          </div>
        </nav>
        <span className="spacer" />
        {LOCAL_DEV ? <span className="badge warn">테스트 모드</span> : (
          <><span className="muted small hide-sm email">{email}</span><button className="logout" onClick={() => supabase.auth.signOut()}>로그아웃</button></>
        )}
      </header>
      {open && <div className="drawer-bg" onClick={() => setOpen(false)} />}
      <nav className={`drawer ${open ? 'open' : ''}`}>
        {MAIN.map(([to, label]) => <Link key={to} to={to} className={on(to) ? 'on' : ''}>{label}</Link>)}
        <div className="drawer-title">더보기</div>
        {MORE.map(([to, label]) => <Link key={to} to={to} className={on(to) ? 'on' : ''}>{label}</Link>)}
      </nav>
      <main>
        <ShortcutBar menu={[...MAIN, ...MORE]} />
        <Routes>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/trades" element={<TradeListPage />} />
          <Route path="/trades/new" element={<TradeFormPage key={loc.search} />} />
          <Route path="/trades/:id" element={<TradeFormPage />} />
          <Route path="/payments" element={<PaymentsPage />} />
          <Route path="/smartstore" element={<SmartstorePage />} />
          <Route path="/groupbuys" element={<GroupBuysPage />} />
          <Route path="/stock" element={<StockPage />} />
          <Route path="/trace" element={<TracePage />} />
          <Route path="/balances" element={<BalancesPage />} />
          <Route path="/ledger" element={<LedgerPage />} />
          <Route path="/ledger/:partnerId" element={<LedgerPage />} />
          <Route path="/invoices" element={<InvoicesPage />} />
          <Route path="/stats" element={<StatsPage />} />
          <Route path="/products" element={<ProductsPage />} />
          <Route path="/partners" element={<PartnersPage />} />
          <Route path="/company" element={<CompanyPage />} />
          <Route path="*" element={<div className="pad">없는 화면입니다.</div>} />
        </Routes>
      </main>
      <RequestButton />
    </div>
  )
}

function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true); setErr(null)
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) setErr('이메일 또는 비밀번호가 맞지 않습니다.')
    setBusy(false)
  }
  return (
    <div className="login">
      <form className="card" onSubmit={submit}>
        <h1>🐑 born&amp;co 유통관리</h1>
        <label className="field"><span>이메일</span><input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
        <label className="field"><span>비밀번호</span><input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
        {err && <div className="alert bad">{err}</div>}
        <button className="primary" disabled={busy}>{busy ? '확인 중…' : '로그인'}</button>
        <p className="muted small">계정은 사장님이 Supabase 대시보드 → Authentication → Users 에서 만듭니다.</p>
      </form>
    </div>
  )
}

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(LOCAL_DEV ? null : undefined)
  useEffect(() => {
    if (LOCAL_DEV) return
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])

  if (session === undefined) return <div className="pad muted">불러오는 중…</div>
  if (!LOCAL_DEV && !session) return <Login />
  return <StaffGate email={session?.user.email ?? null} />
}

/** 로그인은 됐지만 직원 명단에 없는 사람에게는 장부 대신 안내를 보여줍니다. */
function StaffGate({ email }: { email: string | null }) {
  const [ok, setOk] = useState<boolean | null>(null)
  useEffect(() => {
    supabase.rpc('is_staff').then(({ data, error }) => setOk(error ? false : !!data))
  }, [email])
  if (ok === null) return <div className="pad muted">확인 중…</div>
  if (!ok) return (
    <div className="login">
      <div className="card">
        <h1>직원 등록이 필요해요</h1>
        <p>{email} 계정은 로그인됐지만 아직 <b>직원 명단</b>에 없어요.</p>
        <p className="muted small">사장님께 이 이메일을 알려주고 직원 등록을 요청하세요.</p>
        <button onClick={() => supabase.auth.signOut()}>로그아웃</button>
      </div>
    </div>
  )
  return <HashRouter><Shell email={email} /></HashRouter>
}
