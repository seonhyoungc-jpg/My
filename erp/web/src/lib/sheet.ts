import { readSheet } from 'read-excel-file/browser'

/** 쉼표로 나뉜 CSV 글자를 표(2차원 배열)로 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"') quoted = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += c
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  return rows
}

/** 엑셀(.xlsx) 또는 CSV 파일을 표로 읽기. CSV는 UTF-8이 깨지면 EUC-KR(엑셀 저장)로 다시 읽음 */
export async function readTable(file: File, xlsxHint = ''): Promise<unknown[][]> {
  if (/\.csv$/i.test(file.name)) {
    const buf = await file.arrayBuffer()
    let text = new TextDecoder('utf-8').decode(buf)
    if (text.includes('�')) text = new TextDecoder('euc-kr').decode(buf)
    return parseCsv(text.replace(/^﻿/, ''))
  }
  if (/\.xls$/i.test(file.name))
    throw new Error('옛날 엑셀 형식(.xls)은 못 읽어요. 엑셀에서 열고 "다른 이름으로 저장" → "Excel 통합 문서(.xlsx)"로 저장한 파일을 올려주세요.')
  try {
    return await readSheet(file)
  } catch (e) {
    throw new Error(`엑셀을 열 수 없어요. ${xlsxHint}(자세한 오류: ${(e as Error).message})`)
  }
}

/** "1,234원" → 1234 */
export const toNum = (v: unknown) => Number(String(v ?? '').replace(/[^\d.-]/g, '')) || 0
