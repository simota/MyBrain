use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const DEFAULT_PROMPT_ACTION: &str = "customer_profile";

#[derive(Debug, Clone, Serialize)]
pub struct ProblemDetails {
    pub r#type: String,
    pub title: String,
    pub status: u16,
    pub detail: String,
    pub instance: String,
    pub error_code: String,
    pub request_id: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct MapSummary {
    pub id: String,
    pub title: String,
    pub mode: String,
    pub selected_node_id: Option<String>,
    pub selected_prompt_action_id: String,
    pub revision: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct PersistedMap {
    #[serde(flatten)]
    pub summary: MapSummary,
    pub viewport_json: Option<Value>,
}

#[derive(Debug, Clone, Serialize)]
pub struct PersistedNode {
    pub id: String,
    pub local_id: Option<String>,
    pub parent_id: Option<String>,
    pub label: String,
    pub r#type: String,
    pub state: String,
    pub description: String,
    pub rich_content_json: Option<Value>,
    pub position_x: f64,
    pub position_y: f64,
    pub collapsed: bool,
    pub confidence: String,
    pub evidence_level: String,
    pub created_by: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct PersistedEdge {
    pub id: String,
    pub local_id: Option<String>,
    pub source_node_id: String,
    pub target_node_id: String,
    pub r#type: String,
    pub state: String,
    pub created_by: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct PersistedComment {
    pub id: String,
    pub local_id: Option<String>,
    pub node_id: String,
    pub body: String,
    pub commenter_label: Option<String>,
    pub scope: Option<String>,
    pub created_by: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct PersistedMapDocument {
    pub map: PersistedMap,
    pub nodes: Vec<PersistedNode>,
    pub edges: Vec<PersistedEdge>,
    pub node_comments: Vec<PersistedComment>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CreateMapRequest {
    pub title: String,
    pub mode: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ImportLocalDraftRequest {
    pub draft: LocalIdeaMapDraft,
    pub import_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SaveMapRequest {
    pub draft: LocalIdeaMapDraft,
    pub expected_revision: Option<i64>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DeleteAccountDataRequest {
    pub confirm: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct LocalIdeaMapDraft {
    pub version: i64,
    #[serde(rename = "hasStarted")]
    pub has_started: bool,
    pub theme: String,
    pub mode: String,
    pub nodes: Vec<LocalNode>,
    pub connections: Vec<LocalConnection>,
    #[serde(rename = "nodeComments")]
    pub node_comments: Vec<LocalNodeComment>,
    #[serde(rename = "selectedNodeId")]
    pub selected_node_id: String,
    #[serde(rename = "selectedPromptActionId")]
    pub selected_prompt_action_id: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct LocalNode {
    pub id: String,
    pub label: String,
    #[serde(rename = "displayLabel")]
    pub display_label: Option<String>,
    pub r#type: Option<String>,
    pub state: String,
    pub description: Option<String>,
    pub position: LocalNodePosition,
    #[serde(rename = "parentId")]
    pub parent_id: Option<String>,
    #[serde(rename = "createdBy")]
    pub created_by: String,
    pub confidence: Option<String>,
    #[serde(rename = "evidenceLevel")]
    pub evidence_level: Option<String>,
    pub tone: Option<String>,
    pub icon: Option<String>,
    pub subitems: Option<Vec<String>>,
    #[serde(rename = "markdownContent")]
    pub markdown_content: Option<NodeMarkdownContent>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct LocalNodePosition {
    pub left: Option<CssCoordinate>,
    pub right: Option<CssCoordinate>,
    pub top: Option<CssCoordinate>,
    pub bottom: Option<CssCoordinate>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(untagged)]
pub enum CssCoordinate {
    String(String),
    Number(f64),
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct NodeMarkdownContent {
    pub body: String,
    #[serde(rename = "updatedAt")]
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct LocalConnection {
    pub id: String,
    #[serde(rename = "sourceNodeId")]
    pub source_node_id: String,
    #[serde(rename = "targetNodeId")]
    pub target_node_id: String,
    pub kind: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct LocalNodeComment {
    pub id: String,
    #[serde(rename = "nodeId")]
    pub node_id: String,
    pub body: String,
    #[serde(rename = "commenterLabel")]
    pub commenter_label: String,
    #[serde(rename = "createdAtLabel")]
    pub created_at_label: String,
    pub scope: String,
    #[serde(rename = "createdBy")]
    pub created_by: Option<String>,
}

#[derive(Debug)]
pub struct PersistenceNodeDraft {
    pub local_id: String,
    pub parent_local_id: Option<String>,
    pub label: String,
    pub node_type: String,
    pub state: String,
    pub description: String,
    pub position_x: f64,
    pub position_y: f64,
    pub collapsed: bool,
    pub confidence: String,
    pub evidence_level: String,
    pub created_by: String,
    pub rich_content_json: Option<Value>,
}

#[derive(Debug)]
pub struct PersistenceEdgeDraft {
    pub local_id: String,
    pub source_node_local_id: String,
    pub target_node_local_id: String,
}

#[derive(Debug)]
pub struct PersistenceCommentDraft {
    pub local_id: String,
    pub node_local_id: String,
    pub body: String,
    pub commenter_label: String,
    pub scope: String,
    pub created_by: String,
}

#[derive(Debug)]
pub struct PersistenceMapDocumentDraft {
    pub title: String,
    pub mode: String,
    pub selected_node_local_id: String,
    pub selected_prompt_action_id: String,
    pub nodes: Vec<PersistenceNodeDraft>,
    pub edges: Vec<PersistenceEdgeDraft>,
    pub node_comments: Vec<PersistenceCommentDraft>,
}

pub fn db_mode(mode: &str) -> Option<&'static str> {
    match mode {
        "発散" => Some("DIVERGENCE"),
        "深掘り" => Some("DEEP_DIVE"),
        "評価" => Some("EVALUATION"),
        "実験" | "検証" => Some("VALIDATION"),
        _ => None,
    }
}

pub fn local_mode(db_mode: &str) -> &'static str {
    match db_mode {
        "DEEP_DIVE" => "深掘り",
        "EVALUATION" => "評価",
        "VALIDATION" => "検証",
        _ => "発散",
    }
}

pub fn validate_draft(draft: &LocalIdeaMapDraft) -> Result<(), String> {
    if draft.version != 1 || draft.theme.trim().is_empty() || draft.theme.trim().len() > 200 {
        return Err("invalid draft metadata".to_string());
    }
    if db_mode(&draft.mode).is_none()
        || draft.nodes.is_empty()
        || draft.nodes.len() > 200
        || draft.connections.len() > 400
        || draft.node_comments.len() > 400
    {
        return Err("invalid draft shape".to_string());
    }

    let mut node_ids = std::collections::HashSet::new();
    for node in &draft.nodes {
        validate_local_id(&node.id)?;
        if !node_ids.insert(node.id.as_str()) {
            return Err(format!("Duplicate node id: {}", node.id));
        }
        validate_len(&node.label, 1, 120)?;
        validate_len(node.description.as_deref().unwrap_or(""), 0, 1000)?;
        enum_value(
            node.r#type
                .as_deref()
                .unwrap_or(if node.parent_id.is_some() {
                    "idea"
                } else {
                    "root"
                }),
            &[
                "root",
                "idea",
                "customer",
                "problem",
                "solution",
                "revenue",
                "competitor",
                "risk",
                "mvp",
                "learning",
            ],
        )?;
        enum_value(
            &node.state,
            &[
                "confirmed",
                "edited",
                "hypothesis",
                "validating",
                "learned",
                "rejected",
                "focused",
            ],
        )?;
        enum_value(&node.created_by, &["user", "ai"])?;
        enum_value(
            node.confidence.as_deref().unwrap_or("unknown"),
            &["unknown", "low", "medium", "high"],
        )?;
        enum_value(
            node.evidence_level.as_deref().unwrap_or("assumption"),
            &[
                "none",
                "assumption",
                "interview",
                "landing_page",
                "paid_commitment",
            ],
        )?;
        if let Some(markdown) = &node.markdown_content {
            validate_markdown(&markdown.body)?;
        }
    }
    if !node_ids.contains(draft.selected_node_id.as_str()) {
        return Err("Selected node must exist in nodes.".to_string());
    }
    for node in &draft.nodes {
        if let Some(parent_id) = &node.parent_id {
            if !node_ids.contains(parent_id.as_str()) {
                return Err(format!("Node parent does not exist: {parent_id}"));
            }
        }
    }
    for connection in &draft.connections {
        validate_local_id(&connection.id)?;
        if connection.kind != "custom"
            || !node_ids.contains(connection.source_node_id.as_str())
            || !node_ids.contains(connection.target_node_id.as_str())
        {
            return Err(format!(
                "Connection references a missing node: {}",
                connection.id
            ));
        }
    }
    for comment in &draft.node_comments {
        validate_local_id(&comment.id)?;
        if !node_ids.contains(comment.node_id.as_str())
            || comment.body.trim().is_empty()
            || comment.body.len() > 4000
        {
            return Err(format!("Comment node does not exist: {}", comment.id));
        }
    }
    Ok(())
}

pub fn to_persistence_document(draft: &LocalIdeaMapDraft) -> PersistenceMapDocumentDraft {
    PersistenceMapDocumentDraft {
        title: draft.theme.trim().to_string(),
        mode: db_mode(&draft.mode).unwrap_or("DIVERGENCE").to_string(),
        selected_node_local_id: draft.selected_node_id.clone(),
        selected_prompt_action_id: draft.selected_prompt_action_id.clone(),
        nodes: draft
            .nodes
            .iter()
            .map(|node| PersistenceNodeDraft {
                local_id: node.id.clone(),
                parent_local_id: node.parent_id.clone(),
                label: node.label.clone(),
                node_type: node
                    .r#type
                    .as_deref()
                    .unwrap_or(if node.parent_id.is_some() {
                        "idea"
                    } else {
                        "root"
                    })
                    .to_ascii_uppercase(),
                state: node.state.to_ascii_uppercase(),
                description: node.description.clone().unwrap_or_default(),
                position_x: axis_coordinate(&node.position, true),
                position_y: axis_coordinate(&node.position, false),
                collapsed: false,
                confidence: node
                    .confidence
                    .as_deref()
                    .unwrap_or("unknown")
                    .to_ascii_uppercase(),
                evidence_level: node
                    .evidence_level
                    .as_deref()
                    .unwrap_or("assumption")
                    .to_ascii_uppercase(),
                created_by: node.created_by.to_ascii_uppercase(),
                rich_content_json: node_rich_content_json(node),
            })
            .collect(),
        edges: draft
            .connections
            .iter()
            .map(|connection| PersistenceEdgeDraft {
                local_id: connection.id.clone(),
                source_node_local_id: connection.source_node_id.clone(),
                target_node_local_id: connection.target_node_id.clone(),
            })
            .collect(),
        node_comments: draft
            .node_comments
            .iter()
            .map(|comment| PersistenceCommentDraft {
                local_id: comment.id.clone(),
                node_local_id: comment.node_id.clone(),
                body: comment.body.clone(),
                commenter_label: comment.commenter_label.clone(),
                scope: comment.scope.clone(),
                created_by: comment
                    .created_by
                    .as_deref()
                    .unwrap_or("user")
                    .to_ascii_uppercase(),
            })
            .collect(),
    }
}

fn axis_coordinate(position: &LocalNodePosition, horizontal: bool) -> f64 {
    let start = if horizontal {
        &position.left
    } else {
        &position.top
    };
    let end = if horizontal {
        &position.right
    } else {
        &position.bottom
    };
    if let Some(value) = coordinate_value(start) {
        return value;
    }
    if let Some(value) = coordinate_value(end) {
        return 100.0 - value;
    }
    0.0
}

fn coordinate_value(value: &Option<CssCoordinate>) -> Option<f64> {
    match value {
        Some(CssCoordinate::Number(number)) if number.is_finite() => Some(*number),
        Some(CssCoordinate::String(raw)) => {
            let trimmed = raw.trim().trim_end_matches('%');
            trimmed
                .parse::<f64>()
                .ok()
                .filter(|number| number.is_finite())
        }
        _ => None,
    }
}

fn node_rich_content_json(node: &LocalNode) -> Option<Value> {
    let mut map = serde_json::Map::new();
    if let Some(markdown) = &node.markdown_content {
        map.insert("body".to_string(), Value::String(markdown.body.clone()));
        map.insert(
            "updatedAt".to_string(),
            Value::String(markdown.updated_at.clone()),
        );
    }
    if let Some(value) = &node.display_label {
        map.insert("displayLabel".to_string(), Value::String(value.clone()));
    }
    if let Some(value) = &node.tone {
        map.insert("tone".to_string(), Value::String(value.clone()));
    }
    if let Some(value) = &node.icon {
        map.insert("icon".to_string(), Value::String(value.clone()));
    }
    if let Some(values) = &node.subitems {
        if !values.is_empty() {
            map.insert("subitems".to_string(), serde_json::json!(values));
        }
    }
    (!map.is_empty()).then_some(Value::Object(map))
}

pub fn validate_markdown(value: &str) -> Result<(), String> {
    if value.len() > 20_000 {
        return Err("markdown too long".to_string());
    }
    let lowered = value.to_ascii_lowercase();
    if lowered.contains("<script")
        || lowered.contains("<iframe")
        || lowered.contains("<embed")
        || lowered.contains("<object")
        || lowered.contains("javascript:")
    {
        return Err("unsafe markdown".to_string());
    }
    let on_attr = regex::Regex::new(r"\son[a-z]+\s*=").expect("valid regex");
    if on_attr.is_match(&lowered) {
        return Err("unsafe markdown".to_string());
    }
    Ok(())
}

pub fn validate_local_id(value: &str) -> Result<(), String> {
    validate_len(value.trim(), 1, 120)
}

pub fn validate_len(value: &str, min: usize, max: usize) -> Result<(), String> {
    let len = value.trim().len();
    if len < min || value.len() > max {
        Err("invalid string length".to_string())
    } else {
        Ok(())
    }
}

pub fn enum_value(value: &str, allowed: &[&str]) -> Result<(), String> {
    allowed
        .contains(&value)
        .then_some(())
        .ok_or_else(|| "invalid enum value".to_string())
}
