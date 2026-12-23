use serde_json::Value;

use super::ReplayStage;

#[derive(Clone, Default)]
struct ReplayContext {
    game_state: String,
    locomotion: String,
    seat_name: String,
    vehicle_name: String,
    vehicle_class: String,
    landed: Option<bool>,
    gear: String,
    door_open: String,
    door_lock: String,
    quantum_state: String,
    spool_ratio: f64,
    calibration_ratio: f64,
    operator_mode: String,
    coupled: Option<bool>,
    cruise: Option<bool>,
    hull: Option<f64>,
}

#[derive(Default)]
pub(super) struct StageDetector {
    stages: Vec<ReplayStage>,
    previous: Option<ReplayContext>,
    base_time: Option<u64>,
}

impl StageDetector {
    pub(super) fn observe(&mut self, index: usize, received_at: u64, snapshot: &Value) {
        let context = context_from_snapshot(snapshot);
        let base = *self.base_time.get_or_insert(received_at);
        let offset_ms = received_at.saturating_sub(base);
        if self.previous.is_none() {
            let label = if context.locomotion == "SEATED" && !context.vehicle_name.is_empty() {
                format!(
                    "录制开始 · {} · {}",
                    vehicle_label(&context.vehicle_name),
                    seat_label(&context.seat_name)
                )
            } else {
                "录制开始".to_string()
            };
            self.add(index, offset_ms, label, "start");
            self.previous = Some(context);
            return;
        }

        let previous = self.previous.as_ref().expect("checked above");
        let mut changes: Vec<(String, &'static str)> = Vec::new();

        if context.game_state != previous.game_state && !context.game_state.is_empty() {
            match context.game_state.as_str() {
                "IN_GAME" => changes.push(("进入游戏".into(), "game")),
                "FRONT_END" => changes.push(("离开游戏 · 主菜单".into(), "game")),
                _ => changes.push((format!("游戏状态 · {}", context.game_state), "game")),
            }
        }

        let seated = context.locomotion == "SEATED";
        let was_seated = previous.locomotion == "SEATED";
        let same_vehicle = !context.vehicle_name.is_empty()
            && context.vehicle_name == previous.vehicle_name
            && context.vehicle_class == previous.vehicle_class;
        if seated && !was_seated {
            let label = if context.vehicle_name.is_empty() {
                "上座位".into()
            } else {
                format!(
                    "上座位 · {} · {}",
                    vehicle_label(&context.vehicle_name),
                    seat_label(&context.seat_name)
                )
            };
            changes.push((label, "seat-enter"));
        } else if seated && was_seated && !context.vehicle_name.is_empty() {
            if previous.vehicle_name.is_empty() {
                changes.push((
                    format!(
                        "仪表接通 · {} · {}",
                        vehicle_label(&context.vehicle_name),
                        seat_label(&context.seat_name)
                    ),
                    "vehicle-ready",
                ));
            } else if !same_vehicle {
                changes.push((
                    format!("更换载具 · {}", vehicle_label(&context.vehicle_name)),
                    "vehicle",
                ));
            } else if context.seat_name != previous.seat_name {
                changes.push((
                    format!("换座 · {}", seat_label(&context.seat_name)),
                    "seat-change",
                ));
            }
        } else if !context.locomotion.is_empty()
            && !seated
            && previous.locomotion != context.locomotion
        {
            if was_seated {
                changes.push((
                    format!("下座位 · {}", locomotion_label(&context.locomotion)),
                    "seat-leave",
                ));
            }
            if previous.locomotion != "EVA" && context.locomotion == "EVA" {
                changes.push(("进入 EVA".into(), "eva"));
            } else if previous.locomotion == "EVA" && context.locomotion != "EVA" {
                changes.push((
                    format!("退出 EVA · {}", locomotion_label(&context.locomotion)),
                    "eva",
                ));
            }
        }

        // First readings after boarding are a baseline, not a burst of actions.
        if same_vehicle && seated {
            match (previous.landed, context.landed) {
                (Some(true), Some(false)) => changes.push(("起飞".into(), "takeoff")),
                (Some(false), Some(true)) => changes.push(("着陆".into(), "landing")),
                _ => {}
            }
            if !context.gear.is_empty() && context.gear != previous.gear {
                changes.push((gear_label(&context.gear).into(), "gear"));
            }
            if context.door_open != previous.door_open && !context.door_open.is_empty() {
                changes.push((door_open_label(&context.door_open).into(), "door"));
            }
            if context.door_lock != previous.door_lock && !context.door_lock.is_empty() {
                changes.push((door_lock_label(&context.door_lock).into(), "door-lock"));
            }

            if context.quantum_state != previous.quantum_state && !context.quantum_state.is_empty()
            {
                if previous.quantum_state == "COOLDOWN" {
                    changes.push(("量子冷却结束".into(), "quantum-cooled"));
                }
                if context.quantum_state == "TRAVELING" {
                    changes.push(("量子航行开始".into(), "quantum-travel"));
                } else if previous.quantum_state == "TRAVELING" {
                    changes.push(("量子航行结束".into(), "quantum-travel-end"));
                }
                if context.quantum_state == "COOLDOWN" {
                    changes.push(("量子冷却开始".into(), "quantum-cooling"));
                }
            }
            if previous.spool_ratio <= 0.0 && context.spool_ratio > 0.0 {
                changes.push(("量子预热开始".into(), "quantum-spool"));
            } else if previous.spool_ratio < 0.999 && context.spool_ratio >= 0.999 {
                changes.push(("量子预热完成".into(), "quantum-spooled"));
            }
            if previous.calibration_ratio <= 0.0 && context.calibration_ratio > 0.0 {
                changes.push(("量子校准开始".into(), "quantum-calibration"));
            } else if previous.calibration_ratio < 0.999 && context.calibration_ratio >= 0.999 {
                changes.push(("量子校准完成".into(), "quantum-calibrated"));
            }

            if context.operator_mode != previous.operator_mode && !context.operator_mode.is_empty()
            {
                let label = match context.operator_mode.as_str() {
                    "QUANTUM_NAVIGATION" => Some(("量子模式开启".to_string(), "quantum-on")),
                    "SCANNING" => Some(("扫描模式".to_string(), "operator-mode")),
                    "MISSILE" => Some(("导弹模式".to_string(), "operator-mode")),
                    "MINING" => Some(("采矿模式".to_string(), "operator-mode")),
                    "SALVAGE" => Some(("打捞模式".to_string(), "operator-mode")),
                    "COMBAT" if !previous.operator_mode.is_empty() => {
                        Some(("战斗模式".to_string(), "operator-mode"))
                    }
                    _ => None,
                };
                if let Some(change) = label {
                    changes.push(change);
                }
            }
            if context.coupled != previous.coupled {
                if let Some(enabled) = context.coupled {
                    changes.push((
                        if enabled {
                            "耦合开启"
                        } else {
                            "耦合关闭"
                        }
                        .into(),
                        "ifcs",
                    ));
                }
            }
            if context.cruise != previous.cruise {
                if let Some(enabled) = context.cruise {
                    changes.push((
                        if enabled {
                            "定速巡航开启"
                        } else {
                            "定速巡航关闭"
                        }
                        .into(),
                        "cruise",
                    ));
                }
            }
            if let (Some(previous_hull), Some(current_hull)) = (previous.hull, context.hull) {
                if previous_hull > 0.0 && current_hull <= 0.001 {
                    changes.push(("飞船损毁".into(), "vehicle-destroyed"));
                }
            }
        }
        // Keep primary navigation points discoverable if several events share one frame.
        changes.sort_by_key(|(_, kind)| {
            !matches!(
                *kind,
                "quantum-travel" | "quantum-travel-end" | "takeoff" | "landing"
            )
        });
        for (label, kind) in changes {
            self.add(index, offset_ms, label, kind);
        }
        self.previous = Some(context);
    }

    fn add(&mut self, index: usize, offset_ms: u64, label: String, kind: &'static str) {
        if let Some(previous) = self.stages.last_mut().filter(|stage| stage.index == index) {
            if !previous.label.split(" · ").any(|part| part == label) {
                previous.label.push_str(" · ");
                previous.label.push_str(&label);
            }
            return;
        }
        self.stages.push(ReplayStage {
            index,
            offset_ms,
            label,
            kind: kind.to_string(),
        });
    }

    pub(super) fn finish(mut self) -> Vec<ReplayStage> {
        if self.stages.is_empty() {
            self.stages.push(ReplayStage {
                index: 0,
                offset_ms: 0,
                label: "录制开始".into(),
                kind: "start".into(),
            });
        }
        self.stages
    }
}

fn context_from_snapshot(snapshot: &Value) -> ReplayContext {
    let actor_state = snapshot.pointer("/actor/state");
    let vehicle = snapshot.get("vehicle");
    let flight = vehicle.and_then(|value| value.get("flight"));
    let settings = flight.and_then(|value| value.get("settings"));
    ReplayContext {
        game_state: text(snapshot.pointer("/game/state")),
        locomotion: text(actor_state.and_then(|value| value.get("locomotion"))),
        seat_name: text(actor_state.and_then(|value| value.get("seat_name"))),
        vehicle_name: text(vehicle.and_then(|value| value.get("name"))),
        vehicle_class: text(vehicle.and_then(|value| value.get("class_name"))),
        landed: flight
            .and_then(|v| v.pointer("/state/is_landed"))
            .and_then(Value::as_bool),
        gear: text(flight.and_then(|value| value.pointer("/state/gear"))),
        door_open: text(vehicle.and_then(|value| value.pointer("/doors/open_state"))),
        door_lock: text(vehicle.and_then(|value| value.pointer("/doors/lock_state"))),
        quantum_state: text(vehicle.and_then(|value| value.pointer("/quantum_travel/state"))),
        spool_ratio: number(vehicle.and_then(|value| value.pointer("/quantum_travel/spool_ratio")))
            .unwrap_or(0.0),
        calibration_ratio: number(
            vehicle.and_then(|value| value.pointer("/quantum_travel/calibration_ratio")),
        )
        .unwrap_or(0.0),
        operator_mode: text(actor_state.and_then(|value| value.get("operator_mode"))),
        coupled: availability(settings.and_then(|value| value.get("ifcs_coupled"))),
        cruise: availability(settings.and_then(|value| value.get("ifcs_cruise_mode"))),
        hull: number(vehicle.and_then(|value| value.get("health"))),
    }
}

fn text(value: Option<&Value>) -> String {
    value
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

fn number(value: Option<&Value>) -> Option<f64> {
    value.and_then(Value::as_f64)
}

fn availability(value: Option<&Value>) -> Option<bool> {
    let value = value?;
    value
        .get("active")
        .and_then(Value::as_bool)
        .or_else(|| value.get("enabled").and_then(Value::as_bool))
}

fn vehicle_label(name: &str) -> String {
    name.lines().next().unwrap_or(name).trim().to_string()
}

fn seat_label(name: &str) -> String {
    if name.contains("TractorLeft") {
        "左牵引位".into()
    } else if name.contains("TractorRight") {
        "右牵引位".into()
    } else if name.contains("Turret") {
        "炮塔".into()
    } else if name.contains("Pilot") || name.contains("SeatDash") {
        "驾驶座".into()
    } else {
        "座位".into()
    }
}

fn locomotion_label(locomotion: &str) -> &'static str {
    match locomotion {
        "ON_FOOT" => "步行",
        "EVA" => "EVA",
        "SEATED" => "在座",
        _ => "离开座位",
    }
}

fn gear_label(state: &str) -> &'static str {
    match state {
        "DEPLOYING" => "起落架放下中",
        "DEPLOYED" => "起落架已放下",
        "RETRACTING" => "起落架收起中",
        "RETRACTED" => "起落架已收起",
        _ => "起落架状态变化",
    }
}

fn door_open_label(state: &str) -> &'static str {
    match state {
        "OPENING" => "舱门打开中",
        "OPENED" => "舱门已打开",
        "CLOSING" => "舱门关闭中",
        "CLOSED" => "舱门已关闭",
        _ => "舱门状态变化",
    }
}

fn door_lock_label(state: &str) -> &'static str {
    match state {
        "LOCKED" => "舱门已锁定",
        "UNLOCKED" => "舱门已解锁",
        _ => "舱门锁状态变化",
    }
}
