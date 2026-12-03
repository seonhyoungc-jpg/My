import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Card, Field, KindBadge, Page, Status } from '../components/ui'
import {
  friendlyError, loadPartners, loadProducts, partnersFor, Product, q, supabase, TradeKind, useLoad,
} from '../lib/db'
import { fmtNum, fmtWon, today } from '../lib/format'

interface Line {
  productText: string // "L001 양갈비 프렌치랙" — 입력칸 글자
  product_id: number | null
  trace_no: string
  box_qty: string
  qty: string
  unit_price: string
  memo: string
  ext_ref?: string | null // 스마트스토어 상품주문번호 (가져온 거래)
}
const blankLine = (): Line => ({ productText: '', product_id: null, trace_no: '', box_qty: '', qty: '', unit_price: '', memo: '' })
const CHANNELS = ['도매', '스마트스토어', '공구', '기타'] as const
type Channel = typeof CHANNELS[number]
const KINDS: TradeKind[] = ['매출', '매입', '매출반품', '매입반품']

interface StockTrace { product_id: number; trace_no: string; qty: number }

export function TradeFormPage() {
  const { id } = useParams()
  const [sp] = useSearchParams()
  const nav = useNavigate()
  const editId = id ? Number(id) : null

  const master = useLoad(async () => {
    const [products, partners, traces, groupBuys] = await Promise.all([
      loadProducts(true),
      loadPartners(true),
      q<StockTrace[]>(supabase.from('v_stock_by_trace').select('product_id,trace_no,qty').gt('qty', 0)),
      q<{ id: number; name: string; status: string }[]>(supabase.from('group_buys').select('id,name,status').order('id', { ascending: false })),
    ])
    return { products, partners, traces, groupBuys }
  })

  const [kind, setKind] = useState<TradeKind>((sp.get('kind') as TradeKind) || '매출')
  const [date, setDate] = useState(today())
  const [partnerId, setPartnerId] = useState<number | ''>('')
  const [memo, setMemo] = useState('')
  const [channel, setChannel] = useState<Channel>((sp.get('channel') as Channel) || '도매')
  const [groupBuyId, setGroupBuyId] = useState<number | ''>(sp.get('gb') ? Number(sp.get('gb')) : '')
  const [lines, setLines] = useState<Line[]>([blankLine()])
  const [tradeNo, setTradeNo] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  // 수정 모드: 기존 거래 불러오기
  useEffect(() => {
    if (!editId || !master.data) return
    ;(async () => {
      try {
        const t = await q<{ trade_no: string; kind: TradeKind; trade_date: string; partner_id: number; memo: string | null; channel: Channel; group_buy_id: number | null }>(
          supabase.from('trades').select('*').eq('id', editId).single())
        const items = await q<{ product_id: number; trace_no: string | null; box_qty: number; qty: number; unit_price: number; memo: string | null; ext_ref: string | null }[]>(
          supabase.from('trade_items').select('*').eq('trade_id', editId).order('line_no'))
        setTradeNo(t.trade_no); setKind(t.kind); setDate(t.trade_date); setPartnerId(t.partner_id); setMemo(t.memo ?? ''); setChannel(t.channel); setGroupBuyId(t.group_buy_id ?? '')
        setLines(items.map((it) => {
          const p = master.data!.products.find((x) => x.id === it.product_id)
          return {
            productText: p ? `${p.code} ${p.name}` : String(it.product_id), product_id: it.product_id,
            trace_no: it.trace_no ?? '', box_qty: it.box_qty ? String(it.box_qty) : '', qty: String(it.qty),
            unit_price: String(it.unit_price), memo: it.memo ?? '', ext_ref: it.ext_ref,
          }
        }))
      } catch (e) { setErr(friendlyError(e)) }
    })()
  }, [editId, master.data])

  const products = master.data?.products ?? []
  const partners = useMemo(() => partnersFor(kind, master.data?.partners ?? []), [kind, master.data])
  const isBuy = kind.startsWith('매입')
  const productById = (pid: number | null) => products.find((p) => p.id === pid)

  function update(i: number, patch: Partial<Line>) {
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)))
  }
  function pickProduct(i: number, text: string) {
    const code = text.split(' ')[0]
    const p: Product | undefined = products.find((x) => x.code === code) ?? products.find((x) => x.name === text)
    const patch: Partial<Line> = { productText: text, product_id: p?.id ?? null }
    if (p && !lines[i].unit_price) patch.unit_price = String(isBuy ? p.buy_price : p.sell_price)
    if (p) patch.productText = `${p.code} ${p.name}`
    update(i, patch)
  }

  const calc = (l: Line) => {
    const p = productById(l.product_id)
    const supply = Math.round((Number(l.qty) || 0) * (Number(l.unit_price) || 0))
    const vat = p?.tax_type === '과세' ? Math.round(supply * 0.1) : 0
    return { supply, vat }
  }
  const totals = lines.reduce(
    (a, l) => { const c = calc(l); return { qty: a.qty + (Number(l.qty) || 0), box: a.box + (Number(l.box_qty) || 0), supply: a.supply + c.supply, vat: a.vat + c.vat } },
    { qty: 0, box: 0, supply: 0, vat: 0 },
  )

  async function save(thenPrint: boolean) {
    setErr(null)
    if (!partnerId) return setErr('거래처를 고르세요.')
    if (!isBuy && channel === '공구' && !groupBuyId) return setErr('어느 공구인지 고르세요. (없으면 [판매 채널 → 공구]에서 먼저 만드세요)')
    const filled = lines.filter((l) => l.productText.trim() || l.qty)
    if (filled.length === 0) return setErr('품목을 한 줄 이상 입력하세요.')
    for (const [i, l] of filled.entries()) {
      if (!l.product_id) return setErr(`${i + 1}번째 줄: 목록에 있는 상품을 고르세요.`)
      if (!(Number(l.qty) > 0)) return setErr(`${i + 1}번째 줄: 수량을 입력하세요.`)
    }
    // 재고보다 많이 내보내면 경고 (막지는 않음)
    if (!isBuy || kind === '매입반품') {
      const stock = master.data?.traces ?? []
      for (const l of filled) {
        if (!l.trace_no) continue
        const have = stock.find((s) => s.product_id === l.product_id && s.trace_no === l.trace_no)?.qty ?? 0
        if (Number(l.qty) > have && !editId &&
            !confirm(`${l.productText} / 이력번호 ${l.trace_no}\n재고 ${fmtNum(have)} 보다 많이(${l.qty}) 나갑니다. 그래도 저장할까요?`)) return
      }
    }
    setSaving(true)
    try {
      const newId = await q<number>(supabase.rpc('save_trade', {
        p: {
          id: editId, kind, trade_date: date, partner_id: partnerId, memo: memo || null,
          channel: isBuy ? '도매' : channel, group_buy_id: groupBuyId || null,
          items: filled.map((l) => ({
            product_id: l.product_id, trace_no: l.trace_no, box_qty: l.box_qty || 0, qty: l.qty,
            unit_price: l.unit_price || 0, memo: l.memo, ext_ref: l.ext_ref ?? null,
          })),
        },
      }))
      if (thenPrint) nav(`/print/trade/${newId}`)
      else if (editId) nav('/trades')
      else {
        // 연속 입력: 같은 종류·날짜 유지, 나머지 비우기
        setLines([blankLine()]); setMemo(''); setPartnerId('')
        setErr(null)
        alert('저장했습니다.')
        master.reload()
      }
    } catch (e) {
      setErr(friendlyError(e))
    } finally {
      setSaving(false)
    }
  }

  async function remove() {
    if (!editId || !confirm(`거래 ${tradeNo}를 삭제할까요? 재고와 잔액이 되돌아갑니다.`)) return
    try {
      await q(supabase.from('trades').delete().eq('id', editId))
      nav('/trades')
    } catch (e) { setErr(friendlyError(e)) }
  }

  const selectedPartner = master.data?.partners.find((p) => p.id === partnerId)

  return (
    <Page title={editId ? `거래 수정 ${tradeNo ?? ''}` : '매출·매입 입력'}>
      <Status loading={master.loading} error={master.error} />
      <Card>
        <div className="kind-tabs">
          {KINDS.map((k) => (
            <button key={k} className={kind === k ? 'on' : ''} onClick={() => { setKind(k); setPartnerId('') }}>
              <KindBadge kind={k} />
            </button>
          ))}
        </div>
        <div className="form-grid">
          <Field label="날짜"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label={isBuy ? '매입처' : '매출처'}>
            <select value={partnerId} onChange={(e) => setPartnerId(e.target.value ? Number(e.target.value) : '')}>
              <option value="">— 고르세요 —</option>
              {partners.map((p) => <option key={p.id} value={p.id}>{p.code} {p.name}</option>)}
            </select>
          </Field>
          {!isBuy && (
            <Field label="판매 채널">
              <select value={channel} onChange={(e) => setChannel(e.target.value as Channel)}>
                {CHANNELS.map((c) => <option key={c}>{c}</option>)}
              </select>
            </Field>
          )}
          {!isBuy && channel === '공구' && (
            <Field label="공구">
              <select value={groupBuyId} onChange={(e) => setGroupBuyId(e.target.value ? Number(e.target.value) : '')}>
                <option value="">— 고르세요 —</option>
                {(master.data?.groupBuys ?? []).filter((g) => g.status !== '정산완료' || g.id === groupBuyId)
                  .map((g) => <option key={g.id} value={g.id}>{g.name} ({g.status})</option>)}
              </select>
            </Field>
          )}
          <Field label="메모" wide><input value={memo} onChange={(e) => setMemo(e.target.value)} /></Field>
        </div>
        {selectedPartner && partners.length > 0 && (
          <p className="muted small">{selectedPartner.biz_no ?? '사업자번호 없음'} · {selectedPartner.phone ?? ''}</p>
        )}
      </Card>

      <Card title="품목">
        <datalist id="product-list">
          {products.map((p) => <option key={p.id} value={`${p.code} ${p.name}`}>{p.origin} {p.tax_type}</option>)}
        </datalist>
        <div className="table-wrap">
          <table className="entry">
            <thead>
              <tr>
                <th style={{ width: 28 }}>#</th>
                <th style={{ minWidth: 190 }}>상품</th>
                <th style={{ minWidth: 150 }}>이력번호</th>
                <th className="num" style={{ width: 70 }}>박스</th>
                <th className="num" style={{ width: 90 }}>수량(kg)</th>
                <th className="num" style={{ width: 100 }}>단가</th>
                <th className="num">공급가액</th>
                <th className="num">부가세</th>
                <th style={{ width: 32 }} />
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => {
                const c = calc(l)
                const traceOptions = (master.data?.traces ?? []).filter((t) => t.product_id === l.product_id)
                return (
                  <tr key={i}>
                    <td className="muted">{i + 1}</td>
                    <td><input list="product-list" value={l.productText} placeholder="코드나 이름" onChange={(e) => pickProduct(i, e.target.value)} /></td>
                    <td>
                      <input list={`trace-${i}`} value={l.trace_no} placeholder={isBuy && kind === '매입' ? '새 이력번호' : '재고에서 선택'}
                        onChange={(e) => update(i, { trace_no: e.target.value })} />
                      <datalist id={`trace-${i}`}>
                        {traceOptions.map((t) => <option key={t.trace_no} value={t.trace_no}>재고 {fmtNum(t.qty)}</option>)}
                      </datalist>
                    </td>
                    <td><input inputMode="decimal" className="num" value={l.box_qty} onChange={(e) => update(i, { box_qty: e.target.value })} /></td>
                    <td><input inputMode="decimal" className="num" value={l.qty} onChange={(e) => update(i, { qty: e.target.value })} /></td>
                    <td><input inputMode="decimal" className="num" value={l.unit_price} onChange={(e) => update(i, { unit_price: e.target.value })} /></td>
                    <td className="num">{fmtWon(c.supply)}</td>
                    <td className="num">{fmtWon(c.vat)}</td>
                    <td><button className="ghost small" aria-label="줄 삭제" onClick={() => setLines(lines.length > 1 ? lines.filter((_, j) => j !== i) : [blankLine()])}>✕</button></td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={3}><button className="ghost" onClick={() => setLines([...lines, blankLine()])}>+ 줄 추가</button></td>
                <td className="num">{fmtNum(totals.box)}</td>
                <td className="num">{fmtNum(totals.qty)}</td>
                <td />
                <td className="num">{fmtWon(totals.supply)}</td>
                <td className="num">{fmtWon(totals.vat)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
        <div className="grand">합계 <strong>{fmtWon(totals.supply + totals.vat)}</strong> 원</div>
        {err && <div className="alert bad">⚠ {err}</div>}
        <div className="modal-actions">
          {editId && <button className="danger" onClick={remove}>거래 삭제</button>}
          <span className="spacer" />
          <button className="ghost" onClick={() => nav('/trades')}>목록</button>
          <button disabled={saving} onClick={() => save(false)}>{editId ? '수정 저장' : '저장 후 계속 입력'}</button>
          <button className="primary" disabled={saving} onClick={() => save(true)}>저장 후 명세서 출력</button>
        </div>
      </Card>
    </Page>
  )
}
