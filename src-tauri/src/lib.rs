use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{Manager, PhysicalPosition, PhysicalSize, RunEvent, WindowEvent};

static EXITING: AtomicBool = AtomicBool::new(false);

/// Garante que a janela principal abra visível, desminimizada, focada e dentro
/// dos limites seguros do monitor (proteção contra restauração fora da tela ou 0x0).
fn ensure_safe_window_bounds(window: &tauri::WebviewWindow) {
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten());

    if let Some(monitor) = monitor {
        let mon_pos = monitor.position();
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

        if let (Ok(win_pos), Ok(win_size)) = (window.outer_position(), window.outer_size()) {
            let min_x = mon_pos.x;
            let min_y = mon_pos.y;
            let max_x = mon_pos.x + (mon_size.width as i32).saturating_sub(120);
            let max_y = mon_pos.y + (mon_size.height as i32).saturating_sub(120);

            let out_of_bounds = win_pos.x < min_x
                || win_pos.y < min_y
                || win_pos.x > max_x
                || win_pos.y > max_y
                || win_size.width < 200
                || win_size.height < 200;

            if out_of_bounds {
                let clamped_x = win_pos.x.clamp(min_x, max_x.max(min_x));
                let clamped_y = win_pos.y.clamp(min_y, max_y.max(min_y));
                let _ = window.set_position(PhysicalPosition::new(clamped_x, clamped_y));
                let _ = window.center();
            }
        }
    }

    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

/// Inicia encerramento limpo do app e ativa um watchdog de segurança para impedir
/// que processos órfãos do WebView2 mantenham lock na pasta EBWebView no Windows.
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
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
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
            // Encerramento imediato após o teardown do Tauri, sem threads remanescentes.
            std::process::exit(0);
        }
    });
}
