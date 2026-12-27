use std::collections::{HashMap, VecDeque};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use crate::domain::data_source::router::{classify_symbol, SymbolAssetClass};
use crate::domain::data_source::timeframe_seconds;
use crate::domain::market::{Bar, BrokerSymbolsCatalog};

/// Hard outbound budget strictly below Twelve Data Basic 8 (8 credits/min).
const MAX_INTERACTIVE_PER_MIN: usize = 5;
const MAX_BACKGROUND_PER_MIN: usize = 3;
const WINDOW_SECS: u64 = 60;
const HISTORY_PAGE_TTL_SECS: u64 = 600;
const SEARCH_TTL_SECS: u64 = 900;
const WS_UNSUPPORTED_TTL_SECS: u64 = 1_800;
const MAX_SERIES_ENTRIES: usize = 32;
const MAX_SEARCH_ENTRIES: usize = 64;

#[derive(Clone)]
struct CachedSeries {
    fetched_at: Instant, bars: Vec<Bar>, credits_left: Option<u32>,
    requested_count: u32, closed_market: bool, tf_raw: String,
}

#[derive(Clone)]
struct CachedSearch { fetched_at: Instant, catalog: BrokerSymbolsCatalog }

#[derive(Default)]
struct TdGuardState {
    call_times: VecDeque<Instant>,
    series: HashMap<(String, String, Option<i64>), CachedSeries>,
    searches: HashMap<String, CachedSearch>,
    last_head_poll: HashMap<(String, String), (Instant, bool, Option<u32>)>,
    ws_unsupported: HashMap<String, Instant>,
    rate_limited_until: Option<Instant>,
}

static TD_GUARD: OnceLock<Mutex<TdGuardState>> = OnceLock::new();
fn guard() -> &'static Mutex<TdGuardState> { TD_GUARD.get_or_init(|| Mutex::new(TdGuardState::default())) }
fn now_unix_secs() -> i64 { SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0) }

/// Detects closed markets (FX/Gold/Equity UTC weekend window or stale last bar) to avoid idle credit burn.
pub fn is_market_closed_for_bar(td_sym: &str, last_bar_time: i64, tf_raw: &str, now_unix: i64) -> bool {
    if classify_symbol(td_sym) != SymbolAssetClass::Crypto && now_unix > 0 {
        // 1970-01-01 was Thursday => 0=Thu, 1=Fri, 2=Sat, 3=Sun
        let day = now_unix.div_euclid(86_400).rem_euclid(7);
        let sec = now_unix.rem_euclid(86_400);
        if (day == 1 && sec >= 22 * 3_600) || day == 2 || (day == 3 && sec < 21 * 3_600 + 1_800) {
            return true;
        }
    }
    if last_bar_time <= 0 || now_unix <= last_bar_time {
        return false;
    }
    let tf_secs = timeframe_seconds(tf_raw).max(60);
    let stale_cutoff = (tf_secs * 3).max(2_700);
    (now_unix - last_bar_time) > stale_cutoff
}

pub fn recommended_poll_secs(tf_raw: &str, closed_market: bool, credits_left: Option<u32>) -> u64 {
    if closed_market { return 300; }
    let tf_secs = timeframe_seconds(tf_raw).max(60);
    let base: u64 = if tf_secs <= 300 { 30 } else if tf_secs <= 2_700 { 45 } else { 60 };
    if credits_left.is_some_and(|c| c <= 2) { return base.max(75); }
    if credits_left.is_some_and(|c| c <= 4) { return base.max(60); }
    base
}

fn prune_calls(st: &mut TdGuardState, now: Instant) {
    let cutoff = Duration::from_secs(WINDOW_SECS);
    while st.call_times.front().is_some_and(|t| now.saturating_duration_since(*t) >= cutoff) {
        st.call_times.pop_front();
    }
}

pub fn try_acquire_credit(is_background: bool) -> Result<(), Duration> {
    let Ok(mut st) = guard().lock() else { return Ok(()) };
    let now = Instant::now();
    if let Some(until) = st.rate_limited_until {
        if until > now { return Err(until.saturating_duration_since(now)); }
        st.rate_limited_until = None;
    }
    prune_calls(&mut st, now);
    let cap = if is_background { MAX_BACKGROUND_PER_MIN } else { MAX_INTERACTIVE_PER_MIN };
    if st.call_times.len() >= cap {
        let wait = st.call_times.front()
            .map(|oldest| Duration::from_secs(WINDOW_SECS).saturating_sub(now.saturating_duration_since(*oldest)))
            .unwrap_or(Duration::from_secs(15))
            .max(Duration::from_secs(2));
        return Err(wait);
    }
    st.call_times.push_back(now);
    Ok(())
}

pub fn record_rate_limited(backoff_secs: u64) {
    if let Ok(mut st) = guard().lock() {
        st.rate_limited_until = Some(Instant::now() + Duration::from_secs(backoff_secs.max(15)));
    }
}

pub fn lookup_series(
    td_sym: &str, interval: &str, before_time: Option<i64>, count: u32, allow_stale: bool,
) -> Option<(Vec<Bar>, Option<u32>)> {
    let st = guard().lock().ok()?;
    let entry = st.series.get(&(td_sym.to_string(), interval.to_string(), before_time))?;
    let covers_count = count <= entry.requested_count || entry.bars.len() >= count as usize;
    if !covers_count { return None; }
    let ttl = if before_time.is_some() {
        Duration::from_secs(HISTORY_PAGE_TTL_SECS)
    } else {
        Duration::from_secs(recommended_poll_secs(&entry.tf_raw, entry.closed_market, entry.credits_left))
    };
    if !allow_stale && entry.fetched_at.elapsed() >= ttl {
        return None;
    }
    let slice = if entry.bars.len() > count as usize {
        entry.bars[entry.bars.len() - count as usize..].to_vec()
    } else {
        entry.bars.clone()
    };
    Some((slice, entry.credits_left))
}

pub fn store_series(
    td_sym: &str, interval: &str, tf_raw: &str, before_time: Option<i64>,
    requested_count: u32, bars: &[Bar], credits_left: Option<u32>,
) {
    let Ok(mut st) = guard().lock() else { return };
    let now = Instant::now();
    let last_time = bars.last().map(|b| b.time).unwrap_or(0);
    let closed = is_market_closed_for_bar(td_sym, last_time, tf_raw, now_unix_secs());
    let key = (td_sym.to_string(), interval.to_string(), before_time);

    if before_time.is_none() {
        st.last_head_poll.insert((td_sym.to_string(), interval.to_string()), (now, closed, credits_left));
    }

    // Preserve deep cached history when a 1-bar live quote arrives by merging the tail bar.
    if before_time.is_none() && requested_count <= 2 && !bars.is_empty() {
        if let Some(existing) = st.series.get_mut(&key) {
            if existing.bars.len() > bars.len() {
                for b in bars {
                    if let Some(last) = existing.bars.last_mut() {
                        if last.time == b.time { *last = b.clone(); }
                        else if b.time > last.time { existing.bars.push(b.clone()); }
                    }
                }
                existing.fetched_at = now;
                existing.credits_left = credits_left.or(existing.credits_left);
                existing.closed_market = closed;
                return;
            }
        }
    }

    if st.series.len() >= MAX_SERIES_ENTRIES && !st.series.contains_key(&key) {
        if let Some(oldest_k) = st.series.iter().min_by_key(|(_, v)| v.fetched_at).map(|(k, _)| k.clone()) {
            st.series.remove(&oldest_k);
        }
    }
    st.series.insert(key, CachedSeries {
        fetched_at: now, bars: bars.to_vec(), credits_left,
        requested_count, closed_market: closed, tf_raw: tf_raw.to_string(),
    });
}

/// Returns how long the background poller must sleep before its next Twelve Data quote call.
pub fn remaining_poll_wait(td_sym: &str, interval: &str, tf_raw: &str) -> Duration {
    let Ok(mut st) = guard().lock() else { return Duration::from_secs(45) };
    let now = Instant::now();
    let mut wait = Duration::ZERO;
    if let Some(until) = st.rate_limited_until {
        if until > now { wait = wait.max(until.saturating_duration_since(now)); }
    }
    if let Some((last_at, closed, credits)) = st.last_head_poll.get(&(td_sym.to_string(), interval.to_string())) {
        let cadence = Duration::from_secs(recommended_poll_secs(tf_raw, *closed, *credits));
        let elapsed = now.saturating_duration_since(*last_at);
        if elapsed < cadence { wait = wait.max(cadence - elapsed); }
    }
    prune_calls(&mut st, now);
    if st.call_times.len() >= MAX_BACKGROUND_PER_MIN {
        if let Some(oldest) = st.call_times.front() {
            let slot_wait = Duration::from_secs(WINDOW_SECS).saturating_sub(now.saturating_duration_since(*oldest));
            wait = wait.max(slot_wait + Duration::from_secs(1));
        }
    }
    wait
}

pub fn lookup_search(query_norm: &str) -> Option<BrokerSymbolsCatalog> {
    let st = guard().lock().ok()?;
    let entry = st.searches.get(query_norm)?;
    (entry.fetched_at.elapsed() < Duration::from_secs(SEARCH_TTL_SECS)).then(|| entry.catalog.clone())
}

pub fn store_search(query_norm: &str, catalog: &BrokerSymbolsCatalog) {
    let Ok(mut st) = guard().lock() else { return };
    if st.searches.len() >= MAX_SEARCH_ENTRIES && !st.searches.contains_key(query_norm) {
        if let Some(oldest) = st.searches.iter().min_by_key(|(_, v)| v.fetched_at).map(|(k, _)| k.clone()) { st.searches.remove(&oldest); }
    }
    st.searches.insert(query_norm.to_string(), CachedSearch { fetched_at: Instant::now(), catalog: catalog.clone() });
}

pub fn is_ws_unsupported(td_sym: &str) -> bool {
    guard().lock().ok().and_then(|st| st.ws_unsupported.get(td_sym).map(|t| t.elapsed() < Duration::from_secs(WS_UNSUPPORTED_TTL_SECS))).unwrap_or(false)
}
pub fn mark_ws_unsupported(td_sym: &str) { if let Ok(mut st) = guard().lock() { st.ws_unsupported.insert(td_sym.to_string(), Instant::now()); } }
pub fn invalidate_on_key_change() {
    if let Ok(mut st) = guard().lock() { st.series.clear(); st.searches.clear(); st.last_head_poll.clear(); st.ws_unsupported.clear(); st.rate_limited_until = None; }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn closed_market_detects_weekend_and_stale_bars() {
        // 2026-12-27 12:00:00 UTC is Sunday => FX/Gold closed, Crypto (including unhardcoded altcoins) open
        let sun_utc = 1_798_372_800i64;
        assert!(is_market_closed_for_bar("XAU/USD", sun_utc - 600, "15m", sun_utc));
        assert!(!is_market_closed_for_bar("BTC/USD", sun_utc - 600, "15m", sun_utc));
        assert!(!is_market_closed_for_bar("RENDER/USD", sun_utc - 600, "15m", sun_utc));
        assert!(!is_market_closed_for_bar("WLD/USDT", sun_utc - 600, "15m", sun_utc));
        // Tuesday open market with fresh 15m bar vs stale holiday bar
        let tue_utc = sun_utc + 2 * 86_400;
        assert!(!is_market_closed_for_bar("XAU/USD", tue_utc - 600, "15m", tue_utc));
        assert!(is_market_closed_for_bar("XAU/USD", tue_utc - 4_000, "15m", tue_utc));
    }

    #[test]
    fn poll_cadence_scales_safely_for_basic_plan() {
        assert_eq!(recommended_poll_secs("15m", true, Some(8)), 300);
        assert_eq!(recommended_poll_secs("5m", false, Some(8)), 30);
        assert_eq!(recommended_poll_secs("15m", false, Some(8)), 45);
        assert_eq!(recommended_poll_secs("1H", false, Some(8)), 60);
        assert_eq!(recommended_poll_secs("15m", false, Some(2)), 75);
    }
}
