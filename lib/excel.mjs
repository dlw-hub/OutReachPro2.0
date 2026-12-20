import { readSheet } from 'read-excel-file/universal-single-thread'
import { spreadsheetRows, maxBytes } from './merge.mjs'

export async function readList(file) {
  if (!/\.xlsx$/i.test(file.name) || file.size > maxBytes) throw Error('Choose an .xlsx file up to 2 MB.')
  let sheet
  try {
    sheet = await readSheet(await file.arrayBuffer(), 1)
  } catch {
    throw Error('Cannot read the workbook. Save it as an unencrypted .xlsx file.')
  }
  return spreadsheetRows(sheet)
}
