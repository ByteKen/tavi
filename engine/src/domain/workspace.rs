use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DrawingRecord {
    pub id: String,
    pub symbol: String,
    pub timeframe: String,
    pub kind: String,
    pub pinned: bool,
    pub payload_json: String,
    pub updated_at_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TradeHistoryRecord {
    pub id: String,
    pub symbol: String,
    pub side: String,
    pub lots: f64,
    pub entry: f64,
    pub exit: f64,
    pub realized_pnl: f64,
    pub r_multiple: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opened_at_utc: Option<String>,
    pub closed_at_utc: String,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalEntryRecord {
    pub id: String,
    pub symbol: String,
    pub timeframe: String,
    pub tag: String,
    pub grade: String,
    pub bias: String,
    pub note: String,
    pub pinned_drawings: i64,
    pub created_at_utc: String,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub outcome: Option<String>,
    #[serde(default)]
    pub screenshot_data_url: Option<String>,
    #[serde(default)]
    pub updated_at_utc: Option<String>,
    #[serde(default)]
    pub trade_id: Option<String>,
    #[serde(default)]
    pub setup_tag: Option<String>,
    #[serde(default)]
    pub mistake_tags: Option<Vec<String>>,
    #[serde(default)]
    pub realized_pnl: Option<f64>,
    #[serde(default)]
    pub r_multiple: Option<f64>,
    #[serde(default)]
    pub auto_captured: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkspaceSnapshot {
    pub drawings: Vec<Value>,
    pub history: Vec<TradeHistoryRecord>,
    pub journal: Vec<JournalEntryRecord>,
}
