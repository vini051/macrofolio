// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Configura argumentos de estabilidade gráfica do WebView2 antes de qualquer inicialização do Tauri
    macrofolio_lib::configure_webview2_env();
    macrofolio_lib::run()
}
