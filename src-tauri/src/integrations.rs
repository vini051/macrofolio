use bech32::{segwit, Hrp};
use hmac::{Hmac, Mac};
use k256::elliptic_curve::group::Group;
use k256::elliptic_curve::sec1::{FromEncodedPoint, ToEncodedPoint};
use k256::elliptic_curve::PrimeField;
use k256::{AffinePoint, EncodedPoint, FieldBytes, ProjectivePoint, Scalar};
use quick_xml::events::{BytesStart, Event};
use quick_xml::Reader;
use ripemd::Ripemd160;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256, Sha512};
use std::collections::{BTreeMap, HashSet};
use std::time::Duration;

type HmacSha512 = Hmac<Sha512>;

const IBKR_SEND_REQUEST_URL: &str =
    "https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/SendRequest";
const IBKR_MAX_STATEMENT_ATTEMPTS: usize = 5; // 1 initial (after 1.5s) + 4 retries on code 1019
const IBKR_RETRY_DELAY_MS: u64 = 1500;

const BTC_PRIMARY_API: &str = "https://blockstream.info/api";
const BTC_FALLBACK_API: &str = "https://mempool.space/api";
const BTC_GAP_LIMIT: u32 = 20;
const BTC_MAX_SCAN_PER_CHAIN: u32 = 200;
const BTC_SATOSHIS_PER_BTC: f64 = 100_000_000.0;

// SLIP-132 / BIP32 version prefixes (mainnet)
const XPUB_VERSION: [u8; 4] = [0x04, 0x88, 0xB2, 0x1E]; // P2PKH (1...)
const YPUB_VERSION: [u8; 4] = [0x04, 0x9D, 0x7C, 0xB2]; // P2SH-P2WPKH (3...)
const ZPUB_VERSION: [u8; 4] = [0x04, 0xB2, 0x47, 0x46]; // P2WPKH (bc1q...)
const XPRV_VERSION: [u8; 4] = [0x04, 0x88, 0xAD, 0xE4];
const YPRV_VERSION: [u8; 4] = [0x04, 0x9D, 0x78, 0x78];
const ZPRV_VERSION: [u8; 4] = [0x04, 0xB2, 0x43, 0x0C];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct IbkrPositionRecord {
    pub symbol: String,
    pub api_ticker: String,
    pub position: f64,
    pub currency: String,
    pub listing_exchange: String,
    pub description: Option<String>,
    pub mark_price: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IbkrFlexResult {
    pub positions: Vec<IbkrPositionRecord>,
    pub statement_date: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct IbkrSendRequestResponse {
    pub status: String,
    pub reference_code: Option<String>,
    pub url: Option<String>,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum IbkrStatementParseOutcome {
    InProgress {
        error_code: String,
        error_message: String,
    },
    Failed {
        error_code: Option<String>,
        error_message: String,
    },
    Ready {
        positions: Vec<IbkrPositionRecord>,
        statement_date: Option<String>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BtcAddressSummary {
    pub address: String,
    pub confirmed_sats: i64,
    pub mempool_sats: i64,
    pub total_sats: i64,
    pub tx_count: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BtcOnChainBalanceResult {
    pub total_btc: f64,
    pub total_sats: i64,
    pub confirmed_sats: i64,
    pub mempool_sats: i64,
    pub scanned_addresses: usize,
    pub funded_addresses: usize,
    pub provider_used: String,
    pub addresses: Vec<BtcAddressSummary>,
}

#[derive(Debug, Deserialize)]
struct EsploraStats {
    #[serde(default)]
    funded_txo_sum: u64,
    #[serde(default)]
    spent_txo_sum: u64,
    #[serde(default)]
    tx_count: u64,
}

#[derive(Debug, Deserialize)]
struct EsploraAddressResponse {
    chain_stats: EsploraStats,
    mempool_stats: EsploraStats,
}

// ============================================================================
// IBKR FLEX WEB SERVICE
// ============================================================================

fn map_ibkr_api_ticker(symbol: &str, listing_exchange: &str) -> String {
    let clean_symbol = symbol.trim().to_ascii_uppercase();
    let exch = listing_exchange.trim().to_ascii_uppercase();
    if !clean_symbol.contains('.') && (exch == "LSE" || exch == "LSEETF") {
        return format!("{clean_symbol}.L");
    }
    clean_symbol
}

fn read_xml_attrs(e: &BytesStart<'_>) -> BTreeMap<String, String> {
    let mut map = BTreeMap::new();
    for attr in e.attributes().flatten() {
        let key: &str = attr.key.as_ref();
        if let Ok(val) = attr.normalized_value(quick_xml::XmlVersion::Implicit1_0) {
            map.insert(key.to_string(), val.into_owned());
        }
    }
    map
}

pub fn parse_ibkr_send_request_xml(xml: &str) -> Result<IbkrSendRequestResponse, String> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);

    let mut current_tag = String::new();
    let mut status = String::new();
    let mut reference_code: Option<String> = None;
    let mut url: Option<String> = None;
    let mut error_code: Option<String> = None;
    let mut error_message: Option<String> = None;

    loop {
        match reader.read_event() {
            Ok(Event::Start(ref e)) => {
                let name = e.name();
                current_tag = name.as_ref().to_string();
            }
            Ok(Event::Text(e)) => {
                let raw_text: &str = e.as_ref();
                let text = quick_xml::escape::unescape(raw_text)
                    .map(|c| c.into_owned())
                    .unwrap_or_else(|_| raw_text.to_string());
                let trimmed = text.trim();
                if trimmed.is_empty() {
                    continue;
                }
                match current_tag.as_str() {
                    "Status" => status = trimmed.to_string(),
                    "ReferenceCode" => reference_code = Some(trimmed.to_string()),
                    "Url" => url = Some(trimmed.to_string()),
                    "ErrorCode" => error_code = Some(trimmed.to_string()),
                    "ErrorMessage" => error_message = Some(trimmed.to_string()),
                    _ => {}
                }
            }
            Ok(Event::End(_)) => {
                current_tag.clear();
            }
            Ok(Event::Eof) => break,
            Err(err) => {
                return Err(format!(
                    "Falha ao interpretar XML da IBKR (SendRequest): {err}"
                ));
            }
            _ => {}
        }
    }

    if status.is_empty() {
        return Err(
            "Resposta XML inesperada do IBKR Flex Web Service (tag <Status> ausente).".to_string(),
        );
    }

    Ok(IbkrSendRequestResponse {
        status,
        reference_code,
        url,
        error_code,
        error_message,
    })
}

#[derive(Debug, Clone)]
struct RawIbkrPositionRow {
    tag_name: String,
    symbol: String,
    api_ticker: String,
    position: f64,
    currency: String,
    listing_exchange: String,
    description: Option<String>,
    mark_price: Option<f64>,
    level_of_detail: String,
}

fn extract_position_row(
    tag_name: &str,
    attrs: &BTreeMap<String, String>,
) -> Option<RawIbkrPositionRow> {
    let asset_cat = attrs
        .get("assetCategory")
        .map(|s| s.trim().to_ascii_uppercase())
        .unwrap_or_default();
    if asset_cat == "CASH" {
        return None;
    }

    let raw_symbol = attrs
        .get("symbol")
        .or_else(|| attrs.get("ticker"))
        .map(|s| s.trim())
        .unwrap_or("");
    if raw_symbol.is_empty() {
        return None;
    }

    let raw_pos = attrs
        .get("position")
        .or_else(|| attrs.get("quantity"))
        .map(|s| s.trim().replace(',', ""))
        .unwrap_or_default();
    let position: f64 = raw_pos.parse().ok()?;
    if !position.is_finite() {
        return None;
    }

    let listing_exchange = attrs
        .get("listingExchange")
        .map(|s| s.trim().to_ascii_uppercase())
        .unwrap_or_default();
    let currency = attrs
        .get("currency")
        .map(|s| s.trim().to_ascii_uppercase())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "USD".to_string());
    let description = attrs
        .get("description")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let mark_price = attrs
        .get("markPrice")
        .or_else(|| attrs.get("closePrice"))
        .and_then(|s| s.trim().replace(',', "").parse::<f64>().ok())
        .filter(|v| v.is_finite() && *v > 0.0);
    let level_of_detail = attrs
        .get("levelOfDetail")
        .map(|s| s.trim().to_ascii_uppercase())
        .unwrap_or_default();

    let symbol = raw_symbol.to_ascii_uppercase();
    let api_ticker = map_ibkr_api_ticker(&symbol, &listing_exchange);

    Some(RawIbkrPositionRow {
        tag_name: tag_name.to_string(),
        symbol,
        api_ticker,
        position,
        currency,
        listing_exchange,
        description,
        mark_price,
        level_of_detail,
    })
}

pub fn parse_ibkr_statement_xml(xml: &str) -> Result<IbkrStatementParseOutcome, String> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);

    let mut current_tag = String::new();
    let mut status: Option<String> = None;
    let mut error_code: Option<String> = None;
    let mut error_message: Option<String> = None;
    let mut statement_date: Option<String> = None;
    let mut rows: Vec<RawIbkrPositionRow> = Vec::new();

    loop {
        match reader.read_event() {
            Ok(Event::Start(ref e)) => {
                let name = e.name();
                let tag: &str = name.as_ref();
                if tag == "FlexStatement" {
                    let attrs = read_xml_attrs(e);
                    if statement_date.is_none() {
                        statement_date = attrs
                            .get("toDate")
                            .or_else(|| attrs.get("whenGenerated"))
                            .cloned();
                    }
                } else if tag == "OpenPosition" || tag == "Position" {
                    let attrs = read_xml_attrs(e);
                    if let Some(row) = extract_position_row(tag, &attrs) {
                        rows.push(row);
                    }
                }
                current_tag = tag.to_string();
            }
            Ok(Event::Empty(ref e)) => {
                let name = e.name();
                let tag: &str = name.as_ref();
                if tag == "OpenPosition" || tag == "Position" {
                    let attrs = read_xml_attrs(e);
                    if let Some(row) = extract_position_row(tag, &attrs) {
                        rows.push(row);
                    }
                }
            }
            Ok(Event::Text(e)) => {
                let raw_text: &str = e.as_ref();
                let text = quick_xml::escape::unescape(raw_text)
                    .map(|c| c.into_owned())
                    .unwrap_or_else(|_| raw_text.to_string());
                let trimmed = text.trim();
                if trimmed.is_empty() {
                    continue;
                }
                match current_tag.as_str() {
                    "Status" => status = Some(trimmed.to_string()),
                    "ErrorCode" => error_code = Some(trimmed.to_string()),
                    "ErrorMessage" => error_message = Some(trimmed.to_string()),
                    _ => {}
                }
            }
            Ok(Event::End(_)) => {
                current_tag.clear();
            }
            Ok(Event::Eof) => break,
            Err(err) => {
                return Err(format!(
                    "Falha ao interpretar XML do extrato IBKR (GetStatement): {err}"
                ));
            }
            _ => {}
        }
    }

    // Handle FlexStatementResponse status error / pending generation (code 1019)
    if let Some(ref st) = status {
        if st.eq_ignore_ascii_case("Fail") || st.eq_ignore_ascii_case("Warn") {
            let code = error_code.clone().unwrap_or_default();
            let msg = error_message
                .clone()
                .unwrap_or_else(|| "Erro desconhecido ao obter relatório da IBKR.".to_string());
            if code == "1019" || msg.to_ascii_lowercase().contains("generation in progress") {
                return Ok(IbkrStatementParseOutcome::InProgress {
                    error_code: if code.is_empty() {
                        "1019".to_string()
                    } else {
                        code
                    },
                    error_message: msg,
                });
            }
            return Ok(IbkrStatementParseOutcome::Failed {
                error_code,
                error_message: msg,
            });
        }
    }

    // Prefer <OpenPosition> if present so duplicate <Position> sections don't double-count
    let has_open_positions = rows.iter().any(|r| r.tag_name == "OpenPosition");
    let preferred_rows: Vec<&RawIbkrPositionRow> = if has_open_positions {
        rows.iter()
            .filter(|r| r.tag_name == "OpenPosition")
            .collect()
    } else {
        rows.iter().collect()
    };

    // Group by api_ticker; if a ticker has SUMMARY rows, use SUMMARY rows to avoid double-counting LOT rows
    let mut grouped: BTreeMap<String, Vec<&RawIbkrPositionRow>> = BTreeMap::new();
    for row in preferred_rows {
        grouped.entry(row.api_ticker.clone()).or_default().push(row);
    }

    let mut positions = Vec::new();
    for (api_ticker, ticker_rows) in grouped {
        let has_summary = ticker_rows.iter().any(|r| r.level_of_detail == "SUMMARY");
        let effective_rows: Vec<&RawIbkrPositionRow> = if has_summary {
            ticker_rows
                .into_iter()
                .filter(|r| r.level_of_detail == "SUMMARY")
                .collect()
        } else {
            ticker_rows
        };

        let first = match effective_rows.first() {
            Some(r) => *r,
            None => continue,
        };

        let total_pos: f64 = effective_rows.iter().map(|r| r.position).sum();
        if !total_pos.is_finite() || total_pos <= 1e-12 {
            continue;
        }

        // Round floating noise to 8 decimals
        let clean_pos = (total_pos * 100_000_000.0).round() / 100_000_000.0;
        let description = effective_rows.iter().find_map(|r| r.description.clone());
        let mark_price = effective_rows.iter().find_map(|r| r.mark_price);

        positions.push(IbkrPositionRecord {
            symbol: first.symbol.clone(),
            api_ticker,
            position: clean_pos,
            currency: first.currency.clone(),
            listing_exchange: first.listing_exchange.clone(),
            description,
            mark_price,
        });
    }

    Ok(IbkrStatementParseOutcome::Ready {
        positions,
        statement_date,
    })
}

fn validate_ibkr_statement_url(raw_url: &str) -> Result<reqwest::Url, String> {
    let parsed = reqwest::Url::parse(raw_url.trim())
        .map_err(|e| format!("URL de retorno da IBKR inválida: {e}"))?;
    if parsed.scheme() != "https" {
        return Err("URL de extrato IBKR deve utilizar HTTPS.".to_string());
    }
    let host = parsed
        .host_str()
        .map(|h| h.to_ascii_lowercase())
        .ok_or_else(|| "URL de extrato IBKR sem host válido.".to_string())?;
    if host != "interactivebrokers.com" && !host.ends_with(".interactivebrokers.com") {
        return Err(format!(
            "Host inesperado retornado pelo Flex Web Service: {host}"
        ));
    }
    Ok(parsed)
}

pub async fn fetch_ibkr_flex_positions(
    client: &reqwest::Client,
    token: &str,
    query_id: &str,
) -> Result<IbkrFlexResult, String> {
    let clean_token = token.trim();
    let clean_query_id = query_id.trim();

    if clean_token.is_empty() {
        return Err("Informe o Flex Token da Interactive Brokers.".to_string());
    }
    if clean_query_id.is_empty() || !clean_query_id.chars().all(|c| c.is_ascii_digit()) {
        return Err("Query ID da Interactive Brokers inválido (use apenas números).".to_string());
    }

    // Step 1: SendRequest
    let send_url = reqwest::Url::parse_with_params(
        IBKR_SEND_REQUEST_URL,
        &[("t", clean_token), ("q", clean_query_id), ("v", "3")],
    )
    .map_err(|e| format!("Falha ao montar requisição IBKR SendRequest: {e}"))?;

    let send_resp = client
        .get(send_url)
        .timeout(Duration::from_secs(20))
        .header(reqwest::header::ACCEPT, "application/xml, text/xml, */*")
        .send()
        .await
        .map_err(|e| format!("Erro de conexão com Interactive Brokers (SendRequest): {e}"))?;

    let send_status = send_resp.status();
    let send_xml = send_resp
        .text()
        .await
        .map_err(|e| format!("Erro ao ler resposta da Interactive Brokers: {e}"))?;

    if !send_status.is_success() {
        return Err(format!(
            "Interactive Brokers retornou HTTP {} ao solicitar relatório Flex.",
            send_status.as_u16()
        ));
    }

    let parsed_send = parse_ibkr_send_request_xml(&send_xml)?;
    if !parsed_send.status.eq_ignore_ascii_case("Success") {
        let code = parsed_send.error_code.unwrap_or_default();
        let msg = parsed_send.error_message.unwrap_or_else(|| {
            "Falha ao autenticar no Flex Web Service. Verifique Token e Query ID.".to_string()
        });
        return Err(if code.is_empty() {
            format!("IBKR Flex recusou a solicitação: {msg}")
        } else {
            format!("IBKR Flex recusou a solicitação (código {code}): {msg}")
        });
    }

    let reference_code = parsed_send.reference_code.ok_or_else(|| {
        "Interactive Brokers não retornou <ReferenceCode> no SendRequest.".to_string()
    })?;
    let base_statement_url = parsed_send.url.ok_or_else(|| {
        "Interactive Brokers não retornou <Url> para download do extrato.".to_string()
    })?;
    let mut statement_url = validate_ibkr_statement_url(&base_statement_url)?;
    statement_url
        .query_pairs_mut()
        .append_pair("q", &reference_code)
        .append_pair("t", clean_token)
        .append_pair("v", "3");

    // Step 2: Wait 1.5s and fetch statement with up to 4 retries on ErrorCode 1019
    let mut last_in_progress_msg =
        "Relatório IBKR ainda está sendo gerado (código 1019). Tente novamente em instantes."
            .to_string();

    for attempt in 0..IBKR_MAX_STATEMENT_ATTEMPTS {
        let wait_ms = if attempt == 0 {
            IBKR_RETRY_DELAY_MS
        } else {
            IBKR_RETRY_DELAY_MS + (attempt as u64 * 400)
        };
        tokio::time::sleep(Duration::from_millis(wait_ms)).await;

        let stmt_resp = client
            .get(statement_url.clone())
            .timeout(Duration::from_secs(25))
            .header(reqwest::header::ACCEPT, "application/xml, text/xml, */*")
            .send()
            .await
            .map_err(|e| format!("Erro de conexão ao baixar extrato IBKR: {e}"))?;

        let stmt_status = stmt_resp.status();
        let stmt_xml = stmt_resp
            .text()
            .await
            .map_err(|e| format!("Erro ao ler XML do extrato IBKR: {e}"))?;

        if !stmt_status.is_success() {
            return Err(format!(
                "Interactive Brokers retornou HTTP {} ao baixar extrato Flex.",
                stmt_status.as_u16()
            ));
        }

        match parse_ibkr_statement_xml(&stmt_xml)? {
            IbkrStatementParseOutcome::InProgress {
                error_code,
                error_message,
            } => {
                last_in_progress_msg =
                    format!("IBKR Flex ({error_code}): {error_message}. Tente novamente em alguns segundos.");
                continue;
            }
            IbkrStatementParseOutcome::Failed {
                error_code,
                error_message,
            } => {
                return Err(match error_code {
                    Some(code) if !code.is_empty() => {
                        format!("IBKR Flex erro {code}: {error_message}")
                    }
                    _ => format!("IBKR Flex: {error_message}"),
                });
            }
            IbkrStatementParseOutcome::Ready {
                positions,
                statement_date,
            } => {
                return Ok(IbkrFlexResult {
                    positions,
                    statement_date,
                });
            }
        }
    }

    Err(last_in_progress_msg)
}

// ============================================================================
// BITCOIN ON-CHAIN (ADDRESSES + PURE-RUST BIP32/SLIP-132 WATCH-ONLY DERIVATION)
// ============================================================================

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BtcAddressFormat {
    P2wpkh,     // bc1q... (BIP84 / zpub / wpkh)
    P2shP2wpkh, // 3...    (BIP49 / ypub / sh(wpkh))
    P2pkh,      // 1...    (BIP44 / xpub / pkh)
}

#[derive(Debug, Clone)]
pub struct ExtendedPubKey {
    pub depth: u8,
    pub chain_code: [u8; 32],
    pub pubkey: [u8; 33],
    pub default_format: BtcAddressFormat,
    pub is_bare_xpub: bool,
}

#[derive(Debug, Clone)]
enum ParsedBtcInput {
    Address(String),
    Xpub {
        key: ExtendedPubKey,
        format: BtcAddressFormat,
        try_p2wpkh_fallback: bool,
    },
}

fn hash160(data: &[u8]) -> [u8; 20] {
    let sha = Sha256::digest(data);
    let ripe = Ripemd160::digest(sha);
    let mut out = [0u8; 20];
    out.copy_from_slice(&ripe);
    out
}

pub fn encode_pubkey_to_address(
    pubkey: &[u8; 33],
    format: BtcAddressFormat,
) -> Result<String, String> {
    let pubkey_hash = hash160(pubkey);
    match format {
        BtcAddressFormat::P2wpkh => {
            let hrp = Hrp::parse_unchecked("bc");
            segwit::encode(hrp, segwit::VERSION_0, &pubkey_hash)
                .map_err(|e| format!("Falha ao codificar endereço Bech32: {e}"))
        }
        BtcAddressFormat::P2shP2wpkh => {
            let mut redeem_script = [0u8; 22];
            redeem_script[0] = 0x00;
            redeem_script[1] = 0x14;
            redeem_script[2..22].copy_from_slice(&pubkey_hash);
            let script_hash = hash160(&redeem_script);
            let mut payload = [0u8; 21];
            payload[0] = 0x05;
            payload[1..21].copy_from_slice(&script_hash);
            Ok(bs58::encode(payload).with_check().into_string())
        }
        BtcAddressFormat::P2pkh => {
            let mut payload = [0u8; 21];
            payload[0] = 0x00;
            payload[1..21].copy_from_slice(&pubkey_hash);
            Ok(bs58::encode(payload).with_check().into_string())
        }
    }
}

pub fn derive_child_pubkey(
    parent_pubkey: &[u8; 33],
    parent_chain_code: &[u8; 32],
    index: u32,
) -> Result<([u8; 33], [u8; 32]), String> {
    if index >= 0x8000_0000 {
        return Err(
            "Derivação hardened não é suportada em chaves públicas watch-only.".to_string(),
        );
    }

    let mut data = [0u8; 37];
    data[..33].copy_from_slice(parent_pubkey);
    data[33..37].copy_from_slice(&index.to_be_bytes());

    let mut mac = HmacSha512::new_from_slice(parent_chain_code)
        .map_err(|e| format!("Falha ao inicializar HMAC-SHA512 BIP32: {e}"))?;
    mac.update(&data);
    let result = mac.finalize().into_bytes();

    let mut il = [0u8; 32];
    let mut ir = [0u8; 32];
    il.copy_from_slice(&result[..32]);
    ir.copy_from_slice(&result[32..64]);

    let scalar_opt = Scalar::from_repr(FieldBytes::from(il));
    if bool::from(scalar_opt.is_none()) {
        return Err("Escalar BIP32 inválido (fora da ordem da curva secp256k1).".to_string());
    }
    let scalar = scalar_opt.unwrap();
    if bool::from(scalar.is_zero()) {
        return Err("Escalar BIP32 zero inválido.".to_string());
    }

    let encoded = EncodedPoint::from_bytes(parent_pubkey)
        .map_err(|_| "Chave pública comprimida inválida na chave estendida.".to_string())?;
    let affine_opt = AffinePoint::from_encoded_point(&encoded);
    if bool::from(affine_opt.is_none()) {
        return Err("Ponto secp256k1 inválido na chave estendida.".to_string());
    }
    let parent_point = ProjectivePoint::from(affine_opt.unwrap());
    let child_point = ProjectivePoint::GENERATOR * scalar + parent_point;
    if bool::from(child_point.is_identity()) {
        return Err("Ponto derivado BIP32 degenerado (infinito).".to_string());
    }

    let compressed = child_point.to_affine().to_encoded_point(true);
    let bytes = compressed.as_bytes();
    if bytes.len() != 33 {
        return Err("Chave pública comprimida derivada com tamanho inesperado.".to_string());
    }

    let mut child_pubkey = [0u8; 33];
    child_pubkey.copy_from_slice(bytes);
    Ok((child_pubkey, ir))
}

pub fn decode_extended_pubkey(raw_key: &str) -> Result<ExtendedPubKey, String> {
    let trimmed = raw_key.trim();
    let decoded = bs58::decode(trimmed)
        .with_check(None)
        .into_vec()
        .map_err(|_| {
            format!(
                "Chave pública estendida inválida (checksum Base58Check incorreto): '{}'",
                &trimmed[..trimmed.len().min(16)]
            )
        })?;

    if decoded.len() != 78 {
        return Err("Chave pública estendida deve possuir 78 bytes decodificados.".to_string());
    }

    let version: [u8; 4] = [decoded[0], decoded[1], decoded[2], decoded[3]];
    if version == XPRV_VERSION || version == YPRV_VERSION || version == ZPRV_VERSION {
        return Err(
            "Por segurança, nunca informe chaves privadas (xprv/yprv/zprv). Utilize apenas chaves públicas watch-only (zpub/xpub/ypub) ou endereços."
                .to_string(),
        );
    }

    let (default_format, is_bare_xpub) = match version {
        ZPUB_VERSION => (BtcAddressFormat::P2wpkh, false),
        YPUB_VERSION => (BtcAddressFormat::P2shP2wpkh, false),
        XPUB_VERSION => (BtcAddressFormat::P2pkh, true),
        _ => {
            return Err(
                "Prefixo de chave estendida não suportado. Utilize zpub, xpub, ypub ou descriptor wpkh(...)."
                    .to_string(),
            );
        }
    };

    let depth = decoded[4];
    let mut chain_code = [0u8; 32];
    chain_code.copy_from_slice(&decoded[13..45]);
    let mut pubkey = [0u8; 33];
    pubkey.copy_from_slice(&decoded[45..78]);

    if pubkey[0] != 0x02 && pubkey[0] != 0x03 {
        return Err(
            "Chave pública comprimida inválida (prefixo deve ser 0x02 ou 0x03).".to_string(),
        );
    }

    // Validate point lies on secp256k1
    let encoded = EncodedPoint::from_bytes(&pubkey)
        .map_err(|_| "Chave pública inválida na chave estendida.".to_string())?;
    if bool::from(AffinePoint::from_encoded_point(&encoded).is_none()) {
        return Err("Chave pública fora da curva secp256k1.".to_string());
    }

    Ok(ExtendedPubKey {
        depth,
        chain_code,
        pubkey,
        default_format,
        is_bare_xpub,
    })
}

pub fn validate_btc_address(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() < 26 || trimmed.len() > 90 {
        return None;
    }

    // Native SegWit / Taproot (bc1q... / bc1p...)
    if trimmed.to_ascii_lowercase().starts_with("bc1") {
        let lower = trimmed.to_ascii_lowercase();
        let (hrp, _ver, program) = segwit::decode(&lower).ok()?;
        if hrp.as_str().eq_ignore_ascii_case("bc") && (program.len() == 20 || program.len() == 32) {
            return Some(lower);
        }
        return None;
    }

    // Legacy P2PKH (1...) or P2SH (3...)
    if trimmed.starts_with('1') || trimmed.starts_with('3') {
        let decoded = bs58::decode(trimmed).with_check(None).into_vec().ok()?;
        if decoded.len() == 21 && (decoded[0] == 0x00 || decoded[0] == 0x05) {
            return Some(trimmed.to_string());
        }
    }

    None
}

fn parse_btc_identifier(raw: &str) -> Result<ParsedBtcInput, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Identificador Bitcoin vazio.".to_string());
    }

    // Reject private keys early
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("xprv") || lower.starts_with("yprv") || lower.starts_with("zprv") {
        return Err(
            "Por segurança, nunca informe chaves privadas (xprv/yprv/zprv). Utilize apenas chaves públicas watch-only (zpub/xpub/ypub) ou endereços."
                .to_string(),
        );
    }

    // Check output descriptor syntax: wpkh(...), sh(wpkh(...)), pkh(...)
    let without_checksum = trimmed.split('#').next().unwrap_or(trimmed).trim();
    let (descriptor_format, inner_expr) = if let Some(rest) = without_checksum
        .strip_prefix("sh(wpkh(")
        .and_then(|s| s.strip_suffix("))"))
    {
        (Some(BtcAddressFormat::P2shP2wpkh), rest.trim())
    } else if let Some(rest) = without_checksum
        .strip_prefix("wpkh(")
        .and_then(|s| s.strip_suffix(')'))
    {
        (Some(BtcAddressFormat::P2wpkh), rest.trim())
    } else if let Some(rest) = without_checksum
        .strip_prefix("pkh(")
        .and_then(|s| s.strip_suffix(')'))
    {
        (Some(BtcAddressFormat::P2pkh), rest.trim())
    } else {
        (None, without_checksum)
    };

    // Strip optional key origin `[fingerprint/84'/0'/0']`
    let after_origin = if inner_expr.starts_with('[') {
        if let Some(close_idx) = inner_expr.find(']') {
            inner_expr[close_idx + 1..].trim()
        } else {
            inner_expr
        }
    } else {
        inner_expr
    };

    // Strip optional derivation path suffix like `/0/*`, `/1/*`, `/<0;1>/*`, `/*`
    let key_candidate = after_origin
        .split('/')
        .next()
        .unwrap_or(after_origin)
        .trim();

    if key_candidate.starts_with("zpub")
        || key_candidate.starts_with("xpub")
        || key_candidate.starts_with("ypub")
        || descriptor_format.is_some()
    {
        let key = decode_extended_pubkey(key_candidate)?;
        let format = descriptor_format.unwrap_or(key.default_format);
        let try_p2wpkh_fallback = descriptor_format.is_none() && key.is_bare_xpub;
        return Ok(ParsedBtcInput::Xpub {
            key,
            format,
            try_p2wpkh_fallback,
        });
    }

    if let Some(valid_addr) = validate_btc_address(trimmed) {
        return Ok(ParsedBtcInput::Address(valid_addr));
    }

    Err(format!(
        "Endereço ou chave pública Bitcoin inválida: '{}'. Informe endereços bc1q/1/3 ou chaves zpub/xpub/wpkh(...).",
        &trimmed[..trimmed.len().min(32)]
    ))
}

pub fn derive_account_address(
    account_key: &ExtendedPubKey,
    format: BtcAddressFormat,
    chain: u32,
    index: u32,
) -> Result<String, String> {
    if account_key.depth >= 4 {
        // Key is already at chain level (e.g. m/84'/0'/0'/0)
        let (addr_pub, _) =
            derive_child_pubkey(&account_key.pubkey, &account_key.chain_code, index)?;
        encode_pubkey_to_address(&addr_pub, format)
    } else {
        let (chain_pub, chain_cc) =
            derive_child_pubkey(&account_key.pubkey, &account_key.chain_code, chain)?;
        let (addr_pub, _) = derive_child_pubkey(&chain_pub, &chain_cc, index)?;
        encode_pubkey_to_address(&addr_pub, format)
    }
}

async fn query_esplora_address(
    client: &reqwest::Client,
    address: &str,
    prefer_fallback: bool,
) -> Result<(BtcAddressSummary, &'static str), String> {
    let providers: [(&'static str, &'static str); 2] = if prefer_fallback {
        [
            (BTC_FALLBACK_API, "mempool.space"),
            (BTC_PRIMARY_API, "blockstream.info"),
        ]
    } else {
        [
            (BTC_PRIMARY_API, "blockstream.info"),
            (BTC_FALLBACK_API, "mempool.space"),
        ]
    };

    let mut last_err = String::new();
    for (base_url, label) in providers {
        let url = format!("{base_url}/address/{address}");
        let resp = match client
            .get(&url)
            .timeout(Duration::from_secs(12))
            .send()
            .await
        {
            Ok(r) => r,
            Err(e) => {
                last_err = format!("Erro de conexão em {label}: {e}");
                continue;
            }
        };

        let status = resp.status();
        if !status.is_success() {
            last_err = format!("{label} retornou HTTP {}", status.as_u16());
            continue;
        }

        let parsed = match resp.json::<EsploraAddressResponse>().await {
            Ok(p) => p,
            Err(e) => {
                last_err = format!("Falha ao interpretar JSON de {label}: {e}");
                continue;
            }
        };

        let confirmed_sats = (parsed.chain_stats.funded_txo_sum as i128
            - parsed.chain_stats.spent_txo_sum as i128) as i64;
        let mempool_sats = (parsed.mempool_stats.funded_txo_sum as i128
            - parsed.mempool_stats.spent_txo_sum as i128) as i64;
        let total_sats = confirmed_sats.saturating_add(mempool_sats);
        let tx_count = parsed
            .chain_stats
            .tx_count
            .saturating_add(parsed.mempool_stats.tx_count);

        return Ok((
            BtcAddressSummary {
                address: address.to_string(),
                confirmed_sats,
                mempool_sats,
                total_sats,
                tx_count,
            },
            label,
        ));
    }

    Err(format!(
        "Não foi possível consultar o endereço Bitcoin ({address}) em blockstream.info nem mempool.space: {last_err}"
    ))
}

async fn scan_xpub_format(
    client: &reqwest::Client,
    account_key: &ExtendedPubKey,
    format: BtcAddressFormat,
    seen_addresses: &mut HashSet<String>,
    prefer_fallback: &mut bool,
    last_provider: &mut String,
) -> Result<(Vec<BtcAddressSummary>, usize, u64), String> {
    let mut found: Vec<BtcAddressSummary> = Vec::new();
    let mut scanned = 0usize;
    let mut total_txs = 0u64;

    let chains: &[u32] = if account_key.depth >= 4 {
        &[0]
    } else {
        &[0, 1]
    };

    for &chain in chains {
        let mut consecutive_empty = 0u32;
        for index in 0..BTC_MAX_SCAN_PER_CHAIN {
            let addr = derive_account_address(account_key, format, chain, index)?;
            if !seen_addresses.insert(addr.clone()) {
                continue;
            }

            let (summary, provider) =
                query_esplora_address(client, &addr, *prefer_fallback).await?;
            *last_provider = provider.to_string();
            if provider == "mempool.space" {
                *prefer_fallback = true;
            }

            scanned += 1;
            total_txs = total_txs.saturating_add(summary.tx_count);

            if summary.tx_count == 0 {
                consecutive_empty += 1;
            } else {
                consecutive_empty = 0;
                found.push(summary);
            }

            if consecutive_empty >= BTC_GAP_LIMIT {
                break;
            }

            // Gentle pacing to avoid Esplora public API 429 rate-limits on long scans
            if scanned % 5 == 0 {
                tokio::time::sleep(Duration::from_millis(75)).await;
            }
        }
    }

    Ok((found, scanned, total_txs))
}

pub async fn fetch_btc_onchain_balance(
    client: &reqwest::Client,
    raw_identifiers: Vec<String>,
) -> Result<BtcOnChainBalanceResult, String> {
    let cleaned_tokens: Vec<String> = raw_identifiers
        .into_iter()
        .flat_map(|item| {
            item.split(|c: char| c == '\n' || c == '\r' || c == ',' || c == ';')
                .map(|part| part.trim().to_string())
                .filter(|part| !part.is_empty())
                .collect::<Vec<_>>()
        })
        .collect();

    if cleaned_tokens.is_empty() {
        return Err(
            "Informe ao menos um endereço Bitcoin (bc1q..., 1..., 3...) ou chave pública watch-only (zpub/xpub/wpkh)."
                .to_string(),
        );
    }

    let mut parsed_inputs = Vec::with_capacity(cleaned_tokens.len());
    for token in &cleaned_tokens {
        parsed_inputs.push(parse_btc_identifier(token)?);
    }

    let mut seen_addresses: HashSet<String> = HashSet::new();
    let mut all_summaries: Vec<BtcAddressSummary> = Vec::new();
    let mut scanned_addresses = 0usize;
    let mut prefer_fallback = false;
    let mut provider_used = "blockstream.info".to_string();

    for input in parsed_inputs {
        match input {
            ParsedBtcInput::Address(addr) => {
                if !seen_addresses.insert(addr.clone()) {
                    continue;
                }
                let (summary, provider) =
                    query_esplora_address(client, &addr, prefer_fallback).await?;
                provider_used = provider.to_string();
                if provider == "mempool.space" {
                    prefer_fallback = true;
                }
                scanned_addresses += 1;
                all_summaries.push(summary);
            }
            ParsedBtcInput::Xpub {
                key,
                format,
                try_p2wpkh_fallback,
            } => {
                let (found, scanned, txs) = scan_xpub_format(
                    client,
                    &key,
                    format,
                    &mut seen_addresses,
                    &mut prefer_fallback,
                    &mut provider_used,
                )
                .await?;
                scanned_addresses += scanned;
                all_summaries.extend(found);

                // If bare xpub had zero P2PKH activity, also check Native SegWit (BIP84 bc1q...)
                // since some wallets export BIP84 account keys with xpub prefix instead of zpub.
                if try_p2wpkh_fallback && txs == 0 {
                    let (segwit_found, segwit_scanned, _) = scan_xpub_format(
                        client,
                        &key,
                        BtcAddressFormat::P2wpkh,
                        &mut seen_addresses,
                        &mut prefer_fallback,
                        &mut provider_used,
                    )
                    .await?;
                    scanned_addresses += segwit_scanned;
                    all_summaries.extend(segwit_found);
                }
            }
        }
    }

    let confirmed_sats: i64 = all_summaries
        .iter()
        .map(|s| s.confirmed_sats)
        .fold(0i64, |acc, v| acc.saturating_add(v));
    let mempool_sats: i64 = all_summaries
        .iter()
        .map(|s| s.mempool_sats)
        .fold(0i64, |acc, v| acc.saturating_add(v));
    let total_sats = confirmed_sats.saturating_add(mempool_sats).max(0);
    let total_btc =
        (total_sats as f64 / BTC_SATOSHIS_PER_BTC * 100_000_000.0).round() / 100_000_000.0;
    let funded_addresses = all_summaries.iter().filter(|s| s.total_sats > 0).count();

    Ok(BtcOnChainBalanceResult {
        total_btc,
        total_sats,
        confirmed_sats,
        mempool_sats,
        scanned_addresses,
        funded_addresses,
        provider_used,
        addresses: all_summaries
            .into_iter()
            .filter(|s| s.total_sats > 0 || s.tx_count > 0)
            .collect(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ibkr_send_request_success_and_fail() {
        let ok_xml = r#"
        <FlexStatementResponse timestamp='28 December, 2026 02:15 PM EST'>
          <Status>Success</Status>
          <ReferenceCode>9876543210</ReferenceCode>
          <Url>https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/GetStatement</Url>
        </FlexStatementResponse>
        "#;
        let parsed = parse_ibkr_send_request_xml(ok_xml).expect("should parse SendRequest");
        assert_eq!(parsed.status, "Success");
        assert_eq!(parsed.reference_code.as_deref(), Some("9876543210"));
        assert_eq!(
            parsed.url.as_deref(),
            Some("https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/GetStatement")
        );

        let fail_xml = r#"
        <FlexStatementResponse>
          <Status>Fail</Status>
          <ErrorCode>1012</ErrorCode>
          <ErrorMessage>Token has expired.</ErrorMessage>
        </FlexStatementResponse>
        "#;
        let failed = parse_ibkr_send_request_xml(fail_xml).expect("should parse Fail XML");
        assert_eq!(failed.status, "Fail");
        assert_eq!(failed.error_code.as_deref(), Some("1012"));
        assert_eq!(failed.error_message.as_deref(), Some("Token has expired."));
    }

    #[test]
    fn parses_ibkr_statement_xml_with_lse_mapping_and_1019_retry() {
        let pending_xml = r#"
        <FlexStatementResponse>
          <Status>Fail</Status>
          <ErrorCode>1019</ErrorCode>
          <ErrorMessage>Statement generation in progress. Please try again shortly.</ErrorMessage>
        </FlexStatementResponse>
        "#;
        match parse_ibkr_statement_xml(pending_xml).expect("should parse 1019") {
            IbkrStatementParseOutcome::InProgress { error_code, .. } => {
                assert_eq!(error_code, "1019");
            }
            other => panic!("expected InProgress, got {other:?}"),
        }

        let stmt_xml = r#"
        <FlexQueryResponse queryName="MacroFolio" type="AF">
          <FlexStatements count="1">
            <FlexStatement accountId="U1234567" toDate="20261228">
              <OpenPositions>
                <OpenPosition symbol="VOO" description="VANGUARD S&amp;P 500 ETF" position="5.25" currency="USD" listingExchange="ARCA" markPrice="542.10" assetCategory="STK" levelOfDetail="SUMMARY" />
                <OpenPosition symbol="VOO" description="VANGUARD S&amp;P 500 ETF" position="5.25" currency="USD" listingExchange="ARCA" markPrice="542.10" assetCategory="STK" levelOfDetail="LOT" />
                <OpenPosition symbol="VWRA" description="VANGUARD FTSE ALL-WORLD UCITS" position="42" currency="USD" listingExchange="LSEETF" markPrice="141.50" assetCategory="STK" levelOfDetail="SUMMARY" />
                <OpenPosition symbol="USD" description="CASH" position="1000" currency="USD" listingExchange="" assetCategory="CASH" />
              </OpenPositions>
            </FlexStatement>
          </FlexStatements>
        </FlexQueryResponse>
        "#;

        match parse_ibkr_statement_xml(stmt_xml).expect("should parse statement") {
            IbkrStatementParseOutcome::Ready {
                positions,
                statement_date,
            } => {
                assert_eq!(statement_date.as_deref(), Some("20261228"));
                assert_eq!(positions.len(), 2);

                let voo = positions.iter().find(|p| p.symbol == "VOO").unwrap();
                assert_eq!(voo.api_ticker, "VOO");
                assert!((voo.position - 5.25).abs() < 1e-8);
                assert_eq!(voo.description.as_deref(), Some("VANGUARD S&P 500 ETF"));

                let vwra = positions.iter().find(|p| p.symbol == "VWRA").unwrap();
                assert_eq!(vwra.api_ticker, "VWRA.L");
                assert!((vwra.position - 42.0).abs() < 1e-8);
            }
            other => panic!("expected Ready, got {other:?}"),
        }
    }

    #[test]
    fn derives_official_bip84_zpub_and_wpkh_addresses_accurately() {
        // Official BIP84 test vector (abandon...about, m/84'/0'/0')
        let zpub = "zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs";
        let decoded = decode_extended_pubkey(zpub).expect("valid BIP84 zpub");
        assert_eq!(decoded.depth, 3);
        assert_eq!(decoded.default_format, BtcAddressFormat::P2wpkh);

        // Expected BIP84 m/84'/0'/0'/0/0 -> bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu
        let ext0 = derive_account_address(&decoded, BtcAddressFormat::P2wpkh, 0, 0).unwrap();
        assert_eq!(ext0, "bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu");

        // Expected BIP84 m/84'/0'/0'/0/1 -> bc1qnjg0jd8228aq7egyzacy8cys3knf9xvrerkf9g
        let ext1 = derive_account_address(&decoded, BtcAddressFormat::P2wpkh, 0, 1).unwrap();
        assert_eq!(ext1, "bc1qnjg0jd8228aq7egyzacy8cys3knf9xvrerkf9g");

        // Expected BIP84 m/84'/0'/0'/1/0 -> bc1q8c6fshw2dlwun7ekn9qwf37cu2rn755upcp6el
        let chg0 = derive_account_address(&decoded, BtcAddressFormat::P2wpkh, 1, 0).unwrap();
        assert_eq!(chg0, "bc1q8c6fshw2dlwun7ekn9qwf37cu2rn755upcp6el");

        // Descriptor form wpkh([origin]zpub.../0/*)#checksum should also parse cleanly
        let descriptor = format!("wpkh([73c5da0a/84'/0'/0']{zpub}/0/*)#abcdef12");
        match parse_btc_identifier(&descriptor).expect("descriptor should parse") {
            ParsedBtcInput::Xpub { key, format, .. } => {
                assert_eq!(format, BtcAddressFormat::P2wpkh);
                let derived = derive_account_address(&key, format, 0, 0).unwrap();
                assert_eq!(derived, "bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu");
            }
            _ => panic!("expected Xpub variant"),
        }
    }

    #[test]
    fn rejects_private_extended_keys_and_validates_addresses() {
        let xprv_err = parse_btc_identifier("xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi")
            .unwrap_err();
        assert!(xprv_err.contains("chaves privadas"));

        assert_eq!(
            validate_btc_address("bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu").as_deref(),
            Some("bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu")
        );
        assert!(validate_btc_address("not-a-btc-address").is_none());
    }
}
