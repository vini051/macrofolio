mod android_keystore;
mod integrations;

use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::Write;
use std::path::Path;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tauri::window::Color;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

#[cfg(not(target_os = "android"))]
use std::path::PathBuf;
#[cfg(not(target_os = "android"))]
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(not(target_os = "android"))]
use std::sync::Once;
#[cfg(not(target_os = "android"))]
use tauri::{LogicalSize, Monitor, PhysicalSize, WindowEvent};

#[cfg(not(target_os = "android"))]
static WEBVIEW2_ENV_INIT: Once = Once::new();
#[cfg(not(target_os = "android"))]
static WEBVIEW2_ARGS: OnceLock<String> = OnceLock::new();
#[cfg(not(target_os = "android"))]
static EXITING: AtomicBool = AtomicBool::new(false);
#[cfg(not(target_os = "android"))]
static FRONTEND_READY: AtomicBool = AtomicBool::new(false);
#[cfg(not(target_os = "android"))]
static WINDOW_SHOWN: AtomicBool = AtomicBool::new(false);
#[cfg(not(target_os = "android"))]
static WATCHDOG_RELOADED: AtomicBool = AtomicBool::new(false);

static FILE_IO_LOCK: Mutex<()> = Mutex::new(());
static HTTP_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();

const PORTFOLIO_DATA_FILE: &str = "portfolio-data.json";
const PORTFOLIO_BACKUP_FILE: &str = "portfolio-data.bak.json";
const PORTFOLIO_TMP_FILE: &str = "portfolio-data.json.tmp";

#[cfg(not(target_os = "android"))]
const KEYRING_SERVICE: &str = "com.macrofolio.desktop";
const KEYRING_BRAPI_USER: &str = "brapi_token";
const KEYRING_GITHUB_USER: &str = "github_vault_token";
const KEYRING_IBKR_USER: &str = "ibkr_flex_token";

const GITHUB_USER_AGENT: &str = "MacroFolio-App";
const GITHUB_API_VERSION: &str = "2022-11-28";

const BROWSER_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const ALLOWED_QUOTE_HOSTS: &[&str] = &[
    "query1.finance.yahoo.com",
    "query2.finance.yahoo.com",
    "brapi.dev",
    "economia.awesomeapi.com.br",
    "open.er-api.com",
    "api.coingecko.com",
    "api.binance.com",
];

/// Configura os argumentos do Chromium/WebView2 antes de inicializar o Tauri Builder no Desktop.
/// - Elimina tela preta por oclusão nativa, falha de MPO/DirectComposition e cache de shader GPU corrompido.
/// - Suprime restauração automática de sessão corrompida do Chromium.
/// - Suporta `--safe-mode` ou `--software-rendering` na linha de comando (injeta `--disable-gpu`).
/// - Remove `--disable-gpu-vsync` caso herdado do ambiente (instável em monitores de alta taxa no Windows 11).
#[cfg(not(target_os = "android"))]
pub fn configure_webview2_env() {
    WEBVIEW2_ENV_INIT.call_once(|| {
        let mut args = vec![
            "--disable-features=CalculateNativeWinOcclusion,msWebOOUI,msPdfOOUI,msSmartScreenProtection",
            "--disable-gpu-shader-disk-cache",
            "--use-angle=d3d11",
            "--disable-session-crashed-bubble",
            "--disable-restore-session-state",
            "--no-first-run",
        ];

        let safe_mode = std::env::args().any(|arg| {
            let normalized = arg.trim().to_ascii_lowercase();
            normalized == "--safe-mode" || normalized == "--software-rendering"
        });

        if safe_mode {
            args.push("--disable-gpu");
        }

        let inherited = std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").unwrap_or_default();
        let extra_flags: Vec<&str> = inherited
            .split_whitespace()
            .filter(|flag| *flag != "--disable-gpu-vsync" && !args.contains(flag))
            .collect();

        args.extend(extra_flags);
        let joined = args.join(" ");
        let _ = WEBVIEW2_ARGS.set(joined.clone());
        std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", joined);
    });
}

#[cfg(target_os = "android")]
pub fn configure_webview2_env() {}

#[cfg(not(target_os = "android"))]
fn resolved_webview2_args() -> &'static str {
    configure_webview2_env();
    WEBVIEW2_ARGS.get().map(String::as_str).unwrap_or(
        "--disable-features=CalculateNativeWinOcclusion,msWebOOUI --disable-gpu-shader-disk-cache --use-angle=d3d11",
    )
}

/// Resolve o diretório de dados do WebView2 isolando estritamente `dev` e `release`:
/// - `dev` (`debug_assertions`): `%LOCALAPPDATA%\MacroFolio-Dev\EBWebView`
/// - `release`: `app_local_data_dir()` (diretório padrão da release, preservando dados salvos)
#[cfg(not(target_os = "android"))]
fn resolve_webview_data_dir(app: &tauri::App) -> Option<PathBuf> {
    if cfg!(debug_assertions) {
        app.path()
            .local_data_dir()
            .ok()
            .map(|dir| dir.join("MacroFolio-Dev").join("EBWebView"))
    } else {
        app.path().app_local_data_dir().ok().or_else(|| {
            app.path()
                .local_data_dir()
                .ok()
                .map(|dir| dir.join("MacroFolio"))
        })
    }
}

/// Remove arquivos de lock órfãos deixados por processos `msedgewebview2.exe` encerrados abruptamente,
/// antes de instanciar o WebView2 (executado somente após a validação do `single-instance`).
#[cfg(not(target_os = "android"))]
fn purge_stale_webview_locks(data_dir: &Path) {
    const LOCK_FILES: &[&str] = &[
        "lockfile",
        "SingletonLock",
        "SingletonCookie",
        "SingletonSocket",
    ];

    let candidate_dirs = [
        data_dir.to_path_buf(),
        data_dir.join("Default"),
        data_dir.join("EBWebView"),
        data_dir.join("EBWebView").join("Default"),
    ];

    for dir in candidate_dirs {
        for name in LOCK_FILES {
            let path = dir.join(name);
            if path.exists() {
                let _ = fs::remove_file(path);
            }
        }
    }
}

/// Lê e valida que o arquivo existe, não está vazio e contém JSON estruturalmente válido.
fn read_valid_json_file(path: &Path) -> Option<String> {
    let content = fs::read_to_string(path).ok()?;
    if content.trim().is_empty() {
        return None;
    }
    serde_json::from_str::<serde_json::Value>(&content).ok()?;
    Some(content)
}

/// Escreve conteúdo em arquivo temporário com `sync_all()` antes de substituir o destino,
/// evitando corrupção em caso de queda de energia ou encerramento abrupto.
fn write_atomic_file(target: &Path, tmp: &Path, payload: &str) -> Result<(), String> {
    {
        let mut file =
            File::create(tmp).map_err(|e| format!("Falha ao criar arquivo temporário: {e}"))?;
        file.write_all(payload.as_bytes())
            .map_err(|e| format!("Falha ao gravar arquivo temporário: {e}"))?;
        file.sync_all()
            .map_err(|e| format!("Falha ao sincronizar arquivo em disco: {e}"))?;
    }

    if let Err(rename_err) = fs::rename(tmp, target) {
        // Fallback seguro caso o rename falhe por bloqueio transitório no Windows (ex.: antivírus)
        fs::copy(tmp, target).map_err(|copy_err| {
            format!("Falha ao substituir arquivo ({rename_err}; fallback: {copy_err})")
        })?;
        let _ = fs::remove_file(tmp);
    }

    Ok(())
}

/// Exibe e foca a janela principal no Desktop assim que o frontend concluir o primeiro frame pintado,
/// eliminando qualquer flash preto (`#000000`) durante a subida do WebView2.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn show_main_window(window: tauri::WebviewWindow) {
    FRONTEND_READY.store(true, Ordering::SeqCst);
    WINDOW_SHOWN.store(true, Ordering::SeqCst);
    ensure_safe_window_bounds(&window, true);
}

#[cfg(target_os = "android")]
#[tauri::command]
fn show_main_window() {}

/// Sinaliza ao backend Rust que o React montou com sucesso, desarmando o watchdog de boot.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn frontend_ready(window: tauri::WebviewWindow) {
    FRONTEND_READY.store(true, Ordering::SeqCst);
    if !WINDOW_SHOWN.swap(true, Ordering::SeqCst) {
        ensure_safe_window_bounds(&window, true);
    }
}

#[cfg(target_os = "android")]
#[tauri::command]
fn frontend_ready() {}

fn get_http_client() -> &'static reqwest::Client {
    HTTP_CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .user_agent(BROWSER_USER_AGENT)
            .connect_timeout(Duration::from_secs(6))
            .timeout(Duration::from_secs(12))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    })
}

/// Executa requisição HTTP GET nativa pelo sistema operacional (sem bloqueio de CORS do WebView)
/// para provedores confiáveis de cotações (Yahoo Finance, brapi.dev, CoinGecko, Binance, câmbio).
#[tauri::command]
async fn fetch_url_text(url: String, timeout_ms: Option<u64>) -> Result<String, String> {
    let parsed = reqwest::Url::parse(&url).map_err(|e| format!("URL inválida: {e}"))?;
    if parsed.scheme() != "https" {
        return Err("Apenas URLs HTTPS são permitidas para busca de cotações.".to_string());
    }

    let host = parsed
        .host_str()
        .map(|h| h.to_ascii_lowercase())
        .ok_or_else(|| "URL sem host válido.".to_string())?;

    if !ALLOWED_QUOTE_HOSTS.iter().any(|allowed| *allowed == host) {
        return Err(format!(
            "Host não autorizado para consulta de cotações: {host}"
        ));
    }

    let timeout = Duration::from_millis(timeout_ms.unwrap_or(10_000).clamp(1_000, 30_000));
    let response = get_http_client()
        .get(parsed)
        .timeout(timeout)
        .header(reqwest::header::ACCEPT, "application/json, text/plain, */*")
        .header(
            reqwest::header::ACCEPT_LANGUAGE,
            "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
        )
        .send()
        .await
        .map_err(|e| format!("Erro de rede ao consultar {host}: {e}"))?;

    let status = response.status();
    if !status.is_success() {
        return Err(format!("HTTP {}", status.as_u16()));
    }

    response
        .text()
        .await
        .map_err(|e| format!("Erro ao ler resposta de {host}: {e}"))
}

#[cfg(not(target_os = "android"))]
fn keyring_entry(user: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, user)
        .map_err(|e| format!("Falha ao inicializar entrada no cofre de credenciais: {e}"))
}

#[cfg(not(target_os = "android"))]
fn save_keyring_secret(user: &str, token: &str) -> Result<(), String> {
    let trimmed = token.trim();
    if trimmed.is_empty() {
        return delete_keyring_secret(user);
    }

    let entry = keyring_entry(user)?;
    entry
        .set_password(trimmed)
        .map_err(|e| format!("Falha ao salvar token no cofre do sistema: {e}"))
}

#[cfg(not(target_os = "android"))]
fn get_keyring_secret(user: &str) -> Result<String, String> {
    let entry = keyring_entry(user)?;
    match entry.get_password() {
        Ok(secret) => Ok(secret),
        Err(keyring::Error::NoEntry) => Ok(String::new()),
        Err(e) => Err(format!("Falha ao ler token do cofre do sistema: {e}")),
    }
}

#[cfg(not(target_os = "android"))]
fn delete_keyring_secret(user: &str) -> Result<(), String> {
    let entry = keyring_entry(user)?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("Falha ao remover token do cofre do sistema: {e}")),
    }
}

/// Salva ou atualiza o token da API brapi.dev no Gerenciador de Credenciais nativo do Windows.
/// Se o token estiver vazio (ou só espaços), remove a credencial do cofre.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn save_api_token(token: String) -> Result<(), String> {
    save_keyring_secret(KEYRING_BRAPI_USER, &token)
}

/// Salva ou atualiza o token da API brapi.dev criptografado no Android Keystore nativo.
#[cfg(target_os = "android")]
#[tauri::command]
fn save_api_token(token: String) -> Result<(), String> {
    android_keystore::save_secret(KEYRING_BRAPI_USER, &token)
}

/// Recupera o token da API brapi.dev do cofre nativo (retorna string vazia se não configurado).
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn get_api_token() -> Result<String, String> {
    get_keyring_secret(KEYRING_BRAPI_USER)
}

/// Recupera o token da API brapi.dev descriptografado do Android Keystore nativo.
#[cfg(target_os = "android")]
#[tauri::command]
fn get_api_token() -> Result<String, String> {
    android_keystore::get_secret(KEYRING_BRAPI_USER)
}

/// Remove a credencial da API brapi.dev do cofre nativo (ignora se já não existir).
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn delete_api_token() -> Result<(), String> {
    delete_keyring_secret(KEYRING_BRAPI_USER)
}

/// Remove o token da API brapi.dev do cofre criptografado Android Keystore.
#[cfg(target_os = "android")]
#[tauri::command]
fn delete_api_token() -> Result<(), String> {
    android_keystore::delete_secret(KEYRING_BRAPI_USER)
}

/// Salva ou atualiza o Personal Access Token (PAT) do GitHub Vault no Gerenciador de Credenciais nativo.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn save_github_token(token: String) -> Result<(), String> {
    save_keyring_secret(KEYRING_GITHUB_USER, &token)
}

/// Salva ou atualiza o Personal Access Token (PAT) do GitHub Vault criptografado no Android Keystore nativo.
#[cfg(target_os = "android")]
#[tauri::command]
fn save_github_token(token: String) -> Result<(), String> {
    android_keystore::save_secret(KEYRING_GITHUB_USER, &token)
}

/// Recupera o Personal Access Token do GitHub Vault do cofre nativo (retorna string vazia se não configurado).
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn get_github_token() -> Result<String, String> {
    get_keyring_secret(KEYRING_GITHUB_USER)
}

/// Recupera o Personal Access Token do GitHub Vault descriptografado do Android Keystore nativo.
#[cfg(target_os = "android")]
#[tauri::command]
fn get_github_token() -> Result<String, String> {
    android_keystore::get_secret(KEYRING_GITHUB_USER)
}

/// Remove o Personal Access Token do GitHub Vault do cofre nativo (ignora se já não existir).
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn delete_github_token() -> Result<(), String> {
    delete_keyring_secret(KEYRING_GITHUB_USER)
}

/// Remove o Personal Access Token do GitHub Vault do cofre criptografado Android Keystore.
#[cfg(target_os = "android")]
#[tauri::command]
fn delete_github_token() -> Result<(), String> {
    android_keystore::delete_secret(KEYRING_GITHUB_USER)
}

/// Salva ou atualiza o Flex Token da Interactive Brokers no Gerenciador de Credenciais nativo do Windows.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn save_ibkr_token(token: String) -> Result<(), String> {
    save_keyring_secret(KEYRING_IBKR_USER, &token)
}

/// Salva ou atualiza o Flex Token da Interactive Brokers criptografado no Android Keystore nativo.
#[cfg(target_os = "android")]
#[tauri::command]
fn save_ibkr_token(token: String) -> Result<(), String> {
    android_keystore::save_secret(KEYRING_IBKR_USER, &token)
}

/// Recupera o Flex Token da Interactive Brokers do cofre nativo (retorna string vazia se não configurado).
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn get_ibkr_token() -> Result<String, String> {
    get_keyring_secret(KEYRING_IBKR_USER)
}

/// Recupera o Flex Token da Interactive Brokers descriptografado do Android Keystore nativo.
#[cfg(target_os = "android")]
#[tauri::command]
fn get_ibkr_token() -> Result<String, String> {
    android_keystore::get_secret(KEYRING_IBKR_USER)
}

/// Remove o Flex Token da Interactive Brokers do cofre nativo (ignora se já não existir).
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn delete_ibkr_token() -> Result<(), String> {
    delete_keyring_secret(KEYRING_IBKR_USER)
}

/// Remove o Flex Token da Interactive Brokers do cofre criptografado Android Keystore.
#[cfg(target_os = "android")]
#[tauri::command]
fn delete_ibkr_token() -> Result<(), String> {
    android_keystore::delete_secret(KEYRING_IBKR_USER)
}

/// Consulta posições em aberto na Interactive Brokers via Flex Web Service (v3) sem restrições de CORS.
#[tauri::command]
async fn ibkr_fetch_flex_positions(
    token: String,
    query_id: String,
) -> Result<integrations::IbkrFlexResult, String> {
    integrations::fetch_ibkr_flex_positions(get_http_client(), &token, &query_id).await
}

/// Consulta saldo on-chain de Bitcoin (endereços e chaves públicas estendidas zpub/xpub/ypub/wpkh)
/// utilizando Blockstream.info com fallback automático para Mempool.space.
#[tauri::command]
async fn btc_fetch_onchain_balance(
    identifiers: Vec<String>,
) -> Result<integrations::BtcOnChainBalanceResult, String> {
    integrations::fetch_btc_onchain_balance(get_http_client(), identifiers).await
}

#[derive(Debug, Serialize)]
struct GitHubVaultFileResult {
    exists: bool,
    sha: Option<String>,
    content_json: Option<String>,
}

#[derive(Debug, Serialize)]
struct GitHubVaultPutResult {
    sha: String,
    commit_sha: Option<String>,
}

#[derive(Debug, Serialize)]
struct GitHubRepoAccessResult {
    ok: bool,
    repo_private: bool,
    file_exists: bool,
    sha: Option<String>,
    default_branch: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GitHubApiContentResponse {
    sha: String,
    content: Option<String>,
    encoding: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GitHubApiPutResponse {
    content: Option<GitHubApiShaNode>,
    commit: Option<GitHubApiShaNode>,
}

#[derive(Debug, Deserialize)]
struct GitHubApiShaNode {
    sha: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GitHubApiRepoResponse {
    private: Option<bool>,
    default_branch: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GitHubApiErrorBody {
    message: Option<String>,
}

#[derive(Debug, Serialize)]
struct GitHubApiPutPayload<'a> {
    message: &'a str,
    content: String,
    branch: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    sha: Option<&'a str>,
}

fn validate_github_segment(value: &str, field_name: &str) -> Result<String, String> {
    let trimmed = value.trim();
    if trimmed.is_empty()
        || trimmed == "."
        || trimmed == ".."
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return Err(format!("{field_name} inválido para repositório GitHub."));
    }
    Ok(trimmed.to_string())
}

fn validate_github_branch(branch: &str) -> Result<String, String> {
    let trimmed = branch.trim();
    if trimmed.is_empty()
        || trimmed.contains("..")
        || trimmed.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err("Nome da branch inválido.".to_string());
    }
    Ok(trimmed.to_string())
}

fn validate_github_path(path: &str) -> Result<String, String> {
    let trimmed = path.trim().trim_start_matches('/');
    if trimmed.is_empty() {
        return Err("Caminho do arquivo no repositório não pode estar vazio.".to_string());
    }
    let segments: Vec<&str> = trimmed.split('/').filter(|s| !s.is_empty()).collect();
    if segments.is_empty() || segments.iter().any(|s| *s == "." || *s == "..") {
        return Err("Caminho do arquivo no GitHub contém segmentos inválidos.".to_string());
    }
    Ok(segments.join("/"))
}

fn build_github_repo_url(owner: &str, repo: &str) -> Result<reqwest::Url, String> {
    let mut url = reqwest::Url::parse("https://api.github.com")
        .map_err(|e| format!("Erro interno ao montar URL da API do GitHub: {e}"))?;
    {
        let mut segments = url
            .path_segments_mut()
            .map_err(|_| "Erro interno ao montar caminho da API do GitHub.".to_string())?;
        segments.push("repos");
        segments.push(owner);
        segments.push(repo);
    }
    Ok(url)
}

fn build_github_contents_url(
    owner: &str,
    repo: &str,
    path: &str,
    branch_ref: Option<&str>,
) -> Result<reqwest::Url, String> {
    let mut url = build_github_repo_url(owner, repo)?;
    {
        let mut segments = url
            .path_segments_mut()
            .map_err(|_| "Erro interno ao montar caminho do arquivo no GitHub.".to_string())?;
        segments.push("contents");
        for seg in path.split('/').filter(|s| !s.is_empty()) {
            segments.push(seg);
        }
    }
    if let Some(branch) = branch_ref {
        url.query_pairs_mut().append_pair("ref", branch);
    }
    Ok(url)
}

fn extract_github_error_message(body: &str) -> Option<String> {
    serde_json::from_str::<GitHubApiErrorBody>(body)
        .ok()
        .and_then(|parsed| parsed.message)
        .map(|m| m.trim().to_string())
        .filter(|m| !m.is_empty())
}

fn decode_github_base64_utf8(encoded: &str) -> Result<String, String> {
    let compact: String = encoded.chars().filter(|c| !c.is_whitespace()).collect();
    let bytes = BASE64_STANDARD
        .decode(compact.as_bytes())
        .map_err(|e| format!("Falha ao decodificar Base64 do GitHub: {e}"))?;
    String::from_utf8(bytes)
        .map_err(|e| format!("Conteúdo do arquivo no GitHub não é UTF-8 válido: {e}"))
}

/// Busca um arquivo JSON na GitHub Contents API (`GET /repos/{owner}/{repo}/contents/{path}?ref={branch}`).
/// Decodifica o Base64 em UTF-8 e retorna `exists: false` em caso de HTTP 404 (arquivo/repositório novo).
#[tauri::command]
async fn github_get_vault_file(
    owner: String,
    repo: String,
    branch: String,
    path: String,
    token: String,
) -> Result<GitHubVaultFileResult, String> {
    let owner = validate_github_segment(&owner, "Owner")?;
    let repo = validate_github_segment(&repo, "Repositório")?;
    let branch = validate_github_branch(&branch)?;
    let path = validate_github_path(&path)?;
    let token = token.trim();
    if token.is_empty() {
        return Err("Token de acesso pessoal (PAT) do GitHub não informado.".to_string());
    }

    let url = build_github_contents_url(&owner, &repo, &path, Some(&branch))?;
    let response = get_http_client()
        .get(url)
        .timeout(Duration::from_secs(15))
        .header(reqwest::header::AUTHORIZATION, format!("Bearer {token}"))
        .header(reqwest::header::ACCEPT, "application/vnd.github+json")
        .header("X-GitHub-Api-Version", GITHUB_API_VERSION)
        .header(reqwest::header::USER_AGENT, GITHUB_USER_AGENT)
        .send()
        .await
        .map_err(|e| format!("Erro de conexão com o GitHub: {e}"))?;

    let status = response.status();
    if status == reqwest::StatusCode::NOT_FOUND {
        return Ok(GitHubVaultFileResult {
            exists: false,
            sha: None,
            content_json: None,
        });
    }

    let body = response
        .text()
        .await
        .map_err(|e| format!("Erro ao ler resposta do GitHub: {e}"))?;

    if status == reqwest::StatusCode::UNAUTHORIZED {
        return Err("Token GitHub inválido ou expirado (HTTP 401).".to_string());
    }
    if status == reqwest::StatusCode::FORBIDDEN {
        let detail = extract_github_error_message(&body)
            .unwrap_or_else(|| "Sem permissão de leitura no repositório".to_string());
        return Err(format!("Acesso negado pelo GitHub (HTTP 403): {detail}"));
    }
    if !status.is_success() {
        let detail = extract_github_error_message(&body)
            .unwrap_or_else(|| format!("HTTP {}", status.as_u16()));
        return Err(format!(
            "Falha ao ler cofre no GitHub (HTTP {}): {detail}",
            status.as_u16()
        ));
    }

    let parsed: GitHubApiContentResponse = serde_json::from_str(&body).map_err(|_| {
        "Resposta inesperada do GitHub (verifique se o caminho aponta para um arquivo JSON)."
            .to_string()
    })?;

    if let Some(ref enc) = parsed.encoding {
        if !enc.eq_ignore_ascii_case("base64") {
            return Err(format!(
                "Codificação não suportada pelo GitHub Vault: {enc}"
            ));
        }
    }

    let raw_b64 = parsed.content.ok_or_else(|| {
        "O arquivo no GitHub não retornou conteúdo inline (arquivo muito grande ou vazio)."
            .to_string()
    })?;
    let decoded = decode_github_base64_utf8(&raw_b64)?;

    Ok(GitHubVaultFileResult {
        exists: true,
        sha: Some(parsed.sha),
        content_json: Some(decoded),
    })
}

/// Grava/atualiza o arquivo JSON na GitHub Contents API (`PUT /repos/{owner}/{repo}/contents/{path}`)
/// codificando em Base64 UTF-8 com trava otimista via `sha` (retorna `CONFLICT:` em HTTP 409/422).
#[tauri::command]
async fn github_put_vault_file(
    owner: String,
    repo: String,
    branch: String,
    path: String,
    token: String,
    content_json: String,
    sha: Option<String>,
    commit_message: String,
) -> Result<GitHubVaultPutResult, String> {
    let owner = validate_github_segment(&owner, "Owner")?;
    let repo = validate_github_segment(&repo, "Repositório")?;
    let branch = validate_github_branch(&branch)?;
    let path = validate_github_path(&path)?;
    let token = token.trim();
    if token.is_empty() {
        return Err("Token de acesso pessoal (PAT) do GitHub não informado.".to_string());
    }

    let clean_message = {
        let trimmed = commit_message.trim();
        if trimmed.is_empty() {
            "sync: atualização MacroFolio"
        } else {
            trimmed
        }
    };
    let clean_sha = sha
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());

    let encoded_content = BASE64_STANDARD.encode(content_json.as_bytes());
    let payload = GitHubApiPutPayload {
        message: clean_message,
        content: encoded_content,
        branch: &branch,
        sha: clean_sha,
    };

    let url = build_github_contents_url(&owner, &repo, &path, None)?;
    let response = get_http_client()
        .put(url)
        .timeout(Duration::from_secs(20))
        .header(reqwest::header::AUTHORIZATION, format!("Bearer {token}"))
        .header(reqwest::header::ACCEPT, "application/vnd.github+json")
        .header("X-GitHub-Api-Version", GITHUB_API_VERSION)
        .header(reqwest::header::USER_AGENT, GITHUB_USER_AGENT)
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Erro de conexão ao enviar carteira ao GitHub: {e}"))?;

    let status = response.status();
    let body = response
        .text()
        .await
        .map_err(|e| format!("Erro ao ler confirmação de envio do GitHub: {e}"))?;

    if status == reqwest::StatusCode::CONFLICT
        || status == reqwest::StatusCode::UNPROCESSABLE_ENTITY
    {
        let detail = extract_github_error_message(&body)
            .unwrap_or_else(|| "SHA remoto divergente".to_string());
        return Err(format!(
            "CONFLICT: HTTP {} — O arquivo no GitHub foi alterado por outro dispositivo ({detail}).",
            status.as_u16()
        ));
    }

    if status == reqwest::StatusCode::UNAUTHORIZED {
        return Err("Token GitHub inválido ou expirado (HTTP 401).".to_string());
    }
    if status == reqwest::StatusCode::FORBIDDEN {
        let detail = extract_github_error_message(&body).unwrap_or_else(|| {
            "Verifique se o Fine-Grained Token possui permissão Contents: Read and write"
                .to_string()
        });
        return Err(format!("Permissão negada pelo GitHub (HTTP 403): {detail}"));
    }
    if status == reqwest::StatusCode::NOT_FOUND {
        return Err(format!(
            "Repositório {owner}/{repo} ou branch '{branch}' não encontrados (HTTP 404)."
        ));
    }
    if !status.is_success() {
        let detail = extract_github_error_message(&body)
            .unwrap_or_else(|| format!("HTTP {}", status.as_u16()));
        return Err(format!(
            "Falha ao gravar no GitHub (HTTP {}): {detail}",
            status.as_u16()
        ));
    }

    let parsed: GitHubApiPutResponse = serde_json::from_str(&body)
        .map_err(|e| format!("Falha ao interpretar retorno do GitHub após envio: {e}"))?;

    let new_sha = parsed
        .content
        .and_then(|node| node.sha)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "GitHub não retornou o novo SHA do arquivo após gravação.".to_string())?;

    let commit_sha = parsed.commit.and_then(|node| node.sha);

    Ok(GitHubVaultPutResult {
        sha: new_sha,
        commit_sha,
    })
}

/// Valida acesso ao repositório privado no GitHub e verifica se o arquivo do cofre já existe na branch informada.
#[tauri::command]
async fn github_check_repo_access(
    owner: String,
    repo: String,
    branch: String,
    path: String,
    token: String,
) -> Result<GitHubRepoAccessResult, String> {
    let owner_clean = validate_github_segment(&owner, "Owner")?;
    let repo_clean = validate_github_segment(&repo, "Repositório")?;
    let branch_clean = validate_github_branch(&branch)?;
    let path_clean = validate_github_path(&path)?;
    let token_clean = token.trim();
    if token_clean.is_empty() {
        return Err("Informe o Fine-Grained Token (PAT) do GitHub.".to_string());
    }

    let repo_url = build_github_repo_url(&owner_clean, &repo_clean)?;
    let response = get_http_client()
        .get(repo_url)
        .timeout(Duration::from_secs(15))
        .header(
            reqwest::header::AUTHORIZATION,
            format!("Bearer {token_clean}"),
        )
        .header(reqwest::header::ACCEPT, "application/vnd.github+json")
        .header("X-GitHub-Api-Version", GITHUB_API_VERSION)
        .header(reqwest::header::USER_AGENT, GITHUB_USER_AGENT)
        .send()
        .await
        .map_err(|e| format!("Erro de conexão com o GitHub: {e}"))?;

    let status = response.status();
    let body = response
        .text()
        .await
        .map_err(|e| format!("Erro ao ler dados do repositório no GitHub: {e}"))?;

    if status == reqwest::StatusCode::UNAUTHORIZED {
        return Err("Token GitHub inválido ou expirado (HTTP 401).".to_string());
    }
    if status == reqwest::StatusCode::FORBIDDEN {
        let detail = extract_github_error_message(&body)
            .unwrap_or_else(|| "Verifique permissões Contents (Read and write)".to_string());
        return Err(format!("Acesso negado ao repositório (HTTP 403): {detail}"));
    }
    if status == reqwest::StatusCode::NOT_FOUND {
        return Err(format!(
            "Repositório {owner_clean}/{repo_clean} não encontrado ou token sem acesso (HTTP 404)."
        ));
    }
    if !status.is_success() {
        let detail = extract_github_error_message(&body)
            .unwrap_or_else(|| format!("HTTP {}", status.as_u16()));
        return Err(format!(
            "Erro ao validar repositório no GitHub (HTTP {}): {detail}",
            status.as_u16()
        ));
    }

    let repo_meta = serde_json::from_str::<GitHubApiRepoResponse>(&body).ok();
    let file_probe = github_get_vault_file(
        owner_clean,
        repo_clean,
        branch_clean,
        path_clean,
        token_clean.to_string(),
    )
    .await?;

    Ok(GitHubRepoAccessResult {
        ok: true,
        repo_private: repo_meta.as_ref().and_then(|r| r.private).unwrap_or(true),
        file_exists: file_probe.exists,
        sha: file_probe.sha,
        default_branch: repo_meta.and_then(|r| r.default_branch),
    })
}

/// Carrega o estado da carteira do disco (`app_data_dir()/portfolio-data.json`),
/// com recuperação automática a partir de `portfolio-data.bak.json` caso o principal esteja corrompido.
#[tauri::command]
fn load_portfolio_file(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let _guard = FILE_IO_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());

    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Não foi possível resolver app_data_dir: {e}"))?;

    let main_path = dir.join(PORTFOLIO_DATA_FILE);
    let bak_path = dir.join(PORTFOLIO_BACKUP_FILE);

    if let Some(content) = read_valid_json_file(&main_path) {
        return Ok(Some(content));
    }

    if let Some(bak_content) = read_valid_json_file(&bak_path) {
        let tmp_path = dir.join(PORTFOLIO_TMP_FILE);
        let _ = write_atomic_file(&main_path, &tmp_path, &bak_content);
        return Ok(Some(bak_content));
    }

    Ok(None)
}

/// Salva o estado da carteira em `app_data_dir()/portfolio-data.json`,
/// preservando a versão anterior válida em `portfolio-data.bak.json` antes de sobrescrever.
#[tauri::command]
fn save_portfolio_file(app: tauri::AppHandle, payload: String) -> Result<(), String> {
    serde_json::from_str::<serde_json::Value>(&payload)
        .map_err(|e| format!("Payload JSON inválido para persistência em disco: {e}"))?;

    let _guard = FILE_IO_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());

    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Não foi possível resolver app_data_dir: {e}"))?;

    fs::create_dir_all(&dir)
        .map_err(|e| format!("Falha ao criar diretório de dados do aplicativo: {e}"))?;

    let main_path = dir.join(PORTFOLIO_DATA_FILE);
    let bak_path = dir.join(PORTFOLIO_BACKUP_FILE);
    let tmp_path = dir.join(PORTFOLIO_TMP_FILE);

    // Antes de sobrescrever, copia o arquivo principal válido para .bak.json
    if main_path.exists() && read_valid_json_file(&main_path).is_some() {
        let _ = fs::copy(&main_path, &bak_path);
    }

    write_atomic_file(&main_path, &tmp_path, &payload)
}

/// Remove os arquivos locais de persistência (usado pelo fluxo de recuperação do ErrorBoundary/Watchdog).
#[tauri::command]
fn clear_portfolio_files(app: tauri::AppHandle) -> Result<(), String> {
    let _guard = FILE_IO_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());

    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Não foi possível resolver app_data_dir: {e}"))?;

    for name in [
        PORTFOLIO_DATA_FILE,
        PORTFOLIO_BACKUP_FILE,
        PORTFOLIO_TMP_FILE,
    ] {
        let path = dir.join(name);
        if path.exists() {
            let _ = fs::remove_file(path);
        }
    }

    Ok(())
}

/// Verifica se a janela possui ao menos uma região interativa dentro dos limites de um monitor.
#[cfg(not(target_os = "android"))]
fn is_window_within_monitor(
    win_x: i32,
    win_y: i32,
    win_w: u32,
    win_h: u32,
    monitor: &Monitor,
) -> bool {
    let mon_pos = monitor.position();
    let mon_size = monitor.size();

    let min_visible_px = 120i32;
    let mon_left = mon_pos.x;
    let mon_top = mon_pos.y;
    let mon_right = mon_pos.x.saturating_add(mon_size.width as i32);
    let mon_bottom = mon_pos.y.saturating_add(mon_size.height as i32);

    let win_right = win_x.saturating_add(win_w as i32);
    let win_bottom = win_y.saturating_add(win_h as i32);

    let overlap_x = win_right.min(mon_right) - win_x.max(mon_left);
    let overlap_y = win_bottom.min(mon_bottom) - win_y.max(mon_top);

    // Barra superior precisa estar acessível dentro do monitor
    win_y >= mon_top.saturating_sub(24)
        && win_y <= mon_bottom.saturating_sub(min_visible_px)
        && overlap_x >= min_visible_px
        && overlap_y >= min_visible_px
}

/// Garante que a janela principal esteja dentro dos limites seguros de um monitor conectado.
/// Quando `reveal` é `true`, desminimiza, exibe (`show`) e foca (`set_focus`) a janela.
#[cfg(not(target_os = "android"))]
fn ensure_safe_window_bounds(window: &tauri::WebviewWindow, reveal: bool) {
    let monitors = window.available_monitors().unwrap_or_default();

    let needs_reset = match (window.outer_position(), window.outer_size()) {
        (Ok(win_pos), Ok(win_size)) => {
            let invalid_coords = win_pos.x < -10_000 || win_pos.y < -10_000;
            let invalid_size = win_size.width < 200 || win_size.height < 200;
            let inside_any_monitor = !monitors.is_empty()
                && monitors.iter().any(|m| {
                    is_window_within_monitor(
                        win_pos.x,
                        win_pos.y,
                        win_size.width,
                        win_size.height,
                        m,
                    )
                });
            invalid_coords || invalid_size || (!monitors.is_empty() && !inside_any_monitor)
        }
        _ => true,
    };

    if needs_reset {
        let _ = window.unminimize();
        let _ = window.set_size(LogicalSize::new(1280.0, 800.0));
        let _ = window.center();
    }

    // Clamp adicional caso a janela ainda ultrapasse a área útil do monitor atual/primário
    let target_monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten());

    if let Some(monitor) = target_monitor {
        let mon_size = monitor.size();
        let min_w = 800u32.min(mon_size.width);
        let min_h = 600u32.min(mon_size.height);
        let max_w = mon_size.width.saturating_sub(32).max(min_w);
        let max_h = mon_size.height.saturating_sub(64).max(min_h);

        if let Ok(current_size) = window.outer_size() {
            let clamped_w = current_size.width.clamp(min_w, max_w);
            let clamped_h = current_size.height.clamp(min_h, max_h);
            if clamped_w != current_size.width || clamped_h != current_size.height {
                let _ = window.set_size(PhysicalSize::new(clamped_w, clamped_h));
                let _ = window.center();
            }
        }
    }

    if reveal {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Constrói a janela `"main"` programaticamente no Desktop com `data_directory` isolado e `visible(false)`.
#[cfg(not(target_os = "android"))]
fn build_main_window(
    app: &tauri::App,
    data_dir: Option<&Path>,
) -> tauri::Result<tauri::WebviewWindow> {
    let title = if cfg!(debug_assertions) {
        "MacroFolio [DEV] — Macroalocação Hierárquica"
    } else {
        "MacroFolio — Macroalocação Hierárquica"
    };

    let mut builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title(title)
        .inner_size(1280.0, 800.0)
        .min_inner_size(960.0, 640.0)
        .resizable(true)
        .center()
        .transparent(false)
        .background_color(Color(9, 13, 22, 255))
        .visible(false)
        .additional_browser_args(resolved_webview2_args());

    if let Some(dir) = data_dir {
        builder = builder.data_directory(dir.to_path_buf());
    }

    builder.build()
}

/// Task de segurança de exibição (800ms) + watchdog de boot (3.5s) no Desktop:
/// - Após 800ms: garante que a janela seja exibida e focada mesmo que o frontend atrase o `show_main_window`.
/// - Após 3.5s: se `frontend_ready` ainda não foi recebido, força um reload automático único do WebView.
#[cfg(not(target_os = "android"))]
fn spawn_startup_guards(app_handle: tauri::AppHandle) {
    let show_handle = app_handle.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(800)).await;
        if EXITING.load(Ordering::SeqCst) || WINDOW_SHOWN.swap(true, Ordering::SeqCst) {
            return;
        }
        if let Some(main_window) = show_handle.get_webview_window("main") {
            ensure_safe_window_bounds(&main_window, true);
        }
    });

    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(3500)).await;
        if EXITING.load(Ordering::SeqCst) || FRONTEND_READY.load(Ordering::SeqCst) {
            return;
        }
        if WATCHDOG_RELOADED.swap(true, Ordering::SeqCst) {
            return;
        }
        if let Some(main_window) = app_handle.get_webview_window("main") {
            ensure_safe_window_bounds(&main_window, true);
            let _ = main_window.eval("window.location.reload()");
        }
    });
}

/// Encerramento limpo e atômico no Windows: oculta imediatamente a janela principal,
/// aguarda 50ms para flush pendente e solicita `app.exit(0)` para teardown limpo do WebView2
/// (liberando o lock de `EBWebView` sem deixar processos zumbis `msedgewebview2.exe`).
#[cfg(not(target_os = "android"))]
fn trigger_clean_exit(window: &tauri::Window) {
    if EXITING.swap(true, Ordering::SeqCst) {
        return;
    }

    let _ = window.hide();
    let app_handle = window.app_handle().clone();

    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(50));
        app_handle.exit(0);

        // Failsafe de último recurso caso o COM/WebView2 trave no teardown por >1.5s
        std::thread::sleep(Duration::from_millis(1500));
        std::process::exit(0);
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    configure_webview2_env();

    let mut builder = tauri::Builder::default();

    // Em release no Desktop, Single Instance é o PRIMEIRO plugin registrado (impedindo duas instâncias
    // instaladas sem colidir com sessões paralelas de `tauri dev`, que possuem `data_directory` isolado).
    #[cfg(not(target_os = "android"))]
    if !cfg!(debug_assertions) {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if EXITING.load(Ordering::SeqCst) {
                return;
            }
            if let Some(main_window) = app.get_webview_window("main") {
                ensure_safe_window_bounds(&main_window, true);
            }
        }));
    }

    builder = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            show_main_window,
            frontend_ready,
            fetch_url_text,
            save_api_token,
            get_api_token,
            delete_api_token,
            save_github_token,
            get_github_token,
            delete_github_token,
            save_ibkr_token,
            get_ibkr_token,
            delete_ibkr_token,
            ibkr_fetch_flex_positions,
            btc_fetch_onchain_balance,
            github_get_vault_file,
            github_put_vault_file,
            github_check_repo_access,
            load_portfolio_file,
            save_portfolio_file,
            clear_portfolio_files
        ])
        .setup(|app| {
            #[cfg(not(target_os = "android"))]
            {
                let data_dir = resolve_webview_data_dir(app);
                if let Some(ref dir) = data_dir {
                    let _ = fs::create_dir_all(dir);
                    purge_stale_webview_locks(dir);
                }

                let main_window = match build_main_window(app, data_dir.as_deref()) {
                    Ok(win) => win,
                    Err(first_err) => {
                        eprintln!(
                            "[MacroFolio] Primeira tentativa de criar WebView2 falhou ({first_err}); tentando limpeza e retry..."
                        );
                        std::thread::sleep(Duration::from_millis(250));
                        if let Some(ref dir) = data_dir {
                            purge_stale_webview_locks(dir);
                        }
                        build_main_window(app, data_dir.as_deref())?
                    }
                };

                // Valida limites de tela mantendo a janela oculta até `show_main_window` ou safety-net de 800ms
                ensure_safe_window_bounds(&main_window, false);
                spawn_startup_guards(app.handle().clone());
            }

            #[cfg(target_os = "android")]
            {
                WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                    .background_color(Color(9, 13, 22, 255))
                    .build()?;
            }

            Ok(())
        });

    #[cfg(not(target_os = "android"))]
    {
        builder = builder.on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }

            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    trigger_clean_exit(window);
                }
                WindowEvent::Destroyed => {
                    if !EXITING.swap(true, Ordering::SeqCst) {
                        window.app_handle().exit(0);
                    }
                }
                _ => {}
            }
        });
    }

    let app = match builder.build(tauri::generate_context!()) {
        Ok(app) => app,
        Err(err) => {
            eprintln!("[MacroFolio] Falha crítica ao construir o aplicativo Tauri: {err}");
            return;
        }
    };

    // Permite que o runtime Tauri conclua o Drop limpo do WebView2/COM ao sair
    app.run(|_app_handle, _event| {});
}
