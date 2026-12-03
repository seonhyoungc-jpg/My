import { createClient } from '@supabase/supabase-js'
import { useCallback, useEffect, useState } from 'react'

const url = import.meta.env.VITE_SUPABASE_URL as string
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string

export const LOCAL_DEV = import.meta.env.VITE_LOCAL_DEV === '1'

export const supabase = createClient(url, key, {
  auth: { persistSession: !LOCAL_DEV, autoRefreshToken: !LOCAL_DEV },
})

/** 자주 보는 DB 오류를 사장님이 알아듣는 말로 바꿉니다. */
export function friendlyError(e: unknown): string {
  const err = e as { code?: string; message?: string }
  const msg = err?.message ?? String(e)
  if (err?.code === '23503') return '다른 기록(전표·수금 등)에서 사용 중이라 삭제할 수 없습니다. 대신 "사용 안 함"으로 바꾸세요.'
  if (err?.code === '23505') return '같은 코드가 이미 있습니다. 다른 코드를 입력하세요.'
  if (err?.code === '23514') return '입력값이 규칙에 맞지 않습니다. (수량은 0보다 커야 합니다 등)'
  if (err?.code === '42501' || /JWT|permission/i.test(msg)) return '권한이 없습니다. 다시 로그인해 주세요.'
  return msg
}

/** supabase 응답에서 데이터만 꺼내고, 오류면 throw */
export async function q<T>(p: PromiseLike<{ data: T | null; error: unknown }>): Promise<T> {
  const { data, error } = await p
  if (error) throw new Error(friendlyError(error))
  return data as T
}

/** 화면에서 데이터를 불러오는 공통 훅 */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => setTick((t) => t + 1), [])
  useEffect(() => {
    let alive = true
    setLoading(true)
    fn()
      .then((d) => alive && (setData(d), setError(null)))
      .catch((e) => alive && setError(friendlyError(e)))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick])
  return { data, error, loading, reload, setData }
}

// ---------- 공통 타입 ----------
export type TradeKind = '매입' | '매출' | '매입반품' | '매출반품'

export interface Product {
  id: number; code: string; name: string; species: string; cut: string | null; origin: string | null
  storage: string; unit: string; tax_type: '면세' | '과세'; buy_price: number; sell_price: number
  is_active: boolean; memo: string | null
}
export interface Partner {
  id: number; code: string; name: string; kind: '매입처' | '매출처' | '공통'; biz_no: string | null
  ceo: string | null; biz_type: string | null; biz_item: string | null; phone: string | null
  email: string | null; address: string | null; opening_balance: number; credit_limit: number | null
  is_active: boolean; memo: string | null
}
export interface Company {
  name: string; biz_no: string | null; ceo: string | null; address: string | null; phone: string | null
  fax: string | null; biz_type: string | null; biz_item: string | null; bank_info: string | null
}

export const loadProducts = (activeOnly = false) => {
  let s = supabase.from('products').select('*').order('code')
  if (activeOnly) s = s.eq('is_active', true)
  return q<Product[]>(s)
}
export const loadPartners = (activeOnly = false) => {
  let s = supabase.from('partners').select('*').order('code')
  if (activeOnly) s = s.eq('is_active', true)
  return q<Partner[]>(s)
}
export const loadCompany = () => q<Company>(supabase.from('company').select('*').eq('id', 1).single())

/** 전표 종류에 맞는 거래처만 */
export function partnersFor(kind: TradeKind, list: Partner[]) {
  const want = kind.startsWith('매입') ? '매입처' : '매출처'
  return list.filter((p) => p.kind === want || p.kind === '공통')
}
