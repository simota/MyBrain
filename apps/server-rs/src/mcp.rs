use crate::{
    db::{Db, SaveResult},
    events::EventBus,
    models::{
        enum_value, validate_len, validate_local_id, validate_markdown, ImportLocalDraftRequest,
        LocalConnection, LocalIdeaMapDraft, LocalNode, LocalNodeComment, LocalNodePosition,
        NodeMarkdownContent, PersistedMapDocument, DEFAULT_PROMPT_ACTION, MAX_COMMENT_BYTES,
        MAX_DESCRIPTION_CHARS, MAX_ICON_CHARS, MAX_ID_CHARS, MAX_LABEL_CHARS, MAX_MARKDOWN_BYTES,
        MAX_SUBITEMS, MAX_TITLE_CHARS, NODE_TONES, NODE_TYPES, PROMPT_ACTIONS,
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

const DEFAULT_PROTOCOL_VERSION: &str = "2025-03-26";
const SUPPORTED_PROTOCOL_VERSIONS: &[&str] = &[
    "2025-11-25",
    "2025-06-18",
    DEFAULT_PROTOCOL_VERSION,
    "2024-11-05",
];
const REQUEST_LIMIT: usize = 100_000;
// Per-call write caps, advertised in the tool schemas and the schema catalog.
const MAX_NODES_PER_CALL: usize = 30;
const MAX_EDGES_PER_CALL: usize = 60;
const MAX_COMMENTS_PER_CALL: usize = 30;
const MCP_COMMENTER_LABEL: &str = "MCP AI";
const MCP_COMMENT_SCOPE: &str = "mcp";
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

#[derive(Debug, Deserialize)]
struct JsonRpcRequest {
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
    let Some(runtime) = state.runtime else {
        return crate::not_found_problem(&headers, "/mcp");
    };
    if !authorized(&headers, &runtime.token) {
        return json_error_response(StatusCode::UNAUTHORIZED, None, -32001, "MCP_AUTH_REQUIRED");
    }
    if body.len() > REQUEST_LIMIT {
        return json_error_response(
            StatusCode::PAYLOAD_TOO_LARGE,
            None,
            -32002,
            "MCP_PAYLOAD_TOO_LARGE",
        );
    }
    let request: JsonRpcRequest = match serde_json::from_slice::<JsonRpcRequest>(&body) {
        Ok(request) if !request.method.trim().is_empty() && request.method.len() <= 80 => request,
        _ => {
            return json_error_response(StatusCode::BAD_REQUEST, None, -32600, "MCP_SCHEMA_INVALID")
        }
    };
    match dispatch(
        &state.db,
        &state.events,
        &state.desktop_current_map_context,
        &runtime,
        &request,
    ) {
        Ok(Some(result)) => Json(
            json!({ "jsonrpc": "2.0", "id": request.id.unwrap_or(Value::Null), "result": result }),
        )
        .into_response(),
        Ok(None) => StatusCode::ACCEPTED.into_response(),
        Err(error) => json_error_response(error.status, request.id, error.code, &error.message),
    }
}

fn dispatch(
    db: &Db,
    events: &EventBus,
    desktop_current_map_context: &Arc<Mutex<Option<Value>>>,
    runtime: &McpRuntime,
    request: &JsonRpcRequest,
) -> Result<Option<Value>, McpError> {
    match request.method.as_str() {
        "initialize" => Ok(Some(initialize_result(request.params.as_ref()))),
        "notifications/initialized" => Ok(None),
        "ping" => Ok(Some(json!({}))),
        "tools/list" => Ok(Some(
            json!({ "tools": tools().into_iter().map(|tool| json!({
            "name": tool.name,
            "description": tool.description,
            "inputSchema": tool.input_schema
        })).collect::<Vec<_>>() }),
        )),
        "tools/call" => {
            let call: ToolCall =
                serde_json::from_value(request.params.clone().unwrap_or(Value::Null))
                    .map_err(|_| McpError::schema())?;
            let args = tool_arguments(call.arguments);
            let result = call_tool(
                db,
                events,
                desktop_current_map_context,
                runtime,
                &call.name,
                args,
            )?;
            Ok(Some(tool_call_result(result)))
        }
        _ => Err(McpError::new(
            StatusCode::NOT_FOUND,
            -32601,
            "MCP_TOOL_NOT_FOUND",
        )),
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
        return Err(McpError::new(
            StatusCode::NOT_FOUND,
            -32601,
            "MCP_TOOL_NOT_FOUND",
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
                .ok_or_else(resource_not_found)?;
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
                    "For new nodes, set nodes[].id to a stable local id and nodes[].parentId to another new node id or root. A nodes[].id already on the map or repeated in the call is rejected.",
                    "For new edges, use edges[].sourceNodeId and edges[].targetNodeId."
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
            let Some(document) =
                load_map_for_write(db, runtime, &parsed.map_id, parsed.expected_revision)?
            else {
                return save_result(SaveResult::Conflict, json!({}));
            };
            let mut draft = document_to_draft(&document);
            let id_map =
                append_nodes_and_edges(&mut draft, parsed.nodes, parsed.edges.unwrap_or_default())?;
            let saved = db
                .save_map(
                    &runtime.subject,
                    &parsed.map_id,
                    &draft,
                    Some(parsed.expected_revision),
                )
                .map_err(McpError::invalid_or_internal)?;
            let result = save_result(
                saved,
                json!({ "node_ids": id_map.values().cloned().collect::<Vec<_>>() }),
            )?;
            publish_saved(events, &result, "mcp:add_nodes_from_ai_session");
            Ok(result)
        }
        "upsert_node_markdown" => {
            let parsed: UpsertMarkdownArgs = parse_args(args)?;
            validate_markdown(&parsed.markdown_body).map_err(|_| McpError::schema())?;
            let Some(document) =
                load_map_for_write(db, runtime, &parsed.map_id, parsed.expected_revision)?
            else {
                return save_result(SaveResult::Conflict, json!({}));
            };
            let mut draft = document_to_draft(&document);
            let local_id = find_local_node_id(&document, &parsed.node_id)?;
            let node_id = {
                let node = draft
                    .nodes
                    .iter_mut()
                    .find(|node| node.id == local_id)
                    .ok_or_else(resource_not_found)?;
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
            let result = save_result(saved, json!({ "node_id": node_id }))?;
            publish_saved(events, &result, "mcp:upsert_node_markdown");
            Ok(result)
        }
        "update_node_fields" => {
            let parsed: UpdateNodeFieldsArgs = parse_args(args)?;
            if !parsed.has_updates() {
                return Err(McpError::schema());
            }
            validate_node_field_args(&parsed)?;
            let map_id = parsed.map_id.clone();
            let expected_revision = parsed.expected_revision;
            let Some(document) =
                load_map_for_write(db, runtime, &parsed.map_id, parsed.expected_revision)?
            else {
                return save_result(SaveResult::Conflict, json!({}));
            };
            let mut draft = document_to_draft(&document);
            let local_id = find_local_node_id(&document, &parsed.node_id)?;
            let node_id = {
                let node = draft
                    .nodes
                    .iter_mut()
                    .find(|node| node.id == local_id)
                    .ok_or_else(resource_not_found)?;
                apply_node_field_updates(node, &parsed);
                node.id.clone()
            };
            crate::models::validate_draft(&draft).map_err(|_| McpError::schema())?;
            let saved = db
                .save_map(&runtime.subject, &map_id, &draft, Some(expected_revision))
                .map_err(McpError::invalid_or_internal)?;
            let result = save_result(saved, json!({ "node_id": node_id }))?;
            publish_saved(events, &result, "mcp:update_node_fields");
            Ok(result)
        }
        "update_node_position" => {
            let parsed: UpdateNodePositionArgs = parse_args(args)?;
            let Some(document) =
                load_map_for_write(db, runtime, &parsed.map_id, parsed.expected_revision)?
            else {
                return save_result(SaveResult::Conflict, json!({}));
            };
            let mut draft = document_to_draft(&document);
            let local_id = find_local_node_id(&document, &parsed.node_id)?;
            let node_id = {
                let node = draft
                    .nodes
                    .iter_mut()
                    .find(|node| node.id == local_id)
                    .ok_or_else(resource_not_found)?;
                node.position = parsed.position;
                node.id.clone()
            };
            crate::models::validate_draft(&draft).map_err(|_| McpError::schema())?;
            let saved = db
                .save_map(
                    &runtime.subject,
                    &parsed.map_id,
                    &draft,
                    Some(parsed.expected_revision),
                )
                .map_err(McpError::invalid_or_internal)?;
            let result = save_result(saved, json!({ "node_id": node_id }))?;
            publish_saved(events, &result, "mcp:update_node_position");
            Ok(result)
        }
        "add_node_comment" => {
            let parsed: AddCommentArgs = parse_args(args)?;
            let Some(document) =
                load_map_for_write(db, runtime, &parsed.map_id, parsed.expected_revision)?
            else {
                return save_result(SaveResult::Conflict, json!({}));
            };
            let mut draft = document_to_draft(&document);
            let local_id = find_local_node_id(&document, &parsed.node_id)?;
            let comment_id = unique_comment_id(&draft, "");
            draft.node_comments.push(mcp_comment(
                comment_id.clone(),
                local_id,
                parsed.body,
                parsed.commenter_label,
                parsed.scope,
            ));
            let saved = db
                .save_map(
                    &runtime.subject,
                    &parsed.map_id,
                    &draft,
                    Some(parsed.expected_revision),
                )
                .map_err(McpError::invalid_or_internal)?;
            let result = save_result(saved, json!({ "comment_id": comment_id }))?;
            publish_saved(events, &result, "mcp:add_node_comment");
            Ok(result)
        }
        _ => Err(McpError::new(
            StatusCode::NOT_FOUND,
            -32601,
            "MCP_TOOL_NOT_FOUND",
        )),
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
    let nodes = json!({"type": "array", "maxItems": MAX_NODES_PER_CALL, "items": {
        "type": "object", "additionalProperties": false, "required": ["label"], "properties": {
            "id": id, "parentId": id, "label": label,
            "type": {"type": "string", "enum": NODE_TYPES},
            "description": {"type": "string", "maxLength": MAX_DESCRIPTION_CHARS}, "markdownBody": markdown
        }
    }});
    let edges = json!({"type": "array", "maxItems": MAX_EDGES_PER_CALL, "items": {
        "type": "object", "additionalProperties": false, "required": ["sourceNodeId", "targetNodeId"],
        "properties": {"id": id, "sourceNodeId": id, "targetNodeId": id}
    }});
    let comments = json!({"type": "array", "maxItems": MAX_COMMENTS_PER_CALL, "items": {
        "type": "object", "additionalProperties": false, "required": ["nodeId", "body"],
        "properties": {"id": id, "nodeId": id, "body": body, "commenterLabel": label, "scope": id}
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
                "mapId": {"type": "string", "format": "uuid"}, "nodeId": id, "expectedRevision": {"type": "integer", "minimum": 1}, "body": body, "commenterLabel": label, "scope": id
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
        .unwrap_or(DEFAULT_PROTOCOL_VERSION);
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

fn parse_args<T: for<'de> serde::Deserialize<'de>>(args: Value) -> Result<T, McpError> {
    serde_json::from_value(args).map_err(|_| McpError::schema())
}

fn empty_args(args: &Value) -> Result<(), McpError> {
    if args.as_object().is_some_and(|object| object.is_empty()) {
        Ok(())
    } else {
        Err(McpError::schema())
    }
}

fn require_scope(runtime: &McpRuntime, scope: &str) -> Result<(), McpError> {
    runtime
        .scopes
        .contains(scope)
        .then_some(())
        .ok_or_else(|| McpError::new(StatusCode::FORBIDDEN, -32003, "MCP_CAPABILITY_DENIED"))
}

fn load_map_or_throw(
    db: &Db,
    runtime: &McpRuntime,
    map_id: &str,
) -> Result<PersistedMapDocument, McpError> {
    db.get_map(&runtime.subject, map_id)
        .map_err(McpError::internal)?
        .ok_or_else(resource_not_found)
}

// Write tools rebuild the whole draft from the copy they load, so the save must be bound to that
// copy's revision: checking expectedRevision only at save time would let a draft built from an
// older revision overwrite a newer one. A mismatch is reported as a conflict.
fn load_map_for_write(
    db: &Db,
    runtime: &McpRuntime,
    map_id: &str,
    expected_revision: i64,
) -> Result<Option<PersistedMapDocument>, McpError> {
    let document = load_map_or_throw(db, runtime, map_id)?;
    Ok((document.map.summary.revision == expected_revision).then_some(document))
}

fn resource_not_found() -> McpError {
    McpError::new(StatusCode::NOT_FOUND, -32004, "MCP_RESOURCE_NOT_FOUND")
}

fn create_draft(input: CreateMapArgs) -> Result<LocalIdeaMapDraft, McpError> {
    validate_len(&input.title, 1, MAX_TITLE_CHARS).map_err(|_| McpError::schema())?;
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
    )?;
    append_comments(&mut draft, input.comments.unwrap_or_default())?;
    if !draft
        .nodes
        .iter()
        .any(|node| node.id == draft.selected_node_id)
    {
        draft.selected_node_id = root_id;
    }
    crate::models::validate_draft(&draft).map_err(|_| McpError::schema())?;
    Ok(draft)
}

fn append_nodes_and_edges(
    draft: &mut LocalIdeaMapDraft,
    nodes: Vec<NodeInput>,
    edges: Vec<EdgeInput>,
) -> Result<HashMap<String, String>, McpError> {
    if nodes.len() > MAX_NODES_PER_CALL || edges.len() > MAX_EDGES_PER_CALL {
        return Err(McpError::schema());
    }
    let mut id_map = HashMap::new();
    for (index, input) in nodes.into_iter().enumerate() {
        validate_local_id(input.id.as_deref().unwrap_or("x")).map_err(|_| McpError::schema())?;
        validate_len(&input.label, 1, MAX_LABEL_CHARS).map_err(|_| McpError::schema())?;
        if let Some(markdown) = input.markdown_body.as_deref() {
            validate_markdown(markdown).map_err(|_| McpError::schema())?;
        }
        // A requested id names a new node, so it must not already be on the map or earlier in this
        // batch: renaming it would make later parentId/edge references silently resolve to the
        // wrong node.
        let id = input
            .id
            .unwrap_or_else(|| format!("mcp-node-{}", Uuid::new_v4()));
        if draft.nodes.iter().any(|node| node.id == id) {
            return Err(McpError::schema());
        }
        id_map.insert(id.clone(), id.clone());
        let parent_id = match input.parent_id {
            Some(parent) => resolve_node_id(draft, &id_map, &parent)?,
            None => draft
                .nodes
                .first()
                .map(|node| node.id.clone())
                .unwrap_or_else(|| "root".to_string()),
        };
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
    for edge in edges {
        let source_node_id = resolve_node_id(draft, &id_map, &edge.source_node_id)?;
        let target_node_id = resolve_node_id(draft, &id_map, &edge.target_node_id)?;
        draft.connections.push(LocalConnection {
            id: unique_connection_id(draft, edge.id.as_deref().unwrap_or("")),
            source_node_id,
            target_node_id,
            kind: "custom".to_string(),
        });
    }
    Ok(id_map)
}

fn append_comments(
    draft: &mut LocalIdeaMapDraft,
    comments: Vec<CommentInput>,
) -> Result<(), McpError> {
    if comments.len() > MAX_COMMENTS_PER_CALL {
        return Err(McpError::schema());
    }
    for input in comments {
        let node_id = resolve_node_id(draft, &HashMap::new(), &input.node_id)?;
        let id = unique_comment_id(draft, input.id.as_deref().unwrap_or(""));
        draft.node_comments.push(mcp_comment(
            id,
            node_id,
            input.body,
            input.commenter_label,
            input.scope,
        ));
    }
    Ok(())
}

/// A comment written through MCP: always `created_by: "ai"`, labelled `MCP AI` and scoped `mcp`
/// unless the caller names another label or scope.
fn mcp_comment(
    id: String,
    node_id: String,
    body: String,
    commenter_label: Option<String>,
    scope: Option<String>,
) -> LocalNodeComment {
    LocalNodeComment {
        id,
        node_id,
        body,
        commenter_label: commenter_label.unwrap_or_else(|| MCP_COMMENTER_LABEL.to_string()),
        created_at_label: now_rfc3339(),
        created_at: None,
        scope: scope.unwrap_or_else(|| MCP_COMMENT_SCOPE.to_string()),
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
        .ok_or_else(resource_not_found)
}

/// Rejects invalid arguments before the map is loaded, so a bad argument is reported as
/// `MCP_SCHEMA_INVALID` even when `expectedRevision` is also stale. The merged draft is validated
/// again by `validate_draft` after the update is applied.
fn validate_node_field_args(input: &UpdateNodeFieldsArgs) -> Result<(), McpError> {
    let schema = |result: Result<(), String>| result.map_err(|_| McpError::schema());
    if let Some(value) = input.label.as_deref() {
        schema(validate_len(value, 1, MAX_LABEL_CHARS))?;
    }
    if let Some(value) = input.node_type.as_deref() {
        schema(enum_value(value, NODE_TYPES))?;
    }
    if let Some(value) = input.display_label.as_deref() {
        schema(validate_len(value, 0, MAX_LABEL_CHARS))?;
    }
    if let Some(value) = input.description.as_deref() {
        schema(validate_len(value, 0, MAX_DESCRIPTION_CHARS))?;
    }
    if let Some(value) = input.tone.as_deref() {
        schema(enum_value(value, NODE_TONES))?;
    }
    if let Some(value) = input.icon.as_deref() {
        schema(validate_len(value, 0, MAX_ICON_CHARS))?;
    }
    if let Some(items) = &input.subitems {
        if items.len() > MAX_SUBITEMS {
            return Err(McpError::schema());
        }
        for value in items {
            schema(validate_len(value, 1, MAX_LABEL_CHARS))?;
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

fn save_result(saved: SaveResult, extra: Value) -> Result<Value, McpError> {
    match saved {
        SaveResult::Ok(document) => {
            let mut result = json!({ "status": "ok", "map_id": document.map.summary.id, "revision": document.map.summary.revision });
            merge_object(&mut result, extra);
            Ok(result)
        }
        SaveResult::Conflict => {
            let mut result = json!({ "status": "conflict" });
            merge_object(&mut result, extra);
            Ok(result)
        }
        SaveResult::NotFound => Err(resource_not_found()),
        SaveResult::Replayed { map_id, revision } => {
            Ok(json!({ "status": "ok", "map_id": map_id, "revision": revision }))
        }
    }
}

fn publish_saved(events: &EventBus, result: &Value, reason: &str) {
    if result.get("status").and_then(Value::as_str) == Some("ok") {
        events.publish(
            reason,
            result
                .get("map_id")
                .and_then(Value::as_str)
                .map(str::to_string),
            result.get("revision").and_then(Value::as_i64),
        );
    }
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

fn resolve_node_id(
    draft: &LocalIdeaMapDraft,
    id_map: &HashMap<String, String>,
    value: &str,
) -> Result<String, McpError> {
    if let Some(mapped) = id_map.get(value) {
        return Ok(mapped.clone());
    }
    if draft.nodes.iter().any(|node| node.id == value) {
        return Ok(value.to_string());
    }
    Err(McpError::schema())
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

#[derive(Debug)]
struct McpError {
    status: StatusCode,
    code: i64,
    message: String,
}

impl McpError {
    fn new(status: StatusCode, code: i64, message: &str) -> Self {
        Self {
            status,
            code,
            message: message.to_string(),
        }
    }

    fn schema() -> Self {
        Self::new(StatusCode::BAD_REQUEST, -32602, "MCP_SCHEMA_INVALID")
    }

    fn internal(error: impl std::fmt::Display) -> Self {
        log_mcp_error(&error);
        Self::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            -32603,
            "MCP_INTERNAL_ERROR",
        )
    }

    fn invalid_or_internal(error: impl std::fmt::Display) -> Self {
        let message = error.to_string();
        if crate::is_invalid_error(&message) {
            Self::schema()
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

fn json_error_response(
    status: StatusCode,
    id: Option<Value>,
    code: i64,
    message: &str,
) -> Response {
    (status, Json(json!({ "jsonrpc": "2.0", "id": id.unwrap_or(Value::Null), "error": { "code": code, "message": message } }))).into_response()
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
        let request: JsonRpcRequest =
            serde_json::from_value(json!({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}))
                .unwrap();
        let listed = dispatch(
            &db,
            &EventBus::new(),
            &Arc::new(Mutex::new(None)),
            &test_runtime(),
            &request,
        )
        .unwrap()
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
            vec![]
        )
        .is_err());
        let mut repeated = draft();
        assert!(append_nodes_and_edges(
            &mut repeated,
            vec![node("n2", "root"), node("n2", "n1")],
            vec![]
        )
        .is_err());
        let mut fresh = draft();
        append_nodes_and_edges(
            &mut fresh,
            vec![node("n2", "root"), node("n3", "n2")],
            vec![],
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
            .is_some());
        assert!(load_map_for_write(&db, &runtime, map_id, revision + 1)
            .unwrap()
            .is_none());
        assert!(load_map_for_write(&db, &runtime, map_id, revision - 1)
            .unwrap()
            .is_none());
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
            assert_eq!(error.code, -32602, "{name}: {args}");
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
        append_nodes_and_edges(&mut draft, vec![], vec![edge()]).unwrap();
        assert_eq!(draft.connections.len(), 1);
        assert!(
            append_nodes_and_edges(&mut draft, vec![], (0..61).map(|_| edge()).collect()).is_err()
        );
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

    #[test]
    fn validation_failures_classify_as_schema_not_internal() {
        // Regression: draft-validation messages carrying user/AI-supplied ids must map to a 400
        // schema error, not a 500 internal error that eprintln!s the raw id.
        for message in [
            "Duplicate node id: n-42",
            "Selected node must exist in nodes.",
            "Node parent does not exist: p-9",
            "Comment node does not exist: c-1",
        ] {
            assert_eq!(
                McpError::invalid_or_internal(message).status,
                StatusCode::BAD_REQUEST,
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
    /// the corner and make the first drag jump (node_position_contract.md).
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
}
