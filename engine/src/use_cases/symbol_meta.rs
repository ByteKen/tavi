/// Pure symbol specification utilities; timeframe/RFC-3339 helpers re-exported from `domain::time`.
pub use crate::domain::time::{normalize_timeframe, parse_iso_to_unix_secs, timeframe_seconds};

pub fn strip_broker_suffix(raw: &str) -> String {
    let mut s = raw.trim().to_ascii_uppercase();
    for suffix in [".RAW", ".PRO", ".CASH", ".ECN", ".R", "_I", "MICRO", "CASH", "#", "."] {
        if let Some(stripped) = s.strip_suffix(suffix) {
            if !stripped.is_empty() {
                s = stripped.to_string();
            }
        }
    }
    if s.len() == 7 && (s.ends_with('M') || s.ends_with('C')) && s[..6].chars().all(|c| c.is_ascii_alphabetic()) {
        s.truncate(6);
    }
    s
}

pub fn symbol_precision(symbol: &str) -> u32 {
    let base = strip_broker_suffix(symbol);
    if base.starts_with("XAU") || base.starts_with("GOLD") || base.starts_with("BTC") || base.starts_with("ETH")
        || base.contains("OIL") || base.starts_with("WTI") || base.starts_with("BRENT")
    {
        return 2;
    }
    if base.starts_with("XAG") || base.starts_with("SILVER") {
        return 3;
    }
    if base.starts_with("JP225") || base.starts_with("NK225") || base.starts_with("NIKKEI") {
        return 0;
    }
    if base.starts_with("NAS100") || base.starts_with("US100") || base.starts_with("USTEC") || base.starts_with("NDX")
        || base.starts_with("US30") || base.starts_with("DJ30") || base.starts_with("US500") || base.starts_with("SPX")
        || base.starts_with("GER40") || base.starts_with("DE40") || base.starts_with("DAX") || base.starts_with("UK100")
    {
        return 1;
    }
    if base.len() == 6 && base.chars().all(|c| c.is_ascii_alphabetic()) {
        return if base.ends_with("JPY") { 3 } else { 5 };
    }
    2
}

pub fn symbol_pip_size(symbol: &str) -> f64 {
    let base = strip_broker_suffix(symbol);
    if base.starts_with("XAU") || base.starts_with("GOLD") {
        return 0.1;
    }
    if base.starts_with("XAG") || base.starts_with("SILVER") || base.contains("OIL")
        || base.starts_with("WTI") || base.starts_with("BRENT")
    {
        return 0.01;
    }
    if base.starts_with("NAS100") || base.starts_with("US100") || base.starts_with("USTEC") || base.starts_with("US30")
        || base.starts_with("US500") || base.starts_with("SPX") || base.starts_with("GER40") || base.starts_with("UK100")
        || base.starts_with("JP225") || base.starts_with("BTC") || base.starts_with("ETH")
    {
        return 1.0;
    }
    if base.len() == 6 && base.chars().all(|c| c.is_ascii_alphabetic()) {
        return if base.ends_with("JPY") { 0.01 } else { 0.0001 };
    }
    0.1
}

/// Currencies whose high-impact macro releases directly move `symbol`.
pub fn symbol_currencies(symbol: &str) -> Vec<String> {
    let base = strip_broker_suffix(symbol);
    if base.is_empty() { return Vec::new(); }
    if base.starts_with("GER40") || base.starts_with("DE40") || base.starts_with("DAX") { return vec!["EUR".into()]; }
    if base.starts_with("UK100") || base.starts_with("FTSE") { return vec!["GBP".into()]; }
    if base.starts_with("JP225") || base.starts_with("NK225") || base.starts_with("NIKKEI") { return vec!["JPY".into()]; }
    const USD_ASSETS: [&str; 22] = [
        "XAU", "GOLD", "XAG", "SILVER", "WTI", "BRENT", "XTI", "XBR", "NAS100", "US100",
        "USTEC", "NDX", "US30", "DJ30", "WS30", "US500", "SPX", "SP500", "BTC", "BITCOIN", "ETH", "SOL",
    ];
    if base.contains("OIL") || USD_ASSETS.iter().any(|p| base.starts_with(p)) {
        return vec!["USD".into()];
    }
    if base.len() == 6 && base.chars().all(|c| c.is_ascii_alphabetic()) {
        let c1 = base[..3].to_string();
        let c2 = base[3..6].to_string();
        return if c1 == c2 { vec![c1] } else { vec![c1, c2] };
    }
    Vec::new()
}
