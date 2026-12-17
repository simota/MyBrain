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
use uuid::Uuid;

const DEFAULT_DESKTOP_API_PORT: u16 = 48787;

#[derive(Default)]
struct ApiState {
    process: Mutex<Option<LocalApiProcess>>,
}

struct LocalApiProcess {
    child: Child,
    base_url: String,
    api_token: String,
    mcp: DesktopMcpConfig,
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
    api_token: Option<String>,
    mcp: DesktopMcpConfig,
    startup_error: Option<String>,
    capabilities: DesktopCapabilities,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopMcpConfig {
    enabled: bool,
    endpoint_url: Option<String>,
    token: Option<String>,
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
    let (api_base_url, api_token, mcp, startup_error) = match ensure_local_api(&app, &state) {
        Ok(runtime) => (
            Some(runtime.base_url),
            Some(runtime.api_token),
            runtime.mcp,
            None,
        ),
        Err(error) => (None, None, disabled_mcp_config(), Some(error)),
    };
    Ok(DesktopRuntimeConfig {
        desktop_mode: true,
        api_base_url,
        api_token,
        mcp,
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

#[derive(Clone)]
struct LocalApiRuntime {
    base_url: String,
    api_token: String,
    mcp: DesktopMcpConfig,
}

fn ensure_local_api(
    app: &tauri::AppHandle,
    state: &State<'_, ApiState>,
) -> Result<LocalApiRuntime, String> {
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
            return Ok(LocalApiRuntime {
                base_url: process.base_url.clone(),
                api_token: process.api_token.clone(),
                mcp: process.mcp.clone(),
            });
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

    let port = reserve_loopback_port(Some(desktop_api_port()))?;
    let base_url = format!("http://127.0.0.1:{port}");
    let api_token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    let mcp = desktop_mcp_config(&base_url);
    let mut command = local_api_command(app)?;
    command
        .env("HOST", "127.0.0.1")
        .env("PORT", port.to_string())
        .env("IDEAMAP_DESKTOP_MODE", "true")
        .env("IDEAMAP_AUTH_PERSONAL_MODE", "true")
        .env("IDEAMAP_LOCAL_API_TOKEN", &api_token)
        .env("IDEAMAP_ALLOWED_HOSTS", "localhost,127.0.0.1,[::1]")
        .env(
            "DATABASE_URL",
            format!("file:{}", data_dir.join("ideamap.sqlite").display()),
        )
        .env(
            "IDEAMAP_CORS_ORIGINS",
            "tauri://localhost,http://tauri.localhost,http://127.0.0.1:5173,http://localhost:5173",
        );
    if mcp.enabled {
        command.env("MYBRAIN_MCP_ENABLED", "true");
        if let Some(token) = &mcp.token {
            command.env("MYBRAIN_MCP_TOKEN", token);
        }
        command.env(
            "MYBRAIN_MCP_SUBJECT",
            mcp_subject().unwrap_or_else(|| "mcp|local".to_string()),
        );
    } else {
        command.env("MYBRAIN_MCP_ENABLED", "false");
    }
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    hide_console_window(&mut command);

    let mut child = command
        .spawn()
        .map_err(|error| format!("Local API failed to start: {error}"))?;
    wait_for_healthz(&mut child, &base_url)?;
    *guard = Some(LocalApiProcess {
        child,
        base_url: base_url.clone(),
        api_token: api_token.clone(),
        mcp: mcp.clone(),
    });
    Ok(LocalApiRuntime {
        base_url,
        api_token,
        mcp,
    })
}

#[cfg(windows)]
fn hide_console_window(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    command.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(windows))]
fn hide_console_window(_command: &mut Command) {}

fn desktop_mcp_config(base_url: &str) -> DesktopMcpConfig {
    if mcp_enabled_override()
        .map(|value| value == "false")
        .unwrap_or(false)
    {
        return disabled_mcp_config();
    }
    let token = mcp_token().unwrap_or_else(generate_mcp_token);
    DesktopMcpConfig {
        enabled: true,
        endpoint_url: Some(format!("{base_url}/mcp")),
        token: Some(token),
    }
}

fn disabled_mcp_config() -> DesktopMcpConfig {
    DesktopMcpConfig {
        enabled: false,
        endpoint_url: None,
        token: None,
    }
}

fn generate_mcp_token() -> String {
    format!("mybrain-mcp-{}", Uuid::new_v4().simple())
}

fn mcp_enabled_override() -> Option<String> {
    env::var("MYBRAIN_MCP_ENABLED")
        .ok()
        .or_else(|| env::var("IDEAMAP_MCP_ENABLED").ok())
}

fn mcp_token() -> Option<String> {
    env::var("MYBRAIN_MCP_TOKEN")
        .ok()
        .or_else(|| env::var("IDEAMAP_MCP_TOKEN").ok())
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

fn mcp_subject() -> Option<String> {
    env::var("MYBRAIN_MCP_SUBJECT")
        .ok()
        .or_else(|| env::var("IDEAMAP_MCP_SUBJECT").ok())
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

fn local_api_command(app: &tauri::AppHandle) -> Result<Command, String> {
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
        let mut command = Command::new("cargo");
        command.args(["run", "--manifest-path", "apps/server-rs/Cargo.toml"]);
        command.current_dir(repo_root_from_manifest()?);
        return Ok(command);
    }

    let server_dir = app
        .path()
        .resource_dir()
        .map_err(|error| error.to_string())?
        .join("server-rs");
    let server_entry = server_dir.join(server_binary_name());
    if !server_entry.is_file() {
        return Err(format!(
            "Packaged Rust local API entry was not found at {}.",
            server_entry.display()
        ));
    }

    let mut command = Command::new(server_entry);
    command
        .current_dir(server_dir)
        .env("NODE_ENV", "production");
    Ok(command)
}

fn server_binary_name() -> &'static str {
    server_binary_name_for_os(env::consts::OS)
}

fn server_binary_name_for_os(os: &str) -> &'static str {
    if os == "windows" {
        "ideamap-server.exe"
    } else {
        "ideamap-server"
    }
}

fn repo_root_from_manifest() -> Result<PathBuf, String> {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(3)
        .map(PathBuf::from)
        .ok_or_else(|| "Repository root could not be resolved.".to_string())
}

fn desktop_api_port() -> u16 {
    parse_desktop_api_port(
        env::var("MYBRAIN_DESKTOP_API_PORT")
            .ok()
            .or_else(|| env::var("IDEAMAP_DESKTOP_API_PORT").ok())
            .as_deref(),
    )
}

fn parse_desktop_api_port(value: Option<&str>) -> u16 {
    value
        .and_then(|raw| raw.trim().parse::<u16>().ok())
        .filter(|port| *port > 0)
        .unwrap_or(DEFAULT_DESKTOP_API_PORT)
}

fn reserve_loopback_port(preferred: Option<u16>) -> Result<u16, String> {
    if let Some(port) = preferred {
        if let Ok(listener) = TcpListener::bind(("127.0.0.1", port)) {
            drop(listener);
            return Ok(port);
        }
    }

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

#[cfg(test)]
mod tests {
    use super::{
        parse_desktop_api_port, reserve_loopback_port, server_binary_name_for_os,
        DEFAULT_DESKTOP_API_PORT,
    };
    use std::net::TcpListener;

    #[test]
    fn uses_default_desktop_api_port_when_unset_or_invalid() {
        assert_eq!(parse_desktop_api_port(None), DEFAULT_DESKTOP_API_PORT);
        assert_eq!(parse_desktop_api_port(Some("")), DEFAULT_DESKTOP_API_PORT);
        assert_eq!(parse_desktop_api_port(Some("0")), DEFAULT_DESKTOP_API_PORT);
        assert_eq!(
            parse_desktop_api_port(Some("not-a-port")),
            DEFAULT_DESKTOP_API_PORT
        );
    }

    #[test]
    fn parses_desktop_api_port_override() {
        assert_eq!(parse_desktop_api_port(Some("49876")), 49876);
        assert_eq!(parse_desktop_api_port(Some(" 49877 ")), 49877);
    }

    #[test]
    fn reserves_a_fallback_port_when_preferred_port_is_busy() {
        let occupied = TcpListener::bind(("127.0.0.1", 0)).expect("bind occupied test port");
        let occupied_port = occupied.local_addr().expect("occupied local addr").port();

        let reserved = reserve_loopback_port(Some(occupied_port)).expect("reserve fallback port");

        assert_ne!(reserved, occupied_port);
        assert!(reserved > 0);
    }

    #[test]
    fn resolves_platform_specific_server_binary_name() {
        assert_eq!(server_binary_name_for_os("windows"), "ideamap-server.exe");
        assert_eq!(server_binary_name_for_os("macos"), "ideamap-server");
        assert_eq!(server_binary_name_for_os("linux"), "ideamap-server");
    }
}
