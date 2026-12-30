use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use crate::domain::chat::{AiChatConfig, AiProviderId};
use crate::domain::market::ApiError;

fn split_authority_host_port(authority: &str) -> Result<(String, Option<u16>), ApiError> {
    if authority.is_empty() || authority.contains('@') {
        return Err(ApiError::new("AI_INVALID_URL", "Base URL authority is invalid or contains credentials."));
    }
    if let Some(after_open) = authority.strip_prefix('[') {
        let Some(end) = after_open.find(']') else {
            return Err(ApiError::new("AI_INVALID_URL", "Malformed IPv6 host in Base URL."));
        };
        let host = &after_open[..end];
        let tail = &after_open[end + 1..];
        let port = if tail.is_empty() {
            None
        } else if let Some(p) = tail.strip_prefix(':') {
            Some(p.parse::<u16>().map_err(|_| ApiError::new("AI_INVALID_URL", "Invalid Base URL port."))?)
        } else {
            return Err(ApiError::new("AI_INVALID_URL", "Malformed IPv6 authority in Base URL."));
        };
        return Ok((host.to_ascii_lowercase(), port));
    }
    if let Some((h, p)) = authority.rsplit_once(':') {
        let port = p.parse::<u16>().map_err(|_| ApiError::new("AI_INVALID_URL", "Invalid Base URL port."))?;
        if h.is_empty() {
            return Err(ApiError::new("AI_INVALID_URL", "Base URL host cannot be empty."));
        }
        return Ok((h.to_ascii_lowercase(), Some(port)));
    }
    Ok((authority.to_ascii_lowercase(), None))
}

fn is_loopback_host(host: &str) -> bool {
    host == "localhost" || host == "127.0.0.1" || host == "::1"
}

fn is_public_v4(v4: Ipv4Addr) -> bool {
    let [a, b, _, _] = v4.octets();
    let cgnat = a == 100 && (64..=127).contains(&b);
    let benchmark = a == 198 && (b == 18 || b == 19);
    !(v4.is_private()
        || v4.is_loopback()
        || v4.is_link_local()
        || v4.is_broadcast()
        || v4.is_multicast()
        || v4.is_unspecified()
        || v4.is_documentation()
        || cgnat
        || benchmark
        || a == 0)
}

fn is_public_v6(v6: Ipv6Addr) -> bool {
    if let Some(v4) = v6.to_ipv4_mapped() {
        return is_public_v4(v4);
    }
    let seg0 = v6.segments()[0];
    let ula = (seg0 & 0xfe00) == 0xfc00;
    let link_local = (seg0 & 0xffc0) == 0xfe80;
    !(v6.is_loopback() || v6.is_unspecified() || v6.is_multicast() || ula || link_local)
}

fn is_allowed_https_host(host: &str) -> bool {
    if is_loopback_host(host) {
        return true; // Local TLS endpoints (e.g. local Ollama/vLLM proxy)
    }
    if host.ends_with(".localhost")
        || host.ends_with(".local")
        || host.ends_with(".internal")
        || host.ends_with(".lan")
        || host.ends_with(".home")
    {
        return false;
    }
    if let Ok(ip) = host.parse::<IpAddr>() {
        return match ip {
            IpAddr::V4(v4) => is_public_v4(v4),
            IpAddr::V6(v6) => is_public_v6(v6),
        };
    }
    host.contains('.') && !host.starts_with('.') && !host.ends_with('.')
}

/// Enforces public `https://` for remote providers (blocking SSRF to private/metadata/internal hosts
/// and `@` userinfo bypasses) and allows `http://` strictly for local loopback hosts.
pub fn validate_base_url(raw: &str) -> Result<String, ApiError> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err(ApiError::new("AI_INVALID_URL", "Provider Base URL cannot be empty."));
    }
    if trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(ApiError::new("AI_INVALID_URL", "Base URL contains invalid characters."));
    }
    if let Some(rest) = trimmed.strip_prefix("https://") {
        let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
        let (host, _) = split_authority_host_port(authority)?;
        if !is_allowed_https_host(&host) {
            return Err(ApiError::new(
                "AI_BLOCKED_HOST",
                "Private, link-local, metadata, and internal hosts are not allowed in Base URL.",
            ));
        }
        return Ok(trimmed.to_string());
    }
    if let Some(rest) = trimmed.strip_prefix("http://") {
        let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
        let (host, _) = split_authority_host_port(authority)?;
        if is_loopback_host(&host) {
            return Ok(trimmed.to_string());
        }
        return Err(ApiError::new(
            "AI_INSECURE_URL",
            "Remote AI endpoints must use https:// (http:// is allowed only for localhost / 127.0.0.1 / [::1]).",
        ));
    }
    Err(ApiError::new(
        "AI_INVALID_URL",
        "Base URL must start with https:// (or http://localhost for local models).",
    ))
}

pub fn resolve_effective_base_url(cfg: &AiChatConfig) -> Result<String, ApiError> {
    let custom = cfg.custom_base_url.trim();
    let chosen = if !custom.is_empty() && matches!(cfg.provider, AiProviderId::Ollama | AiProviderId::Custom) {
        custom
    } else {
        cfg.provider.default_base_url()
    };
    validate_base_url(chosen)
}

/// Validates a Gemini model path segment (`models/{model}:streamGenerateContent`) against
/// path traversal, query injection, or control characters.
pub fn validate_gemini_model_id(raw: &str) -> Result<&str, ApiError> {
    let model = raw.trim().trim_start_matches("models/");
    if model.is_empty()
        || model.contains("..")
        || !model.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
    {
        return Err(ApiError::new("AI_INVALID_MODEL", "Invalid Gemini model ID format."));
    }
    Ok(model)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_userinfo_bypass_and_private_ssrf_in_base_urls() {
        assert!(validate_base_url("https://api.openai.com/v1").is_ok());
        assert!(validate_base_url("http://127.0.0.1:11434/v1").is_ok());
        assert!(validate_base_url("http://localhost:1234/v1").is_ok());
        assert!(validate_base_url("http://[::1]:11434/v1").is_ok());
        assert!(validate_base_url("http://localhost:@attacker.example/v1").is_err());
        assert!(validate_base_url("http://127.0.0.1:@attacker.example/v1").is_err());
        assert!(validate_base_url("https://user:pass@api.openai.com/v1").is_err());
        assert!(validate_base_url("https://169.254.169.254/latest/meta-data").is_err());
        assert!(validate_base_url("https://10.0.0.5/v1").is_err());
        assert!(validate_base_url("https://192.168.1.10/v1").is_err());
        assert!(validate_base_url("https://metadata.google.internal/v1").is_err());
        assert!(validate_base_url("https://intranet/v1").is_err());
        assert!(validate_base_url("http://api.openai.com/v1").is_err());
    }

    #[test]
    fn validates_gemini_model_path_segment() {
        assert_eq!(validate_gemini_model_id("models/gemini-4-neon").unwrap(), "gemini-4-neon");
        assert_eq!(validate_gemini_model_id("gemini-2.5-pro").unwrap(), "gemini-2.5-pro");
        assert!(validate_gemini_model_id("../other").is_err());
        assert!(validate_gemini_model_id("gemini?key=leak").is_err());
        assert!(validate_gemini_model_id("gemini/evil").is_err());
    }
}
