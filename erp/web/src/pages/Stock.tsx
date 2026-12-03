import { useMemo, useState } from 'react'
import { Card, DateRange, Field, KindBadge, Page, Stat, Status } from '../components/ui'
import { friendlyError, loadProducts, q, supabase, useLoad } from '../lib/db'
import { downloadCsv, fmtNum, fmtWon, monthStart, today } from '../lib/format'

interface StockRow { product_id: number; code: string; name: string; species: string; cut: string | null; origin: string | null; storage: string; unit: string; is_active: boolean; qty: number; box_qty: number; avg_cost: number; stock_value: number }
interface TraceRow { product_id: number; code: string; name: string; species: string; origin: string | null; trace_no: string; qty: number; first_in_date: string | null }

export function StockPage() {
  const [tab, setTab] = useState<'상품별' | '이력번호별' | '재고 조정'>('상품별')
  const [species, setSpecies] = useState('')
  const [hideZero, setHideZero] = useState(true)
  const stock = useLoad(() => q<StockRow[]>(supabase.from('v_stock').select('*').order('code')))
  const traces = useLoad(() => q<TraceRow[]>(supabase.from('v_stock_by_trace').select('*').order('code').order('first_in_date')))

  const sRows = (stock.data ?? []).filter((r) => (!species || r.species === species) && (!hideZero || Number(r.qty) !== 0))
  const tRows = (traces.data ?? []).filter((r) => (!species || r.species === species) && (!hideZero || Number(r.qty) !== 0))
  const value = sRows.reduce((a, r) => a + Number(r.stock_value), 0)
  const negatives = (stock.data ?? []).filter((r) => r.qty < 0)

  return (
    <Page title="재고">
      <div className="stats">
        <Stat label="재고 금액 (평균 매입단가 기준)" value={`${fmtWon(value)}원`} />
        <Stat label="품목 수" value={`${sRows.length}개`} />
        {negatives.length > 0 && <Stat tone="bad" label="재고가 마이너스인 상품" value={`${negatives.length}개`} sub={negatives.map((n) => n.name).join(', ')} />}
      </div>
      <div className="toolbar">
        <div className="kind-tabs">
          {(['상품별', '이력번호별', '재고 조정'] as const).map((k) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{k}</button>)}
        </div>
        {tab !== '재고 조정' && <>
          <select value={species} onChange={(e) => setSpecies(e.target.value)} aria-label="축종"><option value="">전체 축종</option>{['양', '소', '돼지', '닭', '기타'].map((s) => <option key={s}>{s}</option>)}</select>
          <label className="check"><input type="checkbox" checked={hideZero} onChange={(e) => setHideZero(e.target.checked)} /> 재고 0 숨기기</label>
        </>}
      </div>

      {tab === '상품별' && <>
        <Status loading={stock.loading} error={stock.error} />
        <div className="toolbar"><button className="ghost" onClick={() => downloadCsv(`재고_${today()}.csv`, ['코드', '상품', '축종', '부위', '원산지', '보관', '박스', '수량', '단위', '평균단가', '재고금액'],
          sRows.map((r) => [r.code, r.name, r.species, r.cut, r.origin, r.storage, r.box_qty, r.qty, r.unit, r.avg_cost, r.stock_value]))}>엑셀 받기</button></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>코드</th><th>상품</th><th>축종</th><th>원산지</th><th>보관</th><th className="num">박스</th><th className="num">수량</th><th className="num">평균단가</th><th className="num">재고금액</th></tr></thead>
            <tbody>
              {sRows.map((r) => (
                <tr key={r.product_id} className={r.qty < 0 ? 'neg' : ''}>
                  <td className="mono">{r.code}</td><td>{r.name}</td><td>{r.species}</td><td>{r.origin}</td><td>{r.storage}</td>
                  <td className="num">{fmtNum(r.box_qty)}</td><td className="num"><b>{fmtNum(r.qty)}</b> {r.unit}</td>
                  <td className="num">{fmtWon(r.avg_cost)}</td><td className="num">{fmtWon(r.stock_value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>}

      {tab === '이력번호별' && <>
        <p className="help">같은 상품이라도 이력번호(수입산은 유통식별번호)마다 재고를 따로 봅니다. 먼저 들어온 것부터 내보내세요(선입선출).</p>
        <Status loading={traces.loading} error={traces.error} />
        <div className="table-wrap">
          <table>
            <thead><tr><th>상품</th><th>원산지</th><th>이력번호</th><th>최초 입고일</th><th className="num">남은 수량</th></tr></thead>
            <tbody>
              {tRows.map((r) => (
                <tr key={r.product_id + r.trace_no} className={r.qty < 0 ? 'neg' : ''}>
                  <td>{r.code} {r.name}</td><td>{r.origin}</td><td className="mono">{r.trace_no}</td><td>{r.first_in_date}</td><td className="num"><b>{fmtNum(r.qty)}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>}

      {tab === '재고 조정' && <AdjustPanel onSaved={() => { stock.reload(); traces.reload() }} />}
    </Page>
  )
}

interface AdjRow { id: number; adj_date: string; product_id: number; trace_no: string | null; qty: number; reason: string; products: { code: string; name: string } }

function AdjustPanel({ onSaved }: { onSaved: () => void }) {
  const products = useLoad(() => loadProducts(true))
  const list = useLoad(() => q<AdjRow[]>(supabase.from('stock_adjustments').select('*, products(code,name)').order('adj_date', { ascending: false }).limit(200)))
  const [f, setF] = useState({ adj_date: today(), product_id: '', trace_no: '', qty: '', reason: '실사 차이' })
  const [err, setErr] = useState<string | null>(null)
  async function save() {
    setErr(null)
    if (!f.product_id || !Number(f.qty)) return setErr('상품과 수량(+/-)을 입력하세요.')
    try {
      await q(supabase.from('stock_adjustments').insert({ ...f, product_id: Number(f.product_id), qty: Number(f.qty), trace_no: f.trace_no || null }))
      setF({ ...f, qty: '', trace_no: '' }); list.reload(); onSaved()
    } catch (e) { setErr(friendlyError(e)) }
  }
  async function del(id: number) {
    if (!confirm('이 조정 기록을 삭제할까요?')) return
    await q(supabase.from('stock_adjustments').delete().eq('id', id)).catch((e) => alert(friendlyError(e)))
    list.reload(); onSaved()
  }
  return (
    <>
      <Card title="재고 조정 적기">
        <p className="help">해동 감량, 파손, 실사(직접 세어본) 차이처럼 <b>거래 없이</b> 재고가 바뀔 때 씁니다. 줄었으면 <b>-</b>, 늘었으면 <b>+</b>.</p>
        <div className="form-grid">
          <Field label="날짜"><input type="date" value={f.adj_date} onChange={(e) => setF({ ...f, adj_date: e.target.value })} /></Field>
          <Field label="상품"><select value={f.product_id} onChange={(e) => setF({ ...f, product_id: e.target.value })}><option value="">— 고르세요 —</option>{(products.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.code} {p.name}</option>)}</select></Field>
          <Field label="이력번호"><input value={f.trace_no} onChange={(e) => setF({ ...f, trace_no: e.target.value })} /></Field>
          <Field label="수량 (+/-)"><input inputMode="decimal" className="num" value={f.qty} placeholder="-0.8" onChange={(e) => setF({ ...f, qty: e.target.value })} /></Field>
          <Field label="사유"><select value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })}>{['실사 차이', '해동 감량', '파손·폐기', '샘플·시식', '기초 재고', '기타'].map((r) => <option key={r}>{r}</option>)}</select></Field>
        </div>
        {err && <div className="alert bad">⚠ {err}</div>}
        <div className="modal-actions"><span className="spacer" /><button className="primary" onClick={save}>저장</button></div>
      </Card>
      <Card title="조정 기록 (최근 200건)">
        <div className="table-wrap">
          <table>
            <thead><tr><th>날짜</th><th>상품</th><th>이력번호</th><th className="num">수량</th><th>사유</th><th /></tr></thead>
            <tbody>
              {(list.data ?? []).map((r) => (
                <tr key={r.id}><td>{r.adj_date}</td><td>{r.products.code} {r.products.name}</td><td className="mono">{r.trace_no}</td>
                  <td className="num">{fmtNum(r.qty)}</td><td>{r.reason}</td><td><button className="ghost small" onClick={() => del(r.id)}>삭제</button></td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  )
}

// ---------------------------------------------------------------- 이력제
interface Line { trade_id: number; trade_no: string; kind: string; trade_date: string; partner_name: string; partner_biz_no: string | null; product_code: string; product_name: string; species: string; origin: string | null; trace_no: string | null; box_qty: number; qty: number; unit: string }

export function TracePage() {
  const [search, setSearch] = useState('')
  const [term, setTerm] = useState('')
  const [from, setFrom] = useState(monthStart())
  const [to, setTo] = useState(today())
  const [species, setSpecies] = useState('')

  const history = useLoad(async () => term ? q<Line[]>(supabase.from('v_trade_lines').select('*').ilike('trace_no', `%${term}%`).order('trade_date')) : [], [term])
  const report = useLoad(() => q<Line[]>(supabase.from('v_trade_lines').select('*').gte('trade_date', from).lte('trade_date', to).order('trade_date').order('trade_no')), [from, to])
  const rRows = useMemo(() => (report.data ?? []).filter((r) => !species || r.species === species), [report.data, species])
  const missing = rRows.filter((r) => !r.trace_no && ['소', '돼지', '양'].includes(r.species))

  return (
    <Page title="축산물 이력번호">
      <Card title="이력번호 추적" actions={null}>
        <p className="help">이력번호를 넣으면 <b>어디서 들어와서 어디로 나갔는지</b> 한 번에 보입니다. (회수·민원 대응용)</p>
        <form className="toolbar" onSubmit={(e) => { e.preventDefault(); setTerm(search.trim()) }}>
          <input type="search" placeholder="이력번호 (일부만 넣어도 됨)" value={search} onChange={(e) => setSearch(e.target.value)} />
          <button className="primary">찾기</button>
        </form>
        <Status loading={history.loading && !!term} error={history.error} />
        {term && (
          <div className="table-wrap">
            <table>
              <thead><tr><th>날짜</th><th>구분</th><th>거래처</th><th>상품</th><th>이력번호</th><th className="num">수량</th></tr></thead>
              <tbody>
                {(history.data ?? []).map((r, i) => (
                  <tr key={i}><td>{r.trade_date}</td><td><KindBadge kind={r.kind} /></td><td>{r.partner_name}</td><td>{r.product_name}</td><td className="mono">{r.trace_no}</td><td className="num">{fmtNum(r.qty)}</td></tr>
                ))}
                {!history.loading && (history.data ?? []).length === 0 && <tr><td colSpan={6} className="empty">"{term}" 기록이 없습니다.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="이력 신고용 거래 내역" actions={<DateRange from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t) }} />}>
        <p className="help">
          국내산 소·돼지는 <b>축산물이력관리시스템(mtrace.go.kr)</b>, 수입 축산물은 <b>수입축산물 유통이력(meatwatch.go.kr)</b>에 거래를 신고합니다.
          아래 "엑셀 받기"로 기간 내역을 뽑아 신고할 때 옮겨 적으세요. (자동 전송 API 연결은 다음 단계)
        </p>
        <div className="toolbar">
          <select value={species} onChange={(e) => setSpecies(e.target.value)} aria-label="축종"><option value="">전체 축종</option>{['양', '소', '돼지', '닭', '기타'].map((s) => <option key={s}>{s}</option>)}</select>
          <button className="ghost" onClick={() => downloadCsv(`이력신고내역_${from}_${to}.csv`,
            ['거래일자', '구분', '거래번호', '거래처', '거래처 사업자번호', '축종', '원산지', '상품코드', '상품명', '이력번호', '박스', '수량', '단위'],
            rRows.map((r) => [r.trade_date, r.kind, r.trade_no, r.partner_name, r.partner_biz_no, r.species, r.origin, r.product_code, r.product_name, r.trace_no, r.box_qty, r.qty, r.unit]))}>엑셀 받기</button>
          <span className="muted">{rRows.length}줄</span>
        </div>
        {missing.length > 0 && <div className="alert warn">⚠ 이력번호가 빠진 축산물 거래가 {missing.length}줄 있습니다: {missing.slice(0, 5).map((m) => `${m.trade_date} ${m.partner_name} ${m.product_name}`).join(' / ')}{missing.length > 5 ? ' …' : ''}</div>}
        <Status loading={report.loading} error={report.error} />
        <div className="table-wrap">
          <table>
            <thead><tr><th>날짜</th><th>구분</th><th>거래처</th><th>사업자번호</th><th>상품</th><th>이력번호</th><th className="num">수량</th></tr></thead>
            <tbody>
              {rRows.map((r, i) => (
                <tr key={i}><td>{r.trade_date}</td><td><KindBadge kind={r.kind} /></td><td>{r.partner_name}</td><td>{r.partner_biz_no}</td><td>{r.product_name}</td>
                  <td className={`mono ${!r.trace_no ? 'missing' : ''}`}>{r.trace_no ?? '없음'}</td><td className="num">{fmtNum(r.qty)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </Page>
  )
}
