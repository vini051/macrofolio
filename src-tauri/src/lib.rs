use std::fs::{self, File};
use std::io::Write;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, Once, OnceLock};
use std::time::Duration;
use tauri::{LogicalSize, Manager, Monitor, PhysicalSize, WindowEvent};

static WEBVIEW2_ENV_INIT: Once = Once::new();
static EXITING: AtomicBool = AtomicBool::new(false);
static FRONTEND_READY: AtomicBool = AtomicBool::new(false);
static WATCHDOG_RELOADED: AtomicBool = AtomicBool::new(false);
static FILE_IO_LOCK: Mutex<()> = Mutex::new(());
static HTTP_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();

const PORTFOLIO_DATA_FILE: &str = "portfolio-data.json";
const PORTFOLIO_BACKUP_FILE: &str = "portfolio-data.bak.json";
const PORTFOLIO_TMP_FILE: &str = "portfolio-data.json.tmp";

const KEYRING_SERVICE: &str = "com.macrofolio.desktop";
const KEYRING_BRAPI_USER: &str = "brapi_token";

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

/// Configura os argumentos do Chromium/WebView2 antes de inicializar o Tauri Builder.
/// - Elimina tela preta por oclusão nativa, falha de MPO/DirectComposition e cache de shader GPU corrompido.
/// - Suprime restauração automática de sessão corrompida do Chromium.
/// - Suporta `--safe-mode` ou `--software-rendering` na linha de comando (injeta `--disable-gpu`).
/// - Remove `--disable-gpu-vsync` caso herdado do ambiente (instável em monitores de alta taxa no Windows 11).
pub fn configure_webview2_env() {
    WEBVIEW2_ENV_INIT.call_once(|| {
        let mut args = vec![
            "--disable-features=CalculateNativeWinOcclusion,msWebOOUI",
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
        std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", args.join(" "));
    });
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

/// Sinaliza ao backend Rust que o React montou com sucesso, desarmando o watchdog de boot de 5s.
#[tauri::command]
fn frontend_ready() {
    FRONTEND_READY.store(true, Ordering::SeqCst);
}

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

/// Executa requisição HTTP GET nativa pelo sistema operacional (sem bloqueio de CORS do WebView2)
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

fn brapi_keyring_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_BRAPI_USER)
        .map_err(|e| format!("Falha ao inicializar entrada no cofre de credenciais: {e}"))
}

/// Salva ou atualiza o token da API brapi.dev no Gerenciador de Credenciais nativo do Windows.
/// Se o token estiver vazio (ou só espaços), remove a credencial do cofre.
#[tauri::command]
fn save_api_token(token: String) -> Result<(), String> {
    let trimmed = token.trim();
    if trimmed.is_empty() {
        return delete_api_token();
    }

    let entry = brapi_keyring_entry()?;
    entry
        .set_password(trimmed)
        .map_err(|e| format!("Falha ao salvar token no cofre do sistema: {e}"))
}

/// Recupera o token da API brapi.dev do cofre nativo (retorna string vazia se não configurado).
#[tauri::command]
fn get_api_token() -> Result<String, String> {
    let entry = brapi_keyring_entry()?;
    match entry.get_password() {
        Ok(secret) => Ok(secret),
        Err(keyring::Error::NoEntry) => Ok(String::new()),
        Err(e) => Err(format!("Falha ao ler token do cofre do sistema: {e}")),
    }
}

/// Remove a credencial da API brapi.dev do cofre nativo (ignora se já não existir).
#[tauri::command]
fn delete_api_token() -> Result<(), String> {
    let entry = brapi_keyring_entry()?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("Falha ao remover token do cofre do sistema: {e}")),
    }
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

/// Garante que a janela principal abra visível, desminimizada, focada e dentro
/// dos limites seguros de um monitor conectado. Caso esteja fora dos limites
/// (ex.: `x < -10000`, `y < -10000` ou tamanho zero), desminimiza, redimensiona
/// para `1280x800` e executa `window.center()`.
fn ensure_safe_window_bounds(window: &tauri::WebviewWindow) {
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

    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

/// Watchdog de boot (5s): se o frontend React não confirmar `frontend_ready` em até 5 segundos,
/// força um reload automático único do WebView para destravar qualquer engasgo inicial do Chromium.
fn spawn_boot_watchdog(app_handle: tauri::AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(5));
        if EXITING.load(Ordering::SeqCst) || FRONTEND_READY.load(Ordering::SeqCst) {
            return;
        }
        if WATCHDOG_RELOADED.swap(true, Ordering::SeqCst) {
            return;
        }
        if let Some(main_window) = app_handle.get_webview_window("main") {
            let _ = main_window.eval("window.location.reload()");
        }
    });
}

/// Encerramento limpo e atômico no Windows: oculta imediatamente a janela principal,
/// aguarda 50ms para flush pendente e solicita `app.exit(0)` para teardown limpo do WebView2
/// (liberando o lock de `EBWebView` sem deixar processos zumbis `msedgewebview2.exe`).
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

    // Single Instance deve ser sempre o PRIMEIRO plugin registrado no Builder
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let builder =
        tauri::Builder::default().plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if EXITING.load(Ordering::SeqCst) {
                return;
            }
            if let Some(main_window) = app.get_webview_window("main") {
                ensure_safe_window_bounds(&main_window);
            }
        }));

    #[cfg(any(target_os = "android", target_os = "ios"))]
    let builder = tauri::Builder::default();

    let app = match builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            frontend_ready,
            fetch_url_text,
            save_api_token,
            get_api_token,
            delete_api_token,
            load_portfolio_file,
            save_portfolio_file,
            clear_portfolio_files
        ])
        .setup(|app| {
            if let Some(main_window) = app.get_webview_window("main") {
                ensure_safe_window_bounds(&main_window);
            }
            spawn_boot_watchdog(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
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
        })
        .build(tauri::generate_context!())
    {
        Ok(app) => app,
        Err(err) => {
            eprintln!("[MacroFolio] Falha crítica ao construir o aplicativo Tauri: {err}");
            return;
        }
    };

    // Permite que o runtime Tauri conclua o Drop limpo do WebView2/COM ao sair (sem matar via exit abrupto)
    app.run(|_app_handle, _event| {});
}
