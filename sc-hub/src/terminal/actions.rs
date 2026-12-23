use serde_json::Value;

use super::protocol::{
    ACTION_COUPLED_TOGGLE, ACTION_CRUISE_TOGGLE, ACTION_DOOR_TOGGLE, ACTION_ENGINE_POWER_TOGGLE,
    ACTION_EXTRACTION_MODE, ACTION_GEAR_TOGGLE, ACTION_LIGHTS_TOGGLE, ACTION_MASTER_POWER_TOGGLE,
    ACTION_MISSILE_MODE, ACTION_QUANTUM_TOGGLE, ACTION_REQUEST_HANGAR, ACTION_SHIELD_POWER_TOGGLE,
    ACTION_WEAPON_POWER_TOGGLE,
};
use crate::{
    hub::UiHub,
    keyboard::{self, Hotkey},
};

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum ActionSource {
    TcpSimulator,
    SerialDevice,
}

pub(super) async fn handle_action(hub: &UiHub, action: u16, request_id: u32, source: ActionSource) {
    if source == ActionSource::SerialDevice && device_hid_handles(action) {
        eprintln!(
            "Terminal action #{request_id}: {} handled by device native USB HID",
            device_hid_action_name(action)
        );
        return;
    }

    match action {
        ACTION_MISSILE_MODE => {
            if let Err(error) = keyboard_input_available(hub).await {
                eprintln!("Terminal action #{request_id}: missile mode skipped: {error}");
                return;
            }
            log_hotkey_action(request_id, Hotkey::MissileMode);
            return;
        }
        ACTION_CRUISE_TOGGLE => {
            if let Err(error) = keyboard_input_available(hub).await {
                eprintln!("Terminal action #{request_id}: cruise toggle skipped: {error}");
                return;
            }
            log_hotkey_action(request_id, Hotkey::CruiseToggle);
            return;
        }
        _ => {}
    }

    let operator_mode = current_operator_mode(hub).await.unwrap_or_default();
    let action_name = match action {
        ACTION_GEAR_TOGGLE => Some("v_toggle_landing_system"),
        ACTION_LIGHTS_TOGGLE => Some("v_lights"),
        ACTION_COUPLED_TOGGLE => Some("v_ifcs_vector_decoupling_toggle"),
        ACTION_DOOR_TOGGLE => Some("v_toggle_all_doors"),
        ACTION_QUANTUM_TOGGLE => Some(quantum_action_name(&operator_mode)),
        ACTION_EXTRACTION_MODE => Some(if operator_mode == "MINING" {
            "v_set_salvage_mode"
        } else {
            "v_set_mining_mode"
        }),
        ACTION_REQUEST_HANGAR => Some("v_atc_request"),
        ACTION_MASTER_POWER_TOGGLE => Some("v_power_toggle"),
        ACTION_SHIELD_POWER_TOGGLE => Some("v_power_toggle_shields"),
        ACTION_ENGINE_POWER_TOGGLE => Some("v_power_toggle_thrusters"),
        ACTION_WEAPON_POWER_TOGGLE => Some("v_power_toggle_weapons"),
        _ => {
            eprintln!("Terminal action #{request_id} rejected: unknown action id {action}");
            return;
        }
    };

    let Some(action_name) = action_name else {
        return;
    };

    match hub.trigger_action(action_name, None).await {
        Ok(status) => eprintln!("Terminal action #{request_id}: {action_name} -> {status}"),
        Err(error) => eprintln!("Terminal action #{request_id}: {action_name} failed: {error}"),
    }
}

pub(super) async fn keyboard_input_available(hub: &UiHub) -> Result<(), &'static str> {
    let (_, meta, status) = hub.terminal_snapshot().await;
    if meta.get("source").and_then(Value::as_str) == Some("mock") {
        return Err("mock telemetry does not drive live keyboard input");
    }
    if matches!(
        status.get("code").and_then(Value::as_str),
        Some("connected" | "stale")
    ) {
        Ok(())
    } else {
        Err("game telemetry is not connected")
    }
}

pub async fn send_web_hotkey(hub: &UiHub, name: &str) -> Result<(), String> {
    let hotkey = match name {
        "missile" => Hotkey::MissileMode,
        "cruise" => Hotkey::CruiseToggle,
        _ => return Err(format!("未知快捷键动作: {name}")),
    };
    keyboard_input_available(hub).await?;
    static WEB_KEYBOARD: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let guard = WEB_KEYBOARD.try_lock().map_err(|_| "快捷键正在执行")?;
    tokio::task::spawn_blocking(move || {
        let _guard = guard;
        keyboard::send(hotkey)
    })
    .await
    .map_err(|error| error.to_string())??;
    eprintln!("Web hotkey: {}", hotkey.description());
    Ok(())
}

fn log_hotkey_action(request_id: u32, hotkey: Hotkey) {
    match keyboard::send(hotkey) {
        Ok(()) => eprintln!(
            "Terminal action #{request_id}: {} -> Ok",
            hotkey.description()
        ),
        Err(error) => eprintln!(
            "Terminal action #{request_id}: {} failed: {error}",
            hotkey.description()
        ),
    }
}

pub(super) fn quantum_action_name(operator_mode: &str) -> &'static str {
    if operator_mode == "QUANTUM_NAVIGATION" {
        "v_toggle_qdrive_engagement"
    } else {
        "v_set_quantum_mode"
    }
}

fn device_hid_handles(action: u16) -> bool {
    matches!(
        action,
        ACTION_MISSILE_MODE | ACTION_CRUISE_TOGGLE | ACTION_QUANTUM_TOGGLE
    )
}

fn device_hid_action_name(action: u16) -> &'static str {
    match action {
        ACTION_MISSILE_MODE => "MISSILE",
        ACTION_CRUISE_TOGGLE => "CRUISE",
        ACTION_QUANTUM_TOGGLE => "QUANTUM",
        _ => "UNKNOWN",
    }
}

async fn current_operator_mode(hub: &UiHub) -> Option<String> {
    let (state, _, _) = hub.terminal_snapshot().await;
    state
        .get("actor")
        .and_then(|actor| actor.get("state"))
        .and_then(|state| state.get("operator_mode"))
        .and_then(Value::as_str)
        .map(str::to_owned)
}
