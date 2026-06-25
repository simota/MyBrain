use serde::Serialize;
use tokio::sync::broadcast;

#[derive(Debug, Clone, Serialize)]
pub struct MapChangeEvent {
    pub r#type: &'static str,
    pub id: u64,
    pub reason: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub map_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub revision: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct EventBus {
    sender: broadcast::Sender<MapChangeEvent>,
    next_id: std::sync::Arc<std::sync::atomic::AtomicU64>,
}

impl EventBus {
    pub fn new() -> Self {
        let (sender, _) = broadcast::channel(128);
        Self {
            sender,
            next_id: std::sync::Arc::new(std::sync::atomic::AtomicU64::new(1)),
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<MapChangeEvent> {
        self.sender.subscribe()
    }

    pub fn publish(&self, reason: &str, map_id: Option<String>, revision: Option<i64>) {
        let id = self
            .next_id
            .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let _ = self.sender.send(MapChangeEvent {
            r#type: "maps_changed",
            id,
            reason: reason.to_string(),
            map_id,
            revision,
        });
    }
}
