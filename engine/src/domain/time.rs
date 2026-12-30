use crate::domain::data_source::router::{classify_symbol, SymbolAssetClass};

pub const DAY_SECS: i64 = 86_400;

/// Howard Hinnant days-from-civil algorithm: returns days since 1970-01-01.
pub fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    let yr = y - i64::from(m <= 2);
    let era = yr.div_euclid(400);
    let yoe = yr.rem_euclid(400) as u64;
    let mp = if m > 2 { m - 3 } else { m + 9 } as u64;
    let doy = (153 * mp + 2) / 5 + d as u64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe as i64 - 719_468
}

/// Inverse Howard Hinnant civil-from-days algorithm: returns `(year, month, day)`.
pub fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32;
    let year = yoe as i64 + era * 400 + i64::from(m <= 2);
    (year, m, d)
}

/// Formats a UTC Unix timestamp as `YYYY-MM-DD HH:MM:SS`.
pub fn format_utc_datetime(epoch_secs: i64) -> String {
    let (year, m, d) = civil_from_days(epoch_secs.div_euclid(DAY_SECS));
    let rem = epoch_secs.rem_euclid(DAY_SECS);
    let (hh, mm, ss) = (rem / 3_600, (rem % 3_600) / 60, rem % 60);
    format!("{year:04}-{m:02}-{d:02} {hh:02}:{mm:02}:{ss:02}")
}

/// Formats a UTC Unix timestamp as RFC-3339 `YYYY-MM-DDTHH:MM:SSZ`.
pub fn unix_secs_to_iso_utc(secs: u64) -> String {
    let (year, m, d) = civil_from_days((secs / DAY_SECS as u64) as i64);
    let rem = secs % DAY_SECS as u64;
    let (hh, mm, ss) = (rem / 3_600, (rem % 3_600) / 60, rem % 60);
    format!("{year:04}-{m:02}-{d:02}T{hh:02}:{mm:02}:{ss:02}Z")
}

/// Parses UTC/offset ISO-8601 (`2026-12-04T08:30:00-05:00`, `...Z`), SQL (`YYYY-MM-DD HH:MM:SS`),
/// MT5 dot-dates (`2026.12.24 14:30:00`), or date-only (`YYYY-MM-DD`) into UTC Unix seconds.
pub fn parse_utc_datetime(raw: &str) -> Option<i64> {
    let s = raw.trim();
    if s.len() < 10 { return None; }
    let (date_sep, time_sep) = (s.as_bytes().get(4).copied()?, s.as_bytes().get(7).copied()?);
    if !matches!(date_sep, b'-' | b'.') || date_sep != time_sep { return None; }
    let year: i64 = s.get(0..4)?.parse().ok()?;
    let month: u32 = s.get(5..7)?.parse().ok()?;
    let day: u32 = s.get(8..10)?.parse().ok()?;
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) { return None; }

    let (mut hh, mut mm, mut ss, mut tz_offset) = (0_i64, 0_i64, 0_i64, 0_i64);
    let rest = s.get(10..).unwrap_or("");
    if let Some(time_str) = rest.strip_prefix('T').or_else(|| rest.strip_prefix('t')).or_else(|| rest.strip_prefix(' ')) {
        if time_str.len() < 5 { return None; }
        hh = time_str.get(0..2)?.parse().ok()?;
        mm = time_str.get(3..5)?.parse().ok()?;
        let mut after = time_str.get(5..).unwrap_or("");
        if let Some(sec_part) = after.strip_prefix(':') {
            ss = sec_part.get(0..2)?.parse().ok()?;
            after = sec_part.get(2..).unwrap_or("");
        }
        if hh > 23 || mm > 59 || ss > 59 { return None; }
        let tz = if let Some(frac) = after.strip_prefix('.') {
            frac.trim_start_matches(|c: char| c.is_ascii_digit())
        } else { after };
        if let Some(off) = tz.strip_prefix('+').or_else(|| tz.strip_prefix('-')) {
            let sign = if tz.starts_with('-') { -1 } else { 1 };
            let off_h: i64 = off.get(0..2)?.parse().ok()?;
            let off_m: i64 = off.get(3..5).or_else(|| off.get(2..4)).and_then(|v| v.parse().ok()).unwrap_or(0);
            tz_offset = sign * (off_h * 3_600 + off_m * 60);
        }
    }
    Some(days_from_civil(year, month, day) * DAY_SECS + hh * 3_600 + mm * 60 + ss - tz_offset)
}

/// Parses full ISO-8601 / RFC-3339 date-time strings (`>= 19` chars) into UTC Unix seconds.
pub fn parse_iso_to_unix_secs(iso: &str) -> Option<i64> {
    (iso.trim().len() >= 19).then(|| parse_utc_datetime(iso)).flatten()
}

pub fn normalize_timeframe(raw: &str) -> &'static str {
    let trimmed = raw.trim();
    if trimmed == "1M" { return "1M"; }
    match trimmed.to_ascii_uppercase().as_str() {
        "1M" | "M1" => "1m", "2M" | "M2" => "2m", "3M" | "M3" => "3m", "4M" | "M4" => "4m",
        "5M" | "M5" => "5m", "6M" | "M6" => "6m", "10M" | "M10" => "10m", "12M" | "M12" => "12m",
        "15M" | "M15" => "15m", "20M" | "M20" => "20m", "30M" | "M30" => "30m", "45M" | "M45" => "45m",
        "1H" | "H1" => "1H", "2H" | "H2" => "2H", "3H" | "H3" => "3H", "4H" | "H4" => "4H",
        "6H" | "H6" => "6H", "8H" | "H8" => "8H", "12H" | "H12" => "12H",
        "1D" | "D1" | "D" => "1D", "1W" | "W1" | "W" => "1W", "MN1" | "MN" | "1MO" => "1M",
        _ => "15m",
    }
}

/// Converts any canonical, MT5, or numeric timeframe label (`1m`, `2H`, `45m`, `MN1`, `1D`) to seconds.
pub fn timeframe_seconds(tf: &str) -> i64 {
    let s = tf.trim();
    if s == "1M" || s.eq_ignore_ascii_case("MN1") || s.eq_ignore_ascii_case("MN") {
        return 2_592_000;
    }
    if let Some(unit) = s.chars().last() {
        if let Ok(n) = s[..s.len() - unit.len_utf8()].parse::<i64>() {
            if n > 0 {
                return match unit {
                    'm' => n * 60, 'h' | 'H' => n * 3_600, 'd' | 'D' => n * DAY_SECS,
                    'w' | 'W' => n * 604_800, 'M' => n * 2_592_000, _ => 900,
                };
            }
        }
    }
    match normalize_timeframe(tf) {
        "1m" => 60, "2m" => 120, "3m" => 180, "4m" => 240, "5m" => 300, "6m" => 360,
        "10m" => 600, "12m" => 720, "15m" => 900, "20m" => 1_200, "30m" => 1_800, "45m" => 2_700,
        "1H" => 3_600, "2H" => 7_200, "3H" => 10_800, "4H" => 14_400, "6H" => 21_600,
        "8H" => 28_800, "12H" => 43_200, "1D" => DAY_SECS, "1W" => 604_800, "1M" => 2_592_000,
        _ => 900,
    }
}

/// True during the UTC FX/Metals/Equity weekend close window (Fri 22:00 UTC -> Sun 21:30 UTC).
pub fn is_weekend_closed_utc(raw_symbol: &str, now_unix: i64) -> bool {
    if now_unix <= 0 || classify_symbol(raw_symbol) == SymbolAssetClass::Crypto { return false; }
    let day = now_unix.div_euclid(DAY_SECS).rem_euclid(7); // 1970-01-01 was Thu => 0=Thu, 1=Fri, 2=Sat, 3=Sun
    let sec = now_unix.rem_euclid(DAY_SECS);
    (day == 1 && sec >= 22 * 3_600) || day == 2 || (day == 3 && sec < 21 * 3_600 + 1_800)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_utc_civil_timestamps_and_timeframes() {
        assert_eq!(unix_secs_to_iso_utc(1_764_806_400), "2025-12-04T00:00:00Z");
        assert_eq!(format_utc_datetime(1_764_806_400), "2025-12-04 00:00:00");
        assert_eq!(parse_utc_datetime("2025-12-04T00:00:00Z"), Some(1_764_806_400));
        assert_eq!(parse_utc_datetime("2025.12.04 00:00:00"), Some(1_764_806_400));
        assert_eq!(parse_iso_to_unix_secs("2025-12-04T02:00:00+02:00"), Some(1_764_806_400));
        assert_eq!(parse_utc_datetime("2025-12-04"), Some(1_764_806_400));
        assert_eq!(parse_iso_to_unix_secs("2025-12-04"), None);
        assert_eq!(timeframe_seconds("2H"), 7_200);
        assert_eq!(timeframe_seconds("45m"), 2_700);
        assert_eq!(timeframe_seconds("1M"), 2_592_000);
        assert_eq!(timeframe_seconds("1m"), 60);
    }
}
