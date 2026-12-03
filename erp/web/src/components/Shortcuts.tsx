import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { friendlyError, q, supabase, useLoad } from '../lib/db'
import { Modal } from './ui'

interface Shortcut { id: number; path: string; label: string; sort: number }

function safeDecode(s: string) {
  try { return decodeURIComponent(s) } catch { return s }
}

/** 지금 화면의 제목 (예: "매출·매입 입력") — 바로가기 이름 기본값 */
function currentTitle(search: string) {
  const h1 = document.querySelector('.page-head h1')?.textContent?.trim() ?? '바로가기'
  const kind = new URLSearchParams(search).get('kind')
  return kind ? `${kind} ${h1}` : h1
}

/**
 * 예전 프로그램의 ★관리 ★추가 ★삭제 + 바로가기 줄.
 *  ★추가: 지금 보는 화면을 바로가기에 넣기
 *  ★삭제: 지금 보는 화면을 바로가기에서 빼기
 *  ★관리: 이름 바꾸기, 순서 바꾸기, 지우기, 메뉴에서 골라 넣기
 */
export function ShortcutBar({ menu }: { menu: [string, string][] }) {
  const loc = useLocation()
  const nav = useNavigate()
  const { data, error, reload } = useLoad(() =>
    q<Shortcut[]>(supabase.from('shortcuts').select('*').order('sort').order('id')))
  const [managing, setManaging] = useState(false)
  const list = data ?? []
  // 주소 속 한글(?kind=매출)이 %EB.. 로 깨져 저장되지 않게 풀어서 비교·저장
  const here = safeDecode(loc.pathname + loc.search)
  const pinned = list.find((s) => s.path === here)

  async function add(path: string, defaultLabel: string) {
    if (list.some((s) => s.path === path)) return alert('이미 바로가기에 있어요.')
    const label = prompt('바로가기 이름을 정하세요', defaultLabel)?.trim()
    if (!label) return
    try {
      await q(supabase.from('shortcuts').insert({ path, label, sort: Math.max(0, ...list.map((s) => s.sort)) + 1 }))
      reload()
    } catch (e) { alert(friendlyError(e)) }
  }

  async function remove(s: Shortcut, ask = true) {
    if (ask && !confirm(`바로가기 "${s.label}"을(를) 뺄까요?\n(화면이나 데이터는 지워지지 않아요)`)) return
    try { await q(supabase.from('shortcuts').delete().eq('id', s.id)); reload() }
    catch (e) { alert(friendlyError(e)) }
  }

  function removeCurrent() {
    if (pinned) remove(pinned)
    else if (list.length === 0) alert('지울 바로가기가 없어요.')
    else setManaging(true) // 지금 화면이 바로가기에 없으면 관리 창에서 고르게
  }

  return (
    <div className="shortcut-bar no-print">
      <div className="shortcut-list">
        {list.map((s) => (
          <button key={s.id} className={`chip ${s.path === here ? 'on' : ''}`} onClick={() => nav(s.path)}>{s.label}</button>
        ))}
        {list.length === 0 && !error && <span className="muted small">자주 쓰는 화면에서 ★추가를 누르면 여기 바로가기가 생겨요.</span>}
        {error && <span className="muted small">바로가기를 못 불러왔어요: {error}</span>}
      </div>
      <div className="shortcut-actions">
        <button className="star" onClick={() => setManaging(true)}><span>★</span>관리</button>
        <button className={`star ${pinned ? 'done' : ''}`} onClick={() => add(here, currentTitle(loc.search))}
          title={pinned ? '이미 추가된 화면' : '지금 화면을 바로가기에 추가'}><span>★</span>추가</button>
        <button className="star" onClick={removeCurrent} title="지금 화면을 바로가기에서 빼기"><span>★</span>삭제</button>
      </div>
      {managing && <ManageModal list={list} menu={menu} onClose={() => setManaging(false)} onChanged={reload} onAdd={add} onRemove={(s) => remove(s, false)} />}
    </div>
  )
}

function ManageModal({ list, menu, onClose, onChanged, onAdd, onRemove }: {
  list: Shortcut[]; menu: [string, string][]; onClose: () => void; onChanged: () => void
  onAdd: (path: string, label: string) => Promise<void>; onRemove: (s: Shortcut) => Promise<void>
}) {
  const [pick, setPick] = useState('')
  const [names, setNames] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState(false)

  async function rename(s: Shortcut) {
    const label = (names[s.id] ?? s.label).trim()
    if (!label || label === s.label) return
    try { await q(supabase.from('shortcuts').update({ label }).eq('id', s.id)); onChanged() }
    catch (e) { alert(friendlyError(e)) }
  }

  async function move(i: number, dir: -1 | 1) {
    const j = i + dir
    if (j < 0 || j >= list.length) return
    const order = [...list]
    ;[order[i], order[j]] = [order[j], order[i]]
    setBusy(true)
    try {
      await Promise.all(order.map((s, k) => s.sort === k ? null : q(supabase.from('shortcuts').update({ sort: k }).eq('id', s.id))))
      onChanged()
    } catch (e) { alert(friendlyError(e)) } finally { setBusy(false) }
  }

  const addable = menu.filter(([path]) => !list.some((s) => s.path === path))
  // 자주 쓰는 입력 화면은 종류별로도 넣을 수 있게
  const extra: [string, string][] = [['/trades/new?kind=매출', '매출 입력'], ['/trades/new?kind=매입', '매입 입력']]
    .filter(([p]) => !list.some((s) => s.path === p) && !menu.some(([m]) => m === p)) as [string, string][]

  return (
    <Modal title="바로가기 관리" onClose={onClose}>
      <p className="help">이름을 고치면 칸을 벗어날 때 저장돼요. ↑↓로 순서를 바꾸고, 삭제로 뺄 수 있어요. (화면이나 데이터는 지워지지 않아요)</p>
      <div className="table-wrap">
        <table>
          <thead><tr><th style={{ width: 40 }}>순서</th><th>이름</th><th>화면</th><th /></tr></thead>
          <tbody>
            {list.map((s, i) => (
              <tr key={s.id}>
                <td className="muted">{i + 1}</td>
                <td><input value={names[s.id] ?? s.label} aria-label="바로가기 이름"
                  onChange={(e) => setNames({ ...names, [s.id]: e.target.value })}
                  onBlur={() => rename(s)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} /></td>
                <td className="muted small mono">{s.path}</td>
                <td className="nowrap">
                  <button className="small ghost" disabled={busy || i === 0} onClick={() => move(i, -1)} aria-label="위로">↑</button>
                  <button className="small ghost" disabled={busy || i === list.length - 1} onClick={() => move(i, 1)} aria-label="아래로">↓</button>
                  <button className="small danger" onClick={() => onRemove(s)}>삭제</button>
                </td>
              </tr>
            ))}
            {list.length === 0 && <tr><td colSpan={4} className="empty">아직 바로가기가 없어요. 아래에서 골라 추가하세요.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="toolbar" style={{ marginTop: 12 }}>
        <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="추가할 화면">
          <option value="">— 메뉴에서 화면 고르기 —</option>
          {[...extra, ...addable].map(([path, label]) => <option key={path} value={path}>{label.replace(/^\S+\s/, '')}</option>)}
        </select>
        <button className="primary" disabled={!pick} onClick={async () => {
          const found = [...extra, ...menu].find(([p]) => p === pick)
          await onAdd(pick, (found?.[1] ?? '').replace(/^\S+\s/, ''))
          setPick('')
        }}>추가</button>
        <span className="spacer" />
        <button onClick={onClose}>닫기</button>
      </div>
    </Modal>
  )
}
