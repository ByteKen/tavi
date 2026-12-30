pub use crate::domain::time::{format_utc_datetime, parse_utc_datetime, timeframe_seconds};

pub fn clean_symbol_token(raw: &str) -> String {
    raw.trim()
        .to_ascii_uppercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '/' || *c == '_' || *c == '.' || *c == '-')
        .collect()
}

const KNOWN_CRYPTO_USD: &[&str] = &[
    "BTC", "ETH", "SOL", "XRP", "BNB", "ADA", "DOGE", "AVAX", "LINK", "DOT", "LTC",
    "SUI", "TON", "NEAR", "APT", "ARB", "OP", "UNI", "AAVE", "PAXG", "XAUT", "EUR", "GBP", "AUD",
];

pub fn to_binance_symbol(symbol: &str) -> String {
    let clean = clean_symbol_token(symbol).replace(['/', '_', '-'], "");
    if clean.ends_with("USDT") || clean.ends_with("USDC") || clean.ends_with("FDUSD") || clean.ends_with("BTC") {
        return clean;
    }
    if let Some(base) = clean.strip_suffix("USD") {
        if KNOWN_CRYPTO_USD.contains(&base) { return format!("{base}USDT"); }
    }
    clean
}

pub fn to_coinbase_product(symbol: &str) -> String {
    let clean = clean_symbol_token(symbol);
    if clean.contains('-') { return clean; }
    if let Some((a, b)) = clean.split_once('/') { return format!("{a}-{b}"); }
    let flat = clean.replace('_', "");
    if let Some(base) = flat.strip_suffix("USDT").or_else(|| flat.strip_suffix("USDC")).or_else(|| flat.strip_suffix("USD")) {
        if (2..=6).contains(&base.len()) { return format!("{base}-USD"); }
    }
    flat
}

pub fn to_okx_inst_id(symbol: &str) -> String {
    let clean = clean_symbol_token(symbol);
    if clean.contains('-') {
        let (a, b) = clean.split_once('-').unwrap();
        return if b == "USD" { format!("{a}-USDT") } else { clean };
    }
    if let Some((a, b)) = clean.split_once('/') {
        return if b == "USD" { format!("{a}-USDT") } else { format!("{a}-{b}") };
    }
    let flat = clean.replace('_', "");
    if let Some(base) = flat.strip_suffix("USDT") { return format!("{base}-USDT"); }
    if let Some(base) = flat.strip_suffix("USDC") { return format!("{base}-USDC"); }
    if let Some(base) = flat.strip_suffix("USD") {
        if (2..=6).contains(&base.len()) { return format!("{base}-USDT"); }
    }
    flat
}

pub fn to_alpaca_symbol(symbol: &str) -> String {
    clean_symbol_token(symbol).replace(['/', '_', '-'], "")
}

pub fn to_twelvedata_symbol(symbol: &str) -> String {
    let clean = clean_symbol_token(symbol);
    if clean.contains('/') { return clean; }
    let flat = clean.replace(['_', '-'], "");
    match flat.as_str() {
        "GOLD" | "XAUUSD" => return "XAU/USD".into(),
        "SILVER" | "XAGUSD" => return "XAG/USD".into(),
        "US30" | "US30CASH" | "DJ30" => return "DJI".into(),
        "NAS100" | "US100" | "USTEC" | "NDX100" => return "NDX".into(),
        "SPX500" | "US500" => return "SPX".into(),
        _ => {}
    }
    if let Some(base) = flat.strip_suffix("USDT") {
        if (2..=5).contains(&base.len()) { return format!("{base}/USD"); }
    }
    if flat.len() == 6 && flat.chars().all(|c| c.is_ascii_alphabetic()) {
        let (base, quote) = flat.split_at(3);
        const CCYS: &[&str] = &["USD", "EUR", "GBP", "JPY", "AUD", "NZD", "CAD", "CHF", "XAU", "XAG", "BTC", "ETH", "SOL", "XRP"];
        if CCYS.contains(&base) && CCYS.contains(&quote) { return format!("{base}/{quote}"); }
    }
    flat
}

pub fn to_oanda_instrument(symbol: &str) -> String {
    let clean = clean_symbol_token(symbol);
    if clean.contains('_') { return clean; }
    if let Some((a, b)) = clean.split_once('/') { return format!("{a}_{b}"); }
    let flat = clean.replace('-', "");
    match flat.as_str() {
        "GOLD" | "XAUUSD" => return "XAU_USD".into(),
        "SILVER" | "XAGUSD" => return "XAG_USD".into(),
        "US30" | "US30CASH" | "DJ30" => return "US30_USD".into(),
        "NAS100" | "US100" | "USTEC" | "NDX100" => return "NAS100_USD".into(),
        "SPX500" | "US500" => return "SPX500_USD".into(),
        "UK100" => return "UK100_GBP".into(),
        "GER40" | "DE40" => return "DE30_EUR".into(),
        "JP225" => return "JP225_USD".into(),
        _ => {}
    }
    if let Some(base) = flat.strip_suffix("USDT") {
        if (2..=5).contains(&base.len()) { return format!("{base}_USD"); }
    }
    if flat.len() == 6 && flat.chars().all(|c| c.is_ascii_alphabetic()) {
        let (base, quote) = flat.split_at(3);
        return format!("{base}_{quote}");
    }
    flat
}
