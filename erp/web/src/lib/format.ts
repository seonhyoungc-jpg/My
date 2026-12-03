const won = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 0 })
const dec = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 3 })

/** 금액: 1,234,000 */
export const fmtWon = (n: number | string | null | undefined) =>
  n === null || n === undefined || n === '' ? '' : won.format(Number(n))
/** 수량: 12.5 */
export const fmtNum = (n: number | string | null | undefined) =>
  n === null || n === undefined || n === '' ? '' : dec.format(Number(n))

export const pad = (n: number) => String(n).padStart(2, '0')
export const toISODate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const today = () => toISODate(new Date())
export const monthStart = (d = new Date()) => toISODate(new Date(d.getFullYear(), d.getMonth(), 1))
export const monthEnd = (ym: string) => {
  const [y, m] = ym.split('-').map(Number)
  return toISODate(new Date(y, m, 0))
}
export const thisMonth = () => today().slice(0, 7)

/** 엑셀에서 한글이 안 깨지는 CSV 다운로드 */
export function downloadCsv(filename: string, header: string[], rows: (string | number | null | undefined)[][]) {
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const body = [header, ...rows].map((r) => r.map(esc).join(',')).join('\r\n')
  const blob = new Blob(['﻿' + body], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

/** 금액을 한글로 (거래명세서용): 1,234,000 → 일백이십삼만사천 */
export function wonToKorean(n: number): string {
  if (!n) return '영'
  const digits = ['', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구']
  const small = ['', '십', '백', '천']
  const big = ['', '만', '억', '조']
  const neg = n < 0
  let x = Math.abs(Math.round(n))
  let out = ''
  let g = 0
  while (x > 0) {
    const chunk = x % 10000
    if (chunk) {
      let s = ''
      let c = chunk
      for (let i = 0; i < 4; i++) {
        const d = c % 10
        if (d) s = digits[d] + small[i] + s
        c = Math.floor(c / 10)
      }
      out = s + big[g] + out
    }
    x = Math.floor(x / 10000)
    g++
  }
  return (neg ? '마이너스 ' : '') + out
}
