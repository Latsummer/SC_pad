use std::{
    fs,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde_json::json;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    time::timeout,
};

use super::{
    display::{initial_theme, DISPLAY_THEMES},
    events::next_event,
    serve_control, serve_display, Surface,
};
use crate::hub::{ControlCommand, UiHub, SSE_CAPACITY};

#[tokio::test]
async fn lagged_display_skips_stale_deltas_and_recovers_public_runtime() {
    let hub = UiHub::new();
    let mut receiver = hub.subscribe_display_events();
    hub.set_runtime(json!({"source":{"mode":"mock"}, "recording":{"dir":"private"}}))
        .await;
    for speed in 0..=SSE_CAPACITY {
        let state = json!({"speed":speed});
        hub.publish_patch(state.clone(), state, json!({})).await;
    }
    let message = next_event(&hub, Surface::Display, &mut receiver)
        .await
        .unwrap();
    assert!(message.starts_with("event: snapshot"));
    assert!(message.contains(&format!(r#""speed":{SSE_CAPACITY}"#)));
    assert!(message.contains("event: runtime"));
    assert!(message.contains("mock"));
    assert!(!message.contains("private"));
    assert!(receiver.is_empty());
    hub.publish_patch(json!({"speed":42}), json!({"speed":42}), json!({}))
        .await;
    assert!(receiver.try_recv().unwrap().starts_with("event: patch"));
}

#[tokio::test]
async fn terminal_subscribers_wake_for_fast_snapshots() {
    let hub = UiHub::new();
    let mut updates = hub.subscribe_terminal_updates();

    hub.update_terminal_snapshot(
        json!({ "vehicle": { "health": 0.5 } }),
        json!({ "source": "live" }),
        json!({ "code": "connected" }),
    )
    .await;

    timeout(Duration::from_millis(100), updates.changed())
        .await
        .expect("terminal update should wake subscribers")
        .expect("terminal update channel should stay open");
    let (state, meta, status) = hub.terminal_snapshot().await;
    assert_eq!(state["vehicle"]["health"], 0.5);
    assert_eq!(meta["source"], "live");
    assert_eq!(status["code"], "connected");
}

#[tokio::test]
async fn display_runtime_hides_local_control_details() {
    let hub = UiHub::new();
    let mut display_events = hub.subscribe_display_events();
    let mut control_events = hub.subscribe_control_events();

    hub.set_runtime(json!({
        "source": { "mode": "mock", "label": "模拟遥测", "connected": true },
        "recording": { "active": true, "current_file": "/private/recordings/flight.jsonl" },
        "replay": { "active": false },
        "notifications": {"address_saved":true},
        "presentation": { "sdr_wide_gamut": true },
        "defaults": {
            "record_directory": "/private/recordings",
            "display_port": 21919,
            "mock_available": true
        },
        "error": "local-only error"
    }))
    .await;

    let display_message = display_events.recv().await.expect("display runtime event");
    assert!(display_message.contains("模拟遥测"));
    assert!(display_message.contains("\"active\":false"));
    assert!(!display_message.contains("/private/recordings"));
    assert!(!display_message.contains("record_directory"));
    assert!(!display_message.contains("notifications"));
    assert!(!display_message.contains("local-only error"));

    let control_message = control_events.recv().await.expect("control runtime event");
    assert!(control_message.contains("/private/recordings"));
    assert!(control_message.contains("local-only error"));

    let public = hub.public_runtime().await;
    assert!(
        public.get("defaults").is_none(),
        "display must not receive local defaults"
    );
    assert!(
        public.get("recording").is_none(),
        "display must not receive recording details"
    );
    assert_eq!(public["presentation"]["sdr_wide_gamut"], true);
}

async fn request(
    addr: std::net::SocketAddr,
    method: &str,
    path: &str,
    body: &str,
) -> (u16, String) {
    let mut stream = TcpStream::connect(addr).await.expect("connect");
    let payload = format!(
        "{method} {path} HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(payload.as_bytes()).await.expect("write");
    let mut response = Vec::new();
    stream.read_to_end(&mut response).await.expect("read");
    let response = String::from_utf8_lossy(&response).into_owned();
    let status = response
        .lines()
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .and_then(|value| value.parse().ok())
        .unwrap_or(0);
    let body = response
        .split_once("\r\n\r\n")
        .map(|(_, body)| body.to_owned())
        .unwrap_or_default();
    (status, body)
}

#[tokio::test]
async fn control_and_display_surfaces_expose_separate_routes() {
    let hub = UiHub::new();
    hub.set_runtime(json!({
        "source": { "mode": "idle", "label": "未连接", "connected": false },
        "recording": { "active": false },
        "replay": { "active": false },
        "presentation": { "sdr_wide_gamut": true },
        "display": {"mdns_url":"http://sc-hub-2.local:21919/", "lan_url":"http://192.168.1.9:21919/"},
        "defaults": { "record_directory": "/private/recordings", "display_port": 21919 },
        "error": null
    }))
    .await;

    let display_listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("display bind");
    let display_addr = display_listener.local_addr().expect("display addr");
    let display_task = tokio::spawn(serve_display(display_listener, hub.clone()));
    let control_listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("control bind");
    let control_addr = control_listener.local_addr().expect("control addr");
    let control_task = tokio::spawn(serve_control(control_listener, hub.clone()));

    let (status, body) = request(display_addr, "GET", "/", "").await;
    assert_eq!(status, 200);
    assert!(body.contains("飞船控制台"));
    assert!(DISPLAY_THEMES
        .iter()
        .any(|theme| body.contains(&format!(r#"data-theme="{theme}""#))));
    assert!(body.contains(r#"<meta name="sc-theme-fallback" content="1" />"#));
    assert!(body.contains(r#"<meta name="sc-sdr-wide-gamut" content="1" />"#));
    let (_, body) = request(display_addr, "GET", "/?theme=origin&demo=1", "").await;
    assert!(body.contains(r#"data-theme="origin" data-view="ship""#));
    assert!(!body.contains(r#"name="sc-theme-fallback""#));
    hub.publish_snapshot(
        json!({"vehicle":{"class_name":"ORIG_600i"}}),
        json!({}),
        json!({}),
    )
    .await;
    let (_, body) = request(display_addr, "GET", "/", "").await;
    assert!(body.contains(r#"data-theme="origin""#));
    assert!(!body.contains(r#"name="sc-theme-fallback""#));
    hub.publish_snapshot(
        json!({"vehicle":{"class_name":"AEGS_Gladius"}}),
        json!({}),
        json!({}),
    )
    .await;
    let (_, body) = request(display_addr, "GET", "/", "").await;
    assert!(body.contains(r#"data-theme="aegis""#));
    assert!(body.contains("Aegis 飞船控制台"));
    assert!(!body.contains(r#"name="sc-theme-fallback""#));
    hub.publish_snapshot(
        json!({"vehicle":{"class_name":"GAMA_Syulen"}}),
        json!({}),
        json!({}),
    )
    .await;
    let (_, body) = request(display_addr, "GET", "/", "").await;
    assert!(body.contains(r#"data-theme="gatac""#));
    assert!(body.contains("Gatac 飞船控制台"));
    assert!(!body.contains(r#"name="sc-theme-fallback""#));
    let (_, body) = request(display_addr, "GET", "/?theme=rsi-mk2", "").await;
    assert!(body.contains(r#"data-theme="rsi-mk2""#));
    assert!(!body.contains(r#"name="sc-theme-fallback""#));
    for vehicle in [
        json!({"class_name":"AEGS_Gladius"}),
        json!({"manufacturer":"AEGIS DYNAMICS"}),
        json!({"manufacturer":"Aegis Dynamics"}),
        json!({"manufacturer":"圣盾动力"}),
    ] {
        assert_eq!(
            initial_theme("", &json!({"vehicle":vehicle})),
            ("aegis", false)
        );
    }
    for vehicle in [
        json!({"class_name":"GAMA_Syulen"}),
        json!({"manufacturer":"Gatac Manufacture"}),
        json!({"manufacturer":"Gatac"}),
        json!({"manufacturer":"盖塔克制造"}),
    ] {
        assert_eq!(
            initial_theme("", &json!({"vehicle":vehicle})),
            ("gatac", false)
        );
    }
    for vehicle in [
        json!({"class_name":"MISC_Starlite"}),
        json!({"manufacturer":"MISC"}),
        json!({"manufacturer":"Musashi Industrial & Starflight Concern"}),
        json!({"manufacturer":"武藏工业"}),
    ] {
        assert_eq!(
            initial_theme("", &json!({"vehicle":vehicle})),
            ("misc", false)
        );
    }
    for vehicle in [
        json!({"manufacturer":"未来"}),
        json!({"manufacturer":"Mirai"}),
        json!({"class_name":"MRAI_Guardian_MX"}),
        json!({"class_name":"MIRAI_Guardian_MX"}),
        json!({"class_name":"MISC_Fury_Miru"}),
        json!({"class_name":"MISC_Razor", "manufacturer":"MISC"}),
        json!({"class_name":"MISC_Guardian_MX"}),
    ] {
        assert_eq!(
            initial_theme("", &json!({"vehicle":vehicle})),
            ("mirai", false)
        );
    }
    for vehicle in [
        json!({"manufacturer":"Kruger Intergalactic"}),
        json!({"manufacturer":"克鲁格星际"}),
        json!({"class_name":"KRIG_L21_Wolf"}),
        json!({"class_name":"KRUGER_S65_Stingray"}),
    ] {
        assert_eq!(
            initial_theme("", &json!({"vehicle":vehicle})),
            ("kruger", false)
        );
    }
    let (_, body) = request(display_addr, "GET", "/?theme=kruger&demo=1", "").await;
    assert!(body.contains(r#"data-theme="kruger" data-view="ship""#));
    assert!(body.contains("S-65 刺鳐"));
    for vehicle in [
        json!({"manufacturer":"Anvil Aerospace"}),
        json!({"manufacturer":"铁砧航空"}),
        json!({"class_name":"ANVL_Hornet_F7C_Mk2"}),
        json!({"class_name":"ANVIL_Carrack"}),
    ] {
        assert_eq!(
            initial_theme("", &json!({"vehicle":vehicle})),
            ("anvil", false)
        );
    }
    let (_, body) = request(display_addr, "GET", "/?theme=anvil&demo=1", "").await;
    assert!(body.contains(r#"data-theme="anvil" data-view="ship""#));
    assert!(body.contains("大黄蜂 F7C Mk II"));
    for vehicle in [
        json!({"manufacturer":"Crusader Industries"}),
        json!({"manufacturer":"十字军动力"}),
        json!({"class_name":"CRUS_Intrepid"}),
        json!({"class_name":"CRUSADER_Star_Runner"}),
    ] {
        assert_eq!(
            initial_theme("", &json!({"vehicle":vehicle})),
            ("crusader", false)
        );
    }
    let (_, body) = request(display_addr, "GET", "/?theme=crusader&demo=1", "").await;
    assert!(body.contains(r#"data-theme="crusader" data-view="ship""#));
    assert!(body.contains("无畏 Intrepid"));
    let (_, body) = request(display_addr, "GET", "/?theme=mirai&demo=1", "").await;
    assert!(body.contains("MIRAI 飞船控制台"));
    let (_, body) = request(display_addr, "GET", "/?theme=misc&demo=1", "").await;
    assert!(body.contains(r#"data-theme="misc" data-view="ship""#));
    assert!(body.contains("MISC 飞船控制台"));
    for vehicle in [
        json!({"class_name":"ARGO_MOLE"}),
        json!({"manufacturer":"Argo Astronautics"}),
        json!({"manufacturer":"南船座宇航"}),
    ] {
        assert_eq!(
            initial_theme("", &json!({"vehicle":vehicle})),
            ("argo", false)
        );
    }
    for vehicle in [
        json!({"class_name":"DRAK_Cutlass_Black"}),
        json!({"manufacturer":"Drake Interplanetary"}),
    ] {
        assert_eq!(
            initial_theme("", &json!({"vehicle":vehicle})),
            ("drake", false)
        );
    }
    for vehicle in [
        json!({"class_name":"RSI_Zeus_MkII_ES"}),
        json!({"manufacturer":"RSI"}),
        json!({"manufacturer":"Roberts Space Industries"}),
        json!({"manufacturer":"罗伯茨太空工业"}),
    ] {
        assert_eq!(
            initial_theme("", &json!({"vehicle":vehicle})),
            ("rsi-mk2", false)
        );
    }
    for state in [
        json!({}),
        json!({"vehicle":{"class_name":"UNKNOWN_Vehicle"}}),
        json!({"vehicle":{"manufacturer":"Unknown Manufacturer"}}),
    ] {
        let (theme, fallback) = initial_theme("", &state);
        assert!(DISPLAY_THEMES.contains(&theme));
        assert!(fallback);
    }
    for theme in [
        "rsi-mk2", "aegis", "gatac", "origin", "drake", "argo", "misc", "mirai", "crusader",
        "anvil", "kruger",
    ] {
        assert!(DISPLAY_THEMES.contains(&theme));
    }
    assert_eq!(initial_theme("demo=1", &json!({})), ("rsi-mk2", false));
    let (_, body) = request(display_addr, "GET", "/?theme=drake&demo=1", "").await;
    assert!(body.contains(r#"data-theme="drake" data-view="ship""#));
    let (_, body) = request(display_addr, "GET", "/?theme=aegis&demo=1", "").await;
    assert!(body.contains(r#"data-theme="aegis" data-view="ship""#));
    assert!(body.contains("短剑 Gladius"));
    let (_, body) = request(display_addr, "GET", "/?theme=gatac&demo=1", "").await;
    assert!(body.contains(r#"data-theme="gatac" data-view="ship""#));
    assert!(body.contains("速伦 Syulen"));
    let (_, body) = request(display_addr, "GET", "/?theme=argo&demo=1", "").await;
    assert!(body.contains(r#"data-theme="argo" data-view="ship""#));
    assert!(body.contains("鼹鼠 MOLE"));
    for path in [
        "/misc-emblem.js",
        "/kruger-reveal.js",
        "/themes/kruger.css",
        "/assets/kruger.svg",
        "/anvil-reveal.js",
        "/themes/anvil.css",
        "/assets/anvil.svg",
        "/crusader-reveal.js",
        "/themes/crusader.css",
        "/assets/crusader.svg",
        "/assets/crusader-sky.webp",
        "/mirai-reveal.js",
        "/misc-reveal.js",
        "/themes/mirai.css",
        "/themes/misc.css",
        "/assets/mirai.svg",
        "/assets/misc.svg",
        "/assets/misc-white.svg",
        "/argo-rail.js",
        "/argo-reveal.js",
        "/themes/argo.css",
        "/assets/argo.svg",
        "/assets/argo-carriage.webp",
        "/assets/argo-wheel.webp",
        "/assets/argo-rail.webp",
        "/assets/origin-reveal-logo.webp",
        "/assets/ships/201.webp",
        "/assets/ships/315.webp",
        "/assets/ships/331.webp",
        "/assets/ships/10005.webp",
        "/ship-model.js",
        "/ship-projection.js",
        "/assets/ships/catalog.js",
        "/assets/ships/140.webp",
        "/aegis-field.js",
        "/aegis-reveal.js",
        "/gatac-engrave.js",
        "/gatac-reveal.js",
        "/screen-wake.js",
        "/assets/screen-wake.mp4",
        "/assets/screen-wake.webm",
        "/themes/aegis.css",
        "/themes/gatac.css",
        "/themes/sdr-wide-gamut.css",
        "/themes/compact-ship.css",
        "/themes/theme-picker.css",
        "/assets/sc-logo-aegis.svg",
        "/assets/sc-logo-gatac.svg",
        "/drake-reveal.js",
        "/drake-reveal.css",
        "/themes/drake.css",
        "/assets/drake-mark.svg",
    ] {
        assert_eq!(request(display_addr, "GET", path, "").await.0, 200);
        assert_eq!(request(control_addr, "GET", path, "").await.0, 404);
    }
    for path in [
        "/assets/ships/unknown.webp",
        "/aegis-sequences.js",
        "/archive/intros/aegis-intercept.js",
    ] {
        assert_eq!(request(display_addr, "GET", path, "").await.0, 404);
    }
    let (status, _) = request(display_addr, "POST", "/api/source/forget", "{}").await;
    assert_eq!(status, 404);
    let (status, _) = request(display_addr, "GET", "/control.js", "").await;
    assert_eq!(status, 404);
    let (status, _) = request(display_addr, "GET", "/observer/", "").await;
    assert_eq!(status, 404);
    let (status, _) = request(display_addr, "POST", "/api/source/demo", "{}").await;
    assert_eq!(status, 404);
    let (status, _) = request(display_addr, "POST", "/api/source/disconnect", "{}").await;
    assert_eq!(status, 404);
    for path in ["/api/notifications", "/api/notifications/test"] {
        let (status, _) = request(display_addr, "POST", path, "{}").await;
        assert_eq!(status, 404);
    }
    let (status, _) = request(display_addr, "POST", "/api/settings", "{}").await;
    assert_eq!(status, 404);
    let (status, _) = request(display_addr, "POST", "/api/settings/sdr-wide-gamut", "{}").await;
    assert_eq!(status, 404);
    let (status, _) = request(display_addr, "POST", "/api/settings/server-debug", "{}").await;
    assert_eq!(status, 404);
    let (status, _) = request(display_addr, "POST", "/api/replay", "{}").await;
    assert_eq!(status, 404);
    let (status, _) = request(display_addr, "POST", "/api/recordings", "{}").await;
    assert_eq!(status, 404);
    let (status, body) = request(display_addr, "GET", "/api/session", "").await;
    assert_eq!(status, 200);
    assert!(!body.contains("/private/recordings"));
    assert!(!body.contains("sc-hub-2.local"));
    for path in ["/api/mdns-qr.svg", "/api/lan-qr.svg"] {
        assert_eq!(request(display_addr, "GET", path, "").await.0, 404);
        let (status, svg) = request(control_addr, "GET", path, "").await;
        assert_eq!(status, 200);
        assert!(svg.contains("<svg"));
    }
    assert_eq!(
        request(display_addr, "GET", "/apple-touch-icon.png", "")
            .await
            .0,
        200
    );
    assert!(body.contains(r#""presentation":{"sdr_wide_gamut":true}"#));
    let (status, body) = request(
        display_addr,
        "POST",
        "/api/actions/trigger",
        r#"{"action_name":""}"#,
    )
    .await;
    assert_eq!(status, 200);
    assert!(body.contains("action_name is required"));

    let (status, body) = request(control_addr, "GET", "/", "").await;
    assert_eq!(status, 200);
    assert!(body.contains("遥测控制面"));
    assert!(body.contains("sdr-toggle"));
    assert!(body.contains("demo-source"));
    let mut commands = hub.take_control_receiver().expect("control receiver");
    let (status, _) = request(control_addr, "POST", "/api/source/demo", "{}").await;
    assert_eq!(status, 200);
    assert!(matches!(commands.try_recv(), Ok(ControlCommand::Demo)));
    let (status, _) = request(control_addr, "GET", "/control.js", "").await;
    assert_eq!(status, 200);
    let (status, _) = request(control_addr, "GET", "/observer/", "").await;
    assert_eq!(status, 200);
    let (status, _) = request(control_addr, "GET", "/app.js", "").await;
    assert_eq!(status, 404);
    let (status, body) = request(control_addr, "GET", "/api/session", "").await;
    assert_eq!(status, 200);
    assert!(body.contains("/private/recordings"));

    display_task.abort();
    control_task.abort();
}

#[tokio::test]
async fn control_applies_settings_and_display_cannot_access_serial_ports() {
    let hub = UiHub::new();
    let mut commands = hub.take_control_receiver().expect("control receiver");
    let display_listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("display bind");
    let display_addr = display_listener.local_addr().expect("display addr");
    let display_task = tokio::spawn(serve_display(display_listener, hub.clone()));
    let control_listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("control bind");
    let control_addr = control_listener.local_addr().expect("control addr");
    let control_task = tokio::spawn(serve_control(control_listener, hub.clone()));

    let (status, _) = request(display_addr, "GET", "/api/serial/ports", "").await;
    assert_eq!(status, 404);
    let body = r#"{"display_port":23919,"telemetry_host":"localhost","telemetry_port":2943,"pad_tcp_enabled":true,"pad_port":4050,"pad_serial_enabled":true,"pad_serial_port":"COM7","pad_baud":115200,"record_directory":"captures","record_segment_mb":72,"sdr_wide_gamut":true}"#;
    let client =
        tokio::spawn(async move { request(control_addr, "POST", "/api/settings", body).await });
    let command = commands.recv().await.expect("settings command");
    match command {
        ControlCommand::UpdateSettings { settings, reply } => {
            assert_eq!(settings.display_port, 23919);
            assert_eq!(settings.telemetry_host, "localhost");
            assert_eq!(settings.telemetry_port, 2943);
            assert!(settings.pad_tcp_enabled);
            assert_eq!(settings.pad_port, 4050);
            assert!(settings.pad_serial_enabled);
            assert_eq!(settings.pad_serial_port, "COM7");
            assert_eq!(settings.record_segment_mb, 72);
            assert!(settings.sdr_wide_gamut);
            reply.send(Ok(())).expect("reply");
        }
        _ => panic!("expected UpdateSettings"),
    }
    let (status, body) = client.await.expect("client");
    assert_eq!(status, 200);
    assert!(body.contains(r#""ok":true"#));

    let client = tokio::spawn(async move {
        request(
            control_addr,
            "POST",
            "/api/settings/sdr-wide-gamut",
            r#"{"enabled":true}"#,
        )
        .await
    });
    let command = commands.recv().await.expect("sdr command");
    match command {
        ControlCommand::SetWideGamut { enabled, reply } => {
            assert!(enabled);
            reply.send(Ok(())).expect("reply");
        }
        _ => panic!("expected SetWideGamut"),
    }
    let (status, body) = client.await.expect("client");
    assert_eq!(status, 200);
    assert!(body.contains(r#""ok":true"#));

    let client = tokio::spawn(async move {
        request(
            control_addr,
            "POST",
            "/api/settings/server-debug",
            r#"{"enabled":true}"#,
        )
        .await
    });
    let command = commands.recv().await.expect("debug command");
    match command {
        ControlCommand::SetServerDebug { enabled, reply } => {
            assert!(enabled);
            reply.send(Ok(())).expect("reply");
        }
        _ => panic!("expected SetServerDebug"),
    }
    let (status, body) = client.await.expect("client");
    assert_eq!(status, 200);
    assert!(body.contains(r#""ok":true"#));

    let (status, _) = request(
        control_addr,
        "POST",
        "/api/settings",
        r#"{"display_port":0}"#,
    )
    .await;
    assert_eq!(status, 400);
    display_task.abort();
    control_task.abort();
}

#[tokio::test]
async fn control_uploads_jsonl_recordings_and_display_cannot() {
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("clock")
        .as_nanos();
    let upload_dir =
        std::env::temp_dir().join(format!("sc-pad-upload-{}-{nonce}", std::process::id()));
    let hub = UiHub::new();
    let display_listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("display bind");
    let display_addr = display_listener.local_addr().expect("display addr");
    let display_task = tokio::spawn(serve_display(display_listener, hub.clone()));
    let control_listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("control bind");
    let control_addr = control_listener.local_addr().expect("control addr");
    let control_task = tokio::spawn(serve_control(control_listener, hub.clone()));

    let directory = upload_dir.to_string_lossy();
    let upload_route =
        format!("/api/recordings/upload?directory={directory}&filename=uploaded.jsonl");
    let (status, _) = request(display_addr, "POST", &upload_route, "{}\n").await;
    assert_eq!(status, 404);
    assert!(!upload_dir.join("uploaded.jsonl").exists());

    let (status, body) = request(control_addr, "POST", &upload_route, "{}\n").await;
    assert_eq!(status, 200);
    assert!(body.contains("\"ok\":true"));
    assert!(body.contains("uploaded.jsonl"));
    assert_eq!(
        fs::read_to_string(upload_dir.join("uploaded.jsonl")).expect("uploaded file"),
        "{}\n"
    );

    let (status, body) = request(control_addr, "POST", &upload_route, "{}\n").await;
    assert_eq!(status, 409);
    assert!(body.contains("同名文件"));

    let rejected_route =
        format!("/api/recordings/upload?directory={directory}&filename=..%2Fescape.jsonl");
    let (status, _) = request(control_addr, "POST", &rejected_route, "{}\n").await;
    assert_eq!(status, 400);
    assert!(!upload_dir.join("escape.jsonl").exists());

    display_task.abort();
    control_task.abort();
    fs::remove_dir_all(upload_dir).expect("cleanup");
}
