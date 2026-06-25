use base64::{engine::general_purpose, Engine as _};
use serde::{Deserialize, Serialize};
use std::{
    env,
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::Mutex,
    thread::sleep,
    time::{Duration, Instant},
};
use tauri::{Manager, State};

#[derive(Default)]
struct ApiState {
    process: Mutex<Option<LocalApiProcess>>,
}

struct LocalApiProcess {
    child: Child,
    base_url: String,
}

impl Drop for LocalApiProcess {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopRuntimeConfig {
    desktop_mode: bool,
    api_base_url: Option<String>,
    startup_error: Option<String>,
    capabilities: DesktopCapabilities,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopCapabilities {
    clipboard: bool,
    file_dialog: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveFileRequest {
    file_name: String,
    extension: String,
    contents: Option<String>,
    contents_base64: Option<String>,
}

#[tauri::command]
fn write_clipboard_text(text: String) -> Result<(), String> {
    let mut clipboard = arboard::Clipboard::new().map_err(|error| error.to_string())?;
    clipboard.set_text(text).map_err(|error| error.to_string())
}

#[tauri::command]
fn save_file(request: SaveFileRequest) -> Result<bool, String> {
    let extension = sanitize_extension(&request.extension)?;
    let file_name = sanitize_file_name(&request.file_name, &extension);
    let Some(path) = rfd::FileDialog::new()
        .add_filter(extension.to_uppercase(), &[extension.as_str()])
        .set_file_name(file_name)
        .save_file()
    else {
        return Ok(false);
    };

    let bytes = match (request.contents, request.contents_base64) {
        (Some(contents), None) => contents.into_bytes(),
        (None, Some(contents_base64)) => general_purpose::STANDARD
            .decode(contents_base64)
            .map_err(|error| format!("File contents could not be decoded: {error}"))?,
        _ => return Err("Exactly one file contents field is required.".to_string()),
    };
    std::fs::write(path, bytes).map_err(|error| error.to_string())?;
    Ok(true)
}

#[tauri::command]
fn open_json_file() -> Result<Option<String>, String> {
    let Some(path) = rfd::FileDialog::new()
        .add_filter("JSON", &["json"])
        .pick_file()
    else {
        return Ok(None);
    };
    std::fs::read_to_string(path)
        .map(Some)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn desktop_runtime_config(
    app: tauri::AppHandle,
    state: State<'_, ApiState>,
) -> Result<DesktopRuntimeConfig, String> {
    let (api_base_url, startup_error) = match ensure_local_api(&app, &state) {
        Ok(base_url) => (Some(base_url), None),
        Err(error) => (None, Some(error)),
    };
    Ok(DesktopRuntimeConfig {
        desktop_mode: true,
        api_base_url,
        startup_error,
        capabilities: DesktopCapabilities {
            clipboard: true,
            file_dialog: true,
        },
    })
}

fn sanitize_extension(extension: &str) -> Result<String, String> {
    let trimmed = extension
        .trim()
        .trim_start_matches('.')
        .to_ascii_lowercase();
    if trimmed.is_empty()
        || !trimmed
            .chars()
            .all(|character| character.is_ascii_alphanumeric())
    {
        return Err("File extension is invalid.".to_string());
    }
    Ok(trimmed)
}

fn sanitize_file_name(file_name: &str, extension: &str) -> String {
    let mut cleaned = file_name
        .trim()
        .chars()
        .map(|character| match character {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            _ => character,
        })
        .collect::<String>();
    if cleaned.is_empty() {
        cleaned = format!("ideamap.{extension}");
    }
    if !cleaned
        .to_ascii_lowercase()
        .ends_with(&format!(".{extension}"))
    {
        cleaned.push('.');
        cleaned.push_str(extension);
    }
    cleaned
}

fn ensure_local_api(app: &tauri::AppHandle, state: &State<'_, ApiState>) -> Result<String, String> {
    let mut guard = state
        .process
        .lock()
        .map_err(|_| "Local API state is unavailable.".to_string())?;
    if let Some(process) = guard.as_mut() {
        if process
            .child
            .try_wait()
            .map_err(|error| error.to_string())?
            .is_none()
        {
            return Ok(process.base_url.clone());
        }
        *guard = None;
    }

    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    let data_dir = app_data_dir.join("data");
    let logs_dir = app_data_dir.join("logs");
    std::fs::create_dir_all(&data_dir).map_err(|error| error.to_string())?;
    std::fs::create_dir_all(&logs_dir).map_err(|error| error.to_string())?;

    let port = reserve_loopback_port()?;
    let base_url = format!("http://127.0.0.1:{port}");
    let mut command = local_api_command()?;
    command
        .env("HOST", "127.0.0.1")
        .env("PORT", port.to_string())
        .env("IDEAMAP_DESKTOP_MODE", "true")
        .env(
            "DATABASE_URL",
            format!("file:{}", data_dir.join("ideamap.sqlite").display()),
        )
        .env(
            "IDEAMAP_CORS_ORIGINS",
            "tauri://localhost,http://tauri.localhost,http://127.0.0.1:5173,http://localhost:5173",
        )
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    let mut child = command
        .spawn()
        .map_err(|error| format!("Local API failed to start: {error}"))?;
    wait_for_healthz(&mut child, &base_url)?;
    *guard = Some(LocalApiProcess {
        child,
        base_url: base_url.clone(),
    });
    Ok(base_url)
}

fn local_api_command() -> Result<Command, String> {
    if let Ok(binary) = env::var("IDEAMAP_DESKTOP_API_BIN") {
        let mut command = Command::new(binary);
        if let Ok(args) = env::var("IDEAMAP_DESKTOP_API_ARGS") {
            command.args(args.split_whitespace());
        }
        if let Ok(cwd) = env::var("IDEAMAP_DESKTOP_API_CWD") {
            command.current_dir(cwd);
        }
        return Ok(command);
    }

    if cfg!(debug_assertions) {
        let mut command = Command::new("npm");
        command.args(["--workspace", "apps/server", "run", "dev"]);
        command.current_dir(repo_root_from_manifest()?);
        return Ok(command);
    }

    Err("Packaged local API sidecar is not configured. Set IDEAMAP_DESKTOP_API_BIN for internal smoke builds.".to_string())
}

fn repo_root_from_manifest() -> Result<PathBuf, String> {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(3)
        .map(PathBuf::from)
        .ok_or_else(|| "Repository root could not be resolved.".to_string())
}

fn reserve_loopback_port() -> Result<u16, String> {
    let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|error| error.to_string())?;
    let port = listener
        .local_addr()
        .map_err(|error| error.to_string())?
        .port();
    drop(listener);
    Ok(port)
}

fn wait_for_healthz(child: &mut Child, base_url: &str) -> Result<(), String> {
    let deadline = Instant::now() + Duration::from_secs(12);
    while Instant::now() < deadline {
        if let Some(status) = child.try_wait().map_err(|error| error.to_string())? {
            return Err(format!(
                "Local API exited before becoming healthy: {status}"
            ));
        }
        if healthz_ok(base_url) {
            return Ok(());
        }
        sleep(Duration::from_millis(200));
    }
    let _ = child.kill();
    Err("Local API did not pass health check before timeout.".to_string())
}

fn healthz_ok(base_url: &str) -> bool {
    let Some(port) = base_url
        .rsplit(':')
        .next()
        .and_then(|value| value.parse::<u16>().ok())
    else {
        return false;
    };
    let Ok(mut stream) = TcpStream::connect(("127.0.0.1", port)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
    if stream
        .write_all(b"GET /v1/healthz HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
        .is_err()
    {
        return false;
    }
    let mut response = String::new();
    stream.read_to_string(&mut response).is_ok() && response.starts_with("HTTP/1.1 200")
}

pub fn run() {
    tauri::Builder::default()
        .manage(ApiState::default())
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_focus();
            }
        }))
        .invoke_handler(tauri::generate_handler![
            desktop_runtime_config,
            open_json_file,
            save_file,
            write_clipboard_text
        ])
        .run(tauri::generate_context!())
        .expect("failed to run MyBrain desktop app");
}
