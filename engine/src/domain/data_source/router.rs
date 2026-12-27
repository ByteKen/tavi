use crate::domain::data_source::{DataSourceConfig, DataSourceKind};
use crate::domain::data_source::symbols::clean_symbol_token;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SymbolAssetClass {
    Crypto,
    ForexOrMetal,
    IndexCfd,
    EquityOrEtf,
}

#[derive(Debug, Clone, Copy, Default)]
pub struct ProviderAvailability {
    pub oanda_configured: bool,
    pub alpaca_configured: bool,
    pub twelvedata_configured: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedRoute {
    pub provider: DataSourceKind,
    pub raw_symbol: String,
    pub explicit_prefix: bool,
}

/// Parses an explicit Market Data API venue prefix (`BINANCE:BTCUSDT`, `OANDA:XAU_USD`, etc.).
/// MT5 is kept strictly isolated as its own top-level mode to prevent broker/API price collisions.
pub fn parse_api_prefixed_symbol(symbol: &str) -> (Option<DataSourceKind>, String) {
    let trimmed = symbol.trim();
    if let Some((prefix, rest)) = trimmed.split_once(':') {
        let rest_clean = rest.trim();
        if !rest_clean.is_empty() {
            let kind = match prefix.trim().to_ascii_uppercase().as_str() {
                "BINANCE" => Some(DataSourceKind::Binance),
                "COINBASE" | "CB" => Some(DataSourceKind::Coinbase),
                "OKX" => Some(DataSourceKind::Okx),
                "OANDA" => Some(DataSourceKind::Oanda),
                "ALPACA" => Some(DataSourceKind::Alpaca),
                "TWELVEDATA" | "TD" => Some(DataSourceKind::TwelveData),
                _ => None,
            };
            if let Some(k) = kind {
                return (Some(k), rest_clean.to_string());
            }
        }
    }
    (None, trimmed.to_string())
}

pub fn classify_symbol(symbol: &str) -> SymbolAssetClass {
    let clean = clean_symbol_token(symbol);
    let flat = clean.replace(['/', '_', '-'], "");

    const INDICES: &[&str] = &[
        "US30", "US30CASH", "DJ30", "DJI", "NAS100", "US100", "USTEC", "NDX", "NDX100",
        "SPX", "SPX500", "US500", "UK100", "GER40", "DE40", "DE30", "JP225", "DXY",
    ];
    if INDICES.contains(&flat.as_str()) {
        return SymbolAssetClass::IndexCfd;
    }
    if matches!(flat.as_str(), "GOLD" | "SILVER" | "XAUUSD" | "XAGUSD" | "XPTUSD" | "XPDUSD") {
        return SymbolAssetClass::ForexOrMetal;
    }

    // Check ISO FX & precious-metal pairs first so EUR/USD, XAU/USD, USD/TRY never misclassify as crypto.
    const FX: &[&str] = &[
        "USD", "EUR", "GBP", "JPY", "AUD", "NZD", "CAD", "CHF", "XAU", "XAG", "XPT", "XPD",
        "SGD", "HKD", "CNH", "CNY", "MXN", "ZAR", "SEK", "NOK", "DKK", "PLN", "TRY", "INR", "BRL",
    ];
    if flat.len() == 6 && flat.chars().all(|c| c.is_ascii_alphabetic()) {
        let (b, q) = flat.split_at(3);
        if FX.contains(&b) && FX.contains(&q) {
            return SymbolAssetClass::ForexOrMetal;
        }
    }

    // Stablecoin quote pairs work across all crypto coins without hardcoding base tickers.
    if flat.len() > 4 && (flat.ends_with("USDT") || flat.ends_with("USDC") || flat.ends_with("FDUSD") || flat.ends_with("BUSD")) {
        return SymbolAssetClass::Crypto;
    }

    // Explicit separated pairs (RENDER/USD, WLD-USD, ARB/BTC, LINK/ETH) outside ISO FX/Metals are crypto.
    if let Some((base, quote)) = clean.split_once(['/', '-', '_']) {
        if !base.is_empty()
            && matches!(quote, "USDT" | "USDC" | "FDUSD" | "BTC" | "ETH" | "BNB" | "SOL" | "USD" | "EUR" | "GBP")
        {
            return SymbolAssetClass::Crypto;
        }
    }

    // Fallback for bare unseparated tickers (e.g. BTCUSD, SOLUSD, ETHBTC).
    const CRYPTO_BASES: &[&str] = &[
        "BTC", "ETH", "SOL", "XRP", "BNB", "ADA", "DOGE", "AVAX", "LINK", "DOT", "LTC",
        "SUI", "TON", "NEAR", "APT", "ARB", "OP", "UNI", "AAVE", "PAXG", "XAUT", "PEPE",
        "SHIB", "WIF", "BONK", "HYPE", "TRX", "BCH", "MATIC", "POL", "ATOM", "FIL", "INJ",
    ];
    if let Some(base) = flat
        .strip_suffix("USD")
        .or_else(|| flat.strip_suffix("EUR"))
        .or_else(|| flat.strip_suffix("BTC"))
        .or_else(|| flat.strip_suffix("ETH"))
    {
        if CRYPTO_BASES.contains(&base) {
            return SymbolAssetClass::Crypto;
        }
    }

    SymbolAssetClass::EquityOrEtf
}

/// Resolves which concrete provider should handle `symbol`.
/// Strictly isolates MT5 Broker mode from Market Data APIs so ticks and bars never collide.
pub fn resolve_provider_for_symbol(
    symbol: &str,
    cfg: &DataSourceConfig,
    avail: &ProviderAvailability,
) -> ResolvedRoute {
    let trimmed = symbol.trim().to_string();
    if cfg.active_source == DataSourceKind::Mt5 {
        return ResolvedRoute { provider: DataSourceKind::Mt5, raw_symbol: trimmed, explicit_prefix: false };
    }

    let (prefix, raw_symbol) = parse_api_prefixed_symbol(&trimmed);
    if let Some(explicit) = prefix {
        return ResolvedRoute { provider: explicit, raw_symbol, explicit_prefix: true };
    }
    if cfg.active_source != DataSourceKind::Auto {
        return ResolvedRoute { provider: cfg.active_source, raw_symbol, explicit_prefix: false };
    }

    let oanda_ok = avail.oanda_configured && cfg.is_keyed_provider_enabled(DataSourceKind::Oanda);
    let alpaca_ok = avail.alpaca_configured && cfg.is_keyed_provider_enabled(DataSourceKind::Alpaca);
    let td_ok = avail.twelvedata_configured && cfg.is_keyed_provider_enabled(DataSourceKind::TwelveData);

    let provider = match classify_symbol(&raw_symbol) {
        SymbolAssetClass::Crypto => {
            let up = raw_symbol.to_ascii_uppercase();
            if up.ends_with("-USD") && cfg.is_venue_enabled(DataSourceKind::Coinbase) {
                DataSourceKind::Coinbase
            } else if up.ends_with("-USDT") && cfg.is_venue_enabled(DataSourceKind::Okx) {
                DataSourceKind::Okx
            } else if cfg.is_venue_enabled(DataSourceKind::Binance) {
                DataSourceKind::Binance
            } else if cfg.is_venue_enabled(DataSourceKind::Coinbase) {
                DataSourceKind::Coinbase
            } else if cfg.is_venue_enabled(DataSourceKind::Okx) {
                DataSourceKind::Okx
            } else if td_ok {
                DataSourceKind::TwelveData
            } else {
                DataSourceKind::Binance
            }
        }
        SymbolAssetClass::ForexOrMetal | SymbolAssetClass::IndexCfd => {
            if oanda_ok {
                DataSourceKind::Oanda
            } else if td_ok {
                DataSourceKind::TwelveData
            } else if avail.twelvedata_configured {
                DataSourceKind::TwelveData
            } else {
                DataSourceKind::Oanda
            }
        }
        SymbolAssetClass::EquityOrEtf => {
            if alpaca_ok {
                DataSourceKind::Alpaca
            } else if td_ok {
                DataSourceKind::TwelveData
            } else if avail.twelvedata_configured {
                DataSourceKind::TwelveData
            } else {
                DataSourceKind::Alpaca
            }
        }
    };

    ResolvedRoute { provider, raw_symbol, explicit_prefix: false }
}

/// Returns the ordered crypto venues to try for a request.
/// In Combined Auto mode (without an explicit `VENUE:` prefix), fails over across enabled zero-key
/// crypto venues so ISP/regional blocks on one exchange transparently recover via another.
pub fn crypto_failover_chain(
    primary: DataSourceKind,
    cfg: &DataSourceConfig,
    explicit_prefix: bool,
) -> Vec<DataSourceKind> {
    if explicit_prefix || cfg.active_source != DataSourceKind::Auto {
        return vec![primary];
    }
    let mut chain = vec![primary];
    for candidate in [DataSourceKind::Binance, DataSourceKind::Coinbase, DataSourceKind::Okx] {
        if candidate != primary && cfg.is_venue_enabled(candidate) {
            chain.push(candidate);
        }
    }
    chain
}

/// Namespaces `bars_warehouse.db` series keys per provider so MT5 broker candles
/// and external Market Data API candles never overwrite or mix with each other.
pub fn warehouse_symbol_key(provider: DataSourceKind, symbol: &str) -> String {
    let clean = symbol.trim();
    if provider == DataSourceKind::Mt5 {
        clean.to_string()
    } else {
        format!("{}::{}", provider.as_str().to_uppercase(), clean.to_ascii_uppercase())
    }
}
