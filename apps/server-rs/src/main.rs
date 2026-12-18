#[cfg(test)]
mod architecture_tests;
mod auth;
mod db;
mod events;
mod mcp;
mod models;

use auth::AuthConfig;
use axum::{
    body::Bytes,
    extract::{DefaultBodyLimit, Path, Request, State},
    http::{header, HeaderMap, HeaderValue, Method, StatusCode},
    middleware::{self, Next},
    response::{
        sse::{Event, KeepAlive, Sse},
        IntoResponse, Response,
    },
    routing::{get, post, put},
    Json, Router,
};
use db::{Db, SaveResult};
use events::EventBus;
use futures_util::{stream, StreamExt};
use models::{
    CreateMapRequest, DeleteAccountDataRequest, ImportLocalDraftRequest, ProblemDetails,
    SaveMapRequest,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    convert::Infallible,
    env,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio_stream::wrappers::BroadcastStream;
use tower_http::cors::CorsLayer;
use uuid::Uuid;

#[derive(Clone)]
pub struct AppState {
    db: Db,
    auth: AuthConfig,
    events: EventBus,
    mcp_runtime: Option<mcp::McpRuntime>,
    desktop_current_map_context: Arc<Mutex<Option<Value>>>,
    rate_limiter: Arc<Mutex<Bucket>>,
}

/// One fixed window shared by every AI route. The local API is reached directly (the Host
/// allowlist only admits loopback names by default and no proxy is deployed in front of it), so
/// there is no trustworthy per-client key: `X-Forwarded-For` is whatever the caller chooses to send.
const AI_RATE_LIMIT_PER_WINDOW: u32 = 30;
const AI_RATE_LIMIT_WINDOW: Duration = Duration::from_secs(60);

#[derive(Clone)]
struct Bucket {
    count: u32,
    reset_at: Instant,
}

impl Bucket {
    fn new() -> Self {
        Self {
            count: 0,
            reset_at: Instant::now() + AI_RATE_LIMIT_WINDOW,
        }
    }
}

impl axum::extract::FromRef<AppState> for mcp::McpState {
    fn from_ref(input: &AppState) -> Self {
        Self {
            db: input.db.clone(),
            events: input.events.clone(),
            runtime: input.mcp_runtime.clone(),
            desktop_current_map_context: input.desktop_current_map_context.clone(),
        }
    }
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let host = env::var("HOST").unwrap_or_else(|_| "127.0.0.1".to_string());
    let desktop_mode = env::var("IDEAMAP_DESKTOP_MODE").ok().as_deref() == Some("true");
    // Desktop mode defaults to an OS-assigned port; the desktop shell normally passes PORT.
    let default_port = if desktop_mode { 0 } else { 8787 };
    let port = env::var("PORT")
        .ok()
        .and_then(|value| value.parse::<u16>().ok())
        .unwrap_or(default_port);
    let database_url =
        env::var("DATABASE_URL").unwrap_or_else(|_| "file:.data/ideamap.dev.db".to_string());
    let db = Db::open(&database_url, desktop_mode).map_err(std::io::Error::other)?;
    let state = AppState {
        db,
        auth: AuthConfig::from_env()?,
        events: EventBus::new(),
        mcp_runtime: mcp::resolve_mcp_runtime(),
        desktop_current_map_context: Arc::new(Mutex::new(None)),
        rate_limiter: Arc::new(Mutex::new(Bucket::new())),
    };
    let app = app(state);
    let listener = tokio::net::TcpListener::bind(format!("{host}:{port}")).await?;
    let addr = listener.local_addr()?;
    println!(
        "{}",
        json!({ "action": "local_api_started", "host": addr.ip().to_string(), "port": addr.port() })
    );
    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await?;
    Ok(())
}

fn app(state: AppState) -> Router {
    let router = Router::new()
        .route("/v1/healthz", get(healthz))
        .route("/openapi.json", get(openapi))
        .route("/v1/maps", get(list_maps).post(create_map))
        .route("/v1/maps/events", get(map_events))
        .route("/v1/maps:generate", post(generate_map))
        .route("/v1/hypothesis:generate", post(generate_hypothesis))
        .route("/v1/validation:generate", post(generate_validation))
        .route("/v1/maps:import-local-draft", post(import_local_draft))
        .route(
            "/v1/desktop/current-map-context",
            put(update_desktop_current_map_context).delete(clear_desktop_current_map_context),
        )
        .route(
            "/v1/maps/{map_id}",
            get(get_map).put(save_map).delete(delete_map),
        )
        .route("/v1/maps/{map_id}/export", get(export_map))
        .route("/v1/account:delete-data", post(delete_account_data));
    // Disabled MCP is not routed: `/mcp` then answers like any unknown path.
    let router = if state.mcp_runtime.is_some() {
        router.route("/mcp", get(mcp::get_mcp).post(mcp::post_mcp))
    } else {
        router
    };
    router
        .fallback(not_found)
        .layer(DefaultBodyLimit::max(models::MAX_DRAFT_JSON_BYTES + 4096))
        .layer(middleware::from_fn_with_state(
            RequestPolicy::from_env(state.auth.clone()),
            guard_request,
        ))
        .layer(cors_layer())
        .with_state(state)
}

fn cors_layer() -> CorsLayer {
    let origins = allowed_origins();
    CorsLayer::new()
        .allow_origin(origins)
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([
            header::CONTENT_TYPE,
            header::AUTHORIZATION,
            header::HeaderName::from_static("x-ideamap-subject"),
            header::HeaderName::from_static("x-request-id"),
        ])
        .max_age(Duration::from_secs(600))
}

fn allowed_origins() -> Vec<HeaderValue> {
    let mut origins = vec![
        HeaderValue::from_static("http://localhost:5173"),
        HeaderValue::from_static("http://127.0.0.1:5173"),
    ];
    if let Ok(configured) = env::var("IDEAMAP_CORS_ORIGINS") {
        origins.extend(
            configured
                .split(',')
                .filter_map(|origin| HeaderValue::from_str(origin.trim()).ok()),
        );
    }
    origins
}

#[derive(Clone)]
struct RequestPolicy {
    origins: Vec<HeaderValue>,
    hosts: Vec<String>,
    auth: AuthConfig,
}

impl RequestPolicy {
    fn from_env(auth: AuthConfig) -> Self {
        Self {
            auth,
            origins: allowed_origins(),
            hosts: env::var("IDEAMAP_ALLOWED_HOSTS")
                .unwrap_or_else(|_| "localhost,127.0.0.1,[::1]".to_string())
                .split(',')
                .map(|host| host.trim().to_ascii_lowercase())
                .collect(),
        }
    }
}

async fn guard_request(
    State(policy): State<RequestPolicy>,
    request: Request,
    next: Next,
) -> Response {
    let headers = request.headers();
    let host = headers
        .get(header::HOST)
        .and_then(|host| host.to_str().ok())
        .and_then(|host| host.parse::<axum::http::uri::Authority>().ok());
    if !host.is_some_and(|host| {
        policy
            .hosts
            .iter()
            .any(|allowed| host.host().eq_ignore_ascii_case(allowed))
    }) || headers
        .get(header::ORIGIN)
        .is_some_and(|origin| !policy.origins.contains(origin))
    {
        return problem(
            headers,
            StatusCode::FORBIDDEN,
            request.uri().path(),
            "REQUEST_ORIGIN_REJECTED",
            "Request Rejected",
            "The request Host or Origin is not allowed.",
        );
    }
    if request.uri().path().starts_with("/v1/")
        && (matches!(*request.method(), Method::POST | Method::PUT)
            || (*request.method() == Method::DELETE
                && request.uri().path() == "/v1/desktop/current-map-context"))
        && !headers
            .get(header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .is_some_and(|value| {
                value
                    .split(';')
                    .next()
                    .unwrap_or("")
                    .trim()
                    .eq_ignore_ascii_case("application/json")
            })
    {
        return problem(
            headers,
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            request.uri().path(),
            "JSON_REQUIRED",
            "JSON Required",
            "Use Content-Type: application/json.",
        );
    }
    if request.uri().path().starts_with("/v1/")
        && request.uri().path() != "/v1/healthz"
        && (policy.auth.local_api_token.is_some() || policy.auth.personal_subject.is_some())
        && policy.auth.resolve(headers).is_none()
    {
        return problem(
            headers,
            StatusCode::UNAUTHORIZED,
            request.uri().path(),
            "AUTH_REQUIRED",
            "Authentication Required",
            "A valid local API bearer token is required.",
        );
    }
    next.run(request).await
}

/// 401 for a persistence route reached without a resolvable subject. The request guard already
/// rejects missing tokens when a local token or personal mode is configured; this covers the
/// remaining modes (trusted header, or no auth configured) where the handler resolves the subject.
fn subject_required(headers: &HeaderMap, path: &str) -> Response {
    problem(
        headers,
        StatusCode::UNAUTHORIZED,
        path,
        "AUTH_REQUIRED",
        "Authentication Required",
        "A stable subject is required for persistence APIs.",
    )
}

async fn healthz() -> Json<Value> {
    Json(json!({ "status": "ok", "schema_version": "ai.v1" }))
}

async fn openapi() -> Json<Value> {
    Json(json!({
        "openapi": "3.1.0",
        "info": {
            "title": "MyBrain Backend API",
            "version": "0.1.0",
            "description": "REST paths only. The MCP JSON-RPC endpoint (POST /mcp, routed only when MCP is enabled) is described by its own initialize and tools/list responses. Errors are application/problem+json with an error_code."
        },
        "paths": {
            "/v1/healthz": { "get": { "responses": { "200": { "description": "healthy" } } } },
            "/v1/maps": { "get": { "responses": { "200": { "description": "map list" } } }, "post": { "responses": { "201": { "description": "created map" } } } },
            "/v1/maps/events": { "get": { "responses": { "200": { "description": "map change event stream" } } } },
            "/v1/maps:generate": { "post": { "responses": { "200": { "description": "generated map" } } } },
            "/v1/maps:import-local-draft": { "post": { "responses": { "201": { "description": "imported persisted map" } } } },
            "/v1/desktop/current-map-context": { "put": { "responses": { "200": { "description": "updated desktop current map context" } } }, "delete": { "responses": { "200": { "description": "cleared desktop current map context" } } } },
            "/v1/maps/{mapId}": { "get": { "responses": { "200": { "description": "complete map document" } } }, "put": { "responses": { "200": { "description": "saved map document" } } }, "delete": { "responses": { "204": { "description": "soft deleted map" } } } },
            "/v1/hypothesis:generate": { "post": { "responses": { "200": { "description": "hypothesis" } } } },
            "/v1/validation:generate": { "post": { "responses": { "200": { "description": "validation actions" } } } },
            "/v1/maps/{mapId}/export": { "get": { "responses": { "200": { "description": "markdown export" }, "401": { "description": "no resolvable subject" }, "404": { "description": "no stored map with this id for the subject" } } } },
            "/v1/account:delete-data": { "post": { "responses": { "200": { "description": "hard deleted account product data" } } } },
            "/openapi.json": { "get": { "responses": { "200": { "description": "OpenAPI document" } } } }
        }
    }))
}

async fn list_maps(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let Some(subject) = state.auth.resolve(&headers) else {
        return subject_required(&headers, "/v1/maps");
    };
    match state.db.list_maps(&subject) {
        Ok(maps) => Json(json!({ "maps": maps })).into_response(),
        Err(error) => internal(&headers, "/v1/maps", error),
    }
}

async fn create_map(State(state): State<AppState>, headers: HeaderMap, body: Bytes) -> Response {
    let Some(subject) = state.auth.resolve(&headers) else {
        return subject_required(&headers, "/v1/maps");
    };
    let Ok(input) = parse_json::<CreateMapRequest>(&body) else {
        return invalid_input(&headers, "/v1/maps");
    };
    if models::validate_len(&input.title, 1, models::MAX_TITLE_CHARS).is_err() {
        return invalid_input(&headers, "/v1/maps");
    }
    match state.db.create_map(&subject, &input.title) {
        Ok(map) => {
            state
                .events
                .publish("rest:create_map", Some(map.id.clone()), Some(map.revision));
            (StatusCode::CREATED, Json(json!({ "map": map }))).into_response()
        }
        Err(error) => internal(&headers, "/v1/maps", error),
    }
}

async fn import_local_draft(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let Some(subject) = state.auth.resolve(&headers) else {
        return subject_required(&headers, "/v1/maps:import-local-draft");
    };
    let Ok(input) = parse_json::<ImportLocalDraftRequest>(&body) else {
        return invalid_input(&headers, "/v1/maps:import-local-draft");
    };
    match state.db.import_local_draft(&subject, &input) {
        Ok((map_id, revision)) => {
            state.events.publish(
                "rest:import_local_draft",
                Some(map_id.clone()),
                Some(revision),
            );
            (
                StatusCode::CREATED,
                Json(json!({ "map_id": map_id, "revision": revision })),
            )
                .into_response()
        }
        Err(error) if is_invalid_error(&error) => {
            invalid_input(&headers, "/v1/maps:import-local-draft")
        }
        Err(error) => internal(&headers, "/v1/maps:import-local-draft", error),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DesktopCurrentMapContextRequest {
    session_id: Option<String>,
    map_id: String,
    revision: Option<i64>,
    title: String,
    selected_node_id: String,
    selected_node_label: String,
    selected_node_description: Option<String>,
    selected_node_markdown_body: Option<String>,
    selected_node_position: Option<crate::models::LocalNodePosition>,
    node_count: usize,
    updated_at: String,
}

async fn update_desktop_current_map_context(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let path = "/v1/desktop/current-map-context";
    if state.auth.resolve(&headers).is_none() {
        return subject_required(&headers, path);
    }
    let Ok(input) = parse_json::<DesktopCurrentMapContextRequest>(&body) else {
        return invalid_input(&headers, path);
    };
    if input.session_id.as_deref().is_some_and(|id| !is_uuid(id))
        || !is_uuid(&input.map_id)
        || models::validate_len(&input.title, 1, models::MAX_TITLE_CHARS).is_err()
        || models::validate_local_id(&input.selected_node_id).is_err()
        || models::validate_len(&input.selected_node_label, 1, models::MAX_LABEL_CHARS).is_err()
        || input
            .selected_node_description
            .as_deref()
            .is_some_and(|value| {
                models::validate_len(value, 0, models::MAX_DESCRIPTION_CHARS).is_err()
            })
        || input
            .selected_node_markdown_body
            .as_deref()
            .is_some_and(|value| models::validate_markdown(value).is_err())
        || input.node_count > models::MAX_NODES
        || input.updated_at.trim().is_empty()
        || input.updated_at.len() > 80
    {
        return invalid_input(&headers, path);
    }

    let context = json!({
        "sessionId": input.session_id,
        "receivedAt": chrono::Utc::now().timestamp_millis(),
        "mapId": input.map_id,
        "revision": input.revision,
        "title": input.title,
        "selectedNodeId": input.selected_node_id,
        "selectedNodeLabel": input.selected_node_label,
        "selectedNodeDescription": input.selected_node_description,
        "selectedNodeMarkdownBody": input.selected_node_markdown_body,
        "selectedNodePosition": input.selected_node_position,
        "nodeCount": input.node_count,
        "updatedAt": input.updated_at,
    });
    match state.desktop_current_map_context.lock() {
        Ok(mut current) => {
            *current = Some(context);
            Json(json!({ "status": "ok" })).into_response()
        }
        Err(error) => internal(&headers, path, error),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ClearDesktopContextRequest {
    session_id: String,
}

async fn clear_desktop_current_map_context(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let path = "/v1/desktop/current-map-context";
    if state.auth.resolve(&headers).is_none() {
        return subject_required(&headers, path);
    }
    let Ok(input) = parse_json::<ClearDesktopContextRequest>(&body) else {
        return invalid_input(&headers, path);
    };
    if !is_uuid(&input.session_id) {
        return invalid_input(&headers, path);
    }
    match state.desktop_current_map_context.lock() {
        Ok(mut current) => {
            if current
                .as_ref()
                .and_then(|value| value["sessionId"].as_str())
                == Some(input.session_id.as_str())
            {
                *current = None;
            }
            Json(json!({"status": "ok"})).into_response()
        }
        Err(error) => internal(&headers, path, error),
    }
}

async fn get_map(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(map_id): Path<String>,
) -> Response {
    let Some(subject) = state.auth.resolve(&headers) else {
        return subject_required(&headers, &format!("/v1/maps/{map_id}"));
    };
    if !is_uuid(&map_id) {
        return invalid_input(&headers, &format!("/v1/maps/{map_id}"));
    }
    match state.db.get_map(&subject, &map_id) {
        Ok(Some(document)) => Json(document).into_response(),
        Ok(None) => not_found_problem(&headers, &format!("/v1/maps/{map_id}")),
        Err(error) => internal(&headers, &format!("/v1/maps/{map_id}"), error),
    }
}

async fn save_map(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(map_id): Path<String>,
    body: Bytes,
) -> Response {
    let Some(subject) = state.auth.resolve(&headers) else {
        return subject_required(&headers, &format!("/v1/maps/{map_id}"));
    };
    if !is_uuid(&map_id) {
        return invalid_input(&headers, &format!("/v1/maps/{map_id}"));
    }
    let Ok(input) = parse_json::<SaveMapRequest>(&body) else {
        return invalid_input(&headers, &format!("/v1/maps/{map_id}"));
    };
    match state.db.save_map_idempotent(
        &subject,
        &map_id,
        &input.draft,
        input.expected_revision,
        input.request_id.as_deref(),
    ) {
        Ok(SaveResult::Ok(document)) => {
            state.events.publish(
                "rest:save_map",
                Some(document.map.summary.id.clone()),
                Some(document.map.summary.revision),
            );
            Json(document).into_response()
        }
        Ok(SaveResult::Replayed { map_id, revision }) => {
            Json(json!({ "map": { "id": map_id, "revision": revision } })).into_response()
        }
        Ok(SaveResult::Conflict) => problem(
            &headers,
            StatusCode::CONFLICT,
            &format!("/v1/maps/{map_id}"),
            "REVISION_CONFLICT",
            "Revision Conflict",
            "The map was updated elsewhere. Reload before saving again.",
        ),
        Ok(SaveResult::NotFound) => not_found_problem(&headers, &format!("/v1/maps/{map_id}")),
        Err(error) if is_invalid_error(&error) => {
            invalid_input(&headers, &format!("/v1/maps/{map_id}"))
        }
        Err(error) => internal(&headers, &format!("/v1/maps/{map_id}"), error),
    }
}

async fn delete_map(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(map_id): Path<String>,
) -> Response {
    let Some(subject) = state.auth.resolve(&headers) else {
        return subject_required(&headers, &format!("/v1/maps/{map_id}"));
    };
    if !is_uuid(&map_id) {
        return invalid_input(&headers, &format!("/v1/maps/{map_id}"));
    }
    match state.db.delete_map(&subject, &map_id) {
        Ok(true) => {
            state.events.publish("rest:delete_map", Some(map_id), None);
            StatusCode::NO_CONTENT.into_response()
        }
        Ok(false) => not_found_problem(&headers, &format!("/v1/maps/{map_id}")),
        Err(error) => internal(&headers, &format!("/v1/maps/{map_id}"), error),
    }
}

async fn export_map(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(map_id): Path<String>,
) -> Response {
    let path = format!("/v1/maps/{map_id}/export");
    if map_id.trim().is_empty() || map_id.len() > 120 {
        return invalid_input(&headers, &path);
    }
    let Some(subject) = state.auth.resolve(&headers) else {
        return subject_required(&headers, &path);
    };
    // Persisted maps always have UUID ids, so any other id cannot name a stored map.
    if !is_uuid(&map_id) {
        return not_found_problem(&headers, &path);
    }
    match state.db.export_markdown(&subject, &map_id) {
        Ok(Some(markdown)) => markdown_response(markdown),
        Ok(None) => not_found_problem(&headers, &path),
        Err(error) => internal(&headers, &path, error),
    }
}

async fn delete_account_data(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let Some(subject) = state.auth.resolve(&headers) else {
        return subject_required(&headers, "/v1/account:delete-data");
    };
    let Ok(input) = parse_json::<DeleteAccountDataRequest>(&body) else {
        return invalid_input(&headers, "/v1/account:delete-data");
    };
    if input.confirm != "delete-my-account-data" {
        return invalid_input(&headers, "/v1/account:delete-data");
    }
    match state.db.delete_account_data(&subject) {
        Ok(()) => Json(json!({ "deleted": true })).into_response(),
        Err(error) => internal(&headers, "/v1/account:delete-data", error),
    }
}

async fn map_events(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if state.auth.resolve(&headers).is_none() {
        return subject_required(&headers, "/v1/maps/events");
    }
    let initial =
        stream::once(async { Ok::<Event, Infallible>(Event::default().comment("connected")) });
    let receiver = BroadcastStream::new(state.events.subscribe()).filter_map(|event| async move {
        match event {
            Ok(event) => serde_json::to_string(&event).ok().map(|data| {
                Ok(Event::default()
                    .id(event.id.to_string())
                    .event("maps_changed")
                    .data(data))
            }),
            Err(_) => None,
        }
    });
    Sse::new(initial.chain(receiver))
        .keep_alive(
            KeepAlive::new()
                .interval(Duration::from_secs(30))
                .text("keepalive"),
        )
        .into_response()
}

#[derive(Deserialize)]
struct GenerateMapRequest {
    theme: String,
    target: Option<String>,
    strengths: Option<Vec<String>>,
}

async fn generate_map(State(state): State<AppState>, headers: HeaderMap, body: Bytes) -> Response {
    if let Some(response) = rate_limit(&state, &headers, "/v1/maps:generate") {
        return response;
    }
    let Ok(input) = parse_json::<GenerateMapRequest>(&body) else {
        return invalid_input(&headers, "/v1/maps:generate");
    };
    if models::validate_len(&input.theme, 1, 500).is_err()
        || input
            .target
            .as_ref()
            .is_some_and(|value| models::validate_len(value, 0, 200).is_err())
        || input.strengths.as_ref().is_some_and(|items| {
            items.len() > 10
                || items
                    .iter()
                    .any(|value| models::validate_len(value, 1, 120).is_err())
        })
    {
        return invalid_input(&headers, "/v1/maps:generate");
    }
    if env::var("AI_PROVIDER").unwrap_or_else(|_| "mock".to_string()) != "mock" {
        return problem(
            &headers,
            StatusCode::BAD_GATEWAY,
            "/v1/maps:generate",
            "AI_OUTPUT_INVALID",
            "AI Output Invalid",
            "The AI provider returned data that failed schema validation.",
        );
    }
    Json(mock_map()).into_response()
}

async fn generate_hypothesis(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if let Some(response) = rate_limit(&state, &headers, "/v1/hypothesis:generate") {
        return response;
    }
    let Ok(value) = serde_json::from_slice::<Value>(&body) else {
        return invalid_input(&headers, "/v1/hypothesis:generate");
    };
    if !value.get("map").is_some_and(Value::is_object) {
        return invalid_input(&headers, "/v1/hypothesis:generate");
    }
    Json(json!({
        "schema_version": "ai.v1",
        "hypothesis": {
            "who": "A narrow early adopter segment",
            "problem": "They repeat a costly workflow with scattered context.",
            "solution": "A focused AI assistant reduces repeated setup and review time.",
            "revenue": "Subscription pricing after repeated validation signals.",
            "validation": "Run five interviews and ask for the current workaround.",
            "confidence": "low",
            "open_questions": ["Which segment has budget?", "Which workflow repeats weekly?"]
        }
    }))
    .into_response()
}

async fn generate_validation(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if let Some(response) = rate_limit(&state, &headers, "/v1/validation:generate") {
        return response;
    }
    let Ok(value) = serde_json::from_slice::<Value>(&body) else {
        return invalid_input(&headers, "/v1/validation:generate");
    };
    if !value.get("hypothesis").is_some_and(Value::is_object) {
        return invalid_input(&headers, "/v1/validation:generate");
    }
    Json(json!({
        "schema_version": "ai.v1",
        "actions": [{
            "method": "interview",
            "target": "Five likely early adopters",
            "question": "When did this workflow last cost meaningful time?",
            "success_signal": "At least two people describe the same recent workaround."
        }]
    }))
    .into_response()
}

async fn not_found(headers: HeaderMap, uri: axum::http::Uri) -> Response {
    problem(
        &headers,
        StatusCode::NOT_FOUND,
        uri.path(),
        "NOT_FOUND",
        "Not Found",
        "The requested endpoint was not found.",
    )
}

fn mock_map() -> Value {
    let fixed_now = "2026-01-01T00:00:00.000Z";
    let nodes = vec![
        node("root", "Business Hypothesis", "root", 0, 0, fixed_now),
        node(
            "customer-1",
            "Early adopter segment",
            "customer",
            -220,
            140,
            fixed_now,
        ),
        node(
            "problem-1",
            "Repeated workflow friction",
            "problem",
            0,
            160,
            fixed_now,
        ),
        node(
            "solution-1",
            "Focused AI assistant workflow",
            "solution",
            240,
            140,
            fixed_now,
        ),
        node(
            "validation-1",
            "Five interview validation",
            "mvp",
            0,
            320,
            fixed_now,
        ),
    ];
    let edges = nodes
        .iter()
        .filter_map(|node| {
            let id = node.get("id")?.as_str()?;
            (id != "root").then(|| {
                json!({
                    "id": format!("edge-root-{id}"),
                    "map_id": "mock-map",
                    "source_node_id": "root",
                    "target_node_id": id,
                    "type": "hierarchy",
                    "state": "confirmed",
                    "created_by": "ai"
                })
            })
        })
        .collect::<Vec<_>>();
    json!({ "schema_version": "ai.v1", "root": nodes[0].clone(), "nodes": nodes, "edges": edges, "questions": ["Which customer segment has the strongest repeated pain?"] })
}

fn node(id: &str, label: &str, node_type: &str, x: i64, y: i64, fixed_now: &str) -> Value {
    json!({
        "id": id,
        "map_id": "mock-map",
        "parent_id": if id == "root" { Value::Null } else { Value::String("root".to_string()) },
        "label": label,
        "type": node_type,
        "description": "",
        "position_x": x,
        "position_y": y,
        "collapsed": false,
        "created_by": "ai",
        "created_at": fixed_now,
        "updated_at": fixed_now
    })
}

fn parse_json<T: for<'de> serde::Deserialize<'de>>(body: &[u8]) -> Result<T, serde_json::Error> {
    serde_json::from_slice(body)
}

fn rate_limit(state: &AppState, headers: &HeaderMap, path: &str) -> Option<Response> {
    let now = Instant::now();
    let mut bucket = state.rate_limiter.lock().ok()?;
    if bucket.reset_at <= now {
        bucket.count = 0;
        bucket.reset_at = now + AI_RATE_LIMIT_WINDOW;
    }
    if bucket.count >= AI_RATE_LIMIT_PER_WINDOW {
        let mut response = problem(
            headers,
            StatusCode::TOO_MANY_REQUESTS,
            path,
            "RATE_LIMITED",
            "Too Many Requests",
            "The AI route rate limit was exceeded.",
        );
        response.headers_mut().insert(
            header::RETRY_AFTER,
            HeaderValue::from(AI_RATE_LIMIT_WINDOW.as_secs()),
        );
        return Some(response);
    }
    bucket.count += 1;
    None
}

fn markdown_response(markdown: String) -> Response {
    (
        [(header::CONTENT_TYPE, "text/markdown; charset=utf-8")],
        markdown,
    )
        .into_response()
}

fn invalid_input(headers: &HeaderMap, path: &str) -> Response {
    problem(
        headers,
        StatusCode::BAD_REQUEST,
        path,
        "REQUEST_INVALID",
        "Invalid Request",
        "The request body did not match the API contract.",
    )
}

fn not_found_problem(headers: &HeaderMap, path: &str) -> Response {
    problem(
        headers,
        StatusCode::NOT_FOUND,
        path,
        "NOT_FOUND",
        "Not Found",
        "The requested resource was not found.",
    )
}

fn internal(headers: &HeaderMap, path: &str, error: impl std::fmt::Display) -> Response {
    eprintln!(
        "{}",
        json!({ "action": "local_api_error", "path": path, "error": error.to_string() })
    );
    problem(
        headers,
        StatusCode::INTERNAL_SERVER_ERROR,
        path,
        "INTERNAL_ERROR",
        "Internal Server Error",
        "The request could not be completed.",
    )
}

fn problem(
    headers: &HeaderMap,
    status: StatusCode,
    path: &str,
    error_code: &str,
    title: &str,
    detail: &str,
) -> Response {
    // The id is echoed into the body and a response header, so only short, plain tokens are kept.
    let request_id = headers
        .get("x-request-id")
        .and_then(|value| value.to_str().ok())
        .filter(|value| is_safe_request_id(value))
        .map(str::to_string)
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let body = ProblemDetails {
        r#type: format!(
            "https://ideamap.local/problems/{}",
            error_code.to_ascii_lowercase()
        ),
        title: title.to_string(),
        status: status.as_u16(),
        detail: detail.to_string(),
        instance: path.to_string(),
        error_code: error_code.to_string(),
        request_id: request_id.clone(),
    };
    let mut response = (status, Json(body)).into_response();
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/problem+json"),
    );
    if let Ok(value) = HeaderValue::from_str(&request_id) {
        response.headers_mut().insert("x-request-id", value);
    }
    response
}

pub(crate) fn is_invalid_error(error: &str) -> bool {
    error.contains("invalid")
        || error.contains("Duplicate")
        || error.contains("missing")
        || error.contains("unsafe")
        || error.contains("Selected")
        || error.contains("Connection")
        || error.contains("Comment")
        || error.contains("does not exist")
}

fn is_safe_request_id(value: &str) -> bool {
    (1..=128).contains(&value.len())
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b':'))
}

fn is_uuid(value: &str) -> bool {
    Uuid::parse_str(value).is_ok()
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let terminate = async {
        let Ok(mut signal) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        else {
            return;
        };
        signal.recv().await;
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tower::ServiceExt;

    const TEST_TOKEN: &str = "test-only-local-token-00000000000000000000";

    fn personal_test_state() -> AppState {
        AppState {
            db: Db::open("file::memory:", false).unwrap(),
            auth: AuthConfig {
                local_api_token: Some(TEST_TOKEN.to_string()),
                token_secret: None,
                allow_trusted_header: true,
                personal_subject: Some("local|default".to_string()),
            },
            events: EventBus::new(),
            mcp_runtime: None,
            desktop_current_map_context: Arc::new(Mutex::new(None)),
            rate_limiter: Arc::new(Mutex::new(Bucket::new())),
        }
    }

    #[tokio::test]
    async fn disabled_mcp_answers_like_an_unknown_path() {
        let router = app(personal_test_state());
        for method in ["GET", "POST"] {
            let request = axum::http::Request::builder()
                .method(method)
                .uri("/mcp")
                .header("host", "localhost:8787")
                .header("content-type", "application/json")
                .body(axum::body::Body::from("{}"))
                .unwrap();
            let response = router.clone().oneshot(request).await.unwrap();
            assert_eq!(response.status(), StatusCode::NOT_FOUND);
            let body = axum::body::to_bytes(response.into_body(), usize::MAX)
                .await
                .unwrap();
            let problem: Value = serde_json::from_slice(&body).unwrap();
            assert_eq!(problem["error_code"], "NOT_FOUND");
        }
    }

    #[tokio::test]
    async fn destructive_rest_requests_require_token_origin_host_and_json() {
        let state = personal_test_state();
        state.db.create_map("test", "retain").unwrap();
        let router = app(state.clone());
        for (token, origin, host, content_type, expected) in [
            (
                None,
                "http://localhost:5173",
                "localhost:8787",
                "application/json",
                StatusCode::UNAUTHORIZED,
            ),
            (
                Some("wrong"),
                "http://localhost:5173",
                "localhost:8787",
                "application/json",
                StatusCode::UNAUTHORIZED,
            ),
            (
                Some(TEST_TOKEN),
                "https://external.test",
                "localhost:8787",
                "application/json",
                StatusCode::FORBIDDEN,
            ),
            (
                Some(TEST_TOKEN),
                "http://localhost:5173",
                "rebound.test:8787",
                "application/json",
                StatusCode::FORBIDDEN,
            ),
            (
                Some(TEST_TOKEN),
                "http://localhost:5173",
                "localhost:8787",
                "text/plain",
                StatusCode::UNSUPPORTED_MEDIA_TYPE,
            ),
        ] {
            let mut request = axum::http::Request::builder()
                .method("POST")
                .uri("/v1/account:delete-data")
                .header("host", host)
                .header("origin", origin)
                .header("content-type", content_type)
                .header("x-ideamap-subject", "test");
            if let Some(token) = token {
                request = request.header("authorization", format!("Bearer {token}"));
            }
            let response = router
                .clone()
                .oneshot(
                    request
                        .body(axum::body::Body::from(
                            r#"{"confirm":"delete-my-account-data"}"#,
                        ))
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(response.status(), expected);
            assert_eq!(state.db.list_maps("test").unwrap().len(), 1);
        }
        let request = axum::http::Request::builder()
            .method("POST")
            .uri("/v1/account:delete-data")
            .header("host", "localhost:8787")
            .header("content-type", "application/json; charset=utf-8")
            .header("authorization", format!("Bearer {TEST_TOKEN}"))
            .body(axum::body::Body::from(
                r#"{"confirm":"delete-my-account-data"}"#,
            ))
            .unwrap();
        assert_eq!(
            router.oneshot(request).await.unwrap().status(),
            StatusCode::OK
        );
        assert!(state.db.list_maps("test").unwrap().is_empty());
    }

    #[test]
    fn rate_limit_window_resets_once_it_expires() {
        let state = personal_test_state();
        *state.rate_limiter.lock().unwrap() = Bucket {
            count: AI_RATE_LIMIT_PER_WINDOW,
            reset_at: Instant::now() - Duration::from_secs(1),
        };
        let headers = HeaderMap::new();
        assert!(rate_limit(&state, &headers, "/v1/maps:generate").is_none());
        let bucket = state.rate_limiter.lock().unwrap();
        assert_eq!(bucket.count, 1);
        assert!(bucket.reset_at > Instant::now());
    }

    #[test]
    fn rate_limit_cannot_be_bypassed_by_rotating_forwarded_for() {
        // No proxy sits in front of the local API, so X-Forwarded-For is whatever the caller sends:
        // a fresh value per request must neither reset the window nor grow the limiter state.
        let state = personal_test_state();
        let limited = (0..40)
            .filter(|attempt| {
                let mut headers = HeaderMap::new();
                headers.insert(
                    "x-forwarded-for",
                    format!("198.51.100.{attempt}").parse().unwrap(),
                );
                rate_limit(&state, &headers, "/v1/maps:generate").is_some()
            })
            .count();
        assert_eq!(limited as u32, 40 - AI_RATE_LIMIT_PER_WINDOW);
        assert_eq!(
            state.rate_limiter.lock().unwrap().count,
            AI_RATE_LIMIT_PER_WINDOW
        );
    }

    #[test]
    fn problem_responses_only_echo_well_formed_request_ids() {
        let mut headers = HeaderMap::new();
        headers.insert("x-request-id", "req-1234_abc.DEF:9".parse().unwrap());
        let response = problem(&headers, StatusCode::NOT_FOUND, "/x", "NOT_FOUND", "t", "d");
        assert_eq!(response.headers()["x-request-id"], "req-1234_abc.DEF:9");

        for supplied in ["a".repeat(129), "<script>".to_string(), String::new()] {
            let mut headers = HeaderMap::new();
            headers.insert("x-request-id", supplied.parse().unwrap());
            let response = problem(&headers, StatusCode::NOT_FOUND, "/x", "NOT_FOUND", "t", "d");
            let echoed = response.headers()["x-request-id"].to_str().unwrap();
            assert_ne!(echoed, supplied);
            assert!(is_uuid(echoed), "a fresh UUID replaces {supplied:?}");
        }
    }

    #[tokio::test]
    async fn text_limits_count_characters_not_utf8_bytes() {
        // Draft saves already count characters (models::validate_len); a 200-character Japanese
        // title is 600 bytes and must be accepted by every endpoint that takes the same field.
        let router = app(personal_test_state());
        let post = |uri: &str, body: Value| {
            axum::http::Request::builder()
                .method("POST")
                .uri(uri)
                .header("host", "localhost:8787")
                .header("content-type", "application/json")
                .header("authorization", format!("Bearer {TEST_TOKEN}"))
                .body(axum::body::Body::from(body.to_string()))
                .unwrap()
        };
        for (uri, body, expected) in [
            (
                "/v1/maps",
                json!({"title": "あ".repeat(200)}),
                StatusCode::CREATED,
            ),
            (
                "/v1/maps",
                json!({"title": "あ".repeat(201)}),
                StatusCode::BAD_REQUEST,
            ),
            (
                "/v1/maps:generate",
                json!({"theme": "あ".repeat(500), "target": "い".repeat(200), "strengths": ["う".repeat(120)]}),
                StatusCode::OK,
            ),
            (
                "/v1/maps:generate",
                json!({"theme": "あ".repeat(501)}),
                StatusCode::BAD_REQUEST,
            ),
        ] {
            let response = router.clone().oneshot(post(uri, body)).await.unwrap();
            assert_eq!(response.status(), expected, "{uri}");
        }
    }

    #[tokio::test]
    async fn large_valid_drafts_reach_the_handler_and_oversized_bodies_are_rejected() {
        let state = personal_test_state();
        let nodes: Vec<_> = (0..110).map(|i| json!({"id":format!("n-{i}"),"label":"text","createdBy":"user","position":{"left":"100px"},
            "markdownContent":{"body":"a".repeat(20_000),"updatedAt":"2020-01-01T00:00:00Z"}})).collect();
        let body = json!({"draft":{"version":1,"hasStarted":true,"theme":"large","nodes":nodes,"connections":[],"nodeComments":[],"selectedNodeId":"n-0","selectedPromptActionId":"customer_profile"}}).to_string();
        assert!(body.len() > 2 * 1024 * 1024);
        for (body, status) in [
            (body, StatusCode::CREATED),
            (
                "x".repeat(models::MAX_DRAFT_JSON_BYTES + 4097),
                StatusCode::PAYLOAD_TOO_LARGE,
            ),
        ] {
            let request = axum::http::Request::builder()
                .method("POST")
                .uri("/v1/maps:import-local-draft")
                .header("host", "localhost:8787")
                .header("content-type", "application/json")
                .header("authorization", format!("Bearer {TEST_TOKEN}"))
                .body(axum::body::Body::from(body))
                .unwrap();
            assert_eq!(
                app(state.clone()).oneshot(request).await.unwrap().status(),
                status
            );
        }
    }

    #[test]
    fn mock_map_contains_ai_v1_schema() {
        let value = mock_map();
        assert_eq!(value["schema_version"], "ai.v1");
        assert_eq!(value["root"]["id"], "root");
        assert!(value["nodes"].as_array().unwrap().len() >= 5);
    }

    #[tokio::test]
    async fn export_requires_a_subject_and_a_stored_map() {
        let state = AppState {
            db: Db::open("file::memory:", false).expect("test db"),
            auth: AuthConfig {
                local_api_token: None,
                token_secret: None,
                allow_trusted_header: true,
                personal_subject: None,
            },
            events: EventBus::new(),
            mcp_runtime: None,
            desktop_current_map_context: Arc::new(Mutex::new(None)),
            rate_limiter: Arc::new(Mutex::new(Bucket::new())),
        };
        let stored = state.db.create_map("subject-1", "export me").unwrap();
        let stored_id = stored.id.clone();
        let mut subject = HeaderMap::new();
        subject.insert("x-ideamap-subject", HeaderValue::from_static("subject-1"));

        let cases = [
            (
                HeaderMap::new(),
                stored_id.clone(),
                StatusCode::UNAUTHORIZED,
                Some("AUTH_REQUIRED"),
            ),
            (
                subject.clone(),
                "local-draft".to_string(),
                StatusCode::NOT_FOUND,
                Some("NOT_FOUND"),
            ),
            (
                subject.clone(),
                "33333333-3333-4333-8333-333333333333".to_string(),
                StatusCode::NOT_FOUND,
                Some("NOT_FOUND"),
            ),
            (subject.clone(), stored_id.clone(), StatusCode::OK, None),
        ];
        for (headers, map_id, expected, error_code) in cases {
            let response = export_map(State(state.clone()), headers, Path(map_id)).await;
            assert_eq!(response.status(), expected);
            let body = axum::body::to_bytes(response.into_body(), usize::MAX)
                .await
                .unwrap();
            match error_code {
                Some(code) => {
                    let problem: Value = serde_json::from_slice(&body).unwrap();
                    assert_eq!(problem["error_code"], code);
                }
                None => assert!(String::from_utf8(body.to_vec())
                    .unwrap()
                    .contains("export me")),
            }
        }
    }

    #[tokio::test]
    async fn desktop_current_map_context_is_stored_for_mcp() {
        let state = AppState {
            db: Db::open("file::memory:", false).expect("test db"),
            auth: AuthConfig {
                local_api_token: None,
                token_secret: None,
                allow_trusted_header: true,
                personal_subject: None,
            },
            events: EventBus::new(),
            mcp_runtime: None,
            desktop_current_map_context: Arc::new(Mutex::new(None)),
            rate_limiter: Arc::new(Mutex::new(Bucket::new())),
        };
        let mut headers = HeaderMap::new();
        headers.insert("x-ideamap-subject", HeaderValue::from_static("subject-1"));
        let body = Bytes::from(
            json!({
                "mapId": "22222222-2222-4222-8222-222222222222",
                "revision": 3,
                "title": "営業支援",
                "selectedNodeId": "customer-1",
                "selectedNodeLabel": "営業責任者",
                "selectedNodeDescription": "見積もり前の情報整理",
                "selectedNodeMarkdownBody": "### メモ",
                "selectedNodePosition": { "left": "75%", "top": "60%" },
                "nodeCount": 4,
                "updatedAt": "2026-06-25T00:00:00.000Z"
            })
            .to_string(),
        );

        let response =
            update_desktop_current_map_context(State(state.clone()), headers, body).await;

        assert_eq!(response.status(), StatusCode::OK);
        let stored = state
            .desktop_current_map_context
            .lock()
            .expect("context lock")
            .clone()
            .expect("stored context");
        assert_eq!(
            stored["mapId"],
            json!("22222222-2222-4222-8222-222222222222")
        );
        assert_eq!(stored["selectedNodeId"], json!("customer-1"));
        assert_eq!(stored["selectedNodePosition"]["left"], json!("75%"));
        let session_id = "55555555-5555-4555-8555-555555555555";
        state
            .desktop_current_map_context
            .lock()
            .unwrap()
            .as_mut()
            .unwrap()["sessionId"] = json!(session_id);
        let mut headers = HeaderMap::new();
        headers.insert("x-ideamap-subject", HeaderValue::from_static("subject-1"));
        let stale_clear =
            Bytes::from(json!({"sessionId": "66666666-6666-4666-8666-666666666666"}).to_string());
        assert_eq!(
            clear_desktop_current_map_context(State(state.clone()), headers.clone(), stale_clear)
                .await
                .status(),
            StatusCode::OK
        );
        assert!(state.desktop_current_map_context.lock().unwrap().is_some());
        let clear = Bytes::from(json!({"sessionId": session_id}).to_string());
        assert_eq!(
            clear_desktop_current_map_context(State(state.clone()), headers, clear)
                .await
                .status(),
            StatusCode::OK
        );
        assert!(state.desktop_current_map_context.lock().unwrap().is_none());
    }
}
