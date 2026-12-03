import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Card, DateRange, Field, KindBadge, Page, Stat, Status } from '../components/ui'
import { friendlyError, loadPartners, q, supabase, useLoad } from '../lib/db'
import { downloadCsv, fmtWon, monthStart, today } from '../lib/format'

// ---------------------------------------------------------------- 수금·지급
interface PaymentRow { id: number; pay_date: string; kind: '수금' | '지급'; partner_id: number; amount: number; method: string; memo: string | null; partners: { name: string } }

export function PaymentsPage() {
  const [from, setFrom] = useState(monthStart())
  const [to, setTo] = useState(today())
  const partners = useLoad(() => loadPartners(true))
  const list = useLoad(() => q<PaymentRow[]>(supabase.from('payments').select('*, partners(name)')
    .gte('pay_date', from).lte('pay_date', to).order('pay_date', { ascending: false }).order('id', { ascending: false })), [from, to])
  const [form, setForm] = useState({ pay_date: today(), kind: '수금' as '수금' | '지급', partner_id: '', amount: '', method: '계좌이체', memo: '' })
  const [err, setErr] = useState<string | null>(null)

  const pList = (partners.data ?? []).filter((p) => p.kind === '공통' || p.kind === (form.kind === '수금' ? '매출처' : '매입처'))

  async function add() {
    setErr(null)
    if (!form.partner_id) return setErr('거래처를 고르세요.')
    if (!Number(form.amount)) return setErr('금액을 입력하세요.')
    try {
      await q(supabase.from('payments').insert({ ...form, partner_id: Number(form.partner_id), amount: Number(form.amount), memo: form.memo || null }))
      setForm({ ...form, partner_id: '', amount: '', memo: '' })
      list.reload()
    } catch (e) { setErr(friendlyError(e)) }
  }
  async function del(r: PaymentRow) {
    if (!confirm(`${r.pay_date} ${r.partners.name} ${r.kind} ${fmtWon(r.amount)}원을 삭제할까요?`)) return
    try { await q(supabase.from('payments').delete().eq('id', r.id)); list.reload() } catch (e) { alert(friendlyError(e)) }
  }

  const rows = list.data ?? []
  const total = (k: string) => rows.filter((r) => r.kind === k).reduce((a, r) => a + Number(r.amount), 0)

  return (
    <Page title="입금 · 출금">
      <p className="help">거래처에서 돈을 받으면 <b>수금</b>, 매입처에 돈을 보내면 <b>지급</b>. 여기 적어야 미수금·미지급이 줄어듭니다.</p>
      <Card title="새로 적기">
        <div className="kind-tabs">
          {(['수금', '지급'] as const).map((k) => (
            <button key={k} className={form.kind === k ? 'on' : ''} onClick={() => setForm({ ...form, kind: k, partner_id: '' })}><KindBadge kind={k} /></button>
          ))}
        </div>
        <div className="form-grid">
          <Field label="날짜"><input type="date" value={form.pay_date} onChange={(e) => setForm({ ...form, pay_date: e.target.value })} /></Field>
          <Field label="거래처">
            <select value={form.partner_id} onChange={(e) => setForm({ ...form, partner_id: e.target.value })}>
              <option value="">— 고르세요 —</option>
              {pList.map((p) => <option key={p.id} value={p.id}>{p.code} {p.name}</option>)}
            </select>
          </Field>
          <Field label="금액"><input inputMode="numeric" className="num" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value.replace(/[^\d-]/g, '') })} /></Field>
          <Field label="방법">
            <select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>
              {['계좌이체', '현금', '카드', '어음', '상계', '기타'].map((m) => <option key={m}>{m}</option>)}
            </select>
          </Field>
          <Field label="메모" wide><input value={form.memo} onChange={(e) => setForm({ ...form, memo: e.target.value })} /></Field>
        </div>
        {form.amount && <p className="muted small">{fmtWon(form.amount)}원</p>}
        {err && <div className="alert bad">⚠ {err}</div>}
        <div className="modal-actions"><span className="spacer" /><button className="primary" onClick={add}>저장</button></div>
      </Card>

      <Card title="내역" actions={<DateRange from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t) }} />}>
        <div className="summary-line"><span>수금 <strong>{fmtWon(total('수금'))}</strong></span><span>지급 <strong>{fmtWon(total('지급'))}</strong></span></div>
        <Status loading={list.loading} error={list.error} />
        <div className="table-wrap">
          <table>
            <thead><tr><th>날짜</th><th>구분</th><th>거래처</th><th>방법</th><th className="num">금액</th><th>메모</th><th /></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.pay_date}</td><td><KindBadge kind={r.kind} /></td><td>{r.partners.name}</td><td>{r.method}</td>
                  <td className="num">{fmtWon(r.amount)}</td><td>{r.memo}</td>
                  <td><button className="ghost small" onClick={() => del(r)}>삭제</button></td>
                </tr>
              ))}
              {!list.loading && rows.length === 0 && <tr><td colSpan={7} className="empty">이 기간에 내역이 없습니다.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </Page>
  )
}

// ---------------------------------------------------------------- 미수금·미지급
interface BalanceRow { partner_id: number; code: string; name: string; kind: string; phone: string | null; credit_limit: number | null; is_active: boolean; balance: number; sales: number; sales_return: number; received: number; purchases: number; purchase_return: number; paid: number; last_date: string | null }

export function BalancesPage() {
  const nav = useNavigate()
  const [tab, setTab] = useState<'미수' | '미지급' | '전체'>('미수')
  const { data, error, loading } = useLoad(() => q<BalanceRow[]>(supabase.from('v_partner_balance').select('*').order('code')))
  const all = data ?? []
  const rows = all.filter((r) => tab === '전체' ? true : tab === '미수' ? r.balance > 0 : r.balance < 0)
    .sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance))
  const recv = all.filter((r) => r.balance > 0).reduce((a, r) => a + Number(r.balance), 0)
  const pay = all.filter((r) => r.balance < 0).reduce((a, r) => a - Number(r.balance), 0)

  return (
    <Page title="미수금 · 미지급">
      <div className="stats">
        <Stat label="받을 돈 (미수금)" value={`${fmtWon(recv)}원`} />
        <Stat label="줄 돈 (미지급)" value={`${fmtWon(pay)}원`} />
      </div>
      <div className="toolbar">
        <div className="kind-tabs">
          {(['미수', '미지급', '전체'] as const).map((k) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{k}</button>)}
        </div>
        <button className="ghost" onClick={() => downloadCsv('거래처잔액.csv', ['코드', '거래처', '구분', '전화', '매출', '매출반품', '수금', '매입', '매입반품', '지급', '잔액(+받을/-줄)', '최근거래'],
          rows.map((r) => [r.code, r.name, r.kind, r.phone, r.sales, r.sales_return, r.received, r.purchases, r.purchase_return, r.paid, r.balance, r.last_date]))}>엑셀 받기</button>
      </div>
      <Status loading={loading} error={error} />
      <div className="table-wrap">
        <table>
          <thead><tr><th>거래처</th><th>구분</th><th>전화</th><th className="num">받을 돈</th><th className="num">줄 돈</th><th>최근 거래</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => {
              const over = r.credit_limit && r.balance > r.credit_limit
              return (
                <tr key={r.partner_id} className="click" onClick={() => nav(`/ledger/${r.partner_id}`)}>
                  <td>{r.name} {over && <span className="badge bad">한도 초과</span>}</td><td>{r.kind}</td><td>{r.phone}</td>
                  <td className="num">{r.balance > 0 ? fmtWon(r.balance) : ''}</td>
                  <td className="num">{r.balance < 0 ? fmtWon(-r.balance) : ''}</td>
                  <td>{r.last_date}</td><td><span className="btn ghost small">장부 →</span></td>
                </tr>
              )
            })}
            {!loading && rows.length === 0 && <tr><td colSpan={7} className="empty">해당하는 거래처가 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>
    </Page>
  )
}

// ---------------------------------------------------------------- 거래처별 장부
interface LedgerRow { partner_id: number; entry_date: string; source: string; source_id: number; kind: string; ref_no: string; amount: number; delta: number; balance: number; memo: string | null }

export function LedgerPage() {
  const { partnerId } = useParams()
  const nav = useNavigate()
  const [from, setFrom] = useState(monthStart(new Date(new Date().getFullYear(), new Date().getMonth() - 2, 1)))
  const [to, setTo] = useState(today())
  const partners = useLoad(() => loadPartners())
  const pid = partnerId ? Number(partnerId) : null
  const { data, error, loading } = useLoad(async () => {
    if (!pid) return null
    return q<LedgerRow[]>(supabase.from('v_ledger').select('*').eq('partner_id', pid).lte('entry_date', to)
      .order('entry_date').order('created_at').order('source').order('source_id'))
  }, [pid, to])
  const partner = partners.data?.find((p) => p.id === pid)

  const { carry, rows } = useMemo(() => {
    const all = data ?? []
    const before = all.filter((r) => r.entry_date < from)
    return {
      carry: before.length ? before[before.length - 1].balance : Number(partner?.opening_balance ?? 0),
      rows: all.filter((r) => r.entry_date >= from),
    }
  }, [data, from, partner])

  return (
    <Page title="거래처별 장부" actions={pid ? <button className="ghost" onClick={() => window.print()}>인쇄</button> : null}>
      <div className="toolbar">
        <select value={pid ?? ''} onChange={(e) => nav(`/ledger/${e.target.value}`)} aria-label="거래처">
          <option value="">— 거래처 고르기 —</option>
          {(partners.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.code} {p.name}</option>)}
        </select>
        <DateRange from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t) }} />
      </div>
      <Status loading={loading} error={error} />
      {pid && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>날짜</th><th>구분</th><th>번호/방법</th><th className="num">늘어남</th><th className="num">줄어듦</th><th className="num">잔액</th><th>메모</th></tr></thead>
            <tbody>
              <tr className="carry"><td>{from}</td><td colSpan={4}>전기 이월</td><td className="num">{fmtWon(carry)}</td><td /></tr>
              {rows.map((r) => (
                <tr key={`${r.source}${r.source_id}`} className={r.source === '거래' ? 'click' : ''}
                    onClick={() => r.source === '거래' && nav(`/trades/${r.source_id}`)}>
                  <td>{r.entry_date}</td><td><KindBadge kind={r.kind} /></td><td className="mono">{r.ref_no}</td>
                  <td className="num">{r.delta > 0 ? fmtWon(r.delta) : ''}</td>
                  <td className="num">{r.delta < 0 ? fmtWon(-r.delta) : ''}</td>
                  <td className="num"><b>{fmtWon(r.balance)}</b></td><td>{r.memo}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small pad">잔액이 + 이면 {partner?.name}에게 받을 돈, - 이면 줄 돈입니다.</p>
        </div>
      )}
      {!pid && <p className="help">거래처를 고르면 날짜별로 거래·입금 내역과 잔액이 나옵니다. <Link to="/balances">미수금 목록</Link>에서 눌러도 됩니다.</p>}
    </Page>
  )
}
