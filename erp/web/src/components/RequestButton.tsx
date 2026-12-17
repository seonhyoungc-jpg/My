import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { friendlyError, q, supabase, useLoad } from '../lib/db'
import { Modal } from './ui'

interface Req { id: number; page: string | null; page_title: string | null; content: string; status: '대기' | '완료'; created_at: string }

function safeDecode(s: string) {
  try { return decodeURIComponent(s) } catch { return s }
}

/**
 * 화면 오른쪽 아래 "✏️ 수정 요청" 버튼.
 * 쓰다가 바꾸고 싶은 점을 그 화면에서 바로 적어두고, 모아서 복사해 Claude에게 붙여넣으면 고쳐줍니다.
 */
export function RequestButton() {
  const loc = useLocation()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [showDone, setShowDone] = useState(false)
  const { data, error, reload } = useLoad(() =>
    q<Req[]>(supabase.from('change_requests').select('*').order('created_at', { ascending: false }).limit(200)))
  const list = data ?? []
  const waiting = list.filter((r) => r.status === '대기')
  const here = safeDecode(loc.pathname + loc.search)
  const title = () => document.querySelector('.page-head h1, .hero h1')?.textContent?.trim() ?? ''

  async function add() {
    if (!text.trim()) return
    setBusy(true); setMsg(null)
    try {
      await q(supabase.from('change_requests').insert({ page: here, page_title: here === '/' ? '홈' : title(), content: text.trim() }))
      setText(''); setMsg('적어 뒀어요 ✅'); reload()
    } catch (e) { setMsg(friendlyError(e)) } finally { setBusy(false) }
  }
  async function toggle(r: Req) {
    const done = r.status === '대기'
    try { await q(supabase.from('change_requests').update({ status: done ? '완료' : '대기', done_at: done ? new Date().toISOString() : null }).eq('id', r.id)); reload() }
    catch (e) { alert(friendlyError(e)) }
  }
  async function remove(r: Req) {
    if (!confirm('이 요청을 지울까요?')) return
    try { await q(supabase.from('change_requests').delete().eq('id', r.id)); reload() }
    catch (e) { alert(friendlyError(e)) }
  }
  async function copyAll() {
    const body = waiting.slice().reverse()
      .map((r, i) => `${i + 1}. [${r.page_title || r.page || ''}] ${r.content}`).join('\n')
    const all = `born&co 유통관리 수정 요청 (${waiting.length}건)\n${body}`
    try { await navigator.clipboard.writeText(all); setMsg('복사했어요! Claude 채팅창에 붙여넣기(⌘V) 하세요 📋') }
    catch { prompt('아래 글을 복사해서 Claude에게 보내세요', all) }
  }

  const shown = showDone ? list : waiting
  return (
    <>
      <button className="req-fab" onClick={() => { setOpen(true); setMsg(null); reload() }}>
        ✏️ 수정 요청 <span className="req-count">{waiting.length}</span>
      </button>
      {open && (
        <Modal title="✏️ 수정 요청" onClose={() => setOpen(false)}>
          <p className="help">쓰다가 <b>"이건 이렇게 바뀌면 좋겠다"</b> 싶은 걸 편하게 적어 두세요. 지금 보는 화면(<b>{here === '/' ? '홈' : title() || here}</b>)도 같이 기록돼요.<br />
            다 모이면 <b>"모두 복사"</b> → Claude 채팅에 붙여넣기 하면 한 번에 고쳐 드려요.</p>
          <textarea rows={3} autoFocus value={text} placeholder="예: 매출 입력할 때 단가 칸 글씨를 더 크게 해줘"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) add() }} />
          <div className="modal-actions">
            {msg && <span className="muted">{msg}</span>}
            <span className="spacer" />
            <button className="primary" disabled={busy || !text.trim()} onClick={add}>{busy ? '저장 중…' : '요청 적기'}</button>
          </div>

          <div className="req-head">
            <h3>적어 둔 요청 {waiting.length}건</h3>
            <label className="check small"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> 끝난 것도 보기</label>
            <span className="spacer" />
            <button className="small" disabled={!waiting.length} onClick={copyAll}>📋 모두 복사</button>
          </div>
          {error && <div className="alert bad">⚠ {error}</div>}
          <ul className="req-list">
            {shown.map((r) => (
              <li key={r.id} className={r.status === '완료' ? 'done' : ''}>
                <label className="check"><input type="checkbox" checked={r.status === '완료'} onChange={() => toggle(r)} title="고쳐졌으면 체크" /></label>
                <div>
                  <div>{r.content}</div>
                  <small className="muted">{r.page_title || r.page} · {r.created_at.slice(0, 10)}</small>
                </div>
                <button className="ghost small" onClick={() => remove(r)} aria-label="지우기">✕</button>
              </li>
            ))}
            {shown.length === 0 && <li className="muted">아직 적어 둔 요청이 없어요.</li>}
          </ul>
        </Modal>
      )}
    </>
  )
}
