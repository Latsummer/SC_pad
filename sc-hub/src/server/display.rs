use std::{
    collections::hash_map::RandomState,
    hash::{BuildHasher, Hasher},
    time::{SystemTime, UNIX_EPOCH},
};

use serde_json::Value;
use tokio::net::TcpStream;

use super::{
    assets::RSI_INDEX_HTML,
    http::{query_value, write_response},
};
use crate::hub::UiHub;

pub(super) const DISPLAY_THEMES: [&str; 11] = [
    "rsi-mk2", "aegis", "gatac", "origin", "drake", "argo", "misc", "mirai", "crusader", "anvil",
    "kruger",
];

fn random_fallback_theme() -> &'static str {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let mut hasher = RandomState::new().build_hasher();
    hasher.write_u128(nanos);
    DISPLAY_THEMES[(hasher.finish() % DISPLAY_THEMES.len() as u64) as usize]
}

// Mirror matchedTheme() so the first paint already uses the selected theme.
// The boolean reports whether the theme came from the random unknown-ship fallback.
pub(super) fn initial_theme(query: &str, state: &Value) -> (&'static str, bool) {
    match query_value(query, "theme").as_deref() {
        Some("kruger") => return ("kruger", false),
        Some("anvil") => return ("anvil", false),
        Some("crusader") => return ("crusader", false),
        Some("mirai") => return ("mirai", false),
        Some("misc") => return ("misc", false),
        Some("argo") => return ("argo", false),
        Some("aegis") => return ("aegis", false),
        Some("gatac") => return ("gatac", false),
        Some("origin") => return ("origin", false),
        Some("drake") => return ("drake", false),
        Some("rsi-mk2") => return ("rsi-mk2", false),
        _ => {}
    }
    if query_value(query, "demo").as_deref() == Some("1") {
        return ("rsi-mk2", false);
    }
    let vehicle = &state["vehicle"];
    let maker = vehicle["manufacturer"]
        .as_str()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    let class = vehicle["class_name"]
        .as_str()
        .unwrap_or_default()
        .to_ascii_lowercase();
    let prefix = class.split_once('_').map(|(prefix, _)| prefix);
    let matches_maker = |name: &str, suffix: &str| {
        maker.strip_prefix(name).is_some_and(|tail| {
            tail.is_empty() || tail.starts_with([' ', '_', '-']) || tail.starts_with(suffix)
        })
    };
    let mirai = ["mirai", "mrai", "未来"]
        .iter()
        .any(|name| maker.starts_with(name))
        || [
            "mirai_",
            "mrai_",
            "misc_razor",
            "misc_fury",
            "misc_guardian",
        ]
        .iter()
        .any(|name| class.starts_with(name));
    if maker.starts_with("克鲁格")
        || maker.starts_with("克魯格")
        || matches_maker("kruger", "intergalactic")
        || matches_maker("krig", "intergalactic")
        || matches!(prefix, Some("krig" | "kruger"))
    {
        ("kruger", false)
    } else if maker.starts_with("铁砧")
        || maker.starts_with("鐵砧")
        || matches_maker("anvil", "aerospace")
        || matches_maker("anvl", "aerospace")
        || matches!(prefix, Some("anvl" | "anvil"))
    {
        ("anvil", false)
    } else if maker.starts_with("十字军")
        || maker.starts_with("十字軍")
        || matches_maker("crusader", "industries")
        || matches_maker("crus", "industries")
        || matches!(prefix, Some("crus" | "crusader"))
    {
        ("crusader", false)
    } else if mirai {
        ("mirai", false)
    } else if maker.starts_with("武藏")
        || maker.starts_with("musashi")
        || matches_maker("misc", "industrial")
        || prefix == Some("misc")
    {
        ("misc", false)
    } else if maker.starts_with("南船座")
        || matches_maker("argo", "astronautics")
        || prefix == Some("argo")
    {
        ("argo", false)
    } else if maker.starts_with("圣盾")
        || matches_maker("aegis", "dynamics")
        || matches!(prefix, Some("aegs" | "aegis"))
    {
        ("aegis", false)
    } else if maker.starts_with("盖塔克")
        || matches_maker("gatac", "manufacture")
        || matches!(prefix, Some("gama" | "gatac"))
    {
        ("gatac", false)
    } else if maker.starts_with("德雷克")
        || matches_maker("drake", "interplanetary")
        || matches_maker("drak", "interplanetary")
        || matches!(prefix, Some("drak" | "drake"))
    {
        ("drake", false)
    } else if maker.starts_with("起源")
        || matches_maker("origin", "jumpworks")
        || matches_maker("orig", "jumpworks")
        || matches!(prefix, Some("orig" | "origin"))
    {
        ("origin", false)
    } else if maker.starts_with("罗伯茨")
        || maker == "rsi"
        || maker.starts_with("rsi ")
        || matches_maker("roberts", "spaceindustries")
        || prefix == Some("rsi")
    {
        ("rsi-mk2", false)
    } else {
        (random_fallback_theme(), true)
    }
}

pub(super) async fn serve_index(
    stream: &mut TcpStream,
    query: &str,
    hub: &UiHub,
) -> std::io::Result<()> {
    let snapshot = hub.snapshot().await;
    let (theme, fallback) = initial_theme(query, &snapshot.state);
    let mut html = String::from(RSI_INDEX_HTML);
    if theme != "rsi-mk2" {
        let (brand, ship) = match theme {
            "kruger" => ("Kruger", "S-65 刺鳐"),
            "anvil" => ("Anvil", "大黄蜂 F7C Mk II"),
            "crusader" => ("Crusader", "无畏 Intrepid"),
            "mirai" => ("MIRAI", "守护者 MX"),
            "misc" => ("MISC", "勘探者 Prospector"),
            "argo" => ("Argo", "鼹鼠 MOLE"),
            "aegis" => ("Aegis", "短剑 Gladius"),
            "gatac" => ("Gatac", "速伦 Syulen"),
            "drake" => ("Drake", "黑弯刀"),
            _ => ("Origin", "600i 旅行版"),
        };
        html = html
            .replacen(
                r#"data-theme="rsi-mk2""#,
                &format!(r#"data-theme="{theme}""#),
                1,
            )
            .replacen("RSI 飞船控制台", &format!("{brand} 飞船控制台"), 1)
            .replacen("宙斯 Mk II ES", ship, 1);
    }
    if fallback {
        html = html.replacen(
            r#"<script src="./theme-init.js"#,
            "<meta name=\"sc-theme-fallback\" content=\"1\" />\n  <script src=\"./theme-init.js",
            1,
        );
    }
    let runtime = hub.public_runtime().await;
    if runtime["presentation"]["sdr_wide_gamut"]
        .as_bool()
        .unwrap_or(false)
    {
        html = html.replacen(
            r#"<script src="./theme-init.js"#,
            "<meta name=\"sc-sdr-wide-gamut\" content=\"1\" />\n  <script src=\"./theme-init.js",
            1,
        );
    }
    write_response(
        stream,
        "200 OK",
        "text/html; charset=utf-8",
        html.as_bytes(),
        true,
    )
    .await
}
