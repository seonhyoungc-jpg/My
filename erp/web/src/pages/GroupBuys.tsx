import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Field, Modal, Page, Stat, Status } from '../components/ui'
import { friendlyError, loadPartners, q, supabase, useLoad } from '../lib/db'
import { downloadCsv, fmtNum, fmtWon, today } from '../lib/format'

interface GB {
  id: number; name: string; leader_partner_id: number | null; leader_name: string | null; start_date: string | null; end_date: string | null
  commission_rate: number; status: string; memo: string | null
  trade_count: number; qty: number; sales: number; cost: number; profit: number; commission: number; net_profit: number
}
type Form = { id?: number; name: string; leader_partner_id: string; start_date: string; end_date: string; commission_rate: string; status: string; memo: string }
const STATUSES = ['준비', '진행', '마감', '정산완료']

export function GroupBuysPage() {
  const nav = useNavigate()
  const { data, error, loading, reload } = useLoad(() => q<GB[]>(supabase.from('v_group_buy_summary').select('*').order('id', { ascending: false })))
  const partners = useLoad(() => loadPartners(true))
  const [form, setForm] = useState<Form | null>(null)
  const [detail, setDetail] = useState<GB | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const rows = data ?? []
  const active = rows.filter((r) => r.status === '진행')
  const unsettled = rows.filter((r) => r.status === '마감')

  function openNew() {
    setErr(null)
    setForm({ name: '', leader_partner_id: '', start_date: today(), end_date: '', commission_rate: '0', status: '준비', memo: '' })
  }
  function openEdit(g: GB) {
    setErr(null)
    setForm({ id: g.id, name: g.name, leader_partner_id: g.leader_partner_id ? String(g.leader_partner_id) : '', start_date: g.start_date ?? '',
      end_date: g.end_date ?? '', commission_rate: String(g.commission_rate), status: g.status, memo: g.memo ?? '' })
  }
  async function save() {
    if (!form) return
    if (!form.name.trim()) return setErr('공구 이름을 입력하세요.')
    const payload = {
      name: form.name.trim(), leader_partner_id: form.leader_partner_id ? Number(form.leader_partner_id) : null,
      start_date: form.start_date || null, end_date: form.end_date || null, commission_rate: Number(form.commission_rate) || 0,
      status: form.status, memo: form.memo || null,
    }
    try {
      if (form.id) await q(supabase.from('group_buys').update(payload).eq('id', form.id))
      else await q(supabase.from('group_buys').insert(payload))
      setForm(null); reload()
    } catch (e) { setErr(friendlyError(e)) }
  }
  async function remove() {
    if (!form?.id || !confirm(`공구 "${form.name}"를 삭제할까요?`)) return
    try { await q(supabase.from('group_buys').delete().eq('id', form.id)); setForm(null); reload() }
    catch (e) { setErr(friendlyError(e).replace('"사용 안 함"으로 바꾸세요', '상태를 "정산완료"로 두세요')) }
  }

  return (
    <Page title="공구" actions={<button className="primary" onClick={openNew}>+ 새 공구</button>}>
      <p className="help">
        공구마다 <b>진행자·기간·수수료율</b>을 적어두고, 매출을 입력할 때 채널을 <b>공구</b>로 고르면 여기로 모여요.
        스마트스토어 공구 링크로 판 것도 <Link to="/smartstore">스마트스토어 주문 가져오기</Link>에서 공구를 고르면 함께 잡혀요.
        <br />순이익 = 매출 − 원가 − 진행자 수수료(매출 × 수수료율)
      </p>
      <div className="stats">
        <Stat label="진행 중인 공구" value={`${active.length}개`} />
        <Stat label="마감 후 정산 안 한 공구" value={`${unsettled.length}개`} sub={unsettled.length ? `수수료 ${fmtWon(unsettled.reduce((a, r) => a + Number(r.commission), 0))}원` : undefined} />
      </div>
      <div className="toolbar">
        <button className="ghost" onClick={() => downloadCsv('공구.csv', ['공구', '진행자', '시작', '끝', '상태', '거래 수', '수량', '매출', '원가', '이익', '수수료율', '수수료', '순이익'],
          rows.map((r) => [r.name, r.leader_name, r.start_date, r.end_date, r.status, r.trade_count, r.qty, r.sales, r.cost, r.profit, r.commission_rate, r.commission, r.net_profit]))}>엑셀 받기</button>
      </div>
      <Status loading={loading} error={error} />
      <div className="table-wrap">
        <table>
          <thead><tr><th>공구</th><th>진행자</th><th>기간</th><th>상태</th><th className="num">매출</th><th className="num">이익</th><th className="num">수수료</th><th className="num">순이익</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="click" onClick={() => setDetail(r)}>
                <td><b>{r.name}</b></td><td>{r.leader_name}</td>
                <td className="small">{r.start_date ?? ''} ~ {r.end_date ?? ''}</td>
                <td><span className={`badge ${r.status === '진행' ? 'sale' : r.status === '마감' ? 'warn' : ''}`}>{r.status}</span></td>
                <td className="num">{fmtWon(r.sales)}</td><td className="num">{fmtWon(r.profit)}</td>
                <td className="num">{fmtWon(r.commission)} <span className="muted small">({fmtNum(r.commission_rate)}%)</span></td>
                <td className={`num ${r.net_profit < 0 ? 'neg-text' : ''}`}><b>{fmtWon(r.net_profit)}</b></td>
                <td className="nowrap" onClick={(e) => e.stopPropagation()}>
                  <button className="small" onClick={() => nav(`/trades/new?kind=매출&channel=공구&gb=${r.id}`)}>+ 매출</button>
                  <button className="small ghost" onClick={() => openEdit(r)}>수정</button>
                </td>
              </tr>
            ))}
            {!loading && rows.length === 0 && <tr><td colSpan={9} className="empty">아직 공구가 없어요. "+ 새 공구"를 누르세요.</td></tr>}
          </tbody>
        </table>
      </div>

      {form && (
        <Modal title={form.id ? '공구 수정' : '새 공구'} onClose={() => setForm(null)}>
          <div className="form-grid">
            <Field label="공구 이름 *" wide><input value={form.name} placeholder="예: 12월 양갈비 공구 (OO님)" onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label="진행자 (거래처)">
              <select value={form.leader_partner_id} onChange={(e) => setForm({ ...form, leader_partner_id: e.target.value })}>
                <option value="">— 없음 / 직접 진행 —</option>
                {(partners.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.code} {p.name}</option>)}
              </select>
            </Field>
            <Field label="수수료율 (%)"><input inputMode="decimal" className="num" value={form.commission_rate} onChange={(e) => setForm({ ...form, commission_rate: e.target.value })} /></Field>
            <Field label="시작일"><input type="date" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} /></Field>
            <Field label="마감일"><input type="date" value={form.end_date} onChange={(e) => setForm({ ...form, end_date: e.target.value })} /></Field>
            <Field label="상태"><select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select></Field>
            <Field label="메모" wide><textarea rows={2} value={form.memo} onChange={(e) => setForm({ ...form, memo: e.target.value })} /></Field>
          </div>
          <p className="muted small">진행자가 목록에 없으면 [기초 → 거래처]에서 구분 "공통"으로 먼저 등록하세요.</p>
          {err && <div className="alert bad">⚠ {err}</div>}
          <div className="modal-actions">
            {form.id && <button className="danger" onClick={remove}>삭제</button>}
            <span className="spacer" />
            <button className="ghost" onClick={() => setForm(null)}>취소</button>
            <button className="primary" onClick={save}>저장</button>
          </div>
        </Modal>
      )}
      {detail && <GroupBuyDetail g={detail} onClose={() => setDetail(null)} onEdit={() => { openEdit(detail); setDetail(null) }} />}
    </Page>
  )
}

function GroupBuyDetail({ g, onClose, onEdit }: { g: GB; onClose: () => void; onEdit: () => void }) {
  const nav = useNavigate()
  const { data, loading, error } = useLoad(() => q<{ product_name: string; qty: number; sales: number; profit: number }[]>(
    supabase.from('v_profit_lines').select('product_name,qty,sales,profit').eq('group_buy_id', g.id)), [g.id])
  const trades = useLoad(() => q<{ id: number; trade_no: string; trade_date: string; partner_name: string; total_amount: number }[]>(
    supabase.from('v_trades').select('id,trade_no,trade_date,partner_name,total_amount').eq('group_buy_id', g.id).order('trade_date')), [g.id])
  const byProduct = new Map<string, { qty: number; sales: number; profit: number }>()
  for (const r of data ?? []) {
    const x = byProduct.get(r.product_name) ?? { qty: 0, sales: 0, profit: 0 }
    x.qty += Number(r.qty); x.sales += Number(r.sales); x.profit += Number(r.profit)
    byProduct.set(r.product_name, x)
  }
  return (
    <Modal title={g.name} onClose={onClose}>
      <div className="stats">
        <Stat label="매출" value={`${fmtWon(g.sales)}원`} sub={`${fmtNum(g.qty)}kg · 거래 ${g.trade_count}건`} />
        <Stat label={`수수료 (${fmtNum(g.commission_rate)}%)`} value={`${fmtWon(g.commission)}원`} sub={g.leader_name ?? '진행자 없음'} />
        <Stat label="순이익" value={`${fmtWon(g.net_profit)}원`} tone={g.net_profit >= 0 ? 'good' : 'bad'} sub={`이익 ${fmtWon(g.profit)} − 수수료`} />
      </div>
      <Status loading={loading} error={error} />
      <h2 className="sub">상품별</h2>
      <div className="table-wrap">
        <table>
          <thead><tr><th>상품</th><th className="num">수량</th><th className="num">매출</th><th className="num">이익</th></tr></thead>
          <tbody>
            {[...byProduct].map(([name, x]) => <tr key={name}><td>{name}</td><td className="num">{fmtNum(x.qty)}</td><td className="num">{fmtWon(x.sales)}</td><td className="num">{fmtWon(x.profit)}</td></tr>)}
            {!loading && byProduct.size === 0 && <tr><td colSpan={4} className="empty">아직 이 공구로 잡힌 매출이 없어요.</td></tr>}
          </tbody>
        </table>
      </div>
      <h2 className="sub">거래</h2>
      <div className="table-wrap">
        <table>
          <tbody>
            {(trades.data ?? []).map((t) => (
              <tr key={t.id} className="click" onClick={() => nav(`/trades/${t.id}`)}>
                <td>{t.trade_date}</td><td className="mono">{t.trade_no}</td><td>{t.partner_name}</td><td className="num">{fmtWon(t.total_amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="modal-actions">
        <button className="ghost" onClick={onEdit}>공구 정보 수정</button>
        <span className="spacer" />
        <button className="primary" onClick={() => nav(`/trades/new?kind=매출&channel=공구&gb=${g.id}`)}>+ 이 공구로 매출 입력</button>
      </div>
    </Modal>
  )
}
