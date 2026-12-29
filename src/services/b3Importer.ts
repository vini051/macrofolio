import * as XLSX from 'xlsx'
import { Decimal } from '../engine/decimal'

export type B3SectionKind = 'acoes' | 'fii' | 'emprestimo' | 'other'

export interface B3ParsedPosition {
  ticker: string
  name: string
  assetKind: 'acao' | 'fii' | 'b3'
  freeQuantity: number
  lendingDoadorQuantity: number
  totalQuantity: number
  closingPrice?: number
  rowsMerged: number
}

export interface B3ParseReport {
  positions: B3ParsedPosition[]
  detectedSections: string[]
  ignoredTomadorRows: number
  totalRowsProcessed: number
}

interface TableColumnMap {
  section: B3SectionKind
  produtoIdx: number
  codigoIdx: number
  quantidadeIdx: number
  naturezaIdx: number
  precoIdx: number
}

function normalizeLabel(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
}

/**
 * Parses Brazilian (pt-BR) and US numeric strings or raw spreadsheet numbers accurately.
 * Handles pt-BR thousands like "1.000" -> 1000, "1.250,50" -> 1250.5, and US "1,250.50" -> 1250.5.
 */
export function parseB3QuantityOrPrice(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : 0
  }
  if (raw === null || raw === undefined) return 0

  let text = String(raw)
    .replace(/\u00A0/g, ' ')
    .replace(/R\$/gi, '')
    .replace(/%/g, '')
    .trim()

  if (!text || text === '-' || text === '—') return 0
  text = text.replace(/\s+/g, '')

  const hasComma = text.includes(',')
  const hasDot = text.includes('.')

  if (hasComma && hasDot) {
    // Whichever separator appears last is the decimal separator
    if (text.lastIndexOf(',') > text.lastIndexOf('.')) {
      text = text.replace(/\./g, '').replace(',', '.')
    } else {
      text = text.replace(/,/g, '')
    }
  } else if (hasComma) {
    // Multiple commas like "1,000,000" => thousands separator; single comma => decimal separator
    const commaCount = (text.match(/,/g) ?? []).length
    if (commaCount > 1 && /^-?\d{1,3}(,\d{3})+$/.test(text)) {
      text = text.replace(/,/g, '')
    } else {
      text = text.replace(',', '.')
    }
  } else if (hasDot) {
    // pt-BR integer thousands format (e.g. "1.000", "12.500", "1.000.000")
    if (/^-?\d{1,3}(\.\d{3})+$/.test(text)) {
      text = text.replace(/\./g, '')
    }
  }

  const parsed = Number(text)
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * Normalizes B3 ticker symbols:
 * - Uppercases and strips ".SA"
 * - Strips fractional market trailing "F" (e.g. "ITUB4F" -> "ITUB4", "KLBN3F" -> "KLBN3")
 */
export function normalizeB3Ticker(raw: string): string {
  const upper = raw
    .trim()
    .toUpperCase()
    .replace(/\.SA$/i, '')
    .replace(/\s+/g, '')

  if (/^[A-Z]{4}(3|4|5|6|11)F$/.test(upper)) {
    return upper.slice(0, -1)
  }
  return upper
}

/**
 * Extracts a B3 ticker and optional issuer name from either `Código de Negociação`
 * or `Produto` formatted as `"KLBN3 - KLABIN S.A."`.
 */
export function extractB3TickerAndName(
  codigoRaw: string,
  produtoRaw: string,
): { ticker: string; name: string } | null {
  const cleanProduto = produtoRaw.trim()
  const cleanCodigo = codigoRaw.trim()

  let tickerCandidate = cleanCodigo
  let nameCandidate = ''

  if (cleanProduto) {
    const dashSplit = cleanProduto.split(/\s+[-–—]\s+/)
    if (dashSplit.length >= 2) {
      if (!tickerCandidate) {
        tickerCandidate = dashSplit[0].trim()
      }
      nameCandidate = dashSplit.slice(1).join(' - ').trim()
    } else if (!tickerCandidate) {
      const firstToken = cleanProduto.split(/\s+/)[0] ?? ''
      tickerCandidate = firstToken.trim()
    }
  }

  const normalized = normalizeB3Ticker(tickerCandidate)
  // Valid B3 listed security ticker pattern (stocks, FIIs, ETFs, BDRs, Units: 4 letters + 1-2 digits, optional suffix)
  if (!/^[A-Z]{4}\d{1,2}[A-Z]?$/.test(normalized)) {
    return null
  }

  return {
    ticker: normalized,
    name: nameCandidate || normalized,
  }
}

function classifySectionText(text: string): B3SectionKind | null {
  const norm = normalizeLabel(text)
  if (!norm) return null

  if (
    norm.includes('emprestimo de ativo') ||
    norm.includes('emprestimo') ||
    norm.includes('aluguel de aco') ||
    norm.includes('aluguel de ativo')
  ) {
    return 'emprestimo'
  }
  if (
    norm === 'fii' ||
    norm === 'fiis' ||
    norm.includes('fundo de investimento imobiliario') ||
    norm.includes('fundos imobiliarios') ||
    norm.includes('fundo imobiliario') ||
    norm.includes('fundo de investimento')
  ) {
    return 'fii'
  }
  if (
    norm === 'acoes' ||
    norm === 'acao' ||
    norm.includes('posicao - acoes') ||
    norm.includes('acoes e bdrs') ||
    norm.startsWith('acoes ') ||
    norm === 'etf' ||
    norm === 'etfs' ||
    norm === 'bdr' ||
    norm === 'bdrs'
  ) {
    return 'acoes'
  }
  if (
    norm.includes('tesouro direto') ||
    norm.includes('renda fixa') ||
    norm.includes('proventos') ||
    norm.includes('dividendos') ||
    norm.includes('movimentacao')
  ) {
    return 'other'
  }
  return null
}

function detectHeaderRow(
  cells: unknown[],
  currentSectionHint: B3SectionKind | null,
): TableColumnMap | null {
  const normalizedCells = cells.map((c) => normalizeLabel(c))

  const produtoIdx = normalizedCells.findIndex(
    (c) => c === 'produto' || c === 'ativo' || c === 'papel' || c.startsWith('produto '),
  )
  const codigoIdx = normalizedCells.findIndex(
    (c) =>
      c === 'codigo de negociacao' ||
      c === 'codigo negociacao' ||
      c === 'codigo' ||
      c === 'ticker' ||
      c.includes('codigo de negociacao'),
  )
  const quantidadeIdx = normalizedCells.findIndex(
    (c) =>
      c === 'quantidade' ||
      c === 'qtd' ||
      c === 'qtde' ||
      c === 'quantidade disponivel' ||
      c === 'quantidade total' ||
      c.startsWith('quantidade'),
  )
  const naturezaIdx = normalizedCells.findIndex(
    (c) => c === 'natureza' || c.includes('natureza') || c === 'lado' || c === 'tipo de contrato',
  )
  const precoIdx = normalizedCells.findIndex(
    (c) =>
      c === 'preco de fechamento' ||
      c === 'preco fechamento' ||
      c === 'preco' ||
      c.includes('preco de fechamento'),
  )

  if (quantidadeIdx === -1) return null
  if (produtoIdx === -1 && codigoIdx === -1) return null

  // Empréstimo de Ativos table always has Natureza (Doador/Tomador) or comes under Empréstimo section
  if (naturezaIdx !== -1 || currentSectionHint === 'emprestimo') {
    return {
      section: 'emprestimo',
      produtoIdx,
      codigoIdx,
      quantidadeIdx,
      naturezaIdx,
      precoIdx,
    }
  }

  // Non-equity sections (Tesouro Direto, Renda Fixa) lack Código de Negociação
  if (currentSectionHint === 'other') {
    return {
      section: 'other',
      produtoIdx,
      codigoIdx,
      quantidadeIdx,
      naturezaIdx,
      precoIdx,
    }
  }

  if (currentSectionHint === 'fii') {
    return {
      section: 'fii',
      produtoIdx,
      codigoIdx,
      quantidadeIdx,
      naturezaIdx,
      precoIdx,
    }
  }

  if (currentSectionHint === 'acoes' || codigoIdx !== -1) {
    return {
      section: currentSectionHint ?? 'acoes',
      produtoIdx,
      codigoIdx,
      quantidadeIdx,
      naturezaIdx,
      precoIdx,
    }
  }

  return null
}

function isTotalOrFooterRow(cells: unknown[]): boolean {
  const nonEmpty = cells
    .map((c) => normalizeLabel(c))
    .filter((c) => c.length > 0)
  if (nonEmpty.length === 0) return true

  const first = nonEmpty[0]
  if (
    first === 'total' ||
    first === 'subtotal' ||
    first.startsWith('total ') ||
    first.startsWith('total:') ||
    first.startsWith('subtotal ')
  ) {
    return true
  }
  return false
}

function isRowEmpty(cells: unknown[]): boolean {
  return cells.every((c) => String(c ?? '').trim() === '')
}

function parseCsvLine(line: string, delimiter: string): string[] {
  const fields: string[] = []
  let current = ''
  let inQuotes = false

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          current += '"'
          i += 1
        } else {
          inQuotes = false
        }
      } else {
        current += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === delimiter) {
      fields.push(current.trim())
      current = ''
    } else {
      current += ch
    }
  }

  fields.push(current.trim())
  return fields
}

function detectCsvDelimiter(csvText: string): string {
  const sampleLines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 15)

  let semicolons = 0
  let commas = 0
  for (const line of sampleLines) {
    let inQuotes = false
    for (const ch of line) {
      if (ch === '"') inQuotes = !inQuotes
      else if (!inQuotes) {
        if (ch === ';') semicolons += 1
        else if (ch === ',') commas += 1
      }
    }
  }

  return semicolons >= commas ? ';' : ','
}

function decodeCsvBytes(bytes: Uint8Array): string {
  // Strip UTF-8 BOM if present
  const cleanBytes =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
      ? bytes.subarray(3)
      : bytes

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(cleanBytes)
  } catch {
    try {
      return new TextDecoder('windows-1252').decode(cleanBytes)
    } catch {
      return new TextDecoder('utf-8').decode(cleanBytes)
    }
  }
}

interface MutableAggregate {
  ticker: string
  name: string
  assetKind: 'acao' | 'fii' | 'b3'
  freeQty: Decimal
  lendingDoadorQty: Decimal
  closingPrice?: number
  rowsMerged: number
}

function processSheetRows(
  rows: unknown[][],
  sheetNameHint: B3SectionKind | null,
  aggregates: Map<string, MutableAggregate>,
  detectedSections: Set<string>,
  counters: { ignoredTomadorRows: number; totalRowsProcessed: number },
): void {
  let sectionHint: B3SectionKind | null = sheetNameHint
  let activeHeader: TableColumnMap | null = null

  for (const row of rows) {
    if (!Array.isArray(row) || isRowEmpty(row)) {
      // Blank line ends the current concatenated table block in multi-table CSVs/sheets
      activeHeader = null
      continue
    }

    // Check if this row is a new table header
    const detectedHeader = detectHeaderRow(row, sectionHint)
    if (detectedHeader) {
      activeHeader = detectedHeader
      if (detectedHeader.section === 'acoes') detectedSections.add('Ações')
      else if (detectedHeader.section === 'fii') detectedSections.add('Fundos Imobiliários')
      else if (detectedHeader.section === 'emprestimo') detectedSections.add('Empréstimo de Ativos')
      continue
    }

    // Check if this row is a section banner/title line (typically 1-2 non-empty cells)
    const nonEmptyCells = row
      .map((cell) => String(cell ?? '').trim())
      .filter((val) => val.length > 0)
    if (nonEmptyCells.length <= 2) {
      const maybeSection = classifySectionText(nonEmptyCells.join(' '))
      if (maybeSection) {
        sectionHint = maybeSection
        activeHeader = null
        continue
      }
    }

    if (!activeHeader || activeHeader.section === 'other') {
      continue
    }

    if (isTotalOrFooterRow(row)) {
      continue
    }

    const produtoRaw =
      activeHeader.produtoIdx >= 0 ? String(row[activeHeader.produtoIdx] ?? '').trim() : ''
    const codigoRaw =
      activeHeader.codigoIdx >= 0 ? String(row[activeHeader.codigoIdx] ?? '').trim() : ''
    const qtyRaw = row[activeHeader.quantidadeIdx]
    const qtyNum = parseB3QuantityOrPrice(qtyRaw)

    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      continue
    }

    if (activeHeader.section === 'emprestimo') {
      const naturezaRaw =
        activeHeader.naturezaIdx >= 0 ? normalizeLabel(row[activeHeader.naturezaIdx]) : ''

      // Only Doador (investor who lent out shares) belongs in portfolio custody; ignore Tomador
      if (naturezaRaw.includes('tomador')) {
        counters.ignoredTomadorRows += 1
        continue
      }
      if (!naturezaRaw.includes('doador')) {
        continue
      }

      const extracted = extractB3TickerAndName(codigoRaw, produtoRaw)
      if (!extracted) continue

      const existing = aggregates.get(extracted.ticker)
      const qtyDec = new Decimal(qtyNum)
      if (existing) {
        existing.lendingDoadorQty = existing.lendingDoadorQty.plus(qtyDec)
        existing.rowsMerged += 1
        if (existing.name === existing.ticker && extracted.name !== extracted.ticker) {
          existing.name = extracted.name
        }
      } else {
        aggregates.set(extracted.ticker, {
          ticker: extracted.ticker,
          name: extracted.name,
          assetKind: extracted.ticker.endsWith('11') ? 'b3' : 'acao',
          freeQty: new Decimal(0),
          lendingDoadorQty: qtyDec,
          rowsMerged: 1,
        })
      }
      counters.totalRowsProcessed += 1
      continue
    }

    // Ações / FII custody rows
    const extracted = extractB3TickerAndName(codigoRaw, produtoRaw)
    if (!extracted) continue

    const closingPrice =
      activeHeader.precoIdx >= 0 ? parseB3QuantityOrPrice(row[activeHeader.precoIdx]) : 0
    const rowKind: 'acao' | 'fii' | 'b3' =
      activeHeader.section === 'fii'
        ? 'fii'
        : activeHeader.section === 'acoes'
          ? 'acao'
          : 'b3'

    const qtyDec = new Decimal(qtyNum)
    const existing = aggregates.get(extracted.ticker)
    if (existing) {
      existing.freeQty = existing.freeQty.plus(qtyDec)
      existing.rowsMerged += 1
      if (existing.assetKind === 'b3' && rowKind !== 'b3') {
        existing.assetKind = rowKind
      }
      if (existing.name === existing.ticker && extracted.name !== extracted.ticker) {
        existing.name = extracted.name
      }
      if (!existing.closingPrice && closingPrice > 0) {
        existing.closingPrice = closingPrice
      }
    } else {
      aggregates.set(extracted.ticker, {
        ticker: extracted.ticker,
        name: extracted.name,
        assetKind: rowKind,
        freeQty: qtyDec,
        lendingDoadorQty: new Decimal(0),
        ...(closingPrice > 0 ? { closingPrice } : {}),
        rowsMerged: 1,
      })
    }
    counters.totalRowsProcessed += 1
  }
}

function finalizeReport(
  aggregates: Map<string, MutableAggregate>,
  detectedSections: Set<string>,
  counters: { ignoredTomadorRows: number; totalRowsProcessed: number },
): B3ParseReport {
  const positions: B3ParsedPosition[] = Array.from(aggregates.values())
    .map((agg) => {
      const total = agg.freeQty.plus(agg.lendingDoadorQty)
      return {
        ticker: agg.ticker,
        name: agg.name,
        assetKind: agg.assetKind,
        freeQuantity: agg.freeQty.toDecimalPlaces(8).toNumber(),
        lendingDoadorQuantity: agg.lendingDoadorQty.toDecimalPlaces(8).toNumber(),
        totalQuantity: total.toDecimalPlaces(8).toNumber(),
        ...(agg.closingPrice ? { closingPrice: agg.closingPrice } : {}),
        rowsMerged: agg.rowsMerged,
      }
    })
    .filter((pos) => pos.totalQuantity > 0)
    .sort((a, b) => a.ticker.localeCompare(b.ticker))

  return {
    positions,
    detectedSections: Array.from(detectedSections),
    ignoredTomadorRows: counters.ignoredTomadorRows,
    totalRowsProcessed: counters.totalRowsProcessed,
  }
}

/**
 * Parses a CSV string exported from Área do Investidor B3 (supporting multiple concatenated tables
 * for Ações, FIIs and Empréstimo de Ativos).
 */
export function parseB3CsvText(csvText: string): B3ParseReport {
  const cleanText = csvText.replace(/^\uFEFF/, '')
  const delimiter = detectCsvDelimiter(cleanText)
  const lines = cleanText.split(/\r?\n/)
  const rows: string[][] = lines.map((line) =>
    line.trim() === '' ? [] : parseCsvLine(line, delimiter),
  )

  const aggregates = new Map<string, MutableAggregate>()
  const detectedSections = new Set<string>()
  const counters = { ignoredTomadorRows: 0, totalRowsProcessed: 0 }

  processSheetRows(rows, null, aggregates, detectedSections, counters)
  return finalizeReport(aggregates, detectedSections, counters)
}

/**
 * Parses an `.xlsx`, `.xls`, or `.csv` file buffer exported from Área do Investidor B3.
 */
export function parseB3SpreadsheetBuffer(
  buffer: ArrayBuffer | Uint8Array,
  filename = '',
): B3ParseReport {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
  const lowerName = filename.trim().toLowerCase()

  // Handle CSV directly so pt-BR delimiters (`;`), Windows-1252 accents, and multi-table blocks never break
  if (lowerName.endsWith('.csv') || lowerName.endsWith('.txt')) {
    return parseB3CsvText(decodeCsvBytes(bytes))
  }

  const workbook = XLSX.read(bytes, { type: 'array', raw: true })
  const aggregates = new Map<string, MutableAggregate>()
  const detectedSections = new Set<string>()
  const counters = { ignoredTomadorRows: 0, totalRowsProcessed: 0 }

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName]
    if (!sheet) continue

    const sheetHint = classifySectionText(sheetName)
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: true,
      defval: '',
    })

    processSheetRows(rows, sheetHint, aggregates, detectedSections, counters)
  }

  return finalizeReport(aggregates, detectedSections, counters)
}
