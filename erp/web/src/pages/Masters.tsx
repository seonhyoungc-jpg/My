import { useEffect, useState } from 'react'
import { MasterPage } from '../components/MasterPage'
import { Card, Field, Page, Status } from '../components/ui'
import { Company, friendlyError, loadCompany, q, supabase, useLoad } from '../lib/db'

export function ProductsPage() {
  return (
    <MasterPage
      title="상품"
      table="products"
      searchKeys={['code', 'name', 'cut', 'origin', 'species']}
      help="생고기(양·소·돼지)는 보통 '면세'입니다. 양념육·소스처럼 가공한 상품만 '과세'로 두세요."
      fields={[
        { key: 'code', label: '상품코드', required: true, list: true },
        { key: 'name', label: '상품명', required: true, list: true },
        { key: 'species', label: '축종', type: 'select', options: ['양', '소', '돼지', '닭', '기타'], list: true },
        { key: 'cut', label: '부위', list: true, placeholder: '예: 프렌치랙' },
        { key: 'origin', label: '원산지', list: true, placeholder: '예: 호주산' },
        { key: 'storage', label: '보관', type: 'select', options: ['냉동', '냉장', '상온'], list: true },
        { key: 'unit', label: '단위', defaultValue: 'kg', required: true },
        { key: 'tax_type', label: '과세구분', type: 'select', options: ['면세', '과세'], list: true },
        { key: 'buy_price', label: '기본 매입단가', type: 'number', money: true, list: true, required: true, defaultValue: 0 },
        { key: 'sell_price', label: '기본 매출단가', type: 'number', money: true, list: true, required: true, defaultValue: 0 },
        { key: 'is_active', label: '사용', type: 'checkbox' },
        { key: 'memo', label: '메모', type: 'textarea' },
      ]}
    />
  )
}

export function PartnersPage() {
  return (
    <MasterPage
      title="거래처"
      table="partners"
      searchKeys={['code', 'name', 'biz_no', 'ceo', 'phone']}
      help="기초잔액: 프로그램을 처음 쓸 때 이미 받을 돈이 있으면 +, 줄 돈이 있으면 - 로 적으세요. (예: 외상 50만원 받을 것 → 500000)"
      fields={[
        { key: 'code', label: '거래처코드', required: true, list: true },
        { key: 'name', label: '상호', required: true, list: true },
        { key: 'kind', label: '구분', type: 'select', options: ['매출처', '매입처', '공통'], list: true },
        { key: 'biz_no', label: '사업자번호', list: true, placeholder: '000-00-00000' },
        { key: 'ceo', label: '대표자', list: true },
        { key: 'phone', label: '전화', list: true },
        { key: 'biz_type', label: '업태' },
        { key: 'biz_item', label: '종목' },
        { key: 'email', label: '계산서 받는 이메일' },
        { key: 'address', label: '주소', type: 'textarea' },
        { key: 'opening_balance', label: '기초잔액', type: 'number', money: true, required: true, defaultValue: 0 },
        { key: 'credit_limit', label: '외상 한도', type: 'number', money: true },
        { key: 'is_active', label: '사용', type: 'checkbox' },
        { key: 'memo', label: '메모', type: 'textarea' },
      ]}
    />
  )
}

export function CompanyPage() {
  const { data, error, loading } = useLoad(loadCompany)
  const [form, setForm] = useState<Company | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => setForm(data), [data])

  const fields: [keyof Company, string][] = [
    ['name', '상호'], ['biz_no', '사업자번호'], ['ceo', '대표자'], ['phone', '전화'], ['fax', '팩스'],
    ['biz_type', '업태'], ['biz_item', '종목'], ['address', '주소'], ['bank_info', '입금 계좌 (명세서 하단)'],
  ]

  async function save() {
    if (!form) return
    try {
      await q(supabase.from('company').update({ ...form, updated_at: new Date().toISOString() }).eq('id', 1))
      setMsg('저장했습니다.')
    } catch (e) {
      setMsg(friendlyError(e))
    }
  }

  return (
    <Page title="회사 정보">
      <p className="help">여기 적은 내용이 거래명세서의 "공급자" 칸에 찍힙니다.</p>
      <Status loading={loading} error={error} />
      {form && (
        <Card>
          <div className="form-grid">
            {fields.map(([k, label]) => (
              <Field key={k} label={label} wide={k === 'address' || k === 'bank_info'}>
                <input value={form[k] ?? ''} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
              </Field>
            ))}
          </div>
          <div className="modal-actions">
            {msg && <span className="muted">{msg}</span>}
            <span className="spacer" />
            <button className="primary" onClick={save}>저장</button>
          </div>
        </Card>
      )}
    </Page>
  )
}
