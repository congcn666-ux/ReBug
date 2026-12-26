use std::{
    collections::VecDeque,
    fs::File,
    io::Read,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;

#[derive(Default)]
pub struct Pending(Mutex<VecDeque<PathBuf>>);

fn recording(path: &Path) -> bool {
    path.extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("rebug"))
        && path.is_file()
}

pub fn enqueue(app: &AppHandle, paths: impl IntoIterator<Item = PathBuf>) {
    let pending = app.state::<Pending>();
    if let Ok(mut queue) = pending.0.lock() {
        queue.extend(paths.into_iter().filter(|p| recording(p)));
    }
    let _ = app.emit("open-recording", ());
}

#[tauri::command]
pub fn get_initial_bundle_path(files: State<'_, Pending>) -> Option<PathBuf> {
    files.0.lock().ok()?.front().cloned()
}

#[tauri::command]
pub async fn pick_bundle(app: AppHandle) {
    if let Some(Ok(path)) = app
        .dialog()
        .file()
        .add_filter("ReBug", &["rebug"])
        .blocking_pick_file()
        .map(|f| f.into_path())
    {
        enqueue(&app, [path]);
    }
}

// The WebView cannot supply a filename. Only consume entries supplied by the OS.
#[tauri::command]
pub async fn take_recording(
    files: State<'_, Pending>,
) -> Result<tauri::ipc::Response, &'static str> {
    const ERROR: &str = "Unable to read recording. Check file permissions and size (max 64 MiB).";
    let path = files
        .0
        .lock()
        .map_err(|_| ERROR)?
        .pop_front()
        .ok_or(ERROR)?;
    let mut data = Vec::new();
    const MAX: u64 = 64 * 1024 * 1024;
    File::open(path)
        .map_err(|_| ERROR)?
        .take(MAX + 1)
        .read_to_end(&mut data)
        .map_err(|_| ERROR)?;
    if data.len() as u64 > MAX {
        return Err(ERROR);
    }
    Ok(tauri::ipc::Response::new(data))
}

#[tauri::command]
pub async fn save_spec(
    app: AppHandle,
    file_name: String,
    code: String,
) -> Result<bool, &'static str> {
    let name = Path::new(&file_name)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("rebug.spec.ts");
    let Some(file) = app
        .dialog()
        .file()
        .set_file_name(name)
        .add_filter("TypeScript", &["ts"])
        .blocking_save_file()
    else {
        return Ok(false);
    };
    let path = file.into_path().map_err(|_| "Please choose a local file path.")?;
    if path
        .extension()
        .is_none_or(|e| !e.eq_ignore_ascii_case("ts"))
    {
        return Err("Please save as a .ts file.");
    }
    std::fs::write(path, code).map_err(|_| "Write failed. Check directory permissions.")?;
    Ok(true)
}
