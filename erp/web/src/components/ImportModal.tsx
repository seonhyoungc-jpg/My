import { useState } from 'react'
import { friendlyError, q, supabase } from '../lib/db'
import { downloadCsv, toISODate } from '../lib/format'
import { readTable, toNum } from '../lib/sheet'
import type { FieldDef } from './MasterPage'
import { Modal } from './ui'

type Row = Record<string, unknown> & { id?: number }
interface Item { line: number; data: Row; action: '새로' | '수정' | '오류'; reason?: string; id?: number }
interface Parsed { file: string; found: string[]; missing: string[]; items: Item[] }

const norm = (s: unknown) => String(s ?? '').replace(/[\s*()]/g, '').toLowerCase()
const namesOf = (f: FieldDef) => [f.label, ...(f.aliases ?? [])].map(norm)
const FALSE_WORDS = /^(n|x|no|false|0|아니오|아니요|미사용|사용안함|중지|폐기|거래중지)$/i

/** 엑셀의 제목 줄과 프로그램 칸을 짝지음 → { 칸key: 엑셀 열 번호 } */
function matchColumns(header: unknown[], fields: FieldDef[]): Record<string, number> {
  const h = header.map(norm)
  const used = new Set<number>()
  const out: Record<string, number> = {}
  for (const f of fields) { // 1) 이름이 똑같은 칸
    const i = h.findIndex((x, j) => !used.has(j) && x && namesOf(f).includes(x))
    if (i >= 0) { out[f.key] = i; used.add(i) }
  }
  for (const f of fields) { // 2) 이름이 들어 있는 칸 (예: "상품명(필수)")
    if (f.key in out) continue
    const i = h.findIndex((x, j) => !used.has(j) && x && namesOf(f).some((n) => n.length >= 2 && x.includes(n)))
    if (i >= 0) { out[f.key] = i; used.add(i) }
  }
  return out
}

/** 엑셀 칸 하나를 프로그램 값으로. undefined = 비어 있음, Error = 잘못된 값 */
function convert(f: FieldDef, raw: unknown): unknown {
  if (raw === null || raw === undefined || String(raw).trim() === '') return undefined
  if (f.type === 'number') return toNum(raw)
  if (f.type === 'checkbox') return !FALSE_WORDS.test(String(raw).replace(/\s/g, ''))
  let v = raw instanceof Date ? toISODate(raw) : String(raw).trim()
  if (f.type === 'select') {
    const opts = f.options ?? []
    const hit = opts.find((o) => o === v)
      ?? Object.entries(f.synonyms ?? {}).find(([w]) => v.includes(w))?.[1]
      ?? opts.find((o) => v.startsWith(o) || o.startsWith(v))
    if (!hit) return new Error(`${f.label} "${v}"은(는) ${opts.join('/')} 중 하나여야 해요`)
    return hit
  }
  if (f.key === 'phone' && /^[1-9]\d{8,9}$/.test(v)) v = '0' + v // 엑셀이 앞의 0을 지운 전화번호
  return v
}

function nextCodes(existing: string[], prefix: string) {
  let max = 0, width = 3
  for (const c of existing) {
    const m = c.match(new RegExp(`^${prefix}(\\d+)$`))
    if (m) { max = Math.max(max, Number(m[1])); width = Math.max(width, m[1].length) }
  }
  return () => prefix + String(++max).padStart(width, '0')
}

export function ImportModal({ title, table, fields, existing, codePrefix, onClose, onDone }: {
  title: string
  table: string
  fields: FieldDef[]
  existing: Row[]
  codePrefix: string
  onClose: () => void
  onDone: () => void
}) {
  const [parsed, setParsed] = useState<Parsed | null>(null)
  const [overwrite, setOverwrite] = useState(true)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const nameField = fields.find((f) => f.key === 'name')!

  async function onFile(file?: File) {
    if (!file) return
    setErr(null); setDone(null); setParsed(null)
    try {
      const rows = await readTable(file)
      const h = rows.slice(0, 30).findIndex((r) => {
        const m = matchColumns(r, fields)
        return 'name' in m && Object.keys(m).length >= 2
      })
      if (h < 0) throw new Error(`엑셀 첫 줄(제목 줄)에서 "${nameField.label}" 칸을 찾지 못했어요. "엑셀 양식 받기"로 받은 양식에 적거나, 제목 줄 이름을 양식과 똑같이 맞춰 주세요.`)
      const col = matchColumns(rows[h], fields)
      const byCode = new Map(existing.map((r) => [String(r.code), r]))
      const byName = new Map(existing.map((r) => [norm(r.name), r])) // 코드 없이 올리면 이름으로 같은 것 찾기
      const seen = new Set<string>()
      const items: Item[] = []
      rows.slice(h + 1).forEach((r, i) => {
        if (r.every((c) => c === null || c === undefined || String(c).trim() === '')) return
        const data: Row = {}
        const errors: string[] = []
        for (const f of fields) {
          if (!(f.key in col)) continue
          const v = convert(f, r[col[f.key]])
          if (v instanceof Error) errors.push(v.message)
          else if (v !== undefined) data[f.key] = v
        }
        if (!data.name) errors.push(`${nameField.label}이(가) 비어 있어요`)
        const code = data.code as string | undefined
        if (code && seen.has(code)) errors.push(`코드 ${code}가 엑셀 안에 두 번 있어요`)
        if (code) seen.add(code)
        const old = code ? byCode.get(code) : byName.get(norm(data.name))
        items.push({ line: h + i + 2, data, action: errors.length ? '오류' : old ? '수정' : '새로', reason: errors.join(', '), id: old?.id })
      })
      // 코드가 비어 있는 새 줄은 자동으로 코드 붙이기
      const next = nextCodes([...existing.map((r) => String(r.code)), ...seen], codePrefix)
      for (const it of items) if (it.action === '새로' && !it.data.code) it.data.code = next()
      for (const it of items) if (it.action === '수정' && !it.data.code) it.data.code = existing.find((r) => r.id === it.id)?.code
      setParsed({
        file: file.name,
        found: fields.filter((f) => f.key in col).map((f) => f.label),
        missing: fields.filter((f) => !(f.key in col)).map((f) => f.label),
        items,
      })
    } catch (e) {
      setErr((e as Error).message)
    }
  }

  async function doImport() {
    if (!parsed) return
    setBusy(true); setErr(null)
    try {
      const news = parsed.items.filter((it) => it.action === '새로').map((it) => {
        const row: Row = {}
        for (const f of fields) {
          const v = it.data[f.key] ?? f.defaultValue ?? (f.type === 'checkbox' ? true : f.type === 'select' ? f.options?.[0] : undefined)
          if (v !== undefined && v !== '') row[f.key] = v
        }
        return row
      })
      for (let i = 0; i < news.length; i += 200)
        await q(supabase.from(table).insert(news.slice(i, i + 200), { defaultToNull: false }))
      const ups = overwrite ? parsed.items.filter((it) => it.action === '수정') : []
      for (let i = 0; i < ups.length; i += 10)
        await Promise.all(ups.slice(i, i + 10).map((it) => q(supabase.from(table).update(it.data).eq('id', it.id!))))
      setDone(`새로 ${news.length}건${ups.length ? `, 수정 ${ups.length}건` : ''} 등록했어요.`)
      setParsed(null)
      onDone()
    } catch (e) {
      setErr(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }

  const count = (a: Item['action']) => parsed?.items.filter((it) => it.action === a).length ?? 0
  const todo = count('새로') + (overwrite ? count('수정') : 0)
  const shown = fields.filter((f) => parsed?.found.includes(f.label))

  return (
    <Modal title={`${title} 엑셀로 한 번에 올리기`} onClose={onClose}>
      <span className="import-wide" />
      {!parsed && (
        <>
          <ol className="steps">
            <li><button className="ghost small" onClick={() => downloadCsv(`${title}_올리기양식.csv`, fields.map((f) => f.label), [])}>📄 엑셀 양식 받기</button> 를 눌러 양식을 받으세요.</li>
            <li>엑셀에서 열고 <b>둘째 줄부터</b> 한 줄에 하나씩 적고 저장하세요. 예전 프로그램에서 뽑은 엑셀도 제목 줄 이름이 비슷하면 그대로 됩니다.</li>
            <li>아래에서 파일을 고르면, 올리기 전에 <b>미리 보기</b>로 확인할 수 있어요.</li>
          </ol>
          <label className="file-pick">
            <input type="file" accept=".xlsx,.csv" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = '' }} />
          </label>
          <details className="guide">
            <summary>칸 적는 법 보기</summary>
            <table>
              <tbody>
                {fields.map((f) => (
                  <tr key={f.key}>
                    <td><b>{f.label}</b>{f.key === 'name' && ' (꼭)'}</td>
                    <td className="muted small">
                      {f.key === 'code' ? `비우면 자동으로 붙어요 (${codePrefix}001, ${codePrefix}002…). 이미 있는 코드(코드가 비어 있으면 같은 이름)면 그 줄을 고쳐요`
                        : f.type === 'select' ? `${f.options!.join(' / ')} 중 하나 (비우면 ${f.options![0]})`
                        : f.type === 'checkbox' ? '비우면 "사용". 안 쓰는 것은 N 또는 "미사용"'
                        : f.type === 'number' ? `숫자 (쉼표·"원" 있어도 됨)${f.key === 'opening_balance' ? '. 받을 돈은 +, 줄 돈은 -' : ''}`
                        : f.placeholder ?? ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}

      {parsed && (
        <>
          <p className="muted small">📎 {parsed.file} · 찾은 칸: {parsed.found.join(', ')}
            {parsed.missing.length > 0 && <> · <span>없는 칸(기본값으로): {parsed.missing.join(', ')}</span></>}
          </p>
          <div className="toolbar">
            <span className="badge good">새로 {count('새로')}건</span>
            <span className="badge">이미 있음 {count('수정')}건</span>
            {count('오류') > 0 && <span className="badge bad">오류 {count('오류')}건 (빼고 올려요)</span>}
            {count('수정') > 0 && (
              <label className="check"><input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} /> 이미 있는 것(같은 코드·이름)은 엑셀 내용으로 고치기</label>
            )}
          </div>
          <div className="table-wrap" style={{ maxHeight: '50vh' }}>
            <table>
              <thead>
                <tr><th>줄</th><th>상태</th>{shown.map((f) => <th key={f.key}>{f.label}</th>)}</tr>
              </thead>
              <tbody>
                {parsed.items.slice(0, 300).map((it) => (
                  <tr key={it.line} className={it.action === '오류' ? 'warn-row' : ''}>
                    <td className="muted">{it.line}</td>
                    <td>{it.action === '오류' ? <span title={it.reason}>⚠ {it.reason}</span> : it.action}</td>
                    {shown.map((f) => {
                      const v = it.data[f.key]
                      return <td key={f.key}>{f.type === 'checkbox' ? (v === false ? '사용 안 함' : v ? '사용' : '') : String(v ?? '')}</td>
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {parsed.items.length > 300 && <p className="muted small">미리 보기는 300줄까지만 보여요. 올리기는 {parsed.items.length}줄 모두 합니다.</p>}
        </>
      )}

      {err && <div className="alert bad">⚠ {err}</div>}
      {done && <div className="alert good">✅ {done}</div>}
      <div className="modal-actions">
        {parsed && <button className="ghost" onClick={() => setParsed(null)}>다른 파일</button>}
        <span className="spacer" />
        <button className="ghost" onClick={onClose}>닫기</button>
        {parsed && <button className="primary" disabled={busy || todo === 0} onClick={doImport}>{busy ? '올리는 중…' : `${todo}건 올리기`}</button>}
      </div>
    </Modal>
  )
}
