use std::fs::{self, File};
use std::io::Write;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{Manager, Monitor, PhysicalSize, RunEvent, WindowEvent};

static EXITING: AtomicBool = AtomicBool::new(false);

const PORTFOLIO_DATA_FILE: &str = "portfolio-data.json";
const PORTFOLIO_BACKUP_FILE: &str = "portfolio-data.bak.json";
const PORTFOLIO_TMP_FILE: &str = "portfolio-data.json.tmp";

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
        let mut file = File::create(tmp).map_err(|e| format!("Falha ao criar arquivo temporário: {e}"))?;
        file.write_all(payload.as_bytes())
            .map_err(|e| format!("Falha ao gravar arquivo temporário: {e}"))?;
        file.sync_all()
            .map_err(|e| format!("Falha ao sincronizar arquivo em disco: {e}"))?;
    }

    if let Err(rename_err) = fs::rename(tmp, target) {
        // Fallback seguro caso o rename falhe por bloqueio transitório no Windows (ex.: antivírus)
        fs::copy(tmp, target)
            .map_err(|copy_err| format!("Falha ao substituir arquivo ({rename_err}; fallback: {copy_err})"))?;
        let _ = fs::remove_file(tmp);
    }

    Ok(())
}

/// Carrega o estado da carteira do disco (`app_data_dir()/portfolio-data.json`),
/// com recuperação automática a partir de `portfolio-data.bak.json` caso o principal esteja corrompido.
#[tauri::command]
fn load_portfolio_file(app: tauri::AppHandle) -> Result<Option<String>, String> {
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

/// Remove os arquivos locais de persistência (usado pelo fluxo de recuperação do ErrorBoundary).
#[tauri::command]
fn clear_portfolio_files(app: tauri::AppHandle) -> Result<(), String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Não foi possível resolver app_data_dir: {e}"))?;

    for name in [PORTFOLIO_DATA_FILE, PORTFOLIO_BACKUP_FILE, PORTFOLIO_TMP_FILE] {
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

    // Título/barra superior precisa estar acessível dentro do monitor
    win_y >= mon_top.saturating_sub(24)
        && win_y <= mon_bottom.saturating_sub(min_visible_px)
        && overlap_x >= min_visible_px
        && overlap_y >= min_visible_px
}

/// Garante que a janela principal abra visível, desminimizada, focada e dentro
/// dos limites seguros de um monitor válido (forçando `window.center()` se estiver fora).
fn ensure_safe_window_bounds(window: &tauri::WebviewWindow) {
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
            }
        }
    }

    if let (Ok(win_pos), Ok(win_size)) = (window.outer_position(), window.outer_size()) {
        let monitors = window.available_monitors().unwrap_or_default();
        let invalid_size = win_size.width < 200 || win_size.height < 200;
        let inside_any_monitor = !monitors.is_empty()
            && monitors.iter().any(|m| {
                is_window_within_monitor(win_pos.x, win_pos.y, win_size.width, win_size.height, m)
            });

        if invalid_size || !inside_any_monitor {
            let _ = window.center();
        }
    } else {
        let _ = window.center();
    }

    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

/// Inicia encerramento limpo do app e ativa um watchdog de segurança para impedir
/// que processos órfãos `msedgewebview2.exe` mantenham lock na pasta `EBWebView`.
fn trigger_clean_exit(app_handle: &tauri::AppHandle) {
    if EXITING.swap(true, Ordering::SeqCst) {
        return;
    }

    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_millis(1200));
        std::process::exit(0);
    });

    app_handle.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Evita perda de renderização GPU / tela preta após Alt+Tab ou oclusão de janela no WebView2 (Windows)
    std::env::set_var(
        "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
        "--disable-features=CalculateNativeWinOcclusion",
    );

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let builder = tauri::Builder::default().plugin(tauri_plugin_single_instance::init(
        |app, _args, _cwd| {
            if let Some(main_window) = app.get_webview_window("main") {
                ensure_safe_window_bounds(&main_window);
            }
        },
    ));

    #[cfg(any(target_os = "android", target_os = "ios"))]
    let builder = tauri::Builder::default();

    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            load_portfolio_file,
            save_portfolio_file,
            clear_portfolio_files
        ])
        .setup(|app| {
            if let Some(main_window) = app.get_webview_window("main") {
                ensure_safe_window_bounds(&main_window);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }

            match event {
                WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed => {
                    trigger_clean_exit(window.app_handle());
                }
                _ => {}
            }
        })
        .build(tauri::generate_context!())
        .expect("erro ao construir o aplicativo desktop MacroFolio");

    app.run(|_app_handle, event| {
        if let RunEvent::Exit = event {
            // Encerramento imediato após o teardown do Tauri, sem processos presos em segundo plano.
            std::process::exit(0);
        }
    });
}
