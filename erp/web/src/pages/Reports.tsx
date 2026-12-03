import { useMemo, useState } from 'react'
import { Card, DateRange, Page, Stat, Status } from '../components/ui'
import { friendlyError, q, supabase, useLoad } from '../lib/db'
import { downloadCsv, fmtNum, fmtWon, monthEnd, monthStart, thisMonth, toISODate, today } from '../lib/format'

// ---------------------------------------------------------------- 세금계산서·계산서
interface Cand { direction: string; doc_type: string; partner_id: number; partner_name: string; partner_biz_no: string | null; month: string; supply_amount: number; vat: number; trade_count: number }
interface Inv { id: number; direction: string; doc_type: string; partner_id: number; issue_date: string; period_from: string; period_to: string; supply_amount: number; vat: number; status: string; approval_no: string | null }

export function InvoicesPage() {
  const [month, setMonth] = useState(() => {
    const d = new Date(); d.setDate(0) // 기본: 지난달 (월합계 계산서는 다음 달 10일까지 발행)
    return toISODate(d).slice(0, 7)
  })
  const [dir, setDir] = useState<'매출' | '매입'>('매출')
  const from = `${month}-01`
  const to = monthEnd(month)
  const { data, error, loading, reload } = useLoad(async () => {
    const [cands, invs] = await Promise.all([
      q<Cand[]>(supabase.from('v_invoice_candidates').select('*').eq('month', month).order('partner_name')),
      q<Inv[]>(supabase.from('tax_invoices').select('*').eq('period_from', from)),
    ])
    return { cands, invs }
  }, [month])

  const rows = (data?.cands ?? []).filter((c) => c.direction === dir && (c.supply_amount !== 0 || c.vat !== 0)).map((c) => ({
    ...c,
    inv: (data?.invs ?? []).find((i) => i.partner_id === c.partner_id && i.direction === c.direction && i.doc_type === c.doc_type && i.status !== '취소'),
  }))

  async function create(c: Cand) {
    try {
      await q(supabase.from('tax_invoices').insert({
        direction: c.direction, doc_type: c.doc_type, partner_id: c.partner_id, issue_date: to,
        period_from: from, period_to: to, supply_amount: c.supply_amount, vat: c.vat,
      }))
      reload()
    } catch (e) { alert(friendlyError(e)) }
  }
  async function setStatus(inv: Inv, status: string) {
    const approval_no = status === '발행완료' ? prompt('국세청 승인번호 (모르면 비워두세요)', inv.approval_no ?? '') : inv.approval_no
    if (approval_no === null && status === '발행완료') return
    try { await q(supabase.from('tax_invoices').update({ status, approval_no: approval_no || null }).eq('id', inv.id)); reload() }
    catch (e) { alert(friendlyError(e)) }
  }
  async function createAll() {
    for (const r of rows.filter((r) => !r.inv)) await create(r)
  }

  const sum = rows.reduce((a, r) => ({ s: a.s + Number(r.supply_amount), v: a.v + Number(r.vat) }), { s: 0, v: 0 })

  return (
    <Page title="세금계산서 · 계산서">
      <p className="help">
        생고기처럼 <b>면세</b> 상품은 <b>계산서</b>, 소스처럼 <b>과세</b> 상품은 <b>세금계산서</b>로 나뉩니다.
        한 달치를 거래처별로 묶어 <b>월합계</b>로 발행하고, 발행일은 그 달 말일, 기한은 <b>다음 달 10일</b>입니다.
        발행은 홈택스(또는 나중에 연결할 발행대행 서비스)에서 하고, 여기서는 금액 확인과 발행 여부를 관리합니다.
      </p>
      <div className="toolbar">
        <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="월" />
        <div className="kind-tabs">{(['매출', '매입'] as const).map((d) => <button key={d} className={dir === d ? 'on' : ''} onClick={() => setDir(d)}>{d}</button>)}</div>
        <button className="ghost" onClick={() => downloadCsv(`${dir}계산서_${month}.csv`,
          ['작성일자', '종류', '거래처', '사업자번호', '공급가액', '세액', '합계', '전표수', '상태', '승인번호'],
          rows.map((r) => [to, r.doc_type, r.partner_name, r.partner_biz_no, r.supply_amount, r.vat, Number(r.supply_amount) + Number(r.vat), r.trade_count, r.inv?.status ?? '미작성', r.inv?.approval_no]))}>엑셀 받기</button>
        {dir === '매출' && rows.some((r) => !r.inv) && <button onClick={createAll}>전체 발행대기로</button>}
      </div>
      <div className="summary-line"><span>공급가액 <strong>{fmtWon(sum.s)}</strong></span><span>세액 <strong>{fmtWon(sum.v)}</strong></span><span>합계 <strong>{fmtWon(sum.s + sum.v)}</strong></span></div>
      <Status loading={loading} error={error} />
      <div className="table-wrap">
        <table>
          <thead><tr><th>거래처</th><th>사업자번호</th><th>종류</th><th className="num">공급가액</th><th className="num">세액</th><th className="num">합계</th><th>상태</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.partner_id + r.doc_type}>
                <td>{r.partner_name}</td>
                <td className={!r.partner_biz_no ? 'missing' : ''}>{r.partner_biz_no ?? '없음 (거래처에 입력 필요)'}</td>
                <td>{r.doc_type}</td>
                <td className="num">{fmtWon(r.supply_amount)}</td><td className="num">{fmtWon(r.vat)}</td><td className="num">{fmtWon(Number(r.supply_amount) + Number(r.vat))}</td>
                <td>{r.inv ? <span className={`badge ${r.inv.status === '발행완료' ? 'sale' : 'warn'}`}>{r.inv.status}</span> : <span className="muted">미작성</span>}
                  {r.inv && Number(r.inv.supply_amount) !== Number(r.supply_amount) && <span className="badge bad" title="기록 후 전표가 바뀌었습니다">금액 변경됨</span>}</td>
                <td className="nowrap">
                  {!r.inv && <button className="small" onClick={() => create(r)}>발행대기로</button>}
                  {r.inv?.status === '발행대기' && <button className="small primary" onClick={() => setStatus(r.inv!, '발행완료')}>발행 완료</button>}
                  {r.inv && <button className="small ghost" onClick={() => setStatus(r.inv!, '취소')}>취소</button>}
                </td>
              </tr>
            ))}
            {!loading && rows.length === 0 && <tr><td colSpan={8} className="empty">{month} {dir} 거래가 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>
    </Page>
  )
}

// ---------------------------------------------------------------- 경영통계
interface P { trade_date: string; partner_id: number; partner_name: string; product_id: number; product_name: string; species: string; qty: number; sales: number; cost: number; profit: number; channel: string }
type GroupKey = '월별' | '채널별' | '상품별' | '거래처별' | '축종별'

export function StatsPage() {
  const [from, setFrom] = useState(`${new Date().getFullYear()}-01-01`)
  const [to, setTo] = useState(today())
  const [group, setGroup] = useState<GroupKey>('월별')
  const { data, error, loading } = useLoad(() => q<P[]>(supabase.from('v_profit_lines').select('*').gte('trade_date', from).lte('trade_date', to)), [from, to])

  const rows = data ?? []
  const tot = rows.reduce((a, r) => ({ sales: a.sales + Number(r.sales), cost: a.cost + Number(r.cost), profit: a.profit + Number(r.profit) }), { sales: 0, cost: 0, profit: 0 })
  const rate = (p: number, s: number) => (s ? `${((p / s) * 100).toFixed(1)}%` : '-')

  const grouped = useMemo(() => {
    const key = (r: P) => group === '월별' ? r.trade_date.slice(0, 7) : group === '상품별' ? r.product_name : group === '거래처별' ? r.partner_name : group === '채널별' ? r.channel : r.species
    const m = new Map<string, { name: string; qty: number; sales: number; cost: number; profit: number }>()
    for (const r of rows) {
      const k = key(r)
      const g = m.get(k) ?? { name: k, qty: 0, sales: 0, cost: 0, profit: 0 }
      g.qty += Number(r.qty); g.sales += Number(r.sales); g.cost += Number(r.cost); g.profit += Number(r.profit)
      m.set(k, g)
    }
    const arr = [...m.values()]
    return group === '월별' ? arr.sort((a, b) => a.name.localeCompare(b.name)) : arr.sort((a, b) => b.sales - a.sales)
  }, [rows, group])
  const max = Math.max(1, ...grouped.map((g) => g.sales))

  return (
    <Page title="경영통계">
      <p className="help">이익 = 매출(공급가액) − 원가. 원가는 상품별 <b>평균 매입단가</b> × 판 수량으로 계산합니다(부가세 제외).</p>
      <div className="toolbar"><DateRange from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t) }} /></div>
      <div className="stats">
        <Stat label="매출" value={`${fmtWon(tot.sales)}원`} />
        <Stat label="원가" value={`${fmtWon(tot.cost)}원`} />
        <Stat label="이익" value={`${fmtWon(tot.profit)}원`} tone={tot.profit >= 0 ? 'good' : 'bad'} sub={`이익률 ${rate(tot.profit, tot.sales)}`} />
      </div>
      <Status loading={loading} error={error} />
      <Card actions={<>
        <div className="kind-tabs">{(['월별', '채널별', '상품별', '거래처별', '축종별'] as const).map((g) => <button key={g} className={group === g ? 'on' : ''} onClick={() => setGroup(g)}>{g}</button>)}</div>
        <button className="ghost" onClick={() => downloadCsv(`경영통계_${group}_${from}_${to}.csv`, [group, '수량', '매출', '원가', '이익', '이익률'], grouped.map((g) => [g.name, g.qty, g.sales, g.cost, g.profit, rate(g.profit, g.sales)]))}>엑셀 받기</button>
      </>}>
        <div className="table-wrap">
          <table>
            <thead><tr><th>{group.replace('별', '')}</th><th className="num">수량</th><th className="num">매출</th><th className="num">원가</th><th className="num">이익</th><th className="num">이익률</th><th style={{ width: '25%' }}>매출 비중</th></tr></thead>
            <tbody>
              {grouped.map((g) => (
                <tr key={g.name}>
                  <td>{g.name}</td><td className="num">{fmtNum(g.qty)}</td><td className="num">{fmtWon(g.sales)}</td><td className="num">{fmtWon(g.cost)}</td>
                  <td className={`num ${g.profit < 0 ? 'neg-text' : ''}`}>{fmtWon(g.profit)}</td><td className="num">{rate(g.profit, g.sales)}</td>
                  <td><div className="bar"><div style={{ width: `${(Math.max(0, g.sales) / max) * 100}%` }} /></div></td>
                </tr>
              ))}
              {!loading && grouped.length === 0 && <tr><td colSpan={7} className="empty">이 기간에 매출이 없습니다.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </Page>
  )
}

// ---------------------------------------------------------------- 홈 (대시보드)
export function DashboardPage() {
  const { data, error, loading } = useLoad(async () => {
    const ms = monthStart()
    const [profit, trades, balances, stock] = await Promise.all([
      q<P[]>(supabase.from('v_profit_lines').select('*').gte('trade_date', ms)),
      q<{ id: number; trade_no: string; kind: string; trade_date: string; partner_name: string; total_amount: number }[]>(
        supabase.from('v_trades').select('id,trade_no,kind,trade_date,partner_name,total_amount').order('created_at', { ascending: false }).limit(8)),
      q<{ balance: number }[]>(supabase.from('v_partner_balance').select('balance')),
      q<{ name: string; qty: number; stock_value: number }[]>(supabase.from('v_stock').select('name,qty,stock_value')),
    ])
    return { profit, trades, balances, stock }
  })
  if (!data) return <Page title={`홈 · ${thisMonth()}`}><Status loading={loading} error={error} /></Page>
  const sales = data.profit.reduce((a, r) => a + Number(r.sales), 0)
  const profit = data.profit.reduce((a, r) => a + Number(r.profit), 0)
  const todaySales = data.profit.filter((r) => r.trade_date === today()).reduce((a, r) => a + Number(r.sales), 0)
  const recv = data.balances.filter((b) => b.balance > 0).reduce((a, b) => a + Number(b.balance), 0)
  const pay = data.balances.filter((b) => b.balance < 0).reduce((a, b) => a - Number(b.balance), 0)
  const stockValue = data.stock.reduce((a, s) => a + Number(s.stock_value), 0)
  const neg = data.stock.filter((s) => s.qty < 0)

  return (
    <Page title={`홈 · ${thisMonth()}`} actions={<>
      <a className="btn" href="#/trades/new?kind=매입">+ 매입</a>
      <a className="btn primary" href="#/trades/new?kind=매출">+ 매출</a>
    </>}>
      <div className="stats">
        <Stat label="오늘 매출" value={`${fmtWon(todaySales)}원`} />
        <Stat label="이번 달 매출" value={`${fmtWon(sales)}원`} sub={`이익 ${fmtWon(profit)}원`} />
        <Stat label="받을 돈" value={`${fmtWon(recv)}원`} />
        <Stat label="줄 돈" value={`${fmtWon(pay)}원`} />
        <Stat label="재고 금액" value={`${fmtWon(stockValue)}원`} />
      </div>
      {neg.length > 0 && <div className="alert warn">⚠ 재고가 마이너스인 상품이 있습니다 ({neg.map((n) => n.name).join(', ')}). 매입 입력이 빠졌거나 재고 조정이 필요합니다.</div>}
      <Card title="최근 전표">
        <div className="table-wrap">
          <table>
            <tbody>
              {data.trades.map((t) => (
                <tr key={t.id} className="click" onClick={() => (location.hash = `#/trades/${t.id}`)}>
                  <td>{t.trade_date}</td><td>{t.kind}</td><td>{t.partner_name}</td><td className="num">{fmtWon(t.total_amount)}</td>
                </tr>
              ))}
              {data.trades.length === 0 && <tr><td className="empty">아직 전표가 없습니다. 먼저 [기초 → 상품, 거래처]를 등록하세요.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </Page>
  )
}
