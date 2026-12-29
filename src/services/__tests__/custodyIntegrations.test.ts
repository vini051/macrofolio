import { describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import { createSamplePortfolioState, createSampleRoot } from '../../data/seedPortfolio'
import { collectAllAssets } from '../../engine/treeEngine'
import { buildPortfolioBackupJSON } from '../../storage/portfolioDb'
import {
  parseB3CsvText,
  parseB3QuantityOrPrice,
  parseB3SpreadsheetBuffer,
} from '../b3Importer'
import {
  applyCustodyDiffToTree,
  b3ReportToImportedPositions,
  btcResultToImportedPositions,
  buildCustodyDiffRows,
  ibkrResultToImportedPositions,
  parseIbkrSendRequestXml,
  parseIbkrStatementXml,
  saveIntegrationsConfig,
} from '../custodyIntegrations'
import { buildVaultSyncPayload } from '../githubVaultSync'

describe('B3 Área do Investidor Importer (.csv & .xlsx)', () => {
  it('parses pt-BR and US quantities/prices accurately', () => {
    expect(parseB3QuantityOrPrice(150)).toBe(150)
    expect(parseB3QuantityOrPrice('1.000')).toBe(1000)
    expect(parseB3QuantityOrPrice('1.250,50')).toBe(1250.5)
    expect(parseB3QuantityOrPrice('1,250.50')).toBe(1250.5)
    expect(parseB3QuantityOrPrice('R$ 34,50')).toBe(34.5)
    expect(parseB3QuantityOrPrice('-')).toBe(0)
  })

  it('consolidates Ações, FIIs and Empréstimo de Ativos (Doador) from multi-table CSV, ignoring Tomador and Total rows', () => {
    const csv = [
      'Ações',
      'Produto;Instituição;Conta;Código de Negociação;Quantidade;Preço de Fechamento;Valor Atualizado',
      'KLBN3 - KLABIN S.A.;XP INVESTIMENTOS;12345;KLBN3;100;4,20;420,00',
      'ITUB4 - ITAU UNIBANCO HOLDING S.A.;XP INVESTIMENTOS;12345;ITUB4;80;34,50;2.760,00',
      'ITUB4F - ITAU UNIBANCO HOLDING S.A.;BTG PACTUAL;98765;ITUB4F;25;34,50;862,50',
      'Total;;;;205;;4.042,50',
      '',
      'Fundo de Investimento Imobiliário',
      'Produto;Instituição;Conta;Código de Negociação;Quantidade;Preço de Fechamento;Valor Atualizado',
      'HGLG11 - CSHG LOGÍSTICA FII;XP INVESTIMENTOS;12345;HGLG11;25;158,00;3.950,00',
      'MXRF11 - MAXI RENDA FII;BTG PACTUAL;98765;MXRF11;1.000;9,90;9.900,00',
      'Total;;;;1.025;;13.850,00',
      '',
      'Empréstimo de Ativos',
      'Produto;Instituição;Número do Contrato;Natureza;Quantidade;Taxa (% a.a.)',
      'KLBN3 - KLABIN S.A.;XP INVESTIMENTOS;CTR-001;Doador;50;1,20',
      'KLBN3 - KLABIN S.A.;BTG PACTUAL;CTR-002;Doador;20;1,15',
      'PETR4 - PETROLEO BRASILEIRO S.A.;XP INVESTIMENTOS;CTR-003;Tomador;40;2,00',
      'VALE3 - VALE S.A.;XP INVESTIMENTOS;CTR-004;Doador;30;0,90',
      'Total;;;;140;',
      '',
      'Tesouro Direto',
      'Produto;Instituição;Quantidade;Valor Atualizado',
      'Tesouro Selic 2029;XP INVESTIMENTOS;2,50;35.000,00',
    ].join('\n')

    const report = parseB3CsvText(csv)

    expect(report.ignoredTomadorRows).toBe(1)
    expect(report.detectedSections).toContain('Ações')
    expect(report.detectedSections).toContain('Fundos Imobiliários')
    expect(report.detectedSections).toContain('Empréstimo de Ativos')

    const byTicker = new Map(report.positions.map((p) => [p.ticker, p]))

    // KLBN3: 100 free + 50 Doador + 20 Doador = 170
    expect(byTicker.get('KLBN3')).toMatchObject({
      ticker: 'KLBN3',
      name: 'KLABIN S.A.',
      freeQuantity: 100,
      lendingDoadorQuantity: 70,
      totalQuantity: 170,
    })

    // ITUB4: 80 + 25 (ITUB4F normalized to ITUB4) = 105
    expect(byTicker.get('ITUB4')?.totalQuantity).toBe(105)

    // FIIs parsed including pt-BR thousands ("1.000" -> 1000)
    expect(byTicker.get('HGLG11')).toMatchObject({
      assetKind: 'fii',
      totalQuantity: 25,
    })
    expect(byTicker.get('MXRF11')?.totalQuantity).toBe(1000)

    // VALE3 only in Empréstimo (Doador) => included with 30
    expect(byTicker.get('VALE3')).toMatchObject({
      freeQuantity: 0,
      lendingDoadorQuantity: 30,
      totalQuantity: 30,
    })

    // PETR4 was Tomador => ignored!
    expect(byTicker.has('PETR4')).toBe(false)
    // Tesouro Direto => ignored!
    expect(report.positions.some((p) => p.ticker.includes('TESOURO'))).toBe(false)
  })

  it('reads multi-sheet .xlsx workbooks generated in B3 format', () => {
    const wb = XLSX.utils.book_new()

    const acoesSheet = XLSX.utils.aoa_to_sheet([
      ['Produto', 'Instituição', 'Código de Negociação', 'Quantidade', 'Preço de Fechamento'],
      ['KLBN3 - KLABIN S.A.', 'XP', 'KLBN3', 200, 4.15],
      ['WEGE3 - WEG S.A.', 'BTG', 'WEGE3', 60, 52.3],
      ['Total', '', '', 260, ''],
    ])
    XLSX.utils.book_append_sheet(wb, acoesSheet, 'Ações')

    const fiiSheet = XLSX.utils.aoa_to_sheet([
      ['Produto', 'Instituição', 'Código de Negociação', 'Quantidade', 'Preço de Fechamento'],
      ['HGLG11 - CSHG LOGÍSTICA', 'XP', 'HGLG11', 35, 159.0],
      ['Total', '', '', 35, ''],
    ])
    XLSX.utils.book_append_sheet(wb, fiiSheet, 'Fundo de Investimento')

    const lendingSheet = XLSX.utils.aoa_to_sheet([
      ['Produto', 'Instituição', 'Natureza', 'Quantidade'],
      ['KLBN3 - KLABIN S.A.', 'XP', 'Doador', 80],
      ['WEGE3 - WEG S.A.', 'BTG', 'Tomador', 15],
      ['Total', '', '', 95],
    ])
    XLSX.utils.book_append_sheet(wb, lendingSheet, 'Empréstimo de Ativos')

    const tesouroSheet = XLSX.utils.aoa_to_sheet([
      ['Produto', 'Instituição', 'Quantidade'],
      ['Tesouro IPCA+ 2035', 'XP', 5],
    ])
    XLSX.utils.book_append_sheet(wb, tesouroSheet, 'Tesouro Direto')

    const rawBuffer = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
    const report = parseB3SpreadsheetBuffer(rawBuffer, 'posicao-b3-2026.xlsx')

    const byTicker = new Map(report.positions.map((p) => [p.ticker, p]))
    expect(byTicker.get('KLBN3')).toMatchObject({
      freeQuantity: 200,
      lendingDoadorQuantity: 80,
      totalQuantity: 280,
    })
    expect(byTicker.get('WEGE3')?.totalQuantity).toBe(60) // Tomador 15 ignored
    expect(byTicker.get('HGLG11')?.totalQuantity).toBe(35)
    expect(report.ignoredTomadorRows).toBe(1)
    expect(report.positions).toHaveLength(3)
  })
})

describe('Interactive Brokers Flex Web Service XML Parser', () => {
  it('parses SendRequest success and fail payloads', () => {
    const okXml = `
      <FlexStatementResponse timestamp='28 December, 2026 10:00 AM EST'>
        <Status>Success</Status>
        <ReferenceCode>555123999</ReferenceCode>
        <Url>https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/GetStatement</Url>
      </FlexStatementResponse>
    `
    expect(parseIbkrSendRequestXml(okXml)).toEqual({
      status: 'Success',
      referenceCode: '555123999',
      url: 'https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/GetStatement',
      errorCode: undefined,
      errorMessage: undefined,
    })

    const failXml = `
      <FlexStatementResponse>
        <Status>Fail</Status>
        <ErrorCode>1015</ErrorCode>
        <ErrorMessage>Token is invalid.</ErrorMessage>
      </FlexStatementResponse>
    `
    expect(parseIbkrSendRequestXml(failXml)).toMatchObject({
      status: 'Fail',
      errorCode: '1015',
      errorMessage: 'Token is invalid.',
    })
  })

  it('handles code 1019 in-progress retry and parses OpenPosition with LSE .L mapping and SUMMARY deduplication', () => {
    const inProgressXml = `
      <FlexStatementResponse>
        <Status>Fail</Status>
        <ErrorCode>1019</ErrorCode>
        <ErrorMessage>Statement generation in progress. Please try again shortly.</ErrorMessage>
      </FlexStatementResponse>
    `
    expect(parseIbkrStatementXml(inProgressXml)).toEqual({
      kind: 'in_progress',
      errorCode: '1019',
      errorMessage: 'Statement generation in progress. Please try again shortly.',
    })

    const stmtXml = `
      <FlexQueryResponse queryName="MacroFolio" type="AF">
        <FlexStatements count="1">
          <FlexStatement accountId="U999999" toDate="20261228">
            <OpenPositions>
              <OpenPosition symbol="VOO" description="VANGUARD S&amp;P 500 ETF" position="8.5" currency="USD" listingExchange="ARCA" markPrice="545.2" assetCategory="STK" levelOfDetail="SUMMARY" />
              <OpenPosition symbol="VOO" description="VANGUARD S&amp;P 500 ETF" position="5.0" currency="USD" listingExchange="ARCA" markPrice="545.2" assetCategory="STK" levelOfDetail="LOT" />
              <OpenPosition symbol="VOO" description="VANGUARD S&amp;P 500 ETF" position="3.5" currency="USD" listingExchange="ARCA" markPrice="545.2" assetCategory="STK" levelOfDetail="LOT" />
              <OpenPosition symbol="VWRA" description="VANGUARD FTSE ALL-WORLD UCITS" position="30" currency="USD" listingExchange="LSEETF" markPrice="140.0" assetCategory="STK" levelOfDetail="SUMMARY" />
              <OpenPosition symbol="USD" description="CASH" position="2500" currency="USD" listingExchange="" assetCategory="CASH" />
            </OpenPositions>
          </FlexStatement>
        </FlexStatements>
      </FlexQueryResponse>
    `

    const parsed = parseIbkrStatementXml(stmtXml)
    expect(parsed.kind).toBe('ready')
    if (parsed.kind !== 'ready') return

    expect(parsed.statementDate).toBe('20261228')
    expect(parsed.positions).toHaveLength(2)

    const voo = parsed.positions.find((p) => p.symbol === 'VOO')
    expect(voo).toMatchObject({
      symbol: 'VOO',
      apiTicker: 'VOO',
      position: 8.5,
      description: 'VANGUARD S&P 500 ETF',
    })

    const vwra = parsed.positions.find((p) => p.symbol === 'VWRA')
    expect(vwra).toMatchObject({
      symbol: 'VWRA',
      apiTicker: 'VWRA.L',
      position: 30,
      listingExchange: 'LSEETF',
    })
  })

  it('falls back to legacy <Position /> tags when <OpenPosition /> is absent', () => {
    const legacyXml = `
      <FlexQueryResponse>
        <FlexStatements>
          <FlexStatement>
            <Positions>
              <Position symbol="GOAT" position="12" currency="USD" listingExchange="LSE" description="VANECK MOAT UCITS" />
            </Positions>
          </FlexStatement>
        </FlexStatements>
      </FlexQueryResponse>
    `
    const parsed = parseIbkrStatementXml(legacyXml)
    expect(parsed.kind).toBe('ready')
    if (parsed.kind !== 'ready') return
    expect(parsed.positions).toHaveLength(1)
    expect(parsed.positions[0].apiTicker).toBe('GOAT.L')
    expect(parsed.positions[0].position).toBe(12)
  })
})

describe('Universal Custody Diff Review & Safe Tree Application + Zero Credential Leakage', () => {
  it('builds Before->After diff rows, skips unchecked D+2 rows, updates checked existing assets, and inserts checked new assets', () => {
    const root = createSampleRoot()
    const b3Report = parseB3CsvText(
      [
        'Ações',
        'Produto;Código de Negociação;Quantidade;Preço de Fechamento',
        'ITUB4 - ITAU UNIBANCO;ITUB4;120;35,00', // divergent (100 -> 120)
        'VALE3 - VALE;VALE3;50;61,20', // equal (50 -> 50)
        'KLBN3 - KLABIN S.A.;KLBN3;150;4,20', // new asset
        '',
        'Empréstimo de Ativos',
        'Produto;Natureza;Quantidade',
        'PETR4 - PETROBRAS;Doador;20', // 80 -> 20 (pretend D+2 pending, user will uncheck!)
      ].join('\n'),
    )

    const imported = b3ReportToImportedPositions(b3Report)
    const diffRows = buildCustodyDiffRows(root, imported)

    const itub = diffRows.find((r) => r.ticker === 'ITUB4')!
    const vale = diffRows.find((r) => r.ticker === 'VALE3')!
    const petr = diffRows.find((r) => r.ticker === 'PETR4')!
    const klbn = diffRows.find((r) => r.ticker === 'KLBN3')!

    expect(itub.isDivergent).toBe(true)
    expect(itub.selected).toBe(true)
    expect(itub.currentQuantity).toBe(100)
    expect(itub.foundQuantity).toBe(120)
    expect(itub.deltaQuantity).toBe(20)

    expect(vale.isDivergent).toBe(false)
    expect(vale.selected).toBe(false)

    expect(petr.isDivergent).toBe(true)
    expect(petr.selected).toBe(true)

    expect(klbn.isNewAsset).toBe(true)
    expect(klbn.selected).toBe(true)
    expect(klbn.targetCategoryId).toBe('cat-br-acoes')

    // User unchecks PETR4 (e.g. D+2 unsettled purchase)
    const userReviewedRows = diffRows.map((row) =>
      row.ticker === 'PETR4' ? { ...row, selected: false } : row,
    )

    const applied = applyCustodyDiffToTree(root, userReviewedRows, 'auto_proportional')
    expect(applied.updatedCount).toBe(1)
    expect(applied.addedCount).toBe(1)

    const afterAssets = collectAllAssets(applied.nextRoot)
    expect(afterAssets.find((a) => a.ticker === 'ITUB4')?.quantity).toBe(120)
    expect(afterAssets.find((a) => a.ticker === 'PETR4')?.quantity).toBe(80) // untouched!
    expect(afterAssets.find((a) => a.ticker === 'KLBN3')?.quantity).toBe(150)
  })

  it('maps IBKR and Bitcoin On-Chain results cleanly to portfolio diff rows', () => {
    const root = createSampleRoot()

    const ibkrImported = ibkrResultToImportedPositions({
      positions: [
        {
          symbol: 'VOO',
          apiTicker: 'VOO',
          position: 7.25,
          currency: 'USD',
          listingExchange: 'ARCA',
          description: 'VANGUARD S&P 500 ETF',
          markPrice: 540,
        },
        {
          symbol: 'VWRA',
          apiTicker: 'VWRA.L',
          position: 10,
          currency: 'USD',
          listingExchange: 'LSEETF',
          description: 'VANGUARD FTSE ALL-WORLD',
          markPrice: 140,
        },
      ],
    })
    const ibkrRows = buildCustodyDiffRows(root, ibkrImported)
    expect(ibkrRows.find((r) => r.ticker === 'VOO')).toMatchObject({
      currentQuantity: 5,
      foundQuantity: 7.25,
      deltaQuantity: 2.25,
      isNewAsset: false,
      selected: true,
    })
    expect(ibkrRows.find((r) => r.ticker === 'VWRA.L')).toMatchObject({
      isNewAsset: true,
      targetCategoryId: 'cat-us-etfs',
      selected: true,
    })

    const btcImported = btcResultToImportedPositions({
      totalBtc: 0.12345678,
      totalSats: 12_345_678,
      confirmedSats: 12_345_678,
      mempoolSats: 0,
      scannedAddresses: 40,
      fundedAddresses: 2,
      providerUsed: 'blockstream.info',
      addresses: [],
    })
    const btcRows = buildCustodyDiffRows(root, btcImported)
    expect(btcRows).toHaveLength(1)
    expect(btcRows[0]).toMatchObject({
      ticker: 'BTC',
      isNewAsset: false,
      currentQuantity: 0.05,
      foundQuantity: 0.12345678,
      selected: true,
    })
  })

  it('guarantees zero leakage of IBKR or Bitcoin credentials into JSON backups or GitHub Vault payloads', async () => {
    await saveIntegrationsConfig({
      ibkrQueryId: '99887766',
      btcIdentifiersText:
        'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs',
    })

    const state = createSamplePortfolioState()
    const backupJson = buildPortfolioBackupJSON(state)
    const vaultJson = buildVaultSyncPayload(state)

    for (const serialized of [backupJson, vaultJson]) {
      expect(serialized).not.toContain('99887766')
      expect(serialized).not.toContain('zpub6rFR7y4Q2Aij')
      expect(serialized).not.toContain('ibkrQueryId')
      expect(serialized).not.toContain('ibkr_flex_token')
      expect(serialized).not.toContain('btcIdentifiersText')
      expect(serialized).not.toContain('brapiToken')
    }
  })
})
