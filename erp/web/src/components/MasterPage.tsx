import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { friendlyError, q, supabase, useLoad } from '../lib/db'
import { downloadCsv, fmtWon } from '../lib/format'
import { ImportModal } from './ImportModal'
import { Field, Modal, Page, Status } from './ui'

export interface FieldDef {
  key: string
  label: string
  type?: 'text' | 'number' | 'select' | 'checkbox' | 'textarea'
  options?: string[]
  required?: boolean
  list?: boolean // 목록 표에 보일지
  money?: boolean
  defaultValue?: unknown
  placeholder?: string
  aliases?: string[] // 엑셀 올리기: 예전 프로그램 엑셀의 비슷한 칸 이름
  synonyms?: Record<string, string> // 엑셀 올리기(선택 칸): 이 글자가 들어 있으면 → 이 값
}

type Row = Record<string, unknown> & { id?: number }

/**
 * 상품·거래처처럼 "목록 + 등록/수정 창"으로 된 화면을 한 번에 만들어주는 틀.
 */
export function MasterPage({ title, table, fields, searchKeys, help, codePrefix }: {
  title: string
  codePrefix: string
  table: string
  fields: FieldDef[]
  searchKeys: string[]
  help?: string
}) {
  const { data, error, loading, reload } = useLoad(() => q<Row[]>(supabase.from(table).select('*').order('code')), [table])
  const [search, setSearch] = useState('')
  const [showInactive, setShowInactive] = useState(false)
  const [editing, setEditing] = useState<Row | null>(null)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [sp, setSp] = useSearchParams()

  const rows = useMemo(() => {
    const s = search.trim().toLowerCase()
    return (data ?? []).filter(
      (r) =>
        (showInactive || r.is_active !== false) &&
        (!s || searchKeys.some((k) => String(r[k] ?? '').toLowerCase().includes(s))),
    )
  }, [data, search, showInactive, searchKeys])

  const listFields = fields.filter((f) => f.list)

  function openNew() {
    const blank: Row = {}
    fields.forEach((f) => (blank[f.key] = f.defaultValue ?? (f.type === 'checkbox' ? true : f.type === 'select' ? f.options?.[0] : '')))
    // 다음 코드 자동 제안
    const codes = (data ?? []).map((r) => String(r.code ?? ''))
    const last = codes.filter((c) => /\d+$/.test(c)).sort().pop()
    if (last) {
      const m = last.match(/^(.*?)(\d+)$/)!
      blank.code = m[1] + String(Number(m[2]) + 1).padStart(m[2].length, '0')
    }
    setFormError(null)
    setEditing(blank)
  }

  // 홈의 "상품 추가"·"거래처 추가" 버튼 → 바로 등록 창 열기
  useEffect(() => {
    if (data && sp.get('new') === '1') { openNew(); setSp({}, { replace: true }) }
  }, [data]) // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    if (!editing) return
    for (const f of fields) {
      if (f.required && (editing[f.key] === '' || editing[f.key] === null || editing[f.key] === undefined)) {
        setFormError(`"${f.label}"을(를) 입력하세요.`)
        return
      }
    }
    const payload: Row = {}
    fields.forEach((f) => {
      let v = editing[f.key]
      if (f.type === 'number') v = v === '' || v === null || v === undefined ? (f.required ? 0 : null) : Number(v)
      else if (typeof v === 'string') v = v.trim() === '' ? null : v.trim()
      payload[f.key] = v
    })
    setSaving(true)
    try {
      if (editing.id) await q(supabase.from(table).update(payload).eq('id', editing.id))
      else await q(supabase.from(table).insert(payload))
      setEditing(null)
      reload()
    } catch (e) {
      setFormError(friendlyError(e))
    } finally {
      setSaving(false)
    }
  }

  async function remove() {
    if (!editing?.id || !confirm(`"${editing.name}"을(를) 삭제할까요?`)) return
    try {
      await q(supabase.from(table).delete().eq('id', editing.id))
      setEditing(null)
      reload()
    } catch (e) {
      setFormError(friendlyError(e))
    }
  }

  const cell = (r: Row, f: FieldDef) => {
    const v = r[f.key]
    if (f.type === 'checkbox') return v ? '사용' : '사용 안 함'
    if (f.money) return fmtWon(v as number)
    return v as string
  }

  return (
    <Page
      title={title}
      actions={
        <>
          <button className="ghost" onClick={() => downloadCsv(`${title}.csv`, fields.map((f) => f.label), (data ?? []).map((r) => fields.map((f) => cell(r, f))))}>엑셀 받기</button>
          <button className="ghost" onClick={() => setImporting(true)}>엑셀 올리기</button>
          <button className="primary" onClick={openNew}>+ 새로 등록</button>
        </>
      }
    >
      {help && <p className="help">{help}</p>}
      <div className="toolbar">
        <input type="search" placeholder="검색 (코드·이름 등)" value={search} onChange={(e) => setSearch(e.target.value)} />
        <label className="check"><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> 사용 안 함 포함</label>
        <span className="muted">{rows.length}건</span>
      </div>
      <Status loading={loading} error={error} />
      <div className="table-wrap">
        <table>
          <thead>
            <tr>{listFields.map((f) => <th key={f.key} className={f.money || f.type === 'number' ? 'num' : ''}>{f.label}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={`click ${r.is_active === false ? 'inactive' : ''}`} onClick={() => (setFormError(null), setEditing({ ...r }))}>
                {listFields.map((f) => <td key={f.key} className={f.money || f.type === 'number' ? 'num' : ''}>{cell(r, f)}</td>)}
              </tr>
            ))}
            {!loading && rows.length === 0 && <tr><td colSpan={listFields.length} className="empty">아직 등록된 것이 없습니다. 오른쪽 위 "새로 등록" 또는 "엑셀 올리기"를 누르세요.</td></tr>}
          </tbody>
        </table>
      </div>

      {editing && (
        <Modal title={editing.id ? `${title} 수정` : `${title} 새로 등록`} onClose={() => setEditing(null)}>
          <div className="form-grid">
            {fields.map((f) => {
              const v = editing[f.key]
              const set = (val: unknown) => setEditing({ ...editing, [f.key]: val })
              const label = f.label + (f.required ? ' *' : '')
              if (f.type === 'checkbox')
                return <label key={f.key} className="check field"><input type="checkbox" checked={!!v} onChange={(e) => set(e.target.checked)} /> {f.label}</label>
              if (f.type === 'select')
                return <Field key={f.key} label={label}><select value={String(v ?? '')} onChange={(e) => set(e.target.value)}>{f.options!.map((o) => <option key={o}>{o}</option>)}</select></Field>
              if (f.type === 'textarea')
                return <Field key={f.key} label={label} wide><textarea rows={2} value={String(v ?? '')} onChange={(e) => set(e.target.value)} /></Field>
              return (
                <Field key={f.key} label={label}>
                  <input type={f.type === 'number' ? 'number' : 'text'} inputMode={f.type === 'number' ? 'decimal' : undefined}
                    value={v === null || v === undefined ? '' : String(v)} placeholder={f.placeholder} onChange={(e) => set(e.target.value)} />
                </Field>
              )
            })}
          </div>
          {formError && <div className="alert bad">⚠ {formError}</div>}
          <div className="modal-actions">
            {editing.id && <button className="danger" onClick={remove}>삭제</button>}
            <span className="spacer" />
            <button className="ghost" onClick={() => setEditing(null)}>취소</button>
            <button className="primary" disabled={saving} onClick={save}>{saving ? '저장 중…' : '저장'}</button>
          </div>
        </Modal>
      )}
      {importing && (
        <ImportModal title={title} table={table} fields={fields} existing={data ?? []} codePrefix={codePrefix}
          onClose={() => setImporting(false)} onDone={reload} />
      )}
    </Page>
  )
}
