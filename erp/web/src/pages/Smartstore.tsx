import { useMemo, useState } from 'react'
import { readSheet } from 'read-excel-file/browser'
import { Link } from 'react-router-dom'
import { Card, Field, Page, Stat, Status } from '../components/ui'
import { friendlyError, loadPartners, loadProducts, Product, q, supabase, useLoad } from '../lib/db'
import { fmtNum, fmtWon, pad } from '../lib/format'

/** 엑셀에서 읽은 주문 한 줄 */
interface Order {
  orderNo: string    // 상품주문번호
  date: string       // YYYY-MM-DD
  extName: string    // 상품명 / 옵션
  count: number      // 판 개수
  amount: number     // 받은 금액 (부가세 포함)
  status: string
  buyer: string
}
interface Mapping { id?: number; ext_name: string; product_id: number; unit_qty: number }
interface TraceStock { product_id: number; trace_no: string; qty: number; first_in_date: string | null }

// 스마트스토어 엑셀의 열 이름 (버전마다 조금씩 달라서 후보를 여러 개 둠)
const COLS = {
  orderNo: ['상품주문번호'],
  date: ['결제일', '주문일시', '결제일시', '발주확인일'],
  name: ['상품명'],
  option: ['옵션정보'],
  count: ['수량'],
  amount: ['최종 상품별 총 주문금액', '상품별 총 주문금액', '총 주문금액'],
  price: ['상품가격', '판매가'],
  optPrice: ['옵션가격'],
  status: ['주문상태', '클레임상태', '주문세부상태'],
  buyer: ['수취인명', '구매자명'],
}

function toDate(v: unknown): string {
  if (v instanceof Date) return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`
  const m = String(v ?? '').match(/(\d{4})[.\-/년\s]+(\d{1,2})[.\-/월\s]+(\d{1,2})/)
  return m ? `${m[1]}-${pad(+m[2])}-${pad(+m[3])}` : ''
}
const toNum = (v: unknown) => Number(String(v ?? '').replace(/[^\d.-]/g, '')) || 0

function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"') quoted = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += c
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  return rows
}

async function readOrders(file: File): Promise<{ orders: Order[]; skipped: number }> {
  let rows: unknown[][]
  if (/\.csv$/i.test(file.name)) {
    const buf = await file.arrayBuffer()
    let text = new TextDecoder('utf-8').decode(buf)
    if (text.includes('�')) text = new TextDecoder('euc-kr').decode(buf) // 엑셀에서 저장한 CSV
    rows = parseCsv(text.replace(/^﻿/, ''))
  } else {
    try {
      rows = await readSheet(file)
    } catch (e) {
      throw new Error('엑셀을 열 수 없어요. 스마트스토어 엑셀은 비밀번호가 걸려 있을 수 있어요 → 엑셀에서 열고 "다른 이름으로 저장"(비밀번호 없이, .xlsx 또는 CSV)한 파일을 올려주세요.'
        + ` (자세한 오류: ${(e as Error).message})`)
    }
  }
  const h = rows.findIndex((r) => r.some((c) => String(c ?? '').trim() === '상품주문번호'))
  if (h < 0) throw new Error('"상품주문번호" 열을 찾지 못했어요. 스마트스토어센터 → 판매관리 → 주문조회(또는 발주/발송관리)에서 받은 엑셀인지 확인해 주세요.')
  const header = rows[h].map((c) => String(c ?? '').trim())
  const col = (names: string[]) => {
    for (const n of names) { const i = header.indexOf(n); if (i >= 0) return i }
    for (const n of names) { const i = header.findIndex((x) => x.includes(n)); if (i >= 0) return i }
    return -1
  }
  const ix = Object.fromEntries(Object.entries(COLS).map(([k, v]) => [k, col(v)])) as Record<keyof typeof COLS, number>
  if (ix.name < 0 || ix.count < 0) throw new Error('"상품명" 또는 "수량" 열을 찾지 못했어요.')
  const get = (r: unknown[], i: number) => (i >= 0 ? r[i] : undefined)

  const orders: Order[] = []
  let skipped = 0
  for (const r of rows.slice(h + 1)) {
    const orderNo = String(get(r, ix.orderNo) ?? '').trim()
    if (!orderNo) continue
    const status = [get(r, ix.status)].map((x) => String(x ?? '')).join(' ')
    if (/취소|반품|교환요청/.test(status)) { skipped++; continue }
    const count = toNum(get(r, ix.count)) || 1
    const amount = ix.amount >= 0 ? toNum(get(r, ix.amount)) : (toNum(get(r, ix.price)) + toNum(get(r, ix.optPrice))) * count
    const option = String(get(r, ix.option) ?? '').trim()
    orders.push({
      orderNo, date: toDate(get(r, ix.date)), count, amount, status, buyer: String(get(r, ix.buyer) ?? ''),
      extName: String(get(r, ix.name) ?? '').trim() + (option ? ` / ${option}` : ''),
    })
  }
  return { orders, skipped }
}

export function SmartstorePage() {
  const master = useLoad(async () => {
    const [products, partners, maps, groupBuys] = await Promise.all([
      loadProducts(true),
      loadPartners(true),
      q<Mapping[]>(supabase.from('channel_products').select('*').eq('channel', '스마트스토어')),
      q<{ id: number; name: string; status: string }[]>(supabase.from('group_buys').select('id,name,status').neq('status', '정산완료').order('id', { ascending: false })),
    ])
    return { products, partners, maps, groupBuys }
  })
  const [orders, setOrders] = useState<Order[] | null>(null)
  const [skipped, setSkipped] = useState(0)
  const [existing, setExisting] = useState<Set<string>>(new Set())
  const [edits, setEdits] = useState<Record<string, { product_id: string; unit_qty: string }>>({})
  const [partnerId, setPartnerId] = useState<number | ''>('')
  const [groupBuyId, setGroupBuyId] = useState<number | ''>('')
  const [autoTrace, setAutoTrace] = useState(true)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [result, setResult] = useState<string | null>(null)

  const products = master.data?.products ?? []
  const salesPartners = (master.data?.partners ?? []).filter((p) => p.kind !== '매입처')
  const defaultPartner = salesPartners.find((p) => /스마트스토어|네이버|고메365/.test(p.name))
  const effectivePartner = partnerId || defaultPartner?.id || ''

  const mapOf = useMemo(() => {
    const m = new Map<string, Mapping>()
    for (const x of master.data?.maps ?? []) m.set(x.ext_name, x)
    return m
  }, [master.data])

  async function onFile(file: File | undefined) {
    if (!file) return
    setErr(null); setResult(null); setOrders(null)
    try {
      const { orders, skipped } = await readOrders(file)
      // 이미 가져온 주문 찾기
      const seen = new Set<string>()
      const ids = orders.map((o) => o.orderNo)
      for (let i = 0; i < ids.length; i += 200) {
        const got = await q<{ ext_ref: string }[]>(supabase.from('trade_items').select('ext_ref').in('ext_ref', ids.slice(i, i + 200)))
        got.forEach((g) => seen.add(g.ext_ref))
      }
      setExisting(seen); setOrders(orders); setSkipped(skipped)
    } catch (e) { setErr(friendlyError(e)) }
  }

  const fresh = (orders ?? []).filter((o) => !existing.has(o.orderNo))
  const names = [...new Set(fresh.map((o) => o.extName))]
  const unmapped = names.filter((n) => !mapOf.has(n))

  async function saveMappings() {
    setErr(null)
    const rows = names.filter((n) => edits[n]?.product_id).map((n) => ({
      channel: '스마트스토어', ext_name: n, product_id: Number(edits[n].product_id), unit_qty: Number(edits[n].unit_qty) || 1,
    }))
    if (!rows.length) return setErr('연결할 상품을 골라주세요.')
    try {
      await q(supabase.from('channel_products').upsert(rows, { onConflict: 'channel,ext_name' }))
      setEdits({}); master.reload()
    } catch (e) { setErr(friendlyError(e)) }
  }

  async function createPartner() {
    try {
      await q(supabase.from('partners').insert({ code: 'NAVER', name: '고메365 스마트스토어', kind: '매출처', memo: '스마트스토어 주문 가져오기용' }))
      master.reload()
    } catch (e) { setErr(friendlyError(e)) }
  }

  async function doImport() {
    setErr(null); setResult(null)
    if (!effectivePartner) return setErr('매출을 잡을 거래처를 고르세요.')
    if (unmapped.length) return setErr(`우리 상품과 연결되지 않은 상품이 ${unmapped.length}개 있어요. 아래에서 먼저 연결하세요.`)
    const noDate = fresh.filter((o) => !o.date)
    if (noDate.length) return setErr(`날짜를 읽지 못한 주문이 ${noDate.length}건 있어요 (예: ${noDate[0].orderNo}).`)

    // 이력번호 자동 배정: 먼저 들어온 것부터 (선입선출)
    let traces: TraceStock[] = []
    if (autoTrace) {
      traces = await q<TraceStock[]>(supabase.from('v_stock_by_trace').select('product_id,trace_no,qty,first_in_date').gt('qty', 0)
        .neq('trace_no', '(이력번호 없음)').order('first_in_date'))
    }
    const pickTrace = (pid: number, need: number) => {
      const t = traces.find((x) => x.product_id === pid && x.qty >= need) ?? traces.find((x) => x.product_id === pid && x.qty > 0)
      if (t) t.qty -= need
      return t?.trace_no ?? ''
    }

    const byDate = new Map<string, Order[]>()
    for (const o of fresh) byDate.set(o.date, [...(byDate.get(o.date) ?? []), o])
    setBusy(true)
    let made = 0
    try {
      for (const [date, list] of [...byDate].sort(([a], [b]) => a.localeCompare(b))) {
        const items = list.map((o) => {
          const m = mapOf.get(o.extName)!
          const p = products.find((x) => x.id === m.product_id) as Product
          const qty = Math.round(o.count * Number(m.unit_qty) * 1000) / 1000
          const supply = p.tax_type === '과세' ? Math.round(o.amount / 1.1) : o.amount
          return {
            product_id: p.id, qty, unit_price: Math.round((supply / qty) * 100) / 100, supply_amount: supply, vat: o.amount - supply,
            trace_no: autoTrace ? pickTrace(p.id, qty) : '', ext_ref: o.orderNo, memo: `${o.buyer} · ${o.extName}`.slice(0, 200),
          }
        })
        await q(supabase.rpc('save_trade', { p: {
          kind: '매출', trade_date: date, partner_id: effectivePartner,
          channel: groupBuyId ? '공구' : '스마트스토어', group_buy_id: groupBuyId || null,
          memo: `스마트스토어 주문 ${list.length}건 (가져오기)`, items,
        } }))
        made++
      }
      setResult(`${fresh.length}건의 주문을 날짜별 전표 ${made}장으로 만들었어요.`)
      setOrders(null)
    } catch (e) {
      setErr(`${made}장까지 만들고 멈췄어요: ${friendlyError(e)} — 파일을 다시 올리면 이미 들어간 주문은 건너뛰어요.`)
    } finally { setBusy(false) }
  }

  const total = fresh.reduce((a, o) => a + o.amount, 0)

  return (
    <Page title="스마트스토어 주문 가져오기">
      <p className="help">
        <b>스마트스토어센터 → 판매관리 → 주문통합검색(또는 발주/발송관리) → 엑셀 다운로드</b>로 받은 파일을 올리면
        주문이 <b>날짜별 매출 전표</b>로 들어가고 재고가 빠져요. 같은 주문(상품주문번호)은 두 번 들어가지 않으니 겹쳐서 올려도 괜찮아요.
        취소·반품 주문은 빼고 가져와요.
      </p>
      <Status loading={master.loading} error={master.error} />

      <Card title="1. 파일 올리기">
        <input type="file" accept=".xlsx,.csv" onChange={(e) => onFile(e.target.files?.[0])} />
        <p className="muted small">엑셀에 비밀번호가 걸려 있으면, 엑셀에서 열고 비밀번호 없이 "다른 이름으로 저장"한 파일을 올려주세요.</p>
      </Card>

      {orders && (
        <>
          <div className="stats">
            <Stat label="새 주문" value={`${fresh.length}건`} sub={`${fmtWon(total)}원`} />
            <Stat label="이미 가져온 주문" value={`${orders.length - fresh.length}건`} sub="건너뜀" />
            <Stat label="취소·반품 제외" value={`${skipped}건`} />
            {unmapped.length > 0 && <Stat tone="bad" label="상품 연결 필요" value={`${unmapped.length}개`} />}
          </div>

          {names.length > 0 && (
            <Card title="2. 스마트스토어 상품 ↔ 우리 상품 연결" actions={unmapped.length > 0 ? <button className="primary" onClick={saveMappings}>연결 저장</button> : <span className="badge sale">모두 연결됨</span>}>
              <p className="help">한 번 연결하면 다음부터는 자동이에요. <b>1개당 kg</b>은 스마트스토어에서 1개 팔 때 재고에서 빠질 양이에요 (예: "양갈비 1kg" → 1, "500g×2팩" → 1).</p>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>스마트스토어 상품 / 옵션</th><th style={{ minWidth: 220 }}>우리 상품</th><th className="num" style={{ width: 110 }}>1개당 kg</th></tr></thead>
                  <tbody>
                    {names.map((n) => {
                      const m = mapOf.get(n)
                      const e = edits[n] ?? { product_id: m ? String(m.product_id) : '', unit_qty: m ? String(m.unit_qty) : guessKg(n) }
                      const set = (patch: Partial<typeof e>) => setEdits({ ...edits, [n]: { ...e, ...patch } })
                      return (
                        <tr key={n} className={m ? '' : 'warn-row'}>
                          <td className="wrap">{n}</td>
                          <td><select value={e.product_id} onChange={(ev) => set({ product_id: ev.target.value })}>
                            <option value="">— 연결할 상품 —</option>
                            {products.map((p) => <option key={p.id} value={p.id}>{p.code} {p.name}</option>)}
                          </select></td>
                          <td><input className="num" inputMode="decimal" value={e.unit_qty} onChange={(ev) => set({ unit_qty: ev.target.value })} /></td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              {Object.keys(edits).length > 0 && unmapped.length === 0 && <div className="modal-actions"><span className="spacer" /><button onClick={saveMappings}>바꾼 연결 저장</button></div>}
            </Card>
          )}

          <Card title="3. 가져오기">
            <div className="form-grid">
              <Field label="매출 거래처">
                <select value={effectivePartner} onChange={(e) => setPartnerId(e.target.value ? Number(e.target.value) : '')}>
                  <option value="">— 고르세요 —</option>
                  {salesPartners.map((p) => <option key={p.id} value={p.id}>{p.code} {p.name}</option>)}
                </select>
              </Field>
              <Field label="공구 주문이면 공구 선택">
                <select value={groupBuyId} onChange={(e) => setGroupBuyId(e.target.value ? Number(e.target.value) : '')}>
                  <option value="">— 공구 아님 (일반 스마트스토어) —</option>
                  {(master.data?.groupBuys ?? []).map((g) => <option key={g.id} value={g.id}>{g.name} ({g.status})</option>)}
                </select>
              </Field>
              <label className="check field"><input type="checkbox" checked={autoTrace} onChange={(e) => setAutoTrace(e.target.checked)} /> 이력번호 자동 배정 (먼저 들어온 것부터)</label>
            </div>
            {!defaultPartner && !partnerId && (
              <p className="small">스마트스토어용 거래처가 없어요. <button className="small" onClick={createPartner}>"고메365 스마트스토어" 거래처 만들기</button></p>
            )}
            {err && <div className="alert bad">⚠ {err}</div>}
            <div className="modal-actions">
              <span className="muted">새 주문 {fresh.length}건 · {fmtWon(total)}원</span>
              <span className="spacer" />
              <button className="primary" disabled={busy || fresh.length === 0} onClick={doImport}>{busy ? '가져오는 중…' : `${fresh.length}건 가져오기`}</button>
            </div>
          </Card>

          <Card title="주문 미리보기">
            <div className="table-wrap">
              <table>
                <thead><tr><th>날짜</th><th>상품주문번호</th><th>상품 / 옵션</th><th className="num">개수</th><th className="num">금액</th><th>받는 분</th><th>상태</th></tr></thead>
                <tbody>
                  {orders.slice(0, 300).map((o) => {
                    const dup = existing.has(o.orderNo)
                    const m = mapOf.get(o.extName)
                    return (
                      <tr key={o.orderNo} className={dup ? 'inactive' : ''}>
                        <td>{o.date}</td><td className="mono">{o.orderNo}</td><td className="ellipsis" title={o.extName}>{o.extName}</td>
                        <td className="num">{fmtNum(o.count)}</td><td className="num">{fmtWon(o.amount)}</td><td>{o.buyer}</td>
                        <td>{dup ? '이미 있음' : m ? <span className="badge sale">새 주문</span> : <span className="badge bad">연결 필요</span>}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {orders.length > 300 && <p className="muted small pad">처음 300건만 보여요. 가져오기는 전체가 들어가요.</p>}
          </Card>
        </>
      )}

      {result && <div className="alert good">✅ {result} <Link to="/trades">전표 목록 보기 →</Link></div>}
      {!orders && !result && err && <div className="alert bad">⚠ {err}</div>}
    </Page>
  )
}

/** 상품명에서 kg 추정: "1kg" → 1, "500g" → 0.5, "500g x 2" → 1 */
function guessKg(name: string): string {
  const m = name.match(/(\d+(?:\.\d+)?)\s*(kg|g)\b/i)
  if (!m) return '1'
  let kg = Number(m[1]) / (m[2].toLowerCase() === 'g' ? 1000 : 1)
  const times = name.match(/[x×*]\s*(\d+)/i)
  if (times) kg *= Number(times[1])
  return String(Math.round(kg * 1000) / 1000)
}
