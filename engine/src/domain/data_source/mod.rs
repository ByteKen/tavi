pub mod presets;
pub mod router;
pub mod symbols;

use crate::domain::market::Bar;
use serde::{Deserialize, Serialize};
pub use self::symbols::{
    clean_symbol_token, format_utc_datetime, parse_utc_datetime, timeframe_seconds,
    to_alpaca_symbol, to_binance_symbol, to_coinbase_product, to_oanda_instrument,
    to_okx_inst_id, to_twelvedata_symbol,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum DataSourceKind {
    #[default]
    Auto,
    Mt5,
    Binance,
    Coinbase,
    Okx,
    Oanda,
    Alpaca,
    TwelveData,
}

impl DataSourceKind {
    pub const ALL: [Self; 8] = [
        Self::Auto, Self::Mt5, Self::Binance, Self::Coinbase,
        Self::Okx, Self::Oanda, Self::Alpaca, Self::TwelveData,
    ];
    pub const CONCRETE_PROVIDERS: [Self; 7] = [
        Self::Mt5, Self::Binance, Self::Coinbase, Self::Okx,
        Self::Oanda, Self::Alpaca, Self::TwelveData,
    ];
    pub const DEFAULT_ENABLED: [Self; 3] = [Self::Binance, Self::Coinbase, Self::Okx];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::Mt5 => "mt5",
            Self::Binance => "binance",
            Self::Coinbase => "coinbase",
            Self::Okx => "okx",
            Self::Oanda => "oanda",
            Self::Alpaca => "alpaca",
            Self::TwelveData => "twelvedata",
        }
    }

    pub fn display_name(self) -> &'static str {
        match self {
            Self::Auto => "Combined (Auto)",
            Self::Mt5 => "MetaTrader 5",
            Self::Binance => "Binance Public",
            Self::Coinbase => "Coinbase Public",
            Self::Okx => "OKX Public",
            Self::Oanda => "OANDA v20",
            Self::Alpaca => "Alpaca Markets",
            Self::TwelveData => "Twelve Data",
        }
    }

    pub fn short_label(self) -> &'static str {
        match self {
            Self::Auto => "AUTO",
            Self::Mt5 => "MT5",
            Self::Binance => "BINANCE",
            Self::Coinbase => "COINBASE",
            Self::Okx => "OKX",
            Self::Oanda => "OANDA",
            Self::Alpaca => "ALPACA",
            Self::TwelveData => "TWELVE DATA",
        }
    }

    pub fn requires_api_key(self) -> bool {
        matches!(self, Self::Oanda | Self::Alpaca | Self::TwelveData)
    }

    pub fn is_api_source(self) -> bool {
        !matches!(self, Self::Mt5)
    }

    pub fn is_zero_key_crypto(self) -> bool {
        matches!(self, Self::Binance | Self::Coinbase | Self::Okx)
    }

    pub fn default_poll_ms(self) -> u64 {
        match self {
            Self::Auto | Self::Mt5 => 1_000,
            Self::Binance | Self::Coinbase | Self::Okx | Self::Oanda | Self::Alpaca => 2_000,
            Self::TwelveData => 45_000,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum OandaEnvironment {
    #[default]
    Practice,
    Live,
}

impl OandaEnvironment {
    pub fn rest_base_url(self) -> &'static str {
        match self {
            Self::Practice => "https://api-fxpractice.oanda.com",
            Self::Live => "https://api-fxtrade.oanda.com",
        }
    }
    pub fn stream_base_url(self) -> &'static str {
        match self {
            Self::Practice => "https://stream-fxpractice.oanda.com",
            Self::Live => "https://stream-fxtrade.oanda.com",
        }
    }
}

fn default_enabled_sources() -> Vec<DataSourceKind> {
    DataSourceKind::DEFAULT_ENABLED.to_vec()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DataSourceConfig {
    #[serde(default)]
    pub active_source: DataSourceKind,
    #[serde(default)]
    pub oanda_env: OandaEnvironment,
    #[serde(default = "default_enabled_sources")]
    pub enabled_sources: Vec<DataSourceKind>,
    #[serde(default)]
    pub disabled_sources: Vec<DataSourceKind>,
}

impl Default for DataSourceConfig {
    fn default() -> Self {
        Self {
            active_source: DataSourceKind::Mt5,
            oanda_env: OandaEnvironment::Practice,
            enabled_sources: default_enabled_sources(),
            disabled_sources: Vec::new(),
        }
    }
}

impl DataSourceConfig {
    pub fn is_venue_enabled(&self, kind: DataSourceKind) -> bool {
        if self.enabled_sources.is_empty() {
            return kind.is_zero_key_crypto();
        }
        self.enabled_sources.contains(&kind)
    }

    pub fn is_keyed_provider_enabled(&self, kind: DataSourceKind) -> bool {
        !self.disabled_sources.contains(&kind)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DataSourceKeyStatus {
    pub provider: DataSourceKind,
    pub configured: bool,
    pub key_hint: Option<String>,
    pub requires_key: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DataProviderPreset {
    pub id: DataSourceKind,
    pub name: String,
    pub short_label: String,
    pub tagline: String,
    pub markets: String,
    pub requires_key: bool,
    pub rate_limit_note: String,
    pub signup_url: Option<String>,
    pub key_placeholder: Option<String>,
    pub default_symbols: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DataSourceStatus {
    pub active_source: DataSourceKind,
    pub resolved_source: Option<DataSourceKind>,
    pub connected: bool,
    pub streaming: bool,
    pub label: String,
    pub detail: String,
    pub read_only_execution: bool,
    pub rate_limit_remaining: Option<u32>,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DataSourceSettingsResponse {
    pub config: DataSourceConfig,
    pub key_statuses: Vec<DataSourceKeyStatus>,
    pub presets: Vec<DataProviderPreset>,
    pub status: DataSourceStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DataSourceTestResult {
    pub provider: DataSourceKind,
    pub ok: bool,
    pub latency_ms: u64,
    pub detail: String,
    pub sample_price: Option<f64>,
    pub rate_limit_remaining: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DataTickPayload {
    pub symbol: String,
    pub bid: f64,
    pub ask: f64,
    pub spread_pips: f64,
    pub timestamp_ms: u64,
    pub bar: Bar,
}
