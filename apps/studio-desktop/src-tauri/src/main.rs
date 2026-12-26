#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod engine;
mod files;
use engine::{Connection, Engine, PendingConnection};
use files::*;
use std::{path::PathBuf, sync::Mutex};
use tauri::{DragDropEvent, Manager, RunEvent, State, WindowEvent};

struct Host(Mutex<Option<Engine>>, PendingConnection);

#[tauri::command]
async fn get_engine_connection(host: State<'_, Host>) -> Result<Connection, String> {
    let pending = host.1.clone();
    tauri::async_runtime::spawn_blocking(move || pending.wait())
        .await
        .map_err(|_| "Local engine connection interrupted. Reopen Studio.")?
        .map_err(|message| {
            let status = host
                .0
                .lock()
                .ok()
                .and_then(|mut engine| engine.as_mut()?.exit_code());
            match status {
                Some(code) => format!("{message} (exit code {code})"),
                None => message.to_owned(),
            }
        })
}

fn main() {
    tauri::Builder::default()
        .manage(Pending::default())
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            let base = PathBuf::from(cwd);
            enqueue(app, args.into_iter().skip(1).map(|a| base.join(a)));
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            enqueue(app.handle(), std::env::args_os().skip(1).map(PathBuf::from));
            let dir = app.path().resource_dir()?.join("engine");
            let host = match Engine::start(dir) {
                Ok((engine, pending)) => Host(Mutex::new(Some(engine)), pending),
                Err(err) => Host(Mutex::new(None), PendingConnection::ready(Err(err))),
            };
            app.manage(host);
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) = event {
                enqueue(window.app_handle(), paths.iter().cloned());
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_engine_connection,
            get_initial_bundle_path,
            take_recording,
            pick_bundle,
            save_spec
        ])
        .build(tauri::generate_context!())
        .expect("Studio startup failed")
        .run(|app, event| match event {
            RunEvent::Exit => {
                if let Ok(mut child) = app.state::<Host>().0.lock() {
                    child.take();
                }
            }
            #[cfg(target_os = "macos")]
            RunEvent::Opened { urls } => {
                enqueue(app, urls.iter().filter_map(|url| url.to_file_path().ok()))
            }
            _ => {}
        });
}
