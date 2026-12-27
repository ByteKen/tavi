use crate::domain::data_source::{DataProviderPreset, DataSourceKind};

pub fn data_provider_presets() -> Vec<DataProviderPreset> {
    vec![
        DataProviderPreset {
            id: DataSourceKind::Auto, name: "Combined APIs (Auto)".into(), short_label: "AUTO".into(),
            tagline: "Combines free crypto exchanges + your FX/Gold/Stock API keys (isolated from MT5)".into(),
            markets: "Crypto + Forex + Gold + US Stocks & ETFs".into(),
            requires_key: false, rate_limit_note: "Zero-key crypto via Binance/Coinbase/OKX + your saved FX/Stock keys".into(),
            signup_url: None, key_placeholder: None,
            default_symbols: vec!["BTCUSD".into(), "XAUUSD".into(), "EURUSD".into(), "NVDA".into()],
        },
        DataProviderPreset {
            id: DataSourceKind::Mt5, name: "MetaTrader 5".into(), short_label: "MT5".into(),
            tagline: "Local broker feed + live order execution via TaviBridge EA".into(),
            markets: "Forex, Gold, Indices, Crypto (Broker Feed)".into(),
            requires_key: false, rate_limit_note: "Direct local TCP / Named Pipe (zero API limits)".into(),
            signup_url: None, key_placeholder: None,
            default_symbols: vec!["XAUUSD".into(), "EURUSD".into(), "GBPUSD".into(), "BTCUSD".into()],
        },
        DataProviderPreset {
            id: DataSourceKind::Binance, name: "Binance Public".into(), short_label: "BINANCE".into(),
            tagline: "Real-time crypto spot charts & deep history with zero API key".into(),
            markets: "Crypto Spot (BTC, ETH, SOL, XRP, PAXG)".into(),
            requires_key: false, rate_limit_note: "Real-time WebSocket + REST (no signup required)".into(),
            signup_url: None, key_placeholder: None,
            default_symbols: vec!["BTCUSD".into(), "ETHUSD".into(), "SOLUSD".into(), "PAXGUSDT".into()],
        },
        DataProviderPreset {
            id: DataSourceKind::Coinbase, name: "Coinbase Public".into(), short_label: "COINBASE".into(),
            tagline: "Real-time USD crypto spot pairs with zero API key".into(),
            markets: "Crypto USD Spot (BTC-USD, ETH-USD, SOL-USD)".into(),
            requires_key: false, rate_limit_note: "Real-time public WebSocket + REST (no signup required)".into(),
            signup_url: None, key_placeholder: None,
            default_symbols: vec!["BTC-USD".into(), "ETH-USD".into(), "SOL-USD".into(), "LINK-USD".into()],
        },
        DataProviderPreset {
            id: DataSourceKind::Okx, name: "OKX Public".into(), short_label: "OKX".into(),
            tagline: "Global altcoin spot & Tether Gold (XAUT) with zero API key".into(),
            markets: "Crypto Spot & XAUT Gold (BTC, TON, SUI, XAUT)".into(),
            requires_key: false, rate_limit_note: "Real-time public WebSocket + REST (no signup required)".into(),
            signup_url: None, key_placeholder: None,
            default_symbols: vec!["BTC-USDT".into(), "TON-USDT".into(), "SUI-USDT".into(), "XAUT-USDT".into()],
        },
        DataProviderPreset {
            id: DataSourceKind::TwelveData, name: "Twelve Data".into(), short_label: "TWELVE DATA".into(),
            tagline: "Global Forex, Gold, Stocks, ETFs & Crypto with a free API key".into(),
            markets: "Forex, Metals, Global Stocks, ETFs, Crypto".into(),
            requires_key: true, rate_limit_note: "Free tier: 8 req/min, 800 req/day (hybrid WS for supported symbols + cached quota-paced REST)".into(),
            signup_url: Some("https://twelvedata.com/register".into()),
            key_placeholder: Some("Paste Twelve Data API key...".into()),
            default_symbols: vec!["XAUUSD".into(), "EURUSD".into(), "AAPL".into(), "NVDA".into()],
        },
        DataProviderPreset {
            id: DataSourceKind::Alpaca, name: "Alpaca Markets".into(), short_label: "ALPACA".into(),
            tagline: "Real-time US Stocks & ETFs (IEX) via free Paper API key".into(),
            markets: "US Stocks & ETFs (AAPL, NVDA, TSLA, SPY, QQQ)".into(),
            requires_key: true, rate_limit_note: "Free tier: 200 req/min real-time IEX quotes & 10k bars/call".into(),
            signup_url: Some("https://app.alpaca.markets/signup".into()),
            key_placeholder: Some("KEY_ID:SECRET_KEY (colon-separated)".into()),
            default_symbols: vec!["AAPL".into(), "NVDA".into(), "TSLA".into(), "SPY".into()],
        },
        DataProviderPreset {
            id: DataSourceKind::Oanda, name: "OANDA v20".into(), short_label: "OANDA".into(),
            tagline: "Real-time FX, Gold & CFD streams (US/UK/EU/AU/SG/CA fxTrade accounts)".into(),
            markets: "Forex, Gold (XAU), Silver, Major Indices".into(),
            requires_key: true, rate_limit_note: "Live HTTPS stream + 5,000 candles/call. API tokens require an eligible fxTrade account (unavailable on OANDA Global Markets / OGM demos).".into(),
            signup_url: Some("https://developer.oanda.com/rest-live-v20/introduction/".into()),
            key_placeholder: Some("Paste OANDA v20 API token...".into()),
            default_symbols: vec!["XAUUSD".into(), "EURUSD".into(), "GBPUSD".into(), "USDJPY".into()],
        },
    ]
}
