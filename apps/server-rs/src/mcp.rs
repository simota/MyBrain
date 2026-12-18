use crate::{
    db::{Db, SaveResult},
    events::EventBus,
    models::{
        enum_value, validate_len, validate_local_id, validate_markdown, ImportLocalDraftRequest,
        LocalConnection, LocalIdeaMapDraft, LocalNode, LocalNodeComment, LocalNodePosition,
        NodeMarkdownContent, PersistedMapDocument, DEFAULT_PROMPT_ACTION, MAX_COMMENTS,
        MAX_COMMENT_BYTES, MAX_CONNECTIONS, MAX_DESCRIPTION_CHARS, MAX_ICON_CHARS, MAX_ID_CHARS,
        MAX_LABEL_CHARS, MAX_MARKDOWN_BYTES, MAX_NODES, MAX_SUBITEMS, MAX_TITLE_CHARS, NODE_TONES,
        NODE_TYPES, PROMPT_ACTIONS,
    },
};
use axum::{
    body::Bytes,
    extract::State,
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Mutex},
};
use uuid::Uuid;

// Newest first: an unsupported or missing request falls back to the first entry.
const SUPPORTED_PROTOCOL_VERSIONS: &[&str] =
    &["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const REQUEST_LIMIT: usize = 100_000;
// Per-call write caps, advertised in the tool schemas and the schema catalog.
const MAX_NODES_PER_CALL: usize = 30;
const MAX_EDGES_PER_CALL: usize = 60;
const MAX_COMMENTS_PER_CALL: usize = 30;
const MCP_COMMENTER_LABEL: &str = "MCP AI";
const MCP_COMMENT_SCOPE: &str = "mcp";
// An agent's own name is stored as `MCP AI (<name>)`, which must still fit the comment label limit.
const MAX_AGENT_NAME_CHARS: usize = MAX_LABEL_CHARS - "MCP AI ()".len();
// Longest serde message echoed back to the caller in a schema error.
const MAX_REASON_CHARS: usize = 300;
const DEFAULT_SCOPES: &[&str] = &[
    "maps:read",
    "maps:write",
    "nodes:write",
    "comments:write",
    "export:read",
    "schema:read",
];

#[derive(Debug, Clone)]
pub struct McpRuntime {
    pub token: String,
    pub scopes: HashSet<String>,
    pub subject: String,
}

#[derive(Clone)]
pub struct McpState {
    pub db: Db,
    pub events: EventBus,
    pub runtime: Option<McpRuntime>,
    pub desktop_current_map_context: Arc<Mutex<Option<Value>>>,
}

#[derive(Debug)]
struct JsonRpcRequest {
    /// `None` when the message has no `id` member: a notification, which is never answered.
    id: Option<Value>,
    method: String,
    params: Option<Value>,
}

#[derive(Debug, Deserialize)]
struct ToolCall {
    name: String,
    #[serde(default)]
    arguments: Option<Value>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NodeInput {
    id: Option<String>,
    parent_id: Option<String>,
    label: String,
    r#type: Option<String>,
    description: Option<String>,
    markdown_body: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct EdgeInput {
    id: Option<String>,
    source_node_id: String,
    target_node_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CommentInput {
    id: Option<String>,
    node_id: String,
    body: String,
    commenter_label: Option<String>,
    scope: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CreateMapArgs {
    title: String,
    root: Option<RootInput>,
    nodes: Option<Vec<NodeInput>>,
    edges: Option<Vec<EdgeInput>>,
    comments: Option<Vec<CommentInput>>,
    selected_node_id: Option<String>,
    selected_prompt_action_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RootInput {
    label: String,
    markdown_body: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MapIdArgs {
    map_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct AddNodesArgs {
    map_id: String,
    expected_revision: i64,
    nodes: Vec<NodeInput>,
    edges: Option<Vec<EdgeInput>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct UpsertMarkdownArgs {
    map_id: String,
    node_id: String,
    expected_revision: i64,
    markdown_body: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct UpdateNodeFieldsArgs {
    map_id: String,
    node_id: String,
    expected_revision: i64,
    label: Option<String>,
    #[serde(rename = "type")]
    node_type: Option<String>,
    display_label: Option<String>,
    description: Option<String>,
    tone: Option<String>,
    icon: Option<String>,
    subitems: Option<Vec<String>>,
    clear_display_label: Option<bool>,
    clear_description: Option<bool>,
    clear_tone: Option<bool>,
    clear_icon: Option<bool>,
    clear_subitems: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct UpdateNodePositionArgs {
    map_id: String,
    node_id: String,
    expected_revision: i64,
    position: LocalNodePosition,
}

impl UpdateNodeFieldsArgs {
    fn has_updates(&self) -> bool {
        self.label.is_some()
            || self.node_type.is_some()
            || self.display_label.is_some()
            || self.description.is_some()
            || self.tone.is_some()
            || self.icon.is_some()
            || self.subitems.is_some()
            || self.clear_display_label.unwrap_or(false)
            || self.clear_description.unwrap_or(false)
            || self.clear_tone.unwrap_or(false)
            || self.clear_icon.unwrap_or(false)
            || self.clear_subitems.unwrap_or(false)
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct AddCommentArgs {
    map_id: String,
    node_id: String,
    expected_revision: i64,
    body: String,
    commenter_label: Option<String>,
    scope: Option<String>,
}

#[derive(Debug, Clone)]
struct ToolDef {
    name: &'static str,
    description: &'static str,
    scope: &'static str,
    input_schema: Value,
}

pub fn resolve_mcp_runtime() -> Option<McpRuntime> {
    let enabled = std::env::var("MYBRAIN_MCP_ENABLED")
        .or_else(|_| std::env::var("IDEAMAP_MCP_ENABLED"))
        .ok()
        .as_deref()
        == Some("true");
    if !enabled {
        return None;
    }
    let token = std::env::var("MYBRAIN_MCP_TOKEN")
        .or_else(|_| std::env::var("IDEAMAP_MCP_TOKEN"))
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| URL_SAFE_NO_PAD.encode(rand::random::<[u8; 32]>()));
    let subject = std::env::var("MYBRAIN_MCP_SUBJECT")
        .or_else(|_| std::env::var("IDEAMAP_MCP_SUBJECT"))
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "mcp|local".to_string());
    Some(McpRuntime {
        token,
        scopes: DEFAULT_SCOPES
            .iter()
            .map(|scope| scope.to_string())
            .collect(),
        subject,
    })
}

// `/mcp` is routed only while MCP is enabled (see `app` in main.rs); the `None` branches below
// answer like the router's unknown-path fallback in case a caller routes these handlers anyway.
pub async fn get_mcp(State(state): State<McpState>, headers: HeaderMap) -> Response {
    if state.runtime.is_none() {
        return crate::not_found_problem(&headers, "/mcp");
    }
    (StatusCode::METHOD_NOT_ALLOWED, [("allow", "POST")]).into_response()
}

pub async fn post_mcp(State(state): State<McpState>, headers: HeaderMap, body: Bytes) -> Response {
    let Some(runtime) = state.runtime.as_ref() else {
        return crate::not_found_problem(&headers, "/mcp");
    };
    if !authorized(&headers, &runtime.token) {
        return json_error_response(
            StatusCode::UNAUTHORIZED,
            Value::Null,
            RpcError::new(-32001, "MCP_AUTH_REQUIRED"),
        );
    }
    if body.len() > REQUEST_LIMIT {
        return json_error_response(
            StatusCode::PAYLOAD_TOO_LARGE,
            Value::Null,
            RpcError::new(-32002, "MCP_PAYLOAD_TOO_LARGE"),
        );
    }
    let Ok(message) = serde_json::from_slice::<Value>(&body) else {
        return json_error_response(
            StatusCode::BAD_REQUEST,
            Value::Null,
            RpcError::new(-32700, "Parse error"),
        );
    };
    // 2025-03-26 obliges servers to accept batches; later versions dropped them, and answering
    // one anyway costs those clients nothing.
    let (status, body) = match message {
        Value::Array(messages) if messages.is_empty() => {
            invalid_request("a batch must hold at least one message")
        }
        Value::Array(messages) => {
            let responses = messages
                .into_iter()
                .filter_map(|message| match message {
                    Value::Array(_) => invalid_request("a batch cannot contain another batch").1,
                    message => answer_message(&state, runtime, message).1,
                })
                .collect::<Vec<_>>();
            (
                StatusCode::OK,
                (!responses.is_empty()).then_some(Value::Array(responses)),
            )
        }
        message => answer_message(&state, runtime, message),
    };
    match body {
        Some(body) => (status, Json(body)).into_response(),
        None => StatusCode::ACCEPTED.into_response(),
    }
}

/// Answers one JSON-RPC message; `None` for a notification, which gets no response.
fn answer_message(
    state: &McpState,
    runtime: &McpRuntime,
    message: Value,
) -> (StatusCode, Option<Value>) {
    let request = match parse_request(message) {
        Ok(request) => request,
        Err(reason) => return invalid_request(reason),
    };
    // Notifications are accepted and never executed: this stateless server has nothing to update
    // for `notifications/initialized` or `notifications/cancelled`, and a write must never run
    // without a response that reports its outcome.
    let Some(id) = request.id.clone() else {
        return (StatusCode::ACCEPTED, None);
    };
    let body = match dispatch(
        &state.db,
        &state.events,
        &state.desktop_current_map_context,
        runtime,
        &request,
    ) {
        Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
        Err(error) => error_body(id, error),
    };
    (StatusCode::OK, Some(body))
}

fn invalid_request(reason: &str) -> (StatusCode, Option<Value>) {
    (
        StatusCode::BAD_REQUEST,
        Some(error_body(
            Value::Null,
            RpcError::new(-32600, "Invalid Request").with_data(json!({ "reason": reason })),
        )),
    )
}

/// Checks the JSON-RPC 2.0 envelope. The error text names the defect, never the offending value.
fn parse_request(message: Value) -> Result<JsonRpcRequest, &'static str> {
    let mut object = match message {
        Value::Object(object) => object,
        _ => return Err("the message must be a JSON object"),
    };
    if object.get("jsonrpc").and_then(Value::as_str) != Some("2.0") {
        return Err("jsonrpc must be \"2.0\"");
    }
    let method = match object.remove("method") {
        Some(Value::String(method)) if !method.trim().is_empty() && method.len() <= 80 => method,
        _ => return Err("method must be a non-empty string of at most 80 bytes"),
    };
    let id = match object.remove("id") {
        None => None,
        Some(id @ (Value::String(_) | Value::Number(_))) => Some(id),
        Some(_) => return Err("id must be a string or a number"),
    };
    Ok(JsonRpcRequest {
        id,
        method,
        params: object.remove("params"),
    })
}

fn dispatch(
    db: &Db,
    events: &EventBus,
    desktop_current_map_context: &Arc<Mutex<Option<Value>>>,
    runtime: &McpRuntime,
    request: &JsonRpcRequest,
) -> Result<Value, RpcError> {
    match request.method.as_str() {
        "initialize" => Ok(initialize_result(request.params.as_ref())),
        // Only reached when a client sends it with an id; answer instead of leaving it hanging.
        "notifications/initialized" | "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": tools().into_iter().map(|tool| json!({
            "name": tool.name,
            "description": tool.description,
            "inputSchema": tool.input_schema
        })).collect::<Vec<_>>() })),
        "tools/call" => {
            let call: ToolCall = serde_json::from_value(
                request.params.clone().unwrap_or(Value::Null),
            )
            .map_err(|_| {
                RpcError::new(-32602, "Invalid params").with_data(json!({
                    "error_code": "MCP_SCHEMA_INVALID",
                    "reason": "params must be an object with a string name and optional arguments"
                }))
            })?;
            let args = tool_arguments(call.arguments);
            match call_tool(
                db,
                events,
                desktop_current_map_context,
                runtime,
                &call.name,
                args,
            ) {
                Ok(result) => Ok(tool_call_result(result)),
                Err(McpError::Tool(failure)) => Ok(tool_error_result(failure)),
                Err(McpError::Protocol(error)) => Err(error),
            }
        }
        _ => Err(RpcError::new(-32601, "Method not found")),
    }
}

fn call_tool(
    db: &Db,
    events: &EventBus,
    desktop_current_map_context: &Arc<Mutex<Option<Value>>>,
    runtime: &McpRuntime,
    name: &str,
    args: Value,
) -> Result<Value, McpError> {
    let Some(definition) = tools().into_iter().find(|tool| tool.name == name) else {
        return Err(McpError::Protocol(
            RpcError::new(-32602, "Unknown tool")
                .with_data(json!({ "error_code": "MCP_TOOL_NOT_FOUND" })),
        ));
    };
    require_scope(runtime, definition.scope)?;
    match name {
        "list_maps" => {
            empty_args(&args)?;
            let maps = db.list_maps(&runtime.subject).map_err(McpError::internal)?;
            Ok(json!({ "maps": maps.into_iter().map(|map| json!({
                "id": map.id,
                "title": map.title,
                "revision": map.revision,
                "updatedAt": map.updated_at
            })).collect::<Vec<_>>() }))
        }
        "get_map" => {
            let parsed: MapIdArgs = parse_args(args)?;
            let document = load_map_or_throw(db, runtime, &parsed.map_id)?;
            serde_json::to_value(document).map_err(McpError::internal)
        }
        "get_current_map_context" => {
            empty_args(&args)?;
            let context = desktop_current_map_context
                .lock()
                .map_err(McpError::internal)?
                .clone();
            if let Some(mut context) = context {
                let fresh = context["receivedAt"].as_i64().is_some_and(|received| {
                    chrono::Utc::now().timestamp_millis() - received < 30_000
                });
                if fresh {
                    if let Some(map_id) = context["mapId"].as_str() {
                        if let Some(document) = db
                            .get_map(&runtime.subject, map_id)
                            .map_err(McpError::internal)?
                        {
                            context["revision"] = json!(document.map.summary.revision);
                            return Ok(json!({"status": "ok", "context": context}));
                        }
                    }
                }
            }
            Ok(
                json!({ "status": "unavailable", "reason": "No active desktop map context is available." }),
            )
        }
        "export_map_markdown" => {
            let parsed: MapIdArgs = parse_args(args)?;
            let markdown = db
                .export_markdown(&runtime.subject, &parsed.map_id)
                .map_err(McpError::internal)?
                .ok_or_else(map_not_found)?;
            Ok(json!({ "mapId": parsed.map_id, "markdown": markdown }))
        }
        "get_usage_guide" => {
            empty_args(&args)?;
            Ok(usage_guide())
        }
        "get_schema_catalog" => {
            empty_args(&args)?;
            Ok(json!({
                "version": "mybrain.mcp.v1",
                "inputConventions": [
                    "Tool arguments use camelCase field names.",
                    "Do not send persisted DB/API read fields such as local_id, parent_id, source_node_id, or target_node_id as write arguments.",
                    "For new nodes, set nodes[].id to a stable local id. nodes[].parentId names an existing node (its local id or its get_map id) or another node of the same call, in any order; without it the node goes under the root node. A nodes[].id already on the map or repeated in the call is rejected.",
                    "nodes[].type \"root\" is reserved for the map's root node.",
                    "For new edges, use edges[].sourceNodeId and edges[].targetNodeId.",
                    "Comments written through MCP are always scope \"mcp\"; commenterLabel names the agent and is stored as \"MCP AI (<name>)\".",
                    "A failed tool call returns isError: true with structuredContent.error_code and a reason; a conflict returns status \"conflict\" with current_revision."
                ],
                "tools": tools().into_iter().map(|tool| json!({
                    "name": tool.name,
                    "description": tool.description,
                    "requiredScope": tool.scope,
                    "inputSchema": tool.input_schema
                })).collect::<Vec<_>>(),
                "limits": {
                    "mapsPerWriteCall": 1,
                    "nodesPerWriteCall": MAX_NODES_PER_CALL,
                    "edgesPerWriteCall": MAX_EDGES_PER_CALL,
                    "commentsPerWriteCall": MAX_COMMENTS_PER_CALL,
                    "nodesPerMap": MAX_NODES,
                    "edgesPerMap": MAX_CONNECTIONS,
                    "commentsPerMap": MAX_COMMENTS,
                    "markdownBytesPerNode": MAX_MARKDOWN_BYTES,
                    "commentBytes": MAX_COMMENT_BYTES,
                    "parsedRequestBodyBytes": REQUEST_LIMIT
                }
            }))
        }
        "create_map_from_ai_session" => {
            let parsed: CreateMapArgs = parse_args(args)?;
            let draft = create_draft(parsed)?;
            let import = ImportLocalDraftRequest {
                draft: draft.clone(),
                import_id: Some(format!("mcp-{}", Uuid::new_v4())),
            };
            let (map_id, revision) = db
                .import_local_draft(&runtime.subject, &import)
                .map_err(McpError::invalid_or_internal)?;
            events.publish(
                "mcp:create_map_from_ai_session",
                Some(map_id.clone()),
                Some(revision),
            );
            Ok(
                json!({ "map_id": map_id, "revision": revision, "node_count": draft.nodes.len(), "edge_count": draft.connections.len() }),
            )
        }
        "add_nodes_from_ai_session" => {
            let parsed: AddNodesArgs = parse_args(args)?;
            let document =
                match load_map_for_write(db, runtime, &parsed.map_id, parsed.expected_revision)? {
                    Ok(document) => document,
                    Err(current) => return Ok(conflict_result(&parsed.map_id, current)),
                };
            let mut draft = document_to_draft(&document);
            let node_ids = append_nodes_and_edges(
                &mut draft,
                parsed.nodes,
                parsed.edges.unwrap_or_default(),
                &local_ids_by_db_id(&document),
            )?;
            check_draft(&draft)?;
            let saved = db
                .save_map(
                    &runtime.subject,
                    &parsed.map_id,
                    &draft,
                    Some(parsed.expected_revision),
                )
                .map_err(McpError::invalid_or_internal)?;
            finish_save(
                db,
                runtime,
                events,
                &parsed.map_id,
                saved,
                json!({ "node_ids": node_ids }),
                "mcp:add_nodes_from_ai_session",
            )
        }
        "upsert_node_markdown" => {
            let parsed: UpsertMarkdownArgs = parse_args(args)?;
            validate_markdown(&parsed.markdown_body)
                .map_err(|_| markdown_too_long("markdownBody"))?;
            let document =
                match load_map_for_write(db, runtime, &parsed.map_id, parsed.expected_revision)? {
                    Ok(document) => document,
                    Err(current) => return Ok(conflict_result(&parsed.map_id, current)),
                };
            let mut draft = document_to_draft(&document);
            let local_id = find_local_node_id(&document, &parsed.node_id)?;
            let node_id = {
                let node = draft_node(&mut draft, &local_id)?;
                node.markdown_content = Some(NodeMarkdownContent {
                    body: parsed.markdown_body,
                    updated_at: now_rfc3339(),
                });
                node.id.clone()
            };
            let saved = db
                .save_map(
                    &runtime.subject,
                    &parsed.map_id,
                    &draft,
                    Some(parsed.expected_revision),
                )
                .map_err(McpError::invalid_or_internal)?;
            finish_save(
                db,
                runtime,
                events,
                &parsed.map_id,
                saved,
                json!({ "node_id": node_id }),
                "mcp:upsert_node_markdown",
            )
        }
        "update_node_fields" => {
            let parsed: UpdateNodeFieldsArgs = parse_args(args)?;
            if !parsed.has_updates() {
                return Err(McpError::invalid(
                    "arguments",
                    "name at least one field to update or clear",
                ));
            }
            validate_node_field_args(&parsed)?;
            let document =
                match load_map_for_write(db, runtime, &parsed.map_id, parsed.expected_revision)? {
                    Ok(document) => document,
                    Err(current) => return Ok(conflict_result(&parsed.map_id, current)),
                };
            let mut draft = document_to_draft(&document);
            let local_id = find_local_node_id(&document, &parsed.node_id)?;
            let node_id = {
                let node = draft_node(&mut draft, &local_id)?;
                apply_node_field_updates(node, &parsed);
                // Only a type this call sets is checked: a child already typed root (older data or
                // an import) must stay editable in its other fields.
                if node.parent_id.is_some()
                    && optional_trimmed(&parsed.node_type).as_deref() == Some("root")
                {
                    return Err(root_type_reserved("type"));
                }
                node.id.clone()
            };
            check_draft(&draft)?;
            let saved = db
                .save_map(
                    &runtime.subject,
                    &parsed.map_id,
                    &draft,
                    Some(parsed.expected_revision),
                )
                .map_err(McpError::invalid_or_internal)?;
            finish_save(
                db,
                runtime,
                events,
                &parsed.map_id,
                saved,
                json!({ "node_id": node_id }),
                "mcp:update_node_fields",
            )
        }
        "update_node_position" => {
            let parsed: UpdateNodePositionArgs = parse_args(args)?;
            let document =
                match load_map_for_write(db, runtime, &parsed.map_id, parsed.expected_revision)? {
                    Ok(document) => document,
                    Err(current) => return Ok(conflict_result(&parsed.map_id, current)),
                };
            let mut draft = document_to_draft(&document);
            let local_id = find_local_node_id(&document, &parsed.node_id)?;
            let node_id = {
                let node = draft_node(&mut draft, &local_id)?;
                node.position = parsed.position;
                node.id.clone()
            };
            check_draft(&draft)?;
            let saved = db
                .save_map(
                    &runtime.subject,
                    &parsed.map_id,
                    &draft,
                    Some(parsed.expected_revision),
                )
                .map_err(McpError::invalid_or_internal)?;
            finish_save(
                db,
                runtime,
                events,
                &parsed.map_id,
                saved,
                json!({ "node_id": node_id }),
                "mcp:update_node_position",
            )
        }
        "add_node_comment" => {
            let parsed: AddCommentArgs = parse_args(args)?;
            validate_comment_body("body", &parsed.body)?;
            let commenter_label = mcp_commenter_label("commenterLabel", parsed.commenter_label)?;
            require_mcp_scope("scope", parsed.scope.as_deref())?;
            let document =
                match load_map_for_write(db, runtime, &parsed.map_id, parsed.expected_revision)? {
                    Ok(document) => document,
                    Err(current) => return Ok(conflict_result(&parsed.map_id, current)),
                };
            let mut draft = document_to_draft(&document);
            if draft.node_comments.len() >= MAX_COMMENTS {
                return Err(McpError::limit(
                    "body",
                    format!("the map already has the maximum of {MAX_COMMENTS} comments"),
                ));
            }
            let local_id = find_local_node_id(&document, &parsed.node_id)?;
            let comment_id = unique_comment_id(&draft, "");
            draft.node_comments.push(mcp_comment(
                comment_id.clone(),
                local_id,
                parsed.body,
                commenter_label,
            ));
            let saved = db
                .save_map(
                    &runtime.subject,
                    &parsed.map_id,
                    &draft,
                    Some(parsed.expected_revision),
                )
                .map_err(McpError::invalid_or_internal)?;
            finish_save(
                db,
                runtime,
                events,
                &parsed.map_id,
                saved,
                json!({ "comment_id": comment_id }),
                "mcp:add_node_comment",
            )
        }
        _ => unreachable!("every tool in tools() has a branch"),
    }
}

fn tools() -> Vec<ToolDef> {
    vec![
        tool(
            "list_maps",
            "List persisted map summaries.",
            "maps:read",
            object_schema(vec![]),
        ),
        tool(
            "get_map",
            "Get one persisted map document.",
            "maps:read",
            map_id_schema(),
        ),
        tool(
            "get_current_map_context",
            "Get current desktop map context when available.",
            "maps:read",
            object_schema(vec![]),
        ),
        tool(
            "export_map_markdown",
            "Export one map as Markdown.",
            "export:read",
            map_id_schema(),
        ),
        tool(
            "get_usage_guide",
            "Get LLM-facing usage guidance for this MyBrain MCP server.",
            "schema:read",
            object_schema(vec![]),
        ),
        tool(
            "get_schema_catalog",
            "Get MCP tool schema metadata.",
            "schema:read",
            object_schema(vec![]),
        ),
        tool(
            "create_map_from_ai_session",
            "Create a map from structured AI wall-chat output.",
            "maps:write",
            write_tool_schema("create_map_from_ai_session"),
        ),
        tool(
            "add_nodes_from_ai_session",
            "Add AI-created nodes and edges to an existing map.",
            "nodes:write",
            write_tool_schema("add_nodes_from_ai_session"),
        ),
        tool(
            "upsert_node_markdown",
            "Create or update one node Markdown body.",
            "nodes:write",
            write_tool_schema("upsert_node_markdown"),
        ),
        tool(
            "update_node_fields",
            "Update editable fields on one existing node.",
            "nodes:write",
            update_node_fields_schema(),
        ),
        tool(
            "update_node_position",
            "Update the canvas position for one existing node.",
            "nodes:write",
            update_node_position_schema(),
        ),
        tool(
            "add_node_comment",
            "Add one AI-created node comment.",
            "comments:write",
            write_tool_schema("add_node_comment"),
        ),
    ]
}

fn tool(
    name: &'static str,
    description: &'static str,
    scope: &'static str,
    input_schema: Value,
) -> ToolDef {
    ToolDef {
        name,
        description,
        scope,
        input_schema,
    }
}

fn object_schema(required: Vec<&str>) -> Value {
    json!({ "type": "object", "additionalProperties": false, "required": required, "properties": {} })
}

fn write_tool_schema(name: &str) -> Value {
    let id = id_schema();
    let label = json!({"type": "string", "minLength": 1, "maxLength": MAX_LABEL_CHARS});
    // JSON Schema maxLength counts characters; the server also enforces the byte limit stated in
    // the description.
    let markdown = json!({"type": "string", "maxLength": MAX_MARKDOWN_BYTES, "description": format!("Markdown body; at most {MAX_MARKDOWN_BYTES} UTF-8 bytes.")});
    let body = json!({"type": "string", "minLength": 1, "maxLength": MAX_COMMENT_BYTES, "description": format!("Comment body; at most {MAX_COMMENT_BYTES} UTF-8 bytes.")});
    let child_types = NODE_TYPES
        .iter()
        .filter(|value| **value != "root")
        .collect::<Vec<_>>();
    let parent_id = json!({"type": "string", "minLength": 1, "maxLength": MAX_ID_CHARS, "description": "An existing node (local id or get_map id) or another node of this call. Omitted: the root node."});
    let commenter_label = json!({"type": "string", "minLength": 1, "maxLength": MAX_AGENT_NAME_CHARS, "description": "The agent's name; stored as \"MCP AI (<name>)\"."});
    let scope = json!({"type": "string", "enum": [MCP_COMMENT_SCOPE], "description": "Comments written through MCP are always scope \"mcp\"."});
    let nodes = json!({"type": "array", "maxItems": MAX_NODES_PER_CALL, "items": {
        "type": "object", "additionalProperties": false, "required": ["label"], "properties": {
            "id": id, "parentId": parent_id, "label": label,
            "type": {"type": "string", "enum": child_types},
            "description": {"type": "string", "maxLength": MAX_DESCRIPTION_CHARS}, "markdownBody": markdown
        }
    }});
    let edges = json!({"type": "array", "maxItems": MAX_EDGES_PER_CALL, "items": {
        "type": "object", "additionalProperties": false, "required": ["sourceNodeId", "targetNodeId"],
        "properties": {"id": id, "sourceNodeId": id, "targetNodeId": id}
    }});
    let comments = json!({"type": "array", "maxItems": MAX_COMMENTS_PER_CALL, "items": {
        "type": "object", "additionalProperties": false, "required": ["nodeId", "body"],
        "properties": {"id": id, "nodeId": id, "body": body, "commenterLabel": commenter_label, "scope": scope}
    }});
    let (required, properties) = match name {
        "create_map_from_ai_session" => (
            vec!["title"],
            json!({
                "title": {"type": "string", "minLength": 1, "maxLength": MAX_TITLE_CHARS},
                "root": {"type": "object", "additionalProperties": false, "required": ["label"], "properties": {"label": label, "markdownBody": markdown}},
                "nodes": nodes, "edges": edges, "comments": comments, "selectedNodeId": id,
                "selectedPromptActionId": {"type": "string", "enum": PROMPT_ACTIONS}
            }),
        ),
        "add_nodes_from_ai_session" => (
            vec!["mapId", "expectedRevision", "nodes"],
            json!({
                "mapId": {"type": "string", "format": "uuid"}, "expectedRevision": {"type": "integer", "minimum": 1}, "nodes": nodes, "edges": edges
            }),
        ),
        "upsert_node_markdown" => (
            vec!["mapId", "nodeId", "expectedRevision", "markdownBody"],
            json!({
                "mapId": {"type": "string", "format": "uuid"}, "nodeId": id, "expectedRevision": {"type": "integer", "minimum": 1}, "markdownBody": markdown
            }),
        ),
        "add_node_comment" => (
            vec!["mapId", "nodeId", "expectedRevision", "body"],
            json!({
                "mapId": {"type": "string", "format": "uuid"}, "nodeId": id, "expectedRevision": {"type": "integer", "minimum": 1}, "body": body, "commenterLabel": commenter_label, "scope": scope
            }),
        ),
        _ => unreachable!("unknown write tool"),
    };
    json!({"type": "object", "additionalProperties": false, "required": required, "properties": properties})
}

fn id_schema() -> Value {
    json!({"type": "string", "minLength": 1, "maxLength": MAX_ID_CHARS})
}

fn map_id_schema() -> Value {
    json!({ "type": "object", "additionalProperties": false, "required": ["mapId"], "properties": { "mapId": { "type": "string", "format": "uuid" } } })
}

fn update_node_fields_schema() -> Value {
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["mapId", "nodeId", "expectedRevision"],
        "properties": {
            "mapId": { "type": "string", "format": "uuid" },
            "nodeId": id_schema(),
            "expectedRevision": { "type": "integer", "minimum": 1 },
            "label": { "type": "string", "minLength": 1, "maxLength": MAX_LABEL_CHARS },
            "type": { "type": "string", "enum": NODE_TYPES },
            "displayLabel": { "type": "string", "maxLength": MAX_LABEL_CHARS },
            "description": { "type": "string", "maxLength": MAX_DESCRIPTION_CHARS },
            "tone": { "type": "string", "enum": NODE_TONES },
            "icon": { "type": "string", "maxLength": MAX_ICON_CHARS },
            "subitems": { "type": "array", "maxItems": MAX_SUBITEMS, "items": { "type": "string", "minLength": 1, "maxLength": MAX_LABEL_CHARS } },
            "clearDisplayLabel": { "type": "boolean" },
            "clearDescription": { "type": "boolean" },
            "clearTone": { "type": "boolean" },
            "clearIcon": { "type": "boolean" },
            "clearSubitems": { "type": "boolean" }
        }
    })
}

fn update_node_position_schema() -> Value {
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["mapId", "nodeId", "expectedRevision", "position"],
        "properties": {
            "mapId": { "type": "string", "format": "uuid" },
            "nodeId": id_schema(),
            "expectedRevision": { "type": "integer", "minimum": 1 },
            "position": {
                "type": "object",
                "additionalProperties": false,
                "description": "Percent of the logical canvas (100 = one screen width or height at zoom 1), measured from the named edge to the card's near edge. Write \"42%\"; a number, \"42\" or \"42px\" is read as the same percent and stored as \"42%\".",
                "properties": {
                    "left": coordinate_schema(),
                    "right": coordinate_schema(),
                    "top": coordinate_schema(),
                    "bottom": coordinate_schema()
                }
            }
        }
    })
}

fn coordinate_schema() -> Value {
    json!({
        "oneOf": [
            { "type": "string", "pattern": r"^-?\d+(\.\d+)?(%|px)?$" },
            { "type": "number" }
        ]
    })
}

fn authorized(headers: &HeaderMap, token: &str) -> bool {
    let Some(header) = headers
        .get("authorization")
        .and_then(|value| value.to_str().ok())
    else {
        return false;
    };
    crate::auth::bearer_token(header)
        .is_some_and(|value| crate::auth::constant_time_eq(value.as_bytes(), token.as_bytes()))
}

fn initialize_result(params: Option<&Value>) -> Value {
    let requested = params
        .and_then(|value| value.get("protocolVersion"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let protocol_version = requested
        .filter(|value| SUPPORTED_PROTOCOL_VERSIONS.contains(value))
        .unwrap_or(SUPPORTED_PROTOCOL_VERSIONS[0]);
    json!({ "protocolVersion": protocol_version, "capabilities": { "tools": {} }, "serverInfo": { "name": "mybrain", "title": "MyBrain", "version": "0.1.0" } })
}

fn tool_arguments(value: Option<Value>) -> Value {
    match value {
        Some(Value::Object(mut object)) => {
            object.remove("_meta");
            Value::Object(object)
        }
        Some(Value::Null) | None => json!({}),
        Some(value) => value,
    }
}

fn tool_call_result(result: Value) -> Value {
    json!({ "content": [{ "type": "text", "text": serde_json::to_string_pretty(&result).unwrap_or_else(|_| "{}".to_string()) }], "structuredContent": result })
}

/// A tool that ran and failed answers with a result the model can read and act on, not with a
/// JSON-RPC error: Streamable HTTP clients surface those as transport failures.
fn tool_error_result(failure: ToolFailure) -> Value {
    let text = match &failure.field {
        Some(field) => format!("{}: {field}: {}", failure.error_code, failure.reason),
        None => format!("{}: {}", failure.error_code, failure.reason),
    };
    let mut structured = json!({ "error_code": failure.error_code, "reason": failure.reason });
    if let Some(field) = failure.field {
        structured["field"] = json!(field);
    }
    json!({ "content": [{ "type": "text", "text": text }], "isError": true, "structuredContent": structured })
}

fn parse_args<T: for<'de> serde::Deserialize<'de>>(args: Value) -> Result<T, McpError> {
    serde_json::from_value(args).map_err(|error| {
        let reason = error.to_string();
        let reason = match reason.char_indices().nth(MAX_REASON_CHARS) {
            Some((end, _)) => format!("{}…", &reason[..end]),
            None => reason,
        };
        McpError::invalid("arguments", reason)
    })
}

fn empty_args(args: &Value) -> Result<(), McpError> {
    if args.as_object().is_some_and(|object| object.is_empty()) {
        Ok(())
    } else {
        Err(McpError::invalid(
            "arguments",
            "this tool takes no arguments",
        ))
    }
}

fn require_scope(runtime: &McpRuntime, scope: &str) -> Result<(), McpError> {
    if runtime.scopes.contains(scope) {
        Ok(())
    } else {
        Err(McpError::tool(
            "MCP_CAPABILITY_DENIED",
            None,
            format!("this connection lacks the {scope} scope"),
        ))
    }
}

fn load_map_or_throw(
    db: &Db,
    runtime: &McpRuntime,
    map_id: &str,
) -> Result<PersistedMapDocument, McpError> {
    db.get_map(&runtime.subject, map_id)
        .map_err(McpError::internal)?
        .ok_or_else(map_not_found)
}

// Write tools rebuild the whole draft from the copy they load, so the save must be bound to that
// copy's revision: checking expectedRevision only at save time would let a draft built from an
// older revision overwrite a newer one. A mismatch is reported as a conflict carrying the current
// revision (`Err`).
fn load_map_for_write(
    db: &Db,
    runtime: &McpRuntime,
    map_id: &str,
    expected_revision: i64,
) -> Result<Result<PersistedMapDocument, i64>, McpError> {
    let document = load_map_or_throw(db, runtime, map_id)?;
    let current = document.map.summary.revision;
    Ok(if current == expected_revision {
        Ok(document)
    } else {
        Err(current)
    })
}

fn conflict_result(map_id: &str, current_revision: i64) -> Value {
    json!({ "status": "conflict", "map_id": map_id, "current_revision": current_revision })
}

fn map_not_found() -> McpError {
    McpError::tool(
        "MCP_RESOURCE_NOT_FOUND",
        Some("mapId"),
        "no map with this id exists (or it was deleted)",
    )
}

fn markdown_too_long(field: &str) -> McpError {
    McpError::limit(
        field,
        format!("must be at most {MAX_MARKDOWN_BYTES} UTF-8 bytes"),
    )
}

fn root_type_reserved(field: &str) -> McpError {
    McpError::invalid(
        field,
        "\"root\" is reserved for the map's root node; give a child node another type",
    )
}

/// Runs the server-side draft validation before a save so a failure carries its reason.
fn check_draft(draft: &LocalIdeaMapDraft) -> Result<(), McpError> {
    crate::models::validate_draft(draft).map_err(McpError::invalid_or_internal)
}

fn create_draft(input: CreateMapArgs) -> Result<LocalIdeaMapDraft, McpError> {
    validate_len(&input.title, 1, MAX_TITLE_CHARS).map_err(|_| {
        McpError::invalid("title", format!("must be 1-{MAX_TITLE_CHARS} characters"))
    })?;
    if let Some(root) = &input.root {
        validate_len(&root.label, 1, MAX_LABEL_CHARS).map_err(|_| {
            McpError::invalid(
                "root.label",
                format!("must be 1-{MAX_LABEL_CHARS} characters"),
            )
        })?;
        if let Some(body) = root.markdown_body.as_deref() {
            validate_markdown(body).map_err(|_| markdown_too_long("root.markdownBody"))?;
        }
    }
    let root_id = "root".to_string();
    let root_label = input
        .root
        .as_ref()
        .map(|root| root.label.clone())
        .unwrap_or_else(|| input.title.clone());
    let mut draft = LocalIdeaMapDraft {
        version: 1,
        has_started: true,
        theme: input.title,
        nodes: vec![LocalNode {
            id: root_id.clone(),
            label: root_label,
            display_label: None,
            r#type: Some("root".to_string()),
            description: Some(String::new()),
            position: LocalNodePosition::at(50.0, 10.0),
            parent_id: None,
            created_by: "ai".to_string(),
            tone: None,
            icon: None,
            subitems: None,
            markdown_content: input.root.and_then(|root| root.markdown_body).map(|body| {
                NodeMarkdownContent {
                    body,
                    updated_at: now_rfc3339(),
                }
            }),
        }],
        connections: vec![],
        node_comments: vec![],
        selected_node_id: input.selected_node_id.unwrap_or_else(|| root_id.clone()),
        selected_prompt_action_id: input
            .selected_prompt_action_id
            .unwrap_or_else(|| DEFAULT_PROMPT_ACTION.to_string()),
    };
    append_nodes_and_edges(
        &mut draft,
        input.nodes.unwrap_or_default(),
        input.edges.unwrap_or_default(),
        &HashMap::new(),
    )?;
    append_comments(&mut draft, input.comments.unwrap_or_default())?;
    if !draft
        .nodes
        .iter()
        .any(|node| node.id == draft.selected_node_id)
    {
        draft.selected_node_id = root_id;
    }
    check_draft(&draft)?;
    Ok(draft)
}

/// The node a new node hangs under when it names no parent: the root node, never merely the first
/// node read back from storage (an imported draft may list the root anywhere).
fn default_parent_id(draft: &LocalIdeaMapDraft) -> String {
    let roots = || draft.nodes.iter().filter(|node| node.parent_id.is_none());
    roots()
        .find(|node| node.r#type.as_deref() == Some("root"))
        .or_else(|| roots().next())
        .or_else(|| draft.nodes.first())
        .map(|node| node.id.clone())
        .unwrap_or_else(|| "root".to_string())
}

/// Appends new nodes and edges, returning the new node ids in input order. `aliases` maps the DB
/// ids `get_map` shows to the local ids the draft uses, so references accept either.
fn append_nodes_and_edges(
    draft: &mut LocalIdeaMapDraft,
    nodes: Vec<NodeInput>,
    edges: Vec<EdgeInput>,
    aliases: &HashMap<String, String>,
) -> Result<Vec<String>, McpError> {
    if nodes.len() > MAX_NODES_PER_CALL {
        return Err(McpError::limit(
            "nodes",
            format!(
                "at most {MAX_NODES_PER_CALL} nodes per call; this call has {}",
                nodes.len()
            ),
        ));
    }
    if edges.len() > MAX_EDGES_PER_CALL {
        return Err(McpError::limit(
            "edges",
            format!(
                "at most {MAX_EDGES_PER_CALL} edges per call; this call has {}",
                edges.len()
            ),
        ));
    }
    if draft.nodes.len() + nodes.len() > MAX_NODES {
        return Err(McpError::limit(
            "nodes",
            format!(
                "a map holds at most {MAX_NODES} nodes; it has {} and this call adds {}",
                draft.nodes.len(),
                nodes.len()
            ),
        ));
    }
    if draft.connections.len() + edges.len() > MAX_CONNECTIONS {
        return Err(McpError::limit(
            "edges",
            format!(
                "a map holds at most {MAX_CONNECTIONS} edges; it has {} and this call adds {}",
                draft.connections.len(),
                edges.len()
            ),
        ));
    }
    // Every new id is known before any parent is resolved, so a node may name a parent that comes
    // later in the same call. Cycles among them are caught by `validate_draft`.
    let mut new_ids = Vec::with_capacity(nodes.len());
    let mut seen = HashSet::new();
    for (index, input) in nodes.iter().enumerate() {
        let field = |name: &str| format!("nodes[{index}].{name}");
        if let Some(id) = input.id.as_deref() {
            validate_local_id(id).map_err(|_| {
                McpError::invalid(field("id"), format!("must be 1-{MAX_ID_CHARS} characters"))
            })?;
        }
        validate_len(&input.label, 1, MAX_LABEL_CHARS).map_err(|_| {
            McpError::invalid(
                field("label"),
                format!("must be 1-{MAX_LABEL_CHARS} characters"),
            )
        })?;
        if let Some(description) = input.description.as_deref() {
            validate_len(description, 0, MAX_DESCRIPTION_CHARS).map_err(|_| {
                McpError::invalid(
                    field("description"),
                    format!("must be at most {MAX_DESCRIPTION_CHARS} characters"),
                )
            })?;
        }
        if let Some(markdown) = input.markdown_body.as_deref() {
            validate_markdown(markdown).map_err(|_| markdown_too_long(&field("markdownBody")))?;
        }
        match input.r#type.as_deref() {
            Some("root") => return Err(root_type_reserved(&field("type"))),
            Some(value) => enum_value(value, NODE_TYPES).map_err(|_| {
                McpError::invalid(field("type"), "is not one of the node types in the schema")
            })?,
            None => {}
        }
        // A requested id names a new node, so it must not already be on the map or earlier in this
        // batch: renaming it would make later parentId/edge references silently resolve to the
        // wrong node.
        let id = input
            .id
            .clone()
            .unwrap_or_else(|| format!("mcp-node-{}", Uuid::new_v4()));
        if draft.nodes.iter().any(|node| node.id == id) || aliases.contains_key(&id) {
            return Err(McpError::invalid(
                field("id"),
                "already names a node on the map; choose a new id",
            ));
        }
        if !seen.insert(id.clone()) {
            return Err(McpError::invalid(
                field("id"),
                "is repeated in this call; every new node needs its own id",
            ));
        }
        new_ids.push(id);
    }
    let default_parent = default_parent_id(draft);
    let mut parents = Vec::with_capacity(nodes.len());
    for (index, input) in nodes.iter().enumerate() {
        parents.push(match input.parent_id.as_deref() {
            Some(parent) => resolve_node_id(draft, &seen, aliases, parent).ok_or_else(|| {
                McpError::invalid(
                    format!("nodes[{index}].parentId"),
                    "does not name a node on the map or in this call",
                )
            })?,
            None => default_parent.clone(),
        });
    }
    for (index, ((input, id), parent_id)) in nodes
        .into_iter()
        .zip(new_ids.iter().cloned())
        .zip(parents)
        .enumerate()
    {
        draft.nodes.push(LocalNode {
            id,
            label: input.label,
            display_label: None,
            r#type: Some(input.r#type.unwrap_or_else(|| "idea".to_string())),
            description: Some(input.description.unwrap_or_default()),
            position: LocalNodePosition::at(
                20.0 + (index % 5) as f64 * 15.0,
                30.0 + (index / 5) as f64 * 15.0,
            ),
            parent_id: Some(parent_id),
            created_by: "ai".to_string(),
            tone: None,
            icon: None,
            subitems: None,
            markdown_content: input.markdown_body.map(|body| NodeMarkdownContent {
                body,
                updated_at: now_rfc3339(),
            }),
        });
    }
    for (index, edge) in edges.into_iter().enumerate() {
        let endpoint = |name: &str, value: &str| {
            resolve_node_id(draft, &seen, aliases, value).ok_or_else(|| {
                McpError::invalid(
                    format!("edges[{index}].{name}"),
                    "does not name a node on the map or in this call",
                )
            })
        };
        let source_node_id = endpoint("sourceNodeId", &edge.source_node_id)?;
        let target_node_id = endpoint("targetNodeId", &edge.target_node_id)?;
        draft.connections.push(LocalConnection {
            id: unique_connection_id(draft, edge.id.as_deref().unwrap_or("")),
            source_node_id,
            target_node_id,
            kind: "custom".to_string(),
        });
    }
    Ok(new_ids)
}

fn append_comments(
    draft: &mut LocalIdeaMapDraft,
    comments: Vec<CommentInput>,
) -> Result<(), McpError> {
    if comments.len() > MAX_COMMENTS_PER_CALL {
        return Err(McpError::limit(
            "comments",
            format!(
                "at most {MAX_COMMENTS_PER_CALL} comments per call; this call has {}",
                comments.len()
            ),
        ));
    }
    for (index, input) in comments.into_iter().enumerate() {
        let field = |name: &str| format!("comments[{index}].{name}");
        let node_id = resolve_node_id(draft, &HashSet::new(), &HashMap::new(), &input.node_id)
            .ok_or_else(|| {
                McpError::invalid(field("nodeId"), "does not name a node of this map")
            })?;
        validate_comment_body(&field("body"), &input.body)?;
        let commenter_label = mcp_commenter_label(&field("commenterLabel"), input.commenter_label)?;
        require_mcp_scope(&field("scope"), input.scope.as_deref())?;
        let id = unique_comment_id(draft, input.id.as_deref().unwrap_or(""));
        draft
            .node_comments
            .push(mcp_comment(id, node_id, input.body, commenter_label));
    }
    Ok(())
}

fn validate_comment_body(field: &str, body: &str) -> Result<(), McpError> {
    if body.trim().is_empty() {
        return Err(McpError::invalid(field, "must not be empty"));
    }
    if body.len() > MAX_COMMENT_BYTES {
        return Err(McpError::limit(
            field,
            format!("must be at most {MAX_COMMENT_BYTES} UTF-8 bytes"),
        ));
    }
    Ok(())
}

/// The label of a comment written through MCP. It always reads as the AI's, so an agent cannot
/// pass its words off as the user's own note (the clients label those `自分`).
fn mcp_commenter_label(field: &str, agent_name: Option<String>) -> Result<String, McpError> {
    let Some(name) = agent_name.as_deref().map(str::trim) else {
        return Ok(MCP_COMMENTER_LABEL.to_string());
    };
    validate_len(name, 1, MAX_AGENT_NAME_CHARS).map_err(|_| {
        McpError::invalid(
            field,
            format!("must be 1-{MAX_AGENT_NAME_CHARS} characters"),
        )
    })?;
    Ok(if name == MCP_COMMENTER_LABEL {
        MCP_COMMENTER_LABEL.to_string()
    } else {
        format!("{MCP_COMMENTER_LABEL} ({name})")
    })
}

/// Only scope `mcp` is accepted: another scope (such as the user's `local_note`) would let an agent
/// write into the user's own notes, outside the panel that shows MCP questions.
fn require_mcp_scope(field: &str, scope: Option<&str>) -> Result<(), McpError> {
    match scope {
        None | Some(MCP_COMMENT_SCOPE) => Ok(()),
        Some(_) => Err(McpError::invalid(
            field,
            "comments written through MCP always have scope \"mcp\"",
        )),
    }
}

/// A comment written through MCP: always `created_by: "ai"` and scoped `mcp`.
fn mcp_comment(
    id: String,
    node_id: String,
    body: String,
    commenter_label: String,
) -> LocalNodeComment {
    LocalNodeComment {
        id,
        node_id,
        body,
        commenter_label,
        created_at_label: now_rfc3339(),
        created_at: None,
        scope: MCP_COMMENT_SCOPE.to_string(),
        created_by: Some("ai".to_string()),
    }
}

fn now_rfc3339() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

fn document_to_draft(document: &PersistedMapDocument) -> LocalIdeaMapDraft {
    let ids_by_db_id = document
        .nodes
        .iter()
        .map(|node| {
            (
                node.id.clone(),
                node.local_id.clone().unwrap_or_else(|| node.id.clone()),
            )
        })
        .collect::<HashMap<_, _>>();
    let mut nodes = document
        .nodes
        .iter()
        .map(|node| {
            let rich = node.rich_content_json.as_ref();
            LocalNode {
                id: node.local_id.clone().unwrap_or_else(|| node.id.clone()),
                label: node.label.clone(),
                display_label: rich
                    .and_then(|value| value.get("displayLabel"))
                    .and_then(Value::as_str)
                    .map(str::to_string),
                r#type: Some(node.r#type.to_ascii_lowercase()),
                description: Some(node.description.clone()),
                position: rich
                    .and_then(|value| value.get("position"))
                    .and_then(|value| serde_json::from_value(value.clone()).ok())
                    .unwrap_or_else(|| LocalNodePosition::at(node.position_x, node.position_y)),
                parent_id: node
                    .parent_id
                    .as_ref()
                    .and_then(|id| ids_by_db_id.get(id))
                    .cloned(),
                created_by: node.created_by.to_ascii_lowercase(),
                tone: rich
                    .and_then(|value| value.get("tone"))
                    .and_then(Value::as_str)
                    .map(str::to_string),
                icon: rich
                    .and_then(|value| value.get("icon"))
                    .and_then(Value::as_str)
                    .map(str::to_string),
                subitems: rich
                    .and_then(|value| value.get("subitems"))
                    .and_then(Value::as_array)
                    .map(|items| {
                        items
                            .iter()
                            .filter_map(Value::as_str)
                            .map(str::to_string)
                            .collect()
                    }),
                markdown_content: rich
                    .and_then(|value| value.get("body"))
                    .and_then(Value::as_str)
                    .map(|body| NodeMarkdownContent {
                        body: body.to_string(),
                        updated_at: rich
                            .and_then(|value| value.get("updatedAt"))
                            .and_then(Value::as_str)
                            .unwrap_or("")
                            .to_string(),
                    }),
            }
        })
        .collect::<Vec<_>>();
    if nodes.is_empty() {
        nodes.push(LocalNode {
            id: "root".to_string(),
            label: document.map.summary.title.clone(),
            display_label: None,
            r#type: Some("root".to_string()),
            description: Some(String::new()),
            position: LocalNodePosition::at(50.0, 10.0),
            parent_id: None,
            created_by: "user".to_string(),
            tone: None,
            icon: None,
            subitems: None,
            markdown_content: None,
        });
    }
    let node_ids = nodes
        .iter()
        .map(|node| node.id.clone())
        .collect::<HashSet<_>>();
    let selected = document
        .map
        .summary
        .selected_node_id
        .as_ref()
        .and_then(|id| ids_by_db_id.get(id))
        .cloned()
        .filter(|id| node_ids.contains(id))
        .unwrap_or_else(|| nodes[0].id.clone());
    LocalIdeaMapDraft {
        version: 1,
        has_started: true,
        theme: document.map.summary.title.clone(),
        connections: document
            .edges
            .iter()
            .filter_map(|edge| {
                Some(LocalConnection {
                    id: edge.local_id.clone().unwrap_or_else(|| edge.id.clone()),
                    source_node_id: ids_by_db_id.get(&edge.source_node_id)?.clone(),
                    target_node_id: ids_by_db_id.get(&edge.target_node_id)?.clone(),
                    kind: "custom".to_string(),
                })
            })
            .collect(),
        node_comments: document
            .node_comments
            .iter()
            .filter_map(|comment| {
                Some(LocalNodeComment {
                    id: comment
                        .local_id
                        .clone()
                        .unwrap_or_else(|| comment.id.clone()),
                    node_id: ids_by_db_id.get(&comment.node_id)?.clone(),
                    body: comment.body.clone(),
                    commenter_label: comment
                        .commenter_label
                        .clone()
                        .unwrap_or_else(|| "MCP".to_string()),
                    created_at_label: comment
                        .created_at_label
                        .clone()
                        .unwrap_or_else(|| comment.created_at.clone()),
                    created_at: Some(comment.created_at.clone()),
                    scope: comment.scope.clone().unwrap_or_else(|| "mcp".to_string()),
                    created_by: Some(comment.created_by.to_ascii_lowercase()),
                })
            })
            .collect(),
        selected_node_id: selected,
        selected_prompt_action_id: document.map.summary.selected_prompt_action_id.clone(),
        nodes,
    }
}

fn find_local_node_id(document: &PersistedMapDocument, id: &str) -> Result<String, McpError> {
    document
        .nodes
        .iter()
        .find(|node| node.id == id || node.local_id.as_deref() == Some(id))
        .map(|node| node.local_id.clone().unwrap_or_else(|| node.id.clone()))
        .ok_or_else(node_not_found)
}

fn node_not_found() -> McpError {
    McpError::tool(
        "MCP_RESOURCE_NOT_FOUND",
        Some("nodeId"),
        "does not name a node of this map (use a local id or a get_map id)",
    )
}

fn draft_node<'a>(
    draft: &'a mut LocalIdeaMapDraft,
    local_id: &str,
) -> Result<&'a mut LocalNode, McpError> {
    draft
        .nodes
        .iter_mut()
        .find(|node| node.id == local_id)
        .ok_or_else(node_not_found)
}

fn local_ids_by_db_id(document: &PersistedMapDocument) -> HashMap<String, String> {
    document
        .nodes
        .iter()
        .filter_map(|node| Some((node.id.clone(), node.local_id.clone()?)))
        .collect()
}

/// Rejects invalid arguments before the map is loaded, so a bad argument is reported as
/// `MCP_SCHEMA_INVALID` even when `expectedRevision` is also stale. The merged draft is validated
/// again by `validate_draft` after the update is applied.
fn validate_node_field_args(input: &UpdateNodeFieldsArgs) -> Result<(), McpError> {
    let chars = |field: &str, value: Option<&str>, min: usize, max: usize| match value {
        Some(value) => validate_len(value, min, max)
            .map_err(|_| McpError::invalid(field, format!("must be {min}-{max} characters"))),
        None => Ok(()),
    };
    let one_of = |field: &str, value: Option<&str>, allowed: &[&str]| match value {
        Some(value) => enum_value(value, allowed)
            .map_err(|_| McpError::invalid(field, "is not one of the values in the schema")),
        None => Ok(()),
    };
    chars("label", input.label.as_deref(), 1, MAX_LABEL_CHARS)?;
    one_of("type", input.node_type.as_deref(), NODE_TYPES)?;
    chars(
        "displayLabel",
        input.display_label.as_deref(),
        0,
        MAX_LABEL_CHARS,
    )?;
    chars(
        "description",
        input.description.as_deref(),
        0,
        MAX_DESCRIPTION_CHARS,
    )?;
    one_of("tone", input.tone.as_deref(), NODE_TONES)?;
    chars("icon", input.icon.as_deref(), 0, MAX_ICON_CHARS)?;
    if let Some(items) = &input.subitems {
        if items.len() > MAX_SUBITEMS {
            return Err(McpError::limit(
                "subitems",
                format!("at most {MAX_SUBITEMS} items"),
            ));
        }
        for (index, value) in items.iter().enumerate() {
            chars(
                &format!("subitems[{index}]"),
                Some(value),
                1,
                MAX_LABEL_CHARS,
            )?;
        }
    }
    Ok(())
}

fn optional_trimmed(value: &Option<String>) -> Option<String> {
    value
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
}

fn apply_node_field_updates(node: &mut LocalNode, input: &UpdateNodeFieldsArgs) {
    if let Some(label) = optional_trimmed(&input.label) {
        node.label = label;
    }
    if let Some(node_type) = optional_trimmed(&input.node_type) {
        node.r#type = Some(node_type);
    }
    if input.clear_display_label.unwrap_or(false) {
        node.display_label = None;
    } else if input.display_label.is_some() {
        node.display_label = optional_trimmed(&input.display_label);
    }
    if input.clear_description.unwrap_or(false) {
        node.description = None;
    } else if input.description.is_some() {
        node.description = optional_trimmed(&input.description);
    }
    if input.clear_tone.unwrap_or(false) {
        node.tone = None;
    } else if input.tone.is_some() {
        node.tone = optional_trimmed(&input.tone);
    }
    if input.clear_icon.unwrap_or(false) {
        node.icon = None;
    } else if input.icon.is_some() {
        node.icon = optional_trimmed(&input.icon);
    }
    if input.clear_subitems.unwrap_or(false) {
        node.subitems = None;
    } else if let Some(subitems) = &input.subitems {
        node.subitems = Some(
            subitems
                .iter()
                .map(|value| value.trim().to_string())
                .collect(),
        );
    }
}

/// Turns a save into the tool result and announces a successful one over SSE. A conflict found at
/// save time (another writer got there between load and save) reports the revision now stored.
fn finish_save(
    db: &Db,
    runtime: &McpRuntime,
    events: &EventBus,
    map_id: &str,
    saved: SaveResult,
    extra: Value,
    reason: &str,
) -> Result<Value, McpError> {
    let (saved_map_id, revision) = match saved {
        SaveResult::Ok(document) => (document.map.summary.id, document.map.summary.revision),
        SaveResult::Replayed { map_id, revision } => (map_id, revision),
        SaveResult::Conflict => {
            let current = load_map_or_throw(db, runtime, map_id)?.map.summary.revision;
            return Ok(conflict_result(map_id, current));
        }
        SaveResult::NotFound => return Err(map_not_found()),
    };
    events.publish(reason, Some(saved_map_id.clone()), Some(revision));
    let mut result = json!({ "status": "ok", "map_id": saved_map_id, "revision": revision });
    merge_object(&mut result, extra);
    Ok(result)
}

fn merge_object(target: &mut Value, extra: Value) {
    if let (Some(target), Some(extra)) = (target.as_object_mut(), extra.as_object()) {
        for (key, value) in extra {
            target.insert(key.clone(), value.clone());
        }
    }
}

fn unique_connection_id(draft: &LocalIdeaMapDraft, requested: &str) -> String {
    if !requested.is_empty()
        && !draft
            .connections
            .iter()
            .any(|connection| connection.id == requested)
    {
        requested.to_string()
    } else {
        format!("mcp-edge-{}", Uuid::new_v4())
    }
}

fn unique_comment_id(draft: &LocalIdeaMapDraft, requested: &str) -> String {
    if !requested.is_empty()
        && !draft
            .node_comments
            .iter()
            .any(|comment| comment.id == requested)
    {
        requested.to_string()
    } else {
        format!("mcp-comment-{}", Uuid::new_v4())
    }
}

/// Resolves a node reference to its local id: a node of this call, a local id on the map, or a DB
/// id as `get_map` shows it.
fn resolve_node_id(
    draft: &LocalIdeaMapDraft,
    new_ids: &HashSet<String>,
    aliases: &HashMap<String, String>,
    value: &str,
) -> Option<String> {
    if new_ids.contains(value) || draft.nodes.iter().any(|node| node.id == value) {
        return Some(value.to_string());
    }
    aliases.get(value).cloned()
}

fn usage_guide() -> Value {
    json!({
        "version": "mybrain.mcp.usage.v1",
        "serverName": "mybrain",
        "transport": "HTTP Streamable-compatible JSON-RPC over POST /mcp",
        "endpoint": {
            "path": "/mcp",
            "desktopDefaultUrl": "http://127.0.0.1:48787/mcp",
            "auth": "Authorization: Bearer <MYBRAIN_MCP_TOKEN>"
        },
        "recommendedFirstCalls": [
            { "method": "tools/list", "purpose": "Discover available tools." },
            { "tool": "get_usage_guide", "purpose": "Read the connection summary, recommended first calls, and safety flags." },
            { "tool": "get_schema_catalog", "purpose": "Read tool names, scopes, input schemas, field conventions, and limits." },
            { "tool": "list_maps", "purpose": "Find persisted maps before reading or writing." }
        ],
        "safety": {
            "localOnly": true,
            "destructiveToolsExposed": false,
            "logsIncludePayloads": false,
            "currentMapContext": "get_current_map_context returns the latest desktop UI-reported map, revision, and selected node summary when available."
        }
    })
}

/// A JSON-RPC protocol error: the request itself could not be served.
#[derive(Debug)]
struct RpcError {
    code: i64,
    message: &'static str,
    data: Option<Value>,
}

impl RpcError {
    fn new(code: i64, message: &'static str) -> Self {
        Self {
            code,
            message,
            data: None,
        }
    }

    fn with_data(mut self, data: Value) -> Self {
        self.data = Some(data);
        self
    }
}

/// A tool that ran and failed. `field` is the argument path at fault and `reason` says what is
/// wrong with it; neither is ever logged.
#[derive(Debug)]
struct ToolFailure {
    error_code: &'static str,
    field: Option<String>,
    reason: String,
}

#[derive(Debug)]
enum McpError {
    Protocol(RpcError),
    Tool(ToolFailure),
}

impl McpError {
    fn tool(error_code: &'static str, field: Option<&str>, reason: impl Into<String>) -> Self {
        Self::Tool(ToolFailure {
            error_code,
            field: field.map(str::to_string),
            reason: reason.into(),
        })
    }

    fn invalid(field: impl AsRef<str>, reason: impl Into<String>) -> Self {
        Self::tool("MCP_SCHEMA_INVALID", Some(field.as_ref()), reason)
    }

    fn limit(field: impl AsRef<str>, reason: impl Into<String>) -> Self {
        Self::tool("MCP_LIMIT_EXCEEDED", Some(field.as_ref()), reason)
    }

    fn internal(error: impl std::fmt::Display) -> Self {
        log_mcp_error(&error);
        Self::tool(
            "MCP_INTERNAL_ERROR",
            None,
            "the server failed to complete the call",
        )
    }

    /// Draft-validation messages describe the caller's input (and may quote its ids), so they go
    /// back to the caller as the reason and are never logged.
    fn invalid_or_internal(error: impl std::fmt::Display) -> Self {
        let message = error.to_string();
        if crate::is_invalid_error(&message) {
            Self::tool(
                "MCP_SCHEMA_INVALID",
                None,
                format!("the map would be invalid: {message}"),
            )
        } else {
            Self::internal(message)
        }
    }
}

fn log_mcp_error(error: impl std::fmt::Display) {
    eprintln!(
        "{}",
        json!({ "action": "mcp_error", "error": error.to_string() })
    );
}

fn json_error_response(status: StatusCode, id: Value, error: RpcError) -> Response {
    (status, Json(error_body(id, error))).into_response()
}

fn error_body(id: Value, error: RpcError) -> Value {
    let mut body = json!({ "code": error.code, "message": error.message });
    if let Some(data) = error.data {
        body["data"] = data;
    }
    json!({ "jsonrpc": "2.0", "id": id, "error": body })
}

#[cfg(test)]
mod tests {
    #[test]
    fn current_context_expires_checks_map_existence_and_returns_current_revision() {
        let db = Db::open("file::memory:", false).unwrap();
        let runtime = test_runtime();
        let map = db.create_map(&runtime.subject, "theme").unwrap();
        let context = Arc::new(Mutex::new(Some(
            json!({"mapId": map.id, "revision": 0, "receivedAt": chrono::Utc::now().timestamp_millis()}),
        )));
        let current = || {
            call_tool(
                &db,
                &EventBus::new(),
                &context,
                &runtime,
                "get_current_map_context",
                json!({}),
            )
            .unwrap()
        };
        assert_eq!(current()["context"]["revision"], 1);
        context.lock().unwrap().as_mut().unwrap()["receivedAt"] = json!(0);
        assert_eq!(current()["status"], "unavailable");
        context.lock().unwrap().as_mut().unwrap()["receivedAt"] =
            json!(chrono::Utc::now().timestamp_millis());
        db.delete_map(&runtime.subject, &map.id).unwrap();
        assert_eq!(current()["status"], "unavailable");
    }
    #[test]
    fn write_tool_schemas_accept_representative_arguments() {
        let db = Db::open("file::memory:", false).unwrap();
        let request =
            parse_request(json!({"jsonrpc": "2.0", "id": 1, "method": "tools/list"})).unwrap();
        let listed = dispatch(
            &db,
            &EventBus::new(),
            &Arc::new(Mutex::new(None)),
            &test_runtime(),
            &request,
        )
        .unwrap();
        for (name, args) in [
            (
                "create_map_from_ai_session",
                json!({"title": "検証", "root": {"label": "テーマ"}, "nodes": [{"id": "n1", "label": "案", "description": "説明", "markdownBody": "本文"}], "edges": [{"sourceNodeId": "root", "targetNodeId": "n1"}], "comments": [{"nodeId": "n1", "body": "確認"}], "selectedNodeId": "n1", "selectedPromptActionId": "customer_profile"}),
            ),
            (
                "add_nodes_from_ai_session",
                json!({"mapId": "fd0df854-29ef-45a7-a03f-6ad519198ea7", "expectedRevision": 1, "nodes": [{"label": "案"}], "edges": []}),
            ),
            (
                "upsert_node_markdown",
                json!({"mapId": "fd0df854-29ef-45a7-a03f-6ad519198ea7", "nodeId": "root", "expectedRevision": 1, "markdownBody": "本文"}),
            ),
            (
                "add_node_comment",
                json!({"mapId": "fd0df854-29ef-45a7-a03f-6ad519198ea7", "nodeId": "root", "expectedRevision": 1, "body": "確認", "commenterLabel": "AI", "scope": "mcp"}),
            ),
        ] {
            let tool = listed["tools"]
                .as_array()
                .unwrap()
                .iter()
                .find(|tool| tool["name"] == name)
                .unwrap();
            let schema = &tool["inputSchema"];
            assert!(jsonschema::is_valid(schema, &args), "{name}");
            assert!(
                !jsonschema::is_valid(schema, &json!({})),
                "required: {name}"
            );
            let mut unknown = args.clone();
            unknown["unsupported"] = json!(true);
            assert!(
                !jsonschema::is_valid(schema, &unknown),
                "additional properties: {name}"
            );
        }
    }

    #[test]
    fn node_ids_that_collide_with_the_map_or_the_batch_are_rejected() {
        let draft = || {
            create_draft(
                parse_args(json!({"title": "theme", "nodes": [{"id": "n1", "label": "child"}]}))
                    .unwrap(),
            )
            .unwrap()
        };
        let node = |id: &str, parent: &str| {
            parse_args::<NodeInput>(json!({"id": id, "label": id, "parentId": parent})).unwrap()
        };
        // Reusing an existing id must not shadow it: later parentId/edge references would silently
        // attach to the new node instead of the one already on the map.
        let mut existing = draft();
        assert!(append_nodes_and_edges(
            &mut existing,
            vec![node("root", "root"), node("n2", "root")],
            vec![],
            &HashMap::new()
        )
        .is_err());
        let mut repeated = draft();
        assert!(append_nodes_and_edges(
            &mut repeated,
            vec![node("n2", "root"), node("n2", "n1")],
            vec![],
            &HashMap::new()
        )
        .is_err());
        let mut fresh = draft();
        append_nodes_and_edges(
            &mut fresh,
            vec![node("n2", "root"), node("n3", "n2")],
            vec![],
            &HashMap::new(),
        )
        .unwrap();
        let parent_of = |id: &str| {
            fresh
                .nodes
                .iter()
                .find(|node| node.id == id)
                .and_then(|node| node.parent_id.clone())
        };
        assert_eq!(parent_of("n2").as_deref(), Some("root"));
        assert_eq!(parent_of("n3").as_deref(), Some("n2"));
    }

    #[test]
    fn write_tools_only_build_on_the_expected_revision() {
        let db = Db::open("file::memory:", false).unwrap();
        let runtime = test_runtime();
        let created = call_tool(
            &db,
            &EventBus::new(),
            &Arc::new(Mutex::new(None)),
            &runtime,
            "create_map_from_ai_session",
            json!({"title": "theme"}),
        )
        .unwrap();
        let map_id = created["map_id"].as_str().unwrap();
        let revision = created["revision"].as_i64().unwrap();
        // A draft must never be built from a copy older than the revision the caller expects (it
        // would overwrite that newer revision once it exists), nor from a newer one.
        assert!(load_map_for_write(&db, &runtime, map_id, revision)
            .unwrap()
            .is_ok());
        assert_eq!(
            load_map_for_write(&db, &runtime, map_id, revision + 1)
                .unwrap()
                .err(),
            Some(revision)
        );
        assert_eq!(
            load_map_for_write(&db, &runtime, map_id, revision - 1)
                .unwrap()
                .err(),
            Some(revision)
        );
        // Pins the tool-level response shape for a stale revision. The load/save race itself cannot
        // be interleaved from a test, so the helper assertions above are what guard it.
        let stale = call_tool(
            &db,
            &EventBus::new(),
            &Arc::new(Mutex::new(None)),
            &runtime,
            "add_node_comment",
            json!({"mapId": map_id, "nodeId": "root", "expectedRevision": revision + 1, "body": "確認"}),
        )
        .unwrap();
        assert_eq!(stale["status"], json!("conflict"));
        assert_eq!(stale["current_revision"], json!(revision));
    }

    #[test]
    fn write_tools_reject_fields_their_input_schema_does_not_declare() {
        let db = Db::open("file::memory:", false).unwrap();
        let runtime = test_runtime();
        let call = |name: &str, args: Value| {
            call_tool(
                &db,
                &EventBus::new(),
                &Arc::new(Mutex::new(None)),
                &runtime,
                name,
                args,
            )
        };
        let created = call(
            "create_map_from_ai_session",
            json!({"title": "theme", "nodes": [{"id": "n1", "label": "child"}]}),
        )
        .unwrap();
        let map_id = created["map_id"].as_str().unwrap().to_string();
        let revision = created["revision"].as_i64().unwrap();
        // The read-model name `parent_id` used to be dropped silently, attaching the node to the
        // root instead of the intended parent; every undeclared field must fail validation instead.
        for (name, args) in [
            (
                "add_nodes_from_ai_session",
                json!({"mapId": map_id, "expectedRevision": revision, "nodes": [{"id": "n2", "label": "grandchild", "parent_id": "n1"}]}),
            ),
            (
                "add_nodes_from_ai_session",
                json!({"mapId": map_id, "expectedRevision": revision, "nodes": [{"label": "x"}], "edges": [{"sourceNodeId": "root", "targetNodeId": "n1", "type": "hierarchy"}]}),
            ),
            (
                "add_nodes_from_ai_session",
                json!({"mapId": map_id, "expectedRevision": revision, "nodes": [{"label": "x"}], "mode": "発散"}),
            ),
            (
                "create_map_from_ai_session",
                json!({"title": "theme", "mode": "発散"}),
            ),
            (
                "create_map_from_ai_session",
                json!({"title": "theme", "root": {"label": "theme", "type": "root"}}),
            ),
            (
                "create_map_from_ai_session",
                json!({"title": "theme", "nodes": [{"id": "n1", "label": "child"}], "comments": [{"nodeId": "n1", "body": "確認", "created_by": "ai"}]}),
            ),
            (
                "upsert_node_markdown",
                json!({"mapId": map_id, "nodeId": "n1", "expectedRevision": revision, "markdownBody": "本文", "markdown_body": "本文"}),
            ),
            (
                "add_node_comment",
                json!({"mapId": map_id, "nodeId": "n1", "expectedRevision": revision, "body": "確認", "node_id": "root"}),
            ),
            ("get_map", json!({"mapId": map_id, "includeDeleted": true})),
            (
                "export_map_markdown",
                json!({"mapId": map_id, "format": "html"}),
            ),
        ] {
            let error = call(name, args.clone()).expect_err(&format!("{name}: {args}"));
            assert_eq!(failure_code(&error), "MCP_SCHEMA_INVALID", "{name}: {args}");
        }
        let document = db.get_map(&runtime.subject, &map_id).unwrap().unwrap();
        assert_eq!(document.map.summary.revision, revision);
        assert_eq!(document.nodes.len(), 2);
        assert_eq!(db.list_maps(&runtime.subject).unwrap().len(), 1);
    }

    #[test]
    fn empty_node_batches_still_add_edges_and_enforce_edge_limits() {
        let mut draft = create_draft(
            parse_args(json!({"title": "theme", "nodes": [{"id": "n1", "label": "child"}]}))
                .unwrap(),
        )
        .unwrap();
        let edge = || {
            parse_args::<EdgeInput>(json!({"sourceNodeId": "root", "targetNodeId": "n1"})).unwrap()
        };
        append_nodes_and_edges(&mut draft, vec![], vec![edge()], &HashMap::new()).unwrap();
        assert_eq!(draft.connections.len(), 1);
        let error = append_nodes_and_edges(
            &mut draft,
            vec![],
            (0..61).map(|_| edge()).collect(),
            &HashMap::new(),
        )
        .unwrap_err();
        assert_eq!(failure_code(&error), "MCP_LIMIT_EXCEEDED");
    }
    use super::*;

    fn test_runtime() -> McpRuntime {
        McpRuntime {
            token: "test-token".to_string(),
            scopes: DEFAULT_SCOPES
                .iter()
                .map(|scope| scope.to_string())
                .collect(),
            subject: "subject-1".to_string(),
        }
    }

    fn failure_code(error: &McpError) -> &'static str {
        match error {
            McpError::Tool(failure) => failure.error_code,
            McpError::Protocol(error) => panic!("expected a tool failure, got {error:?}"),
        }
    }

    #[test]
    fn validation_failures_classify_as_schema_not_internal() {
        // Regression: draft-validation messages carrying user/AI-supplied ids must map to a schema
        // failure, not an internal error that eprintln!s the raw id.
        for message in [
            "Duplicate node id: n-42",
            "Selected node must exist in nodes.",
            "Node parent does not exist: p-9",
            "Comment node does not exist: c-1",
        ] {
            assert_eq!(
                failure_code(&McpError::invalid_or_internal(message)),
                "MCP_SCHEMA_INVALID",
                "expected schema error for: {message}"
            );
        }
    }

    #[test]
    fn update_node_tools_persist_fields_and_position() {
        let db = Db::open("file::memory:", false).expect("test db");
        let events = EventBus::new();
        let context = Arc::new(Mutex::new(None));
        let runtime = test_runtime();

        let created = call_tool(
            &db,
            &events,
            &context,
            &runtime,
            "create_map_from_ai_session",
            json!({
                "title": "営業支援",
                "nodes": [{
                    "id": "customer-1",
                    "label": "営業責任者",
                    "description": "初期説明"
                }]
            }),
        )
        .expect("created map");
        let map_id = created["map_id"].as_str().expect("map id").to_string();
        let revision = created["revision"].as_i64().expect("revision");

        let positioned = call_tool(
            &db,
            &events,
            &context,
            &runtime,
            "update_node_position",
            json!({
                "mapId": map_id.clone(),
                "nodeId": "customer-1",
                "expectedRevision": revision,
                "position": { "left": "64%", "top": "42%" }
            }),
        )
        .expect("updated position");

        let field_revision = positioned["revision"].as_i64().expect("field revision");
        let updated = call_tool(
            &db,
            &events,
            &context,
            &runtime,
            "update_node_fields",
            json!({
                "mapId": map_id.clone(),
                "nodeId": "customer-1",
                "expectedRevision": field_revision,
                "label": "営業部長",
                "description": "見積もり前の情報整理",
                "subitems": ["見積もり準備"]
            }),
        )
        .expect("updated fields");
        assert_eq!(updated["status"], json!("ok"));

        let document = db
            .get_map(&runtime.subject, &map_id)
            .expect("read map")
            .expect("map exists");
        let node = document
            .nodes
            .iter()
            .find(|node| node.local_id.as_deref() == Some("customer-1"))
            .expect("node exists");
        assert_eq!(node.label, "営業部長");
        assert_eq!(node.description, "見積もり前の情報整理");
        assert_eq!(node.position_x, 64.0);
        assert_eq!(node.position_y, 42.0);
        assert_eq!(
            node.rich_content_json
                .as_ref()
                .and_then(|value| value.get("subitems"))
                .and_then(Value::as_array)
                .map(|items| items.len()),
            Some(1)
        );
    }

    /// AI-written nodes must reach every client as canvas percentages: the web draws a JSON number
    /// as CSS pixels and its editing math ignores it, so a numeric position used to put AI nodes in
    /// the corner and make the first drag jump (contracts/node_position_cases.json).
    #[test]
    fn ai_written_positions_are_stored_as_canvas_percentages() {
        let db = Db::open("file::memory:", false).expect("test db");
        let events = EventBus::new();
        let context = Arc::new(Mutex::new(None));
        let runtime = test_runtime();
        let stored_position = |map_id: &str, node_id: &str| {
            let document = db.get_map(&runtime.subject, map_id).unwrap().unwrap();
            let node = document
                .nodes
                .into_iter()
                .find(|node| node.local_id.as_deref() == Some(node_id))
                .unwrap();
            (
                node.rich_content_json.unwrap()["position"].clone(),
                node.position_x,
            )
        };

        let created = call_tool(
            &db,
            &events,
            &context,
            &runtime,
            "create_map_from_ai_session",
            json!({ "title": "営業支援", "nodes": [{ "id": "a", "label": "A" }, { "id": "b", "label": "B" }] }),
        )
        .expect("created map");
        let map_id = created["map_id"].as_str().unwrap().to_string();
        assert_eq!(
            stored_position(&map_id, "root").0,
            json!({ "left": "50%", "top": "10%" })
        );
        assert_eq!(
            stored_position(&map_id, "a").0,
            json!({ "left": "20%", "top": "30%" })
        );
        assert_eq!(
            stored_position(&map_id, "b").0,
            json!({ "left": "35%", "top": "30%" })
        );

        let moved = call_tool(
            &db,
            &events,
            &context,
            &runtime,
            "update_node_position",
            json!({
                "mapId": map_id.clone(),
                "nodeId": "a",
                "expectedRevision": created["revision"],
                "position": { "left": 64, "top": "42px" }
            }),
        )
        .expect("numbers and px are read as percent");
        assert_eq!(
            stored_position(&map_id, "a"),
            (json!({ "left": "64%", "top": "42%" }), 64.0)
        );

        let refused = call_tool(
            &db,
            &events,
            &context,
            &runtime,
            "update_node_position",
            json!({
                "mapId": map_id.clone(),
                "nodeId": "a",
                "expectedRevision": moved["revision"],
                "position": { "left": "calc(50% - 10px)" }
            }),
        );
        assert!(
            refused.is_err(),
            "a coordinate outside the contract is a schema error"
        );
    }

    fn http_state() -> McpState {
        McpState {
            db: Db::open("file::memory:", false).unwrap(),
            events: EventBus::new(),
            runtime: Some(test_runtime()),
            desktop_current_map_context: Arc::new(Mutex::new(None)),
        }
    }

    async fn post(state: &McpState, body: impl Into<String>) -> (StatusCode, Option<Value>) {
        let mut headers = HeaderMap::new();
        headers.insert("authorization", "Bearer test-token".parse().unwrap());
        let response = post_mcp(State(state.clone()), headers, Bytes::from(body.into())).await;
        let status = response.status();
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let body = (!bytes.is_empty()).then(|| serde_json::from_slice(&bytes).unwrap());
        (status, body)
    }

    async fn call_http(state: &McpState, name: &str, args: Value) -> Value {
        let (status, body) = post(
            state,
            json!({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": args}})
                .to_string(),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{name}");
        body.unwrap()["result"].clone()
    }

    async fn create_map(state: &McpState, args: Value) -> (String, i64) {
        let created = call_http(state, "create_map_from_ai_session", args).await;
        let created = &created["structuredContent"];
        (
            created["map_id"].as_str().unwrap().to_string(),
            created["revision"].as_i64().unwrap(),
        )
    }

    fn revision_of(state: &McpState, map_id: &str) -> i64 {
        state
            .db
            .get_map("subject-1", map_id)
            .unwrap()
            .unwrap()
            .map
            .summary
            .revision
    }

    /// The local id of each node's parent, by local id.
    fn parents_of(state: &McpState, map_id: &str) -> HashMap<String, Option<String>> {
        let document = state.db.get_map("subject-1", map_id).unwrap().unwrap();
        let local = local_ids_by_db_id(&document);
        document
            .nodes
            .iter()
            .map(|node| {
                (
                    node.local_id.clone().unwrap(),
                    node.parent_id.as_ref().map(|id| local[id].clone()),
                )
            })
            .collect()
    }

    fn assert_tool_error(result: &Value, error_code: &str, field: Option<&str>) {
        assert_eq!(result["isError"], json!(true), "{result}");
        assert_eq!(
            result["structuredContent"]["error_code"], error_code,
            "{result}"
        );
        assert_eq!(
            result["structuredContent"]["field"].as_str(),
            field,
            "{result}"
        );
        let text = result["content"][0]["text"].as_str().unwrap();
        assert!(text.starts_with(error_code), "{text}");
        assert!(
            !result["structuredContent"]["reason"]
                .as_str()
                .unwrap()
                .is_empty(),
            "{result}"
        );
    }

    /// M1: a tool that runs and fails answers HTTP 200 with an `isError` result naming the cause,
    /// so the model can read it; each cause is told apart.
    #[tokio::test]
    async fn tool_failures_are_results_that_name_their_cause() {
        let state = http_state();
        let (map_id, mut revision) = create_map(
            &state,
            json!({"title": "theme", "nodes": [{"id": "a", "label": "A"}]}),
        )
        .await;
        assert_tool_error(
            &call_http(&state, "get_map", json!({"mapId": 1})).await,
            "MCP_SCHEMA_INVALID",
            Some("arguments"),
        );
        assert_tool_error(
            &call_http(
                &state,
                "get_map",
                json!({"mapId": Uuid::new_v4().to_string()}),
            )
            .await,
            "MCP_RESOURCE_NOT_FOUND",
            Some("mapId"),
        );
        assert_tool_error(
            &call_http(&state, "add_node_comment", json!({"mapId": map_id, "nodeId": "missing", "expectedRevision": revision, "body": "?"})).await,
            "MCP_RESOURCE_NOT_FOUND",
            Some("nodeId"),
        );
        assert_tool_error(
            &call_http(&state, "add_nodes_from_ai_session", json!({"mapId": map_id, "expectedRevision": revision, "nodes": [{"id": "b", "label": "B", "parentId": "missing"}]})).await,
            "MCP_SCHEMA_INVALID",
            Some("nodes[0].parentId"),
        );
        assert_tool_error(
            &call_http(&state, "add_nodes_from_ai_session", json!({"mapId": map_id, "expectedRevision": revision, "nodes": [{"id": "a", "label": "again"}]})).await,
            "MCP_SCHEMA_INVALID",
            Some("nodes[0].id"),
        );
        assert_tool_error(
            &call_http(&state, "add_nodes_from_ai_session", json!({"mapId": map_id, "expectedRevision": revision, "nodes": (0..31).map(|i| json!({"label": format!("n{i}")})).collect::<Vec<_>>()})).await,
            "MCP_LIMIT_EXCEEDED",
            Some("nodes"),
        );
        // Fill the map to 182 nodes, then one more batch of 30 passes the 200-node map cap.
        for batch in 0..6 {
            let nodes = (0..30)
                .map(|i| json!({"id": format!("f{batch}-{i}"), "label": "x"}))
                .collect::<Vec<_>>();
            let added = call_http(
                &state,
                "add_nodes_from_ai_session",
                json!({"mapId": map_id, "expectedRevision": revision, "nodes": nodes}),
            )
            .await;
            revision = added["structuredContent"]["revision"].as_i64().unwrap();
        }
        let over = call_http(&state, "add_nodes_from_ai_session", json!({"mapId": map_id, "expectedRevision": revision, "nodes": (0..30).map(|i| json!({"label": format!("n{i}")})).collect::<Vec<_>>()})).await;
        assert_tool_error(&over, "MCP_LIMIT_EXCEEDED", Some("nodes"));
        assert!(over["structuredContent"]["reason"]
            .as_str()
            .unwrap()
            .contains("at most 200"));
        assert_eq!(revision_of(&state, &map_id), revision);
        // A conflict is a result too, and says which revision to build on.
        let stale = call_http(
            &state,
            "add_node_comment",
            json!({"mapId": map_id, "nodeId": "a", "expectedRevision": revision - 1, "body": "?"}),
        )
        .await;
        assert_eq!(stale["isError"], Value::Null);
        assert_eq!(stale["structuredContent"]["status"], "conflict");
        assert_eq!(stale["structuredContent"]["current_revision"], revision);
        // Authentication still fails at the HTTP layer, before the body is read.
        let response = post_mcp(State(state.clone()), HeaderMap::new(), Bytes::from("{")).await;
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    }

    /// M2: an agent cannot write as the user: MCP comments are always scope `mcp`, by the AI, and
    /// labelled as the AI's.
    #[tokio::test]
    async fn mcp_comments_cannot_pose_as_the_users_notes() {
        let state = http_state();
        let (map_id, revision) = create_map(&state, json!({"title": "theme"})).await;
        assert_tool_error(
            &call_http(&state, "add_node_comment", json!({"mapId": map_id, "nodeId": "root", "expectedRevision": revision, "body": "memo", "scope": "local_note"})).await,
            "MCP_SCHEMA_INVALID",
            Some("scope"),
        );
        assert_tool_error(
            &call_http(&state, "create_map_from_ai_session", json!({"title": "theme", "comments": [{"nodeId": "root", "body": "memo", "scope": "local_note"}]})).await,
            "MCP_SCHEMA_INVALID",
            Some("comments[0].scope"),
        );
        let added = call_http(&state, "add_node_comment", json!({"mapId": map_id, "nodeId": "root", "expectedRevision": revision, "body": "memo", "commenterLabel": "自分", "scope": "mcp"})).await;
        assert_eq!(added["structuredContent"]["status"], "ok");
        let (created_id, _) = create_map(&state, json!({"title": "theme", "comments": [{"nodeId": "root", "body": "q", "commenterLabel": "MCP AI"}, {"nodeId": "root", "body": "q2"}]})).await;
        let mut stored = Vec::new();
        for id in [&map_id, &created_id] {
            let document = state.db.get_map("subject-1", id).unwrap().unwrap();
            stored.extend(document.node_comments.into_iter().map(|comment| {
                (
                    comment.scope.unwrap(),
                    comment.commenter_label.unwrap(),
                    comment.created_by.to_ascii_lowercase(),
                )
            }));
        }
        assert_eq!(
            stored,
            [
                ("mcp", "MCP AI (自分)", "ai"),
                ("mcp", "MCP AI", "ai"),
                ("mcp", "MCP AI", "ai")
            ]
            .map(|(scope, label, by)| (
                scope.to_string(),
                label.to_string(),
                by.to_string()
            ))
        );
    }

    /// M3: a node without parentId goes under the root node even when the stored map lists another
    /// node first.
    #[tokio::test]
    async fn nodes_without_a_parent_go_under_the_root_node() {
        let state = http_state();
        let mut draft = create_draft(
            parse_args(json!({"title": "theme", "nodes": [{"id": "child", "label": "child"}]}))
                .unwrap(),
        )
        .unwrap();
        draft.nodes.reverse();
        let (map_id, revision) = state
            .db
            .import_local_draft(
                "subject-1",
                &ImportLocalDraftRequest {
                    draft,
                    import_id: None,
                },
            )
            .unwrap();
        let document = state.db.get_map("subject-1", &map_id).unwrap().unwrap();
        assert_eq!(document.nodes[0].local_id.as_deref(), Some("child"));
        let added = call_http(&state, "add_nodes_from_ai_session", json!({"mapId": map_id, "expectedRevision": revision, "nodes": [{"id": "new", "label": "new"}]})).await;
        assert_eq!(added["structuredContent"]["status"], "ok");
        assert_eq!(parents_of(&state, &map_id)["new"].as_deref(), Some("root"));
    }

    /// M4: a message without an id is a notification: accepted with 202 and no body, never run.
    #[tokio::test]
    async fn notifications_are_accepted_silently_and_never_executed() {
        let state = http_state();
        let (map_id, revision) = create_map(&state, json!({"title": "theme"})).await;
        for message in [
            json!({"jsonrpc": "2.0", "method": "notifications/initialized"}),
            json!({"jsonrpc": "2.0", "method": "notifications/cancelled", "params": {"requestId": 1}}),
            json!({"jsonrpc": "2.0", "method": "ping"}),
            json!({"jsonrpc": "2.0", "method": "tools/call", "params": {"name": "add_node_comment", "arguments": {"mapId": map_id, "nodeId": "root", "expectedRevision": revision, "body": "q"}}}),
        ] {
            assert_eq!(
                post(&state, message.to_string()).await,
                (StatusCode::ACCEPTED, None),
                "{message}"
            );
        }
        assert_eq!(revision_of(&state, &map_id), revision);
        let (status, body) = post(
            &state,
            json!({"jsonrpc": "2.0", "id": 7, "method": "notifications/initialized"}).to_string(),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            body.unwrap(),
            json!({"jsonrpc": "2.0", "id": 7, "result": {}})
        );
    }

    /// M5: unparseable JSON is a parse error; a malformed envelope is an invalid request.
    #[tokio::test]
    async fn malformed_messages_get_parse_and_invalid_request_errors() {
        let state = http_state();
        let (status, body) = post(&state, "{bad json").await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body.unwrap()["error"]["code"], -32700);
        for message in [
            json!({"jsonrpc": "1.0", "id": 3, "method": "ping"}),
            json!({"id": 3, "method": "ping"}),
            json!({"jsonrpc": "2.0", "id": {"a": 1}, "method": "ping"}),
            json!({"jsonrpc": "2.0", "id": null, "method": "ping"}),
            json!({"jsonrpc": "2.0", "id": 3}),
            json!({"jsonrpc": "2.0", "id": 3, "method": 5}),
            json!("ping"),
        ] {
            let (status, body) = post(&state, message.to_string()).await;
            assert_eq!(status, StatusCode::BAD_REQUEST, "{message}");
            let body = body.unwrap();
            assert_eq!(body["error"]["code"], -32600, "{message}");
            assert_eq!(body["id"], Value::Null, "{message}");
        }
        let (_, body) = post(&state, r#"{"jsonrpc":"2.0","id":"a","method":"ping"}"#).await;
        assert_eq!(body.unwrap()["id"], "a");
    }

    /// M6/M7: every supported version is negotiated as asked, an unsupported or missing one falls
    /// back to the newest, and batches (which 2025-03-26 requires) are answered per message.
    #[tokio::test]
    async fn protocol_versions_negotiate_and_batches_are_answered_per_message() {
        let state = http_state();
        for (requested, negotiated) in [
            (json!("2099-01-01"), "2025-11-25"),
            (Value::Null, "2025-11-25"),
            (json!("2025-06-18"), "2025-06-18"),
            (json!("2025-03-26"), "2025-03-26"),
            (json!("2024-11-05"), "2024-11-05"),
        ] {
            let (_, body) = post(
                &state,
                json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": requested, "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}}}).to_string(),
            )
            .await;
            assert_eq!(
                body.unwrap()["result"]["protocolVersion"],
                negotiated,
                "{requested}"
            );
        }

        let (status, body) = post(
            &state,
            json!([
                {"jsonrpc": "2.0", "id": 1, "method": "ping"},
                {"jsonrpc": "2.0", "method": "notifications/initialized"},
                {"jsonrpc": "2.0", "id": "b", "method": "resources/list"},
                {"jsonrpc": "1.0", "id": 3, "method": "ping"},
                [{"jsonrpc": "2.0", "id": 4, "method": "ping"}]
            ])
            .to_string(),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let body = body.unwrap();
        let responses = body.as_array().unwrap();
        assert_eq!(
            responses.len(),
            4,
            "the notification gets no response: {body}"
        );
        assert_eq!(responses[0]["id"], 1);
        assert_eq!(responses[0]["result"], json!({}));
        assert_eq!(responses[1]["id"], "b");
        assert_eq!(responses[1]["error"]["code"], -32601);
        assert_eq!(responses[2]["error"]["code"], -32600);
        assert_eq!(responses[3]["error"]["code"], -32600);

        let (status, body) = post(
            &state,
            json!([{"jsonrpc": "2.0", "method": "notifications/initialized"}]).to_string(),
        )
        .await;
        assert_eq!(status, StatusCode::ACCEPTED);
        assert!(body.is_none(), "a batch of notifications gets no body");

        let (status, body) = post(&state, "[]").await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body.unwrap()["error"]["code"], -32600);
    }

    /// M8: an unknown tool is -32602 and an unknown method -32601, both answered with HTTP 200.
    #[tokio::test]
    async fn unknown_tools_and_methods_get_their_json_rpc_codes() {
        let state = http_state();
        for (message, code, text) in [
            (
                json!({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "nope", "arguments": {}}}),
                -32602,
                "Unknown tool",
            ),
            (
                json!({"jsonrpc": "2.0", "id": 2, "method": "resources/list"}),
                -32601,
                "Method not found",
            ),
            (
                json!({"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"arguments": {}}}),
                -32602,
                "Invalid params",
            ),
        ] {
            let (status, body) = post(&state, message.to_string()).await;
            assert_eq!(status, StatusCode::OK, "{message}");
            let body = body.unwrap();
            assert_eq!(body["id"], message["id"]);
            assert_eq!(body["error"]["code"], code, "{message}");
            assert_eq!(body["error"]["message"], text, "{message}");
        }
    }

    /// M9: parentId takes the DB ids get_map shows, like nodeId does, and may name a node later in
    /// the same call; a cycle among new nodes is still refused.
    #[tokio::test]
    async fn parent_references_accept_db_ids_and_forward_references() {
        let state = http_state();
        let (map_id, revision) = create_map(
            &state,
            json!({"title": "theme", "nodes": [{"id": "a", "label": "A"}]}),
        )
        .await;
        let document = state.db.get_map("subject-1", &map_id).unwrap().unwrap();
        let db_id_of_a = document
            .nodes
            .iter()
            .find(|node| node.local_id.as_deref() == Some("a"))
            .unwrap()
            .id
            .clone();
        let added = call_http(
            &state,
            "add_nodes_from_ai_session",
            json!({"mapId": map_id, "expectedRevision": revision, "nodes": [
            {"id": "c", "label": "C", "parentId": "d"},
            {"id": "d", "label": "D", "parentId": db_id_of_a}
        ], "edges": [{"sourceNodeId": db_id_of_a, "targetNodeId": "c"}]}),
        )
        .await;
        assert_eq!(added["structuredContent"]["status"], "ok", "{added}");
        assert_eq!(added["structuredContent"]["node_ids"], json!(["c", "d"]));
        let parents = parents_of(&state, &map_id);
        assert_eq!(parents["c"].as_deref(), Some("d"));
        assert_eq!(parents["d"].as_deref(), Some("a"));
        let cycle = call_http(
            &state,
            "add_nodes_from_ai_session",
            json!({"mapId": map_id, "expectedRevision": revision + 1, "nodes": [
                {"id": "e", "label": "E", "parentId": "f"},
                {"id": "f", "label": "F", "parentId": "e"}
            ]}),
        )
        .await;
        assert_tool_error(&cycle, "MCP_SCHEMA_INVALID", None);
        assert!(cycle["structuredContent"]["reason"]
            .as_str()
            .unwrap()
            .contains("cycle"));
    }

    /// M10: "root" is reserved for the map's root node.
    #[tokio::test]
    async fn child_nodes_cannot_take_the_root_type() {
        let state = http_state();
        let (map_id, revision) = create_map(
            &state,
            json!({"title": "theme", "nodes": [{"id": "a", "label": "A"}]}),
        )
        .await;
        assert_tool_error(
            &call_http(&state, "add_nodes_from_ai_session", json!({"mapId": map_id, "expectedRevision": revision, "nodes": [{"id": "r2", "label": "R2", "type": "root"}]})).await,
            "MCP_SCHEMA_INVALID",
            Some("nodes[0].type"),
        );
        assert_tool_error(
            &call_http(
                &state,
                "create_map_from_ai_session",
                json!({"title": "theme", "nodes": [{"id": "r2", "label": "R2", "type": "root"}]}),
            )
            .await,
            "MCP_SCHEMA_INVALID",
            Some("nodes[0].type"),
        );
        assert_tool_error(
            &call_http(&state, "update_node_fields", json!({"mapId": map_id, "nodeId": "a", "expectedRevision": revision, "type": "root"})).await,
            "MCP_SCHEMA_INVALID",
            Some("type"),
        );
        assert_eq!(revision_of(&state, &map_id), revision);
        let root = call_http(&state, "update_node_fields", json!({"mapId": map_id, "nodeId": "root", "expectedRevision": revision, "type": "root", "label": "theme 2"})).await;
        assert_eq!(root["structuredContent"]["status"], "ok", "{root}");

        // A child already typed root (older data or a REST import) stays editable in other fields.
        let document = state.db.get_map("subject-1", &map_id).unwrap().unwrap();
        let mut draft = document_to_draft(&document);
        draft
            .nodes
            .iter_mut()
            .find(|node| node.id == "a")
            .unwrap()
            .r#type = Some("root".into());
        let revision = revision_of(&state, &map_id);
        state
            .db
            .save_map("subject-1", &map_id, &draft, Some(revision))
            .unwrap();
        let revision = revision_of(&state, &map_id);
        let renamed = call_http(
            &state,
            "update_node_fields",
            json!({"mapId": map_id, "nodeId": "a", "expectedRevision": revision, "label": "A 2"}),
        )
        .await;
        assert_eq!(renamed["structuredContent"]["status"], "ok", "{renamed}");
    }
}
