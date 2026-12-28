use std::sync::Arc;
use std::time::Duration;
use crate::adapters::data_api::{
    alpaca, binance, coinbase, oanda, okx, poller::DataApiRuntime, store::load_data_source_key, twelvedata,
};
use crate::adapters::mt5::bridge::Mt5BridgeServer;
use crate::domain::data_source::{DataSourceConfig, DataSourceKind, DataTickPayload};
use crate::domain::data_source::router::{
    crypto_failover_chain, parse_api_prefixed_symbol, resolve_provider_for_symbol,
    ProviderAvailability, ResolvedRoute,
};
use crate::domain::market::{ApiError, Bar, BrokerSymbolInfo, BrokerSymbolsCatalog};
use crate::handlers::terminal_handler::AppState;
use crate::ports::secrets::CredentialStorePort;

pub async fn load_provider_key(creds: &Arc<dyn CredentialStorePort>, provider: DataSourceKind) -> Result<String, ApiError> {
    let c = Arc::clone(creds);
    let found = tokio::task::spawn_blocking(move || load_data_source_key(c.as_ref(), provider))
        .await
        .map_err(|e| ApiError::new("DATA_CRED_TASK", format!("Credential task failed: {e}")))??;
    found.ok_or_else(|| ApiError::new(
        "DATA_API_KEY_MISSING",
        format!("{} API key is not configured. Add it in Settings -> Data Sources.", provider.display_name()),
    ))
}

pub async fn compute_availability(creds: &Arc<dyn CredentialStorePort>) -> ProviderAvailability {
    let c = Arc::clone(creds);
    let (oanda, alpaca, td) = tokio::task::spawn_blocking(move || {
        let has = |p| load_data_source_key(c.as_ref(), p).ok().flatten().is_some();
        (has(DataSourceKind::Oanda), has(DataSourceKind::Alpaca), has(DataSourceKind::TwelveData))
    }).await.unwrap_or((false, false, false));
    ProviderAvailability { oanda_configured: oanda, alpaca_configured: alpaca, twelvedata_configured: td }
}

pub async fn resolve_route_with_creds(
    creds: &Arc<dyn CredentialStorePort>, data_rt: &DataApiRuntime, symbol: &str,
) -> ResolvedRoute {
    let cfg = data_rt.config();
    if cfg.active_source == DataSourceKind::Mt5 {
        return resolve_provider_for_symbol(symbol, &cfg, &ProviderAvailability::default());
    }
    let avail = compute_availability(creds).await;
    resolve_provider_for_symbol(symbol, &cfg, &avail)
}

pub async fn resolve_route_for_app(state: &AppState, data_rt: &DataApiRuntime, symbol: &str) -> ResolvedRoute {
    resolve_route_with_creds(&state.credentials, data_rt, symbol).await
}

pub async fn fetch_routed_history(
    state: &AppState, data_rt: &DataApiRuntime, symbol: &str, timeframe: &str,
    count: u32, before_time: Option<i64>,
) -> Result<(Vec<Bar>, DataSourceKind), ApiError> {
    fetch_routed_history_parts(&state.bridge, &state.credentials, data_rt, symbol, timeframe, count, before_time).await
}

#[allow(clippy::too_many_arguments)]
pub async fn fetch_routed_history_parts(
    bridge: &Mt5BridgeServer, creds: &Arc<dyn CredentialStorePort>, data_rt: &DataApiRuntime,
    symbol: &str, timeframe: &str, count: u32, before_time: Option<i64>,
) -> Result<(Vec<Bar>, DataSourceKind), ApiError> {
    let cfg = data_rt.config();
    let route = resolve_route_with_creds(creds, data_rt, symbol).await;
    let raw = &route.raw_symbol;
    let provider = route.provider;

    if cfg.active_source == DataSourceKind::Auto
        && !route.explicit_prefix
        && provider.requires_api_key()
        && !cfg.is_keyed_provider_enabled(provider)
    {
        return Err(ApiError::new(
            "DATA_PROVIDER_PAUSED",
            format!("{} is paused in Combined Auto mode. Re-enable it in Settings -> Data Sources or pin it directly.", provider.display_name()),
        ));
    }

    let bars = match provider {
        DataSourceKind::Auto | DataSourceKind::Mt5 => {
            let timeout = Duration::from_secs(if before_time.is_some() || count > 1_000 { 10 } else { 6 });
            bridge.request_history(raw.into(), timeframe.into(), count, before_time, timeout).await?
        }
        DataSourceKind::Binance | DataSourceKind::Coinbase | DataSourceKind::Okx => {
            return fetch_crypto_history_with_failover(data_rt, &cfg, &route, timeframe, count, before_time).await;
        }
        DataSourceKind::Oanda => {
            let key = load_provider_key(creds, provider).await?;
            let b = oanda::fetch_history(&data_rt.rest_http, &key, cfg.oanda_env, raw, timeframe, count, before_time).await?;
            data_rt.record_api_health(Some(provider), true, true, format!("OANDA {:?} · {raw}", cfg.oanda_env), None, None);
            b
        }
        DataSourceKind::Alpaca => {
            let key = load_provider_key(creds, provider).await?;
            let b = alpaca::fetch_history(&data_rt.rest_http, &key, raw, timeframe, count, before_time).await?;
            data_rt.record_api_health(Some(provider), true, true, format!("Alpaca IEX · {raw}"), None, None);
            b
        }
        DataSourceKind::TwelveData => {
            let key = load_provider_key(creds, provider).await?;
            let (b, credits) = twelvedata::fetch_history(&data_rt.rest_http, &key, raw, timeframe, count, before_time).await?;
            data_rt.record_api_health(Some(provider), true, false, format!("Twelve Data · {raw}"), credits, None);
            b
        }
    };
    Ok((bars, provider))
}

async fn fetch_crypto_history_with_failover(
    data_rt: &DataApiRuntime, cfg: &DataSourceConfig, route: &ResolvedRoute,
    timeframe: &str, count: u32, before_time: Option<i64>,
) -> Result<(Vec<Bar>, DataSourceKind), ApiError> {
    let chain = crypto_failover_chain(route.provider, cfg, route.explicit_prefix);
    let mut last_err = ApiError::new("DATA_CRYPTO_ERR", "Crypto history request failed.");
    for venue in chain {
        let res = match venue {
            DataSourceKind::Binance => binance::fetch_history(&data_rt.rest_http, &route.raw_symbol, timeframe, count, before_time).await,
            DataSourceKind::Coinbase => coinbase::fetch_history(&data_rt.rest_http, &route.raw_symbol, timeframe, count, before_time).await,
            _ => okx::fetch_history(&data_rt.rest_http, &route.raw_symbol, timeframe, count, before_time).await,
        };
        match res {
            Ok(bars) => {
                data_rt.record_api_health(Some(venue), true, true, format!("{} live · {}", venue.display_name(), route.raw_symbol), None, None);
                return Ok((bars, venue));
            }
            Err(e) => { last_err = e; }
        }
    }
    Err(last_err)
}

pub async fn fetch_crypto_quote_with_failover(
    client: &reqwest::Client, cfg: &DataSourceConfig, route: &ResolvedRoute, timeframe: &str,
) -> Result<(DataTickPayload, DataSourceKind), (ApiError, DataSourceKind)> {
    let chain = crypto_failover_chain(route.provider, cfg, route.explicit_prefix);
    let mut last = (ApiError::new("DATA_CRYPTO_ERR", "Crypto quote request failed."), route.provider);
    for venue in chain {
        let res = match venue {
            DataSourceKind::Binance => binance::fetch_quote(client, &route.raw_symbol, timeframe).await,
            DataSourceKind::Coinbase => coinbase::fetch_quote(client, &route.raw_symbol, timeframe).await,
            _ => okx::fetch_quote(client, &route.raw_symbol, timeframe).await,
        };
        match res {
            Ok(tick) => return Ok((tick, venue)),
            Err(e) => { last = (e, venue); }
        }
    }
    Err(last)
}

async fn search_single(
    state: &AppState, data_rt: &DataApiRuntime, provider: DataSourceKind, query: &str, lim: u32,
) -> Result<BrokerSymbolsCatalog, ApiError> {
    let cfg = data_rt.config();
    match provider {
        DataSourceKind::Auto | DataSourceKind::Mt5 => {
            let (total, symbols) = state.bridge.request_symbol_search(query.into(), lim, Duration::from_secs(3)).await?;
            Ok(BrokerSymbolsCatalog { server: state.bridge.stats().server, total, aliases: Default::default(), symbols })
        }
        DataSourceKind::Binance => binance::search_symbols(&data_rt.rest_http, query, lim).await,
        DataSourceKind::Coinbase => coinbase::search_symbols(&data_rt.rest_http, query, lim).await,
        DataSourceKind::Okx => okx::search_symbols(&data_rt.rest_http, query, lim).await,
        DataSourceKind::Alpaca => Ok(alpaca::search_symbols(query, lim)),
        DataSourceKind::Oanda => {
            let key = load_provider_key(&state.credentials, provider).await?;
            oanda::search_symbols(&data_rt.rest_http, &key, cfg.oanda_env, query, lim).await
        }
        DataSourceKind::TwelveData => {
            let key = load_provider_key(&state.credentials, provider).await?;
            twelvedata::search_symbols(&data_rt.rest_http, &key, query, lim).await
        }
    }
}

pub async fn search_routed_symbols(
    state: &AppState, data_rt: &DataApiRuntime, query: &str, limit: u32,
) -> Result<BrokerSymbolsCatalog, ApiError> {
    let cfg = data_rt.config();
    if cfg.active_source != DataSourceKind::Auto {
        let (_, stripped) = parse_api_prefixed_symbol(query);
        return search_single(state, data_rt, cfg.active_source, &stripped, limit).await;
    }

    let (explicit_venue, stripped) = parse_api_prefixed_symbol(query);
    if let Some(venue) = explicit_venue {
        return search_single(state, data_rt, venue, &stripped, limit).await;
    }

    // Combined Market Data APIs mode: strictly excludes MT5 to guarantee zero broker/API collisions.
    let avail = compute_availability(&state.credentials).await;
    let (per, q) = (30, stripped.trim());

    let bin_fut = async { if cfg.is_venue_enabled(DataSourceKind::Binance) { search_single(state, data_rt, DataSourceKind::Binance, q, per).await.ok() } else { None } };
    let cb_fut = async { if cfg.is_venue_enabled(DataSourceKind::Coinbase) { search_single(state, data_rt, DataSourceKind::Coinbase, q, per).await.ok() } else { None } };
    let okx_fut = async { if cfg.is_venue_enabled(DataSourceKind::Okx) { search_single(state, data_rt, DataSourceKind::Okx, q, per).await.ok() } else { None } };
    let oanda_fut = async { if avail.oanda_configured && cfg.is_keyed_provider_enabled(DataSourceKind::Oanda) { search_single(state, data_rt, DataSourceKind::Oanda, q, per).await.ok() } else { None } };
    let alpaca_fut = async { if avail.alpaca_configured && cfg.is_keyed_provider_enabled(DataSourceKind::Alpaca) { Some(alpaca::search_symbols(q, per)) } else { None } };
    let td_fut = async {
        if avail.twelvedata_configured && cfg.is_keyed_provider_enabled(DataSourceKind::TwelveData) && (q.is_empty() || q.len() >= 2) {
            search_single(state, data_rt, DataSourceKind::TwelveData, q, per).await.ok()
        } else { None }
    };

    let (bin, cb, okx, oanda, alpaca, td) = tokio::join!(bin_fut, cb_fut, okx_fut, oanda_fut, alpaca_fut, td_fut);
    let buckets = [oanda, alpaca, bin, cb, okx, td];

    let mut total: u32 = 0;
    let mut merged: Vec<BrokerSymbolInfo> = Vec::new();
    let max_total = limit.clamp(1, 100) as usize;

    let lists: Vec<Vec<BrokerSymbolInfo>> = buckets.into_iter().flatten().map(|cat| {
        total = total.saturating_add(cat.total);
        cat.symbols
    }).collect();
    let max_len = lists.iter().map(Vec::len).max().unwrap_or(0);
    for idx in 0..max_len {
        for list in &lists {
            if let Some(item) = list.get(idx) {
                merged.push(item.clone());
                if merged.len() >= max_total { break; }
            }
        }
        if merged.len() >= max_total { break; }
    }

    Ok(BrokerSymbolsCatalog { server: "Combined Data APIs".into(), total, aliases: Default::default(), symbols: merged })
}
