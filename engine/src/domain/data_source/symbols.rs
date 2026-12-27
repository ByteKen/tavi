pub fn timeframe_seconds(tf: &str) -> i64 {
    match tf.trim() {
        "1m" | "M1" => 60, "2m" | "M2" => 120, "3m" | "M3" => 180, "5m" | "M5" => 300,
        "15m" | "M15" => 900, "30m" | "M30" => 1_800, "1H" | "1h" | "H1" => 3_600,
        "2H" | "2h" | "H2" => 7_200, "4H" | "4h" | "H4" => 14_400, "6H" | "6h" | "H6" => 21_600,
        "8H" | "8h" | "H8" => 28_800, "12H" | "12h" | "H12" => 43_200,
        "1D" | "1d" | "D" | "D1" => 86_400, "1W" | "1w" | "W" | "W1" => 604_800,
        "1M" | "MN1" => 2_592_000,
        _ => 900,
    }
}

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

/// Howard Hinnant days-from-civil algorithm: parses UTC `YYYY-MM-DD[ HH:MM:SS]` or RFC3339 `YYYY-MM-DDTHH:MM:SSZ` to Unix seconds.
pub fn parse_utc_datetime(raw: &str) -> Option<i64> {
    let trimmed = raw.trim().trim_end_matches('Z');
    let sep = if trimmed.contains('T') { 'T' } else { ' ' };
    let (date_part, time_part) = match trimmed.split_once(sep) {
        Some((d, t)) => (d, Some(t.split('.').next().unwrap_or(t))),
        None => (trimmed, None),
    };
    let mut d_it = date_part.split('-');
    let (y, m, d): (i64, u32, u32) = (d_it.next()?.parse().ok()?, d_it.next()?.parse().ok()?, d_it.next()?.parse().ok()?);
    let (hh, mm, ss) = if let Some(tp) = time_part {
        let mut t_it = tp.split(':');
        (t_it.next()?.parse::<i64>().ok()?, t_it.next()?.parse::<i64>().ok()?, t_it.next().unwrap_or("0").parse::<i64>().ok()?)
    } else { (0, 0, 0) };
    let y_adj = if m <= 2 { y - 1 } else { y };
    let era = if y_adj >= 0 { y_adj } else { y_adj - 399 } / 400;
    let yoe = (y_adj - era * 400) as u64;
    let m_adj = if m > 2 { m - 3 } else { m + 9 } as u64;
    let doy = (153 * m_adj + 2) / 5 + (d as u64) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + (doe as i64) - 719_468;
    Some(days * 86_400 + hh * 3_600 + mm * 60 + ss)
}

pub fn format_utc_datetime(epoch_secs: i64) -> String {
    let days = epoch_secs.div_euclid(86_400);
    let rem = epoch_secs.rem_euclid(86_400);
    let (hh, mm, ss) = (rem / 3_600, (rem % 3_600) / 60, rem % 60);
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    format!("{year:04}-{m:02}-{d:02} {hh:02}:{mm:02}:{ss:02}")
}
