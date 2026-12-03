import { Link } from 'react-router-dom'
import { Status } from '../components/ui'
import { q, supabase, useLoad } from '../lib/db'
import { fmtWon, monthStart, today } from '../lib/format'

interface Line { trade_date: string; sales: number; profit: number; channel: string }
interface Trade { id: number; trade_no: string; kind: string; trade_date: string; partner_name: string; total_amount: number; channel: string | null }
interface Bal { name: string; balance: number; credit_limit: number | null }

const DAYS = ['일', '월', '화', '수', '목', '금', '토']

function greeting() {
  const h = new Date().getHours()
  if (h < 11) return '좋은 아침이에요, Subin ❤️'
  if (h < 17) return '오늘도 힘내세요, Subin ❤️'
  return '오늘도 고생 많으셨어요, Subin ❤️'
}

/** 숫자가 크면 "1,234만"처럼 줄여서 (카드에 잘 들어가게) */
function short(n: number) {
  const a = Math.abs(n)
  if (a >= 100_000_000) return `${(n / 100_000_000).toFixed(1).replace(/\.0$/, '')}억`
  if (a >= 100_000) return `${fmtWon(Math.round(n / 10_000))}만`
  return fmtWon(n)
}

export function DashboardPage() {
  const { data, error, loading } = useLoad(async () => {
    const [lines, trades, balances, stock, counts] = await Promise.all([
      q<Line[]>(supabase.from('v_profit_lines').select('trade_date,sales,profit,channel').gte('trade_date', monthStart())),
      q<Trade[]>(supabase.from('v_trades').select('id,trade_no,kind,trade_date,partner_name,total_amount,channel').order('created_at', { ascending: false }).limit(6)),
      q<Bal[]>(supabase.from('v_partner_balance').select('name,balance,credit_limit')),
      q<{ name: string; qty: number; stock_value: number }[]>(supabase.from('v_stock').select('name,qty,stock_value')),
      Promise.all([
        supabase.from('products').select('id', { count: 'exact', head: true }).eq('is_active', true),
        supabase.from('partners').select('id', { count: 'exact', head: true }).eq('is_active', true),
        supabase.from('trades').select('id', { count: 'exact', head: true }).gte('trade_date', monthStart()),
      ]).then((r) => r.map((x) => x.count ?? 0)),
    ])
    return { lines, trades, balances, stock, counts }
  })

  const d = new Date()
  const dateText = `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 ${DAYS[d.getDay()]}요일`

  if (!data) return <div className="page"><Status loading={loading} error={error} /></div>

  const month = data.lines
  const sum = (ls: Line[], k: 'sales' | 'profit') => ls.reduce((a, l) => a + Number(l[k]), 0)
  const sales = sum(month, 'sales')
  const profit = sum(month, 'profit')
  const todaySales = sum(data.lines.filter((l) => l.trade_date === today()), 'sales')
  const recv = data.balances.filter((b) => b.balance > 0).reduce((a, b) => a + Number(b.balance), 0)
  const pay = data.balances.filter((b) => b.balance < 0).reduce((a, b) => a - Number(b.balance), 0)
  const [productCount, partnerCount, tradeCount] = data.counts

  // 확인할 일
  const todos: { text: string; to: string }[] = []
  const neg = data.stock.filter((s) => Number(s.qty) < 0)
  if (neg.length) todos.push({ text: `재고가 마이너스인 상품 ${neg.length}개 (${neg.slice(0, 3).map((n) => n.name).join(', ')})`, to: '/stock' })
  const over = data.balances.filter((b) => b.credit_limit && b.balance > b.credit_limit)
  if (over.length) todos.push({ text: `외상 한도를 넘은 거래처 ${over.length}곳 (${over.slice(0, 3).map((b) => b.name).join(', ')})`, to: '/balances' })
  if (d.getDate() <= 10) todos.push({ text: `지난달 세금계산서는 ${d.getMonth() + 1}월 10일까지 발행`, to: '/invoices' })
  if (productCount === 0) todos.push({ text: '처음이시면: 상품부터 등록하세요 (엑셀로 한 번에 올리기 가능)', to: '/products' })
  else if (partnerCount === 0) todos.push({ text: '다음은 거래처를 등록하세요 (엑셀로 한 번에 올리기 가능)', to: '/partners' })

  const stats: { icon: string; tone: string; value: string; label: string; to: string }[] = [
    { icon: '🤝', tone: 'blue', value: fmtWon(partnerCount), label: '등록 거래처', to: '/partners' },
    { icon: '🥩', tone: 'amber', value: fmtWon(productCount), label: '등록 상품', to: '/products' },
    { icon: '🛒', tone: 'green', value: short(todaySales), label: '오늘 매출', to: '/trades' },
    { icon: '💰', tone: 'violet', value: short(recv), label: '미수금 (받을 돈)', to: '/balances' },
    { icon: '📤', tone: 'red', value: short(pay), label: '미지급 (줄 돈)', to: '/balances' },
  ]
  const quick: [string, string, string][] = [
    ['＋', '매출 입력', '/trades/new?kind=매출'],
    ['＋', '매입 입력', '/trades/new?kind=매입'],
    ['🤝', '거래처 추가', '/partners?new=1'],
    ['🥩', '상품 추가', '/products?new=1'],
  ]

  return (
    <div className="page dash">
      <section className="hero">
        <div>
          <h1>{greeting()}</h1>
          <p>{dateText}</p>
        </div>
        <span className="hero-art" aria-hidden>🐑</span>
      </section>

      <div className="kpis">
        {stats.map((s) => (
          <Link key={s.label} to={s.to} className="kpi">
            <span className={`kpi-icon ${s.tone}`}>{s.icon}</span>
            <span><b>{s.value}</b><small>{s.label}</small></span>
          </Link>
        ))}
      </div>

      <div className="quick">
        {quick.map(([i, t, to]) => <Link key={t} to={to} className="quick-btn"><span>{i}</span>{t}</Link>)}
      </div>

      {todos.length > 0 && (
        <section className="panel todo">
          <h2>🔔 할 일</h2>
          {todos.map((t) => <Link key={t.text} to={t.to} className="todo-row">{t.text}<span>›</span></Link>)}
        </section>
      )}

      <div className="dash-grid">
        <section className="panel">
          <div className="panel-head"><h2>🧾 최근 거래</h2><Link to="/trades" className="more">전체 보기 ›</Link></div>
          {data.trades.map((t) => (
            <Link key={t.id} to={`/trades/${t.id}`} className="recent">
              <span>
                <b>{t.partner_name}</b> <span className={`tag k-${t.kind}`}>{t.kind}</span>
                {t.channel && t.channel !== '도매' && <span className="tag">{t.channel}</span>}
                <small>{t.trade_no} · {t.trade_date}</small>
              </span>
              <span className="amt">{fmtWon(t.total_amount)}</span>
            </Link>
          ))}
          {data.trades.length === 0 && <p className="muted empty-note">아직 거래가 없어요. 위의 <b>매출 입력</b>으로 시작하세요.</p>}
        </section>

        <section className="panel">
          <div className="panel-head"><h2>📊 이번 달 요약</h2><Link to="/stats" className="more">통계 ›</Link></div>
          <dl className="sum-list">
            <div><dt>매출</dt><dd>{fmtWon(sales)}원</dd></div>
            <div><dt>순이익</dt><dd className={profit < 0 ? 'neg' : 'pos'}>{fmtWon(profit)}원</dd></div>
            <div><dt>평균 이익률</dt><dd>{sales ? `${((profit / sales) * 100).toFixed(1)}%` : '0%'}</dd></div>
            <div><dt>거래 건수</dt><dd>{tradeCount}건</dd></div>
          </dl>
        </section>
      </div>

    </div>
  )
}
