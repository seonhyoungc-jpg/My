import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { DateRange, KindBadge, Page, Status } from '../components/ui'
import { Company, loadCompany, Partner, q, supabase, useLoad } from '../lib/db'
import { downloadCsv, fmtNum, fmtWon, monthStart, today, wonToKorean } from '../lib/format'

interface TradeRow {
  id: number; trade_no: string; kind: string; trade_date: string; partner_name: string; product_names: string | null
  total_qty: number; total_box: number; supply_amount: number; vat: number; total_amount: number; memo: string | null
  channel: string; group_buy_name: string | null
}

export function TradeListPage() {
  const nav = useNavigate()
  const [from, setFrom] = useState(monthStart())
  const [to, setTo] = useState(today())
  const [kind, setKind] = useState('')
  const [channel, setChannel] = useState('')
  const [search, setSearch] = useState('')
  const { data, error, loading } = useLoad(() => {
    let s = supabase.from('v_trades').select('*').gte('trade_date', from).lte('trade_date', to)
      .order('trade_date', { ascending: false }).order('trade_no', { ascending: false })
    if (kind) s = s.eq('kind', kind)
    if (channel) s = s.eq('channel', channel)
    return q<TradeRow[]>(s)
  }, [from, to, kind, channel])

  const rows = useMemo(() => {
    const s = search.trim()
    return (data ?? []).filter((r) => !s || r.partner_name.includes(s) || r.trade_no.includes(s) || (r.product_names ?? '').includes(s))
  }, [data, search])
  const sum = (k: '매출' | '매입') => rows.reduce((a, r) => a + (r.kind === k ? r.total_amount : r.kind === `${k}반품` ? -r.total_amount : 0), 0)

  return (
    <Page title="거래 내역" actions={<Link className="btn primary" to="/trades/new">+ 매출·매입 입력</Link>}>
      <div className="toolbar">
        <DateRange from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t) }} />
        <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="종류">
          <option value="">전체</option><option>매출</option><option>매입</option><option>매출반품</option><option>매입반품</option>
        </select>
        <select value={channel} onChange={(e) => setChannel(e.target.value)} aria-label="채널">
          <option value="">전체 채널</option><option>도매</option><option>스마트스토어</option><option>공구</option><option>기타</option>
        </select>
        <input type="search" placeholder="거래처·상품·거래번호" value={search} onChange={(e) => setSearch(e.target.value)} />
        <button className="ghost" onClick={() => downloadCsv(`거래_${from}_${to}.csv`,
          ['일자', '거래번호', '종류', '채널', '공구', '거래처', '품목', '박스', '수량', '공급가액', '부가세', '합계', '메모'],
          rows.map((r) => [r.trade_date, r.trade_no, r.kind, r.channel, r.group_buy_name, r.partner_name, r.product_names, r.total_box, r.total_qty, r.supply_amount, r.vat, r.total_amount, r.memo]))}>엑셀 받기</button>
      </div>
      <div className="summary-line">
        <span>매출(반품 뺌) <strong>{fmtWon(sum('매출'))}</strong></span>
        <span>매입(반품 뺌) <strong>{fmtWon(sum('매입'))}</strong></span>
        <span className="muted">{rows.length}건</span>
      </div>
      <Status loading={loading} error={error} />
      <div className="table-wrap">
        <table>
          <thead><tr><th>일자</th><th>거래번호</th><th>종류</th><th>채널</th><th>거래처</th><th>품목</th><th className="num">수량</th><th className="num">합계금액</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="click" onClick={() => nav(`/trades/${r.id}`)}>
                <td>{r.trade_date}</td><td className="mono">{r.trade_no}</td><td><KindBadge kind={r.kind} /></td>
                <td>{r.channel === '도매' ? <span className="muted">도매</span> : <span className="badge">{r.group_buy_name ?? r.channel}</span>}</td>
                <td>{r.partner_name}</td><td className="ellipsis">{r.product_names}</td>
                <td className="num">{fmtNum(r.total_qty)}</td><td className="num">{fmtWon(r.total_amount)}</td>
                <td><Link className="btn ghost small" to={`/print/trade/${r.id}`} onClick={(e) => e.stopPropagation()}>명세서</Link></td>
              </tr>
            ))}
            {!loading && rows.length === 0 && <tr><td colSpan={9} className="empty">이 기간에 거래가 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>
    </Page>
  )
}

// ---------------------------------------------------------------- 거래명세서 (A4 인쇄)
interface PrintLine { line_no: number; product_name: string; origin: string | null; unit: string; trace_no: string | null; box_qty: number; qty: number; unit_price: number; supply_amount: number; vat: number }

export function TradePrintPage() {
  const { id } = useParams()
  const nav = useNavigate()
  const [twoCopies, setTwoCopies] = useState(true)
  const { data, error, loading } = useLoad(async () => {
    const t = await q<{ id: number; trade_no: string; kind: string; trade_date: string; partner_id: number; memo: string | null }>(
      supabase.from('trades').select('*').eq('id', id).single())
    const [company, partner, lines, ledger] = await Promise.all([
      loadCompany(),
      q<Partner>(supabase.from('partners').select('*').eq('id', t.partner_id).single()),
      q<PrintLine[]>(supabase.from('v_trade_lines').select('*').eq('trade_id', t.id).order('line_no')),
      q<{ delta: number; balance: number }>(supabase.from('v_ledger').select('delta,balance').eq('source', '거래').eq('source_id', t.id).single()),
    ])
    return { t, company, partner, lines, ledger }
  }, [id])

  if (!data) return <div className="pad"><Status loading={loading} error={error} /></div>
  const { t, company, partner, lines, ledger } = data
  const isSale = t.kind.startsWith('매출')
  // 매출 명세서: 우리 회사가 공급자. 매입 명세서(받은 것 확인용): 상대가 공급자.
  const supplier = isSale ? company : partnerAsCompany(partner)
  const buyer = isSale ? partnerAsCompany(partner) : company
  const supply = lines.reduce((a, l) => a + l.supply_amount, 0)
  const vat = lines.reduce((a, l) => a + l.vat, 0)
  const total = supply + vat
  const showBalance = isSale // 매출 명세서에만 외상 잔액 표시
  const balanceAfter = ledger.balance
  const balanceBefore = ledger.balance - ledger.delta

  const copy = (label: string) => (
    <div className="stmt">
      <div className="stmt-title">
        <h1>거 래 명 세 서{t.kind.endsWith('반품') ? ' (반품)' : ''}</h1>
        <span>({label})</span>
      </div>
      <div className="stmt-meta">
        <span>일자: {t.trade_date}</span><span>번호: {t.trade_no}</span>
      </div>
      <div className="stmt-parties">
        <PartyBox title="공급받는자" c={buyer} />
        <PartyBox title="공급자" c={supplier} />
      </div>
      <div className="stmt-total">합계금액: 일금 {wonToKorean(total)}원정 (₩{fmtWon(total)})</div>
      <table className="stmt-table">
        <thead><tr><th>No</th><th>품목</th><th>원산지</th><th>이력번호</th><th>박스</th><th>수량</th><th>단가</th><th>공급가액</th><th>세액</th></tr></thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.line_no}>
              <td className="c">{l.line_no}</td><td>{l.product_name}</td><td className="c">{l.origin}</td><td className="c mono">{l.trace_no}</td>
              <td className="num">{l.box_qty ? fmtNum(l.box_qty) : ''}</td><td className="num">{fmtNum(l.qty)}{l.unit}</td>
              <td className="num">{fmtWon(l.unit_price)}</td><td className="num">{fmtWon(l.supply_amount)}</td><td className="num">{fmtWon(l.vat)}</td>
            </tr>
          ))}
          {Array.from({ length: Math.max(0, (twoCopies ? 8 : 18) - lines.length) }).map((_, i) => (
            <tr key={`e${i}`} className="blank"><td colSpan={9}>&nbsp;</td></tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={5} className="c">계</td>
            <td className="num">{fmtNum(lines.reduce((a, l) => a + Number(l.qty), 0))}</td><td />
            <td className="num">{fmtWon(supply)}</td><td className="num">{fmtWon(vat)}</td>
          </tr>
        </tfoot>
      </table>
      <div className="stmt-foot">
        {showBalance ? (
          <span>전잔액 {fmtWon(balanceBefore)} + 금회 {fmtWon(ledger.delta)} = <strong>잔액 {fmtWon(balanceAfter)}</strong></span>
        ) : <span />}
        <span>{company.bank_info}</span>
      </div>
      {t.memo && <div className="stmt-memo">비고: {t.memo}</div>}
      <div className="stmt-sign">인수자 :&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;(인)</div>
    </div>
  )

  return (
    <div className="print-page">
      <div className="no-print print-bar">
        <button className="ghost" onClick={() => nav(-1)}>← 뒤로</button>
        <label className="check"><input type="checkbox" checked={twoCopies} onChange={(e) => setTwoCopies(e.target.checked)} /> 한 장에 2부 (공급자용·공급받는자용)</label>
        <button className="primary" onClick={() => window.print()}>인쇄</button>
      </div>
      <div className="a4">
        {copy('공급받는자 보관용')}
        {twoCopies && <><div className="cut-line">✂ - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -</div>{copy('공급자 보관용')}</>}
      </div>
    </div>
  )
}

function partnerAsCompany(p: Partner): Company {
  return { name: p.name, biz_no: p.biz_no, ceo: p.ceo, address: p.address, phone: p.phone, fax: null, biz_type: p.biz_type, biz_item: p.biz_item, bank_info: null }
}

function PartyBox({ title, c }: { title: string; c: Company }) {
  return (
    <table className="party">
      <tbody>
        <tr><th rowSpan={4} className="vert">{title}</th><th>등록번호</th><td colSpan={3}>{c.biz_no}</td></tr>
        <tr><th>상호</th><td>{c.name}</td><th>대표</th><td>{c.ceo}</td></tr>
        <tr><th>주소</th><td colSpan={3}>{c.address}</td></tr>
        <tr><th>업태</th><td>{c.biz_type}</td><th>전화</th><td>{c.phone}</td></tr>
      </tbody>
    </table>
  )
}
