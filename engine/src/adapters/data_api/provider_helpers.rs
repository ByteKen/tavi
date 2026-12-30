use std::time::{SystemTime, UNIX_EPOCH};
use reqwest::Response;
use serde_json::Value;
use crate::domain::market::ApiError;
use crate::domain::time::unix_secs_to_iso_utc;

/// Upper bound on REST market-data payloads (10 MiB accommodates Binance Spot `/exchangeInfo`).
pub const MAX_API_BODY_BYTES: usize = 10 * 1024 * 1024;

/// Reads a UTF-8 response body up to `max_bytes`, preventing unbounded allocations from upstream errors.
pub async fn read_capped_body(mut resp: Response, max_bytes: usize) -> String {
    let mut buf = Vec::with_capacity(max_bytes.min(65_536));
    while let Ok(Some(chunk)) = resp.chunk().await {
        let remain = max_bytes.saturating_sub(buf.len());
        if remain == 0 { break; }
        buf.extend_from_slice(&chunk[..chunk.len().min(remain)]);
    }
    String::from_utf8_lossy(&buf).into_owned()
}

/// Validates a broker/exchange path segment (`instruments/{inst}`, `products/{prod}`, `stocks/{sym}`)
/// against path traversal, query smuggling, or control characters before URL interpolation.
pub fn validate_path_segment<'a>(raw: &'a str, provider: &str) -> Result<&'a str, ApiError> {
    let s = raw.trim();
    let ok = !s.is_empty()
        && s.len() <= 64
        && !s.contains("..")
        && s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'));
    if !ok {
        return Err(ApiError::new("INVALID_SYMBOL_PATH", format!("Invalid {provider} instrument symbol: '{s}'.")));
    }
    Ok(s)
}

pub fn parse_json_f64(v: &Value) -> f64 {
    v.as_f64().or_else(|| v.as_str().and_then(|s| s.parse::<f64>().ok())).unwrap_or(0.0)
}

pub fn now_epoch_secs() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

pub fn now_epoch_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

pub fn to_rfc3339_utc(ts: i64) -> String {
    unix_secs_to_iso_utc(ts.max(0) as u64)
}

pub fn is_tls_block_error(err: &reqwest::Error) -> bool {
    let dbg = format!("{err:?}").to_ascii_lowercase();
    dbg.contains("cert") || dbg.contains("tls") || dbg.contains("issuer") || dbg.contains("handshake")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_provider_path_segments_against_traversal() {
        assert_eq!(validate_path_segment("XAU_USD", "OANDA").unwrap(), "XAU_USD");
        assert_eq!(validate_path_segment("BTC-USD", "Coinbase").unwrap(), "BTC-USD");
        assert_eq!(validate_path_segment("BRK.B", "Alpaca").unwrap(), "BRK.B");
        assert!(validate_path_segment("../accounts", "OANDA").is_err());
        assert!(validate_path_segment("BTC/USD", "Coinbase").is_err());
        assert!(validate_path_segment("AAPL?feed=sip", "Alpaca").is_err());
        assert!(validate_path_segment("", "OANDA").is_err());
    }
}
