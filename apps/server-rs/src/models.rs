use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const DEFAULT_PROMPT_ACTION: &str = "customer_profile";
pub const MAX_DRAFT_JSON_BYTES: usize = 8 * 1024 * 1024;

// Draft limits shared by REST, MCP and the desktop context report. Character limits count
// Unicode scalar values (`validate_len`); byte limits count UTF-8 bytes (`str::len`).
pub const MAX_TITLE_CHARS: usize = 200;
pub const MAX_NODES: usize = 200;
pub const MAX_CONNECTIONS: usize = 400;
pub const MAX_COMMENTS: usize = 400;
pub const MAX_ID_CHARS: usize = 120;
pub const MAX_LABEL_CHARS: usize = 120;
pub const MAX_DESCRIPTION_CHARS: usize = 1000;
pub const MAX_ICON_CHARS: usize = 40;
pub const MAX_SUBITEMS: usize = 10;
pub const MAX_MARKDOWN_BYTES: usize = 20_000;
pub const MAX_COMMENT_BYTES: usize = 4000;
pub const MAX_TIMESTAMP_CHARS: usize = 80;

pub const PROMPT_ACTIONS: &[&str] = &[
    "customer_profile",
    "problem_frame",
    "solution_generation",
    "revenue_model",
    "competitor_scan",
    "mvp_slice",
    "pricing_angle",
];
pub const NODE_TYPES: &[&str] = &[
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
];
pub const NODE_TONES: &[&str] = &["green", "purple", "amber", "blue", "danger", "default"];
pub const CREATED_BY_VALUES: &[&str] = &["user", "ai"];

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
    pub import_client_id: Option<String>,
    pub title: String,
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
    pub description: String,
    pub rich_content_json: Option<Value>,
    pub position_x: f64,
    pub position_y: f64,
    pub collapsed: bool,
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
    pub created_at_label: Option<String>,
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
    pub request_id: Option<String>,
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
    #[serde(rename = "displayLabel", skip_serializing_if = "Option::is_none")]
    pub display_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub r#type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub position: LocalNodePosition,
    #[serde(rename = "parentId", skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<String>,
    #[serde(rename = "createdBy")]
    pub created_by: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tone: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subitems: Option<Vec<String>>,
    #[serde(rename = "markdownContent", skip_serializing_if = "Option::is_none")]
    pub markdown_content: Option<NodeMarkdownContent>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct LocalNodePosition {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub left: Option<CanvasPercent>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub right: Option<CanvasPercent>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub top: Option<CanvasPercent>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bottom: Option<CanvasPercent>,
}

/// One node coordinate: a percentage of the logical canvas (100 = one screenful at zoom 1), as
/// defined in docs/specs/node_position_contract.md. It is parsed, not merely checked: every way in
/// (REST drafts, MCP arguments, stored rows) yields the canonical text `"N%"`, so the web, iOS and
/// the database never see two spellings of one position. The legacy spellings a JSON number,
/// `"N"` and `"Npx"` are read as the same number of percent, which is what the canvas editing math,
/// the `position_x`/`position_y` columns and the export always took them to mean.
#[derive(Debug, Clone, PartialEq)]
pub struct CanvasPercent {
    text: String,
    value: f64,
}

/// Coordinates beyond this many percent are refused: they lie ten thousand screens away (the web
/// canvas clamps its own writes to -400..500), and the bound keeps every value printable as plain
/// decimal digits in Rust, TypeScript and Swift alike.
pub const MAX_COORDINATE_PERCENT: f64 = 1_000_000.0;

impl CanvasPercent {
    /// The canonical coordinate for a number of percent: at most four decimals, no exponent.
    pub fn from_percent(value: f64) -> Option<Self> {
        if !value.is_finite() || value.abs() > MAX_COORDINATE_PERCENT {
            return None;
        }
        let fixed = format!("{value:.4}");
        let digits = fixed.trim_end_matches('0').trim_end_matches('.');
        let digits = if digits == "-0" { "0" } else { digits };
        let value = digits.parse().ok()?;
        Some(Self {
            text: format!("{digits}%"),
            value,
        })
    }

    /// A coordinate written as text: `"N%"`, `"Npx"` or `"N"`, where N is `-?digits(.digits)?`.
    /// The digits are kept as written so that canonical text stays byte-for-byte stable.
    pub fn parse(raw: &str) -> Option<Self> {
        let digits = raw
            .strip_suffix('%')
            .or_else(|| raw.strip_suffix("px"))
            .unwrap_or(raw);
        let unsigned = digits.strip_prefix('-').unwrap_or(digits);
        let (whole, fraction) = unsigned.split_once('.').unwrap_or((unsigned, "0"));
        let all_digits = |part: &str| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit());
        if !all_digits(whole) || !all_digits(fraction) {
            return None;
        }
        let value: f64 = digits.parse().ok()?;
        (value.abs() <= MAX_COORDINATE_PERCENT).then(|| Self {
            text: format!("{digits}%"),
            value,
        })
    }

    pub fn value(&self) -> f64 {
        self.value
    }
}

impl Serialize for CanvasPercent {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.text)
    }
}

impl<'de> Deserialize<'de> for CanvasPercent {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum Raw {
            Text(String),
            Number(f64),
        }
        let parsed = match Raw::deserialize(deserializer)? {
            Raw::Text(raw) => Self::parse(&raw),
            Raw::Number(number) => Self::from_percent(number),
        };
        parsed.ok_or_else(|| serde::de::Error::custom("invalid canvas coordinate"))
    }
}

impl LocalNodePosition {
    /// The `{ left, top }` position every server-authored node uses.
    pub fn at(left: f64, top: f64) -> Self {
        Self {
            left: CanvasPercent::from_percent(left),
            right: None,
            top: CanvasPercent::from_percent(top),
            bottom: None,
        }
    }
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
    #[serde(rename = "createdAt", skip_serializing_if = "Option::is_none")]
    pub created_at: Option<String>,
    pub scope: String,
    #[serde(rename = "createdBy", skip_serializing_if = "Option::is_none")]
    pub created_by: Option<String>,
}

#[derive(Debug)]
pub struct PersistenceNodeDraft {
    pub local_id: String,
    pub parent_local_id: Option<String>,
    pub label: String,
    pub node_type: String,
    pub description: String,
    pub position_x: f64,
    pub position_y: f64,
    pub collapsed: bool,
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
    pub created_at: Option<String>,
    pub created_at_label: String,
}

#[derive(Debug)]
pub struct PersistenceMapDocumentDraft {
    pub title: String,
    pub selected_node_local_id: String,
    pub selected_prompt_action_id: String,
    pub nodes: Vec<PersistenceNodeDraft>,
    pub edges: Vec<PersistenceEdgeDraft>,
    pub node_comments: Vec<PersistenceCommentDraft>,
}

/// Counts the bytes serde_json writes, so the size limit is checked without buffering the JSON.
struct ByteCounter(usize);

impl std::io::Write for ByteCounter {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0 += bytes.len();
        Ok(bytes.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

pub fn validate_draft(draft: &LocalIdeaMapDraft) -> Result<(), String> {
    let mut size = ByteCounter(0);
    serde_json::to_writer(&mut size, draft).map_err(|_| "invalid draft JSON")?;
    if size.0 > MAX_DRAFT_JSON_BYTES {
        return Err("invalid draft size".to_string());
    }
    enum_value(&draft.selected_prompt_action_id, PROMPT_ACTIONS)?;
    if draft.version != 1 || validate_len(&draft.theme, 1, MAX_TITLE_CHARS).is_err() {
        return Err("invalid draft metadata".to_string());
    }
    if draft.nodes.is_empty()
        || draft.nodes.len() > MAX_NODES
        || draft.connections.len() > MAX_CONNECTIONS
        || draft.node_comments.len() > MAX_COMMENTS
    {
        return Err("invalid draft shape".to_string());
    }

    let mut node_ids = std::collections::HashSet::new();
    for node in &draft.nodes {
        validate_local_id(&node.id)?;
        if !node_ids.insert(node.id.as_str()) {
            return Err(format!("Duplicate node id: {}", node.id));
        }
        validate_len(&node.label, 1, MAX_LABEL_CHARS)?;
        validate_len(
            node.description.as_deref().unwrap_or(""),
            0,
            MAX_DESCRIPTION_CHARS,
        )?;
        validate_len(
            node.display_label.as_deref().unwrap_or(""),
            0,
            MAX_LABEL_CHARS,
        )?;
        validate_len(node.icon.as_deref().unwrap_or(""), 0, MAX_ICON_CHARS)?;
        if let Some(tone) = &node.tone {
            enum_value(tone, NODE_TONES)?;
        }
        if let Some(items) = &node.subitems {
            if items.len() > MAX_SUBITEMS {
                return Err("invalid subitems".to_string());
            }
            for item in items {
                validate_len(item, 1, MAX_LABEL_CHARS)?;
            }
        }
        enum_value(
            node.r#type
                .as_deref()
                .unwrap_or(if node.parent_id.is_some() {
                    "idea"
                } else {
                    "root"
                }),
            NODE_TYPES,
        )?;
        enum_value(&node.created_by, CREATED_BY_VALUES)?;
        if let Some(markdown) = &node.markdown_content {
            validate_markdown(&markdown.body)?;
            validate_len(&markdown.updated_at, 1, MAX_TIMESTAMP_CHARS)?;
        }
    }
    if !node_ids.contains(draft.selected_node_id.as_str()) {
        return Err("Selected node must exist in nodes.".to_string());
    }
    // Node ids are unique (checked above), so this is the same lookup as finding the node by id.
    let parent_of = draft
        .nodes
        .iter()
        .map(|node| (node.id.as_str(), node.parent_id.as_deref()))
        .collect::<std::collections::HashMap<_, _>>();
    // Every node on a walk that ends at a root has a valid ancestor chain. A later walk that reaches
    // such a node stops there: the rest of its chain exists, is acyclic and cannot loop back into the
    // current walk, so the same first error (if any) is reported with a linear number of steps.
    let mut rooted = std::collections::HashSet::with_capacity(draft.nodes.len());
    for node in &draft.nodes {
        if rooted.contains(node.id.as_str()) {
            continue;
        }
        let mut visited = std::collections::HashSet::from([node.id.as_str()]);
        let mut parent = node.parent_id.as_deref();
        while let Some(parent_id) = parent {
            if !node_ids.contains(parent_id) {
                return Err(format!("Node parent does not exist: {parent_id}"));
            }
            if rooted.contains(parent_id) {
                break;
            }
            if !visited.insert(parent_id) {
                return Err("invalid parent cycle".to_string());
            }
            parent = parent_of.get(parent_id).copied().flatten();
        }
        rooted.extend(visited);
    }
    let mut edge_ids = std::collections::HashSet::new();
    for connection in &draft.connections {
        validate_local_id(&connection.id)?;
        if !edge_ids.insert(&connection.id) {
            return Err("Duplicate connection id".to_string());
        }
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
    let mut comment_ids = std::collections::HashSet::new();
    for comment in &draft.node_comments {
        validate_local_id(&comment.id)?;
        if !comment_ids.insert(&comment.id) {
            return Err("Duplicate comment id".to_string());
        }
        validate_len(&comment.commenter_label, 1, 120)?;
        validate_len(&comment.created_at_label, 1, MAX_TIMESTAMP_CHARS)?;
        validate_len(&comment.scope, 1, 120)?;
        if let Some(created_by) = &comment.created_by {
            enum_value(created_by, CREATED_BY_VALUES)?;
        }
        if let Some(created_at) = &comment.created_at {
            chrono::DateTime::parse_from_rfc3339(created_at)
                .map_err(|_| "invalid comment timestamp")?;
        }
        if !node_ids.contains(comment.node_id.as_str())
            || comment.body.trim().is_empty()
            || comment.body.len() > MAX_COMMENT_BYTES
        {
            return Err(format!("Comment node does not exist: {}", comment.id));
        }
    }
    Ok(())
}

pub fn to_persistence_document(draft: &LocalIdeaMapDraft) -> PersistenceMapDocumentDraft {
    PersistenceMapDocumentDraft {
        title: draft.theme.trim().to_string(),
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
                description: node.description.clone().unwrap_or_default(),
                position_x: axis_coordinate(&node.position, true),
                position_y: axis_coordinate(&node.position, false),
                collapsed: false,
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
                created_at: comment.created_at.clone().or_else(|| {
                    chrono::DateTime::parse_from_rfc3339(&comment.created_at_label)
                        .ok()
                        .map(|_| comment.created_at_label.clone())
                }),
                created_at_label: comment.created_at_label.clone(),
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
    let (start, end) = if horizontal {
        (&position.left, &position.right)
    } else {
        (&position.top, &position.bottom)
    };
    match (start, end) {
        (Some(start), _) => start.value(),
        (None, Some(end)) => 100.0 - end.value(),
        (None, None) => 0.0,
    }
}

fn node_rich_content_json(node: &LocalNode) -> Option<Value> {
    let mut map = serde_json::Map::new();
    // Keep the end anchors: the numeric DB columns alone cannot say which edge a position measures.
    map.insert(
        "position".to_string(),
        serde_json::to_value(&node.position).expect("position JSON"),
    );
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
    if value.len() > MAX_MARKDOWN_BYTES {
        return Err("invalid markdown length".to_string());
    }
    // Markdown is source text. Rendering owns HTML escaping and URL restrictions.
    Ok(())
}

pub fn validate_local_id(value: &str) -> Result<(), String> {
    validate_len(value.trim(), 1, MAX_ID_CHARS)
}

pub fn validate_len(value: &str, min: usize, max: usize) -> Result<(), String> {
    let len = value.trim().chars().count();
    if len < min || value.chars().count() > max {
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

#[cfg(test)]
mod tests {
    #[test]
    fn text_limits_count_unicode_characters_but_markdown_limits_count_bytes() {
        assert!(validate_len(&"あ".repeat(120), 1, 120).is_ok());
        assert!(validate_len(&"😀".repeat(120), 1, 120).is_ok());
        assert!(validate_len(&"あ".repeat(121), 1, 120).is_err());
        assert!(validate_markdown(&"あ".repeat(6667)).is_err());
    }
    use super::{validate_len, validate_markdown};

    #[test]
    fn validate_markdown_preserves_html_source() {
        assert!(validate_markdown("<img src=x onerror=alert(1)>").is_ok());
    }

    #[test]
    fn validate_markdown_allows_code_samples() {
        assert!(validate_markdown(
            "```html\n<script src=\"app.js\"></script>\n<svg/onload=alert(1)>\n``` "
        )
        .is_ok());
    }

    #[test]
    fn validate_markdown_allows_plain_prose() {
        assert!(validate_markdown("# 見出し\n\n通常の本文です。onboarding の話。").is_ok());
    }

    #[test]
    fn graph_ids_and_schema_are_validated_before_persistence() {
        use super::*;
        let original = serde_json::json!({
            "version": 1, "hasStarted": true, "theme": "test", "selectedNodeId": "topic", "selectedPromptActionId": "customer_profile",
            "nodes": [{"id":"topic","label":"test","createdBy":"user","position":{"left":"100px"}},
                {"id":"child","parentId":"topic","label":"child","createdBy":"user","position":{}}],
            "connections": [], "nodeComments": []
        });
        let valid: LocalIdeaMapDraft = serde_json::from_value(original.clone()).unwrap();
        assert!(validate_draft(&valid).is_ok());
        let mut cycle = valid.clone();
        cycle.nodes[0].parent_id = Some("child".to_string());
        assert!(validate_draft(&cycle).is_err());
        let mut position = original.clone();
        position["nodes"][0]["position"]["left"] = serde_json::json!("bogus");
        assert!(serde_json::from_value::<LocalIdeaMapDraft>(position).is_err());
        let mut extra = original.clone();
        extra["nodes"][0]["extra"] = serde_json::json!(true);
        assert!(serde_json::from_value::<LocalIdeaMapDraft>(extra).is_err());
        for (field, item) in [
            (
                "connections",
                serde_json::json!({"id":"same","sourceNodeId":"topic","targetNodeId":"child","kind":"custom"}),
            ),
            (
                "nodeComments",
                serde_json::json!({"id":"same","nodeId":"topic","body":"text","commenterLabel":"user","createdAtLabel":"2020-01-01T00:00:00Z","scope":"local_note"}),
            ),
        ] {
            let mut duplicate = original.clone();
            duplicate[field] = serde_json::json!([item, item]);
            assert!(validate_draft(&serde_json::from_value(duplicate).unwrap()).is_err());
        }
        assert_eq!(
            to_persistence_document(&valid).nodes[0]
                .rich_content_json
                .as_ref()
                .unwrap()["position"]["left"],
            "100%"
        );
    }

    /// The limits and enums the web and iOS clients check against too (docs/specs/draft_limits.json).
    #[test]
    fn limits_and_enums_match_the_shared_contract() {
        use super::*;
        let shared: Value =
            serde_json::from_str(include_str!("../../../docs/specs/draft_limits.json")).unwrap();
        let limit = |name: &str| shared["limits"][name].as_u64().map(|value| value as usize);
        let ours = [
            ("nodes", MAX_NODES),
            ("connections", MAX_CONNECTIONS),
            ("comments", MAX_COMMENTS),
            ("draftJsonBytes", MAX_DRAFT_JSON_BYTES),
            ("titleChars", MAX_TITLE_CHARS),
            ("idChars", MAX_ID_CHARS),
            ("labelChars", MAX_LABEL_CHARS),
            ("descriptionChars", MAX_DESCRIPTION_CHARS),
            ("iconChars", MAX_ICON_CHARS),
            ("subitems", MAX_SUBITEMS),
            ("timestampChars", MAX_TIMESTAMP_CHARS),
            ("markdownBytes", MAX_MARKDOWN_BYTES),
            ("commentBytes", MAX_COMMENT_BYTES),
        ];
        assert_eq!(
            ours.len(),
            shared["limits"].as_object().unwrap().len(),
            "every shared limit is checked"
        );
        for (name, value) in ours {
            assert_eq!(limit(name), Some(value), "{name}");
        }
        let names = |name: &str| -> Vec<String> {
            serde_json::from_value(shared["enums"][name].clone()).unwrap()
        };
        assert_eq!(names("nodeType"), NODE_TYPES);
        assert_eq!(names("tone"), NODE_TONES);
        assert_eq!(names("createdBy"), CREATED_BY_VALUES);
        assert_eq!(names("promptAction"), PROMPT_ACTIONS);
    }

    /// The cases every client shares (docs/specs/node_position_contract.md).
    #[test]
    fn coordinates_follow_the_shared_position_contract() {
        use super::*;
        let cases: Value =
            serde_json::from_str(include_str!("../../../docs/specs/node_position_cases.json"))
                .unwrap();
        assert_eq!(cases["maxPercent"].as_f64(), Some(MAX_COORDINATE_PERCENT));
        for case in cases["canonical"].as_array().unwrap() {
            let parsed: CanvasPercent = serde_json::from_value(case["input"].clone())
                .unwrap_or_else(|_| panic!("accepts {}", case["input"]));
            assert_eq!(
                serde_json::to_value(&parsed).unwrap(),
                case["output"],
                "{}",
                case["input"]
            );
            let again: CanvasPercent = serde_json::from_value(case["output"].clone()).unwrap();
            assert_eq!(
                again, parsed,
                "canonical text is stable: {}",
                case["output"]
            );
        }
        for input in cases["rejected"].as_array().unwrap() {
            assert!(
                serde_json::from_value::<CanvasPercent>(input.clone()).is_err(),
                "rejects {input}"
            );
        }
        for case in cases["positions"].as_array().unwrap() {
            let parsed: LocalNodePosition = serde_json::from_value(case["input"].clone()).unwrap();
            assert_eq!(serde_json::to_value(&parsed).unwrap(), case["output"]);
        }
        for input in cases["rejectedPositions"].as_array().unwrap() {
            assert!(
                serde_json::from_value::<LocalNodePosition>(input.clone()).is_err(),
                "rejects {input}"
            );
        }
    }

    #[test]
    fn parent_chain_errors_match_a_per_node_walk() {
        use super::*;
        // The unoptimised check: walk every node's full ancestor chain, finding parents by scan.
        fn reference(draft: &LocalIdeaMapDraft) -> Result<(), String> {
            let ids: std::collections::HashSet<_> =
                draft.nodes.iter().map(|node| node.id.as_str()).collect();
            for node in &draft.nodes {
                let mut visited = std::collections::HashSet::from([node.id.as_str()]);
                let mut parent = node.parent_id.as_deref();
                while let Some(parent_id) = parent {
                    if !ids.contains(parent_id) {
                        return Err(format!("Node parent does not exist: {parent_id}"));
                    }
                    if !visited.insert(parent_id) {
                        return Err("invalid parent cycle".to_string());
                    }
                    parent = draft
                        .nodes
                        .iter()
                        .find(|node| node.id == parent_id)
                        .and_then(|node| node.parent_id.as_deref());
                }
            }
            Ok(())
        }
        let mut seed: u64 = 0x5eed;
        let mut next = |bound: u64| {
            seed = seed
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            (seed >> 33) % bound
        };
        let mut outcomes = std::collections::HashSet::new();
        for case in 0..3000 {
            let count = 1 + next(12) as usize;
            let nodes: Vec<_> = (0..count)
                .map(|index| {
                    let roll = next(100);
                    let mut node = serde_json::json!({"id": format!("n{index}"), "label": "x", "createdBy": "user", "position": {}});
                    // Mostly earlier or later parents (forward references), some roots, some
                    // self/missing parents and, through later parents, cycles.
                    if roll >= 15 {
                        let parent = if roll < 20 {
                            format!("missing{}", next(3))
                        } else {
                            format!("n{}", next(count as u64))
                        };
                        node["parentId"] = serde_json::json!(parent);
                    }
                    node
                })
                .collect();
            let draft: LocalIdeaMapDraft = serde_json::from_value(serde_json::json!({
                "version": 1, "hasStarted": true, "theme": "t", "selectedNodeId": "n0",
                "selectedPromptActionId": "customer_profile", "nodes": nodes,
                "connections": [], "nodeComments": []
            }))
            .unwrap();
            let expected = reference(&draft);
            assert_eq!(validate_draft(&draft), expected, "case {case}");
            outcomes.insert(
                expected
                    .err()
                    .map(|error| error.split(':').next().unwrap().to_string()),
            );
        }
        // The generated drafts exercise valid trees, missing parents and cycles.
        assert_eq!(outcomes.len(), 3, "{outcomes:?}");
    }
}
