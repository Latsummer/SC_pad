use sc_telemetry_client::TrackedContract;
use sc_telemetry_proto::v1::{
    countermeasures::CountermeasureType,
    game_event::GameEventType,
    vehicle_annunciator::AnnunciatorState,
    vehicle_door_state::{DoorLockState, DoorOpenState},
    ActorCrewRole, ActorEnvironment, ActorFrame, ActorLocomotionState, ActorOperatorMode,
    ActorVitals, Availability, AxisFeedback, ContractDetails, FeedbackAxes, ForceFeedbackFrame,
    GameDebugInfo, GameFrame, GameState, Gauge, LocationName, QuantumTravelState,
    TelemetryStreamResponse, TurretFrame, VehicleAnnunciator, VehicleComponentDeploymentState,
    VehicleDoorState, VehicleFlight, VehicleFlightInstruments, VehicleFlightSettings,
    VehicleFlightState, VehicleFrame, VehicleMasterMode, VehiclePowerState, VehicleQuantumTravel,
    VehicleShields, VehicleState, VehicleType, WeaponsFrame,
};
use serde_json::{json, Map, Value};

macro_rules! enum_label {
    ($value:expr, $ty:ty, $prefix:literal) => {{
        match <$ty>::try_from($value) {
            Ok(value) => value
                .as_str_name()
                .strip_prefix($prefix)
                .unwrap_or_else(|| value.as_str_name())
                .to_owned(),
            Err(_) => format!("UNKNOWN({})", $value),
        }
    }};
}

fn number_f32(value: f32) -> Value {
    if value.is_finite() {
        json!((f64::from(value) * 1000.0).round() / 1000.0)
    } else {
        Value::String(value.to_string())
    }
}

fn number_f64(value: f64) -> Value {
    if value.is_finite() {
        json!((value * 1000.0).round() / 1000.0)
    } else {
        Value::String(value.to_string())
    }
}

fn radar_altitude_json(value: f32) -> Value {
    if value.is_finite() && value.abs() < f32::MAX {
        number_f32(value)
    } else {
        Value::Null
    }
}

fn gauge_json(gauge: &Gauge) -> Value {
    json!({
        "current": number_f32(gauge.current),
        "max": number_f32(gauge.max),
    })
}

fn availability_json(availability: &Availability) -> Value {
    json!({
        "enabled": availability.enabled,
        "active": availability.active,
    })
}

fn location_json(location: &LocationName) -> Value {
    json!({
        "id": location.id,
        "display_name": location.display_name,
    })
}

fn contract_details_json(details: &ContractDetails) -> Value {
    let mut value = Map::new();
    value.insert("contract_id".into(), json!(details.contract_id));
    value.insert("title".into(), json!(details.title));
    value.insert("giver_name".into(), json!(details.giver_name));
    if let Some(objective) = &details.current_objective {
        value.insert(
            "current_objective".into(),
            json!({ "text": objective.text }),
        );
    }
    value.insert(
        "objectives_completed".into(),
        json!(details.objectives_completed),
    );
    value.insert("objectives_total".into(), json!(details.objectives_total));
    if let Some(ends_at) = details.ends_at_unix_ms {
        value.insert("ends_at_unix_ms".into(), json!(ends_at));
    }
    Value::Object(value)
}

fn game_json(game: &GameFrame) -> Value {
    let mut value = Map::new();
    value.insert(
        "state".into(),
        json!(enum_label!(game.state, GameState, "GAME_STATE_")),
    );
    value.insert("menu_open".into(), json!(game.menu_open));
    value.insert("game_mode".into(), json!(game.game_mode));
    if let Some(debug) = &game.debug {
        value.insert("debug".into(), debug_json(debug));
    }
    Value::Object(value)
}

fn debug_json(debug: &GameDebugInfo) -> Value {
    let mut value = Map::new();
    value.insert("fps".into(), number_f32(debug.fps));
    value.insert("frame_time_ms".into(), number_f32(debug.frame_time_ms));
    value.insert("main_thread_ms".into(), number_f32(debug.main_thread_ms));
    value.insert(
        "render_thread_ms".into(),
        number_f32(debug.render_thread_ms),
    );
    if let Some(gpu_ms) = debug.gpu_ms {
        value.insert("gpu_ms".into(), number_f32(gpu_ms));
    }
    if let Some(vram) = &debug.vram {
        value.insert(
            "vram".into(),
            json!({
                "used_mb": vram.used_mb,
                "budget_mb": vram.budget_mb,
            }),
        );
    }
    if let Some(network) = &debug.network {
        value.insert(
            "network".into(),
            json!({
                "ping_ms": number_f32(network.ping_ms),
                "packet_loss_percent": number_f32(network.packet_loss_percent),
                "bits_per_second_in": network.bits_per_second_in,
                "bits_per_second_out": network.bits_per_second_out,
            }),
        );
    }
    if let Some(server) = &debug.server {
        value.insert(
            "server".into(),
            json!({
                "fps": number_f32(server.fps),
                "min_frame_time_ms": number_f32(server.min_frame_time_ms),
                "max_frame_time_ms": number_f32(server.max_frame_time_ms),
                "hitch_count": server.hitch_count,
            }),
        );
    }
    value.insert(
        "universe_time_unix_ms".into(),
        json!(debug.universe_time_unix_ms),
    );
    if let Some(shard_id) = &debug.shard_id {
        value.insert("shard_id".into(), json!(shard_id));
    }
    if let Some(shard_name) = &debug.shard_name {
        value.insert("shard_name".into(), json!(shard_name));
    }
    Value::Object(value)
}

fn actor_json(actor: &ActorFrame, contract: Option<&TrackedContract>) -> Value {
    let mut value = Map::new();
    if let Some(vitals) = &actor.vitals {
        value.insert("vitals".into(), vitals_json(vitals));
    }
    if let Some(state) = &actor.state {
        value.insert("state".into(), actor_state_json(state, contract));
    }
    if let Some(environment) = &actor.environment {
        value.insert("environment".into(), environment_json(environment));
    }
    Value::Object(value)
}

fn vitals_json(vitals: &ActorVitals) -> Value {
    let mut value = Map::new();
    if let Some(health) = &vitals.health {
        value.insert("health".into(), gauge_json(health));
    }
    if let Some(oxygen) = &vitals.oxygen {
        value.insert("oxygen".into(), gauge_json(oxygen));
    }
    if let Some(hunger) = &vitals.hunger {
        value.insert("hunger".into(), gauge_json(hunger));
    }
    if let Some(thirst) = &vitals.thirst {
        value.insert("thirst".into(), gauge_json(thirst));
    }
    if let Some(temperature) = &vitals.body_temperature {
        value.insert("body_temperature".into(), gauge_json(temperature));
    }
    value.insert("heart_rate".into(), number_f32(vitals.heart_rate));
    value.insert("gravity".into(), number_f32(vitals.gravity));
    value.insert("pressure".into(), number_f32(vitals.pressure));
    value.insert(
        "intoxication_level".into(),
        json!(vitals.intoxication_level),
    );
    Value::Object(value)
}

fn actor_state_json(
    state: &sc_telemetry_proto::v1::ActorState,
    contract: Option<&TrackedContract>,
) -> Value {
    let mut value = Map::new();
    value.insert(
        "locomotion".into(),
        json!(enum_label!(
            state.locomotion,
            ActorLocomotionState,
            "ACTOR_LOCOMOTION_STATE_"
        )),
    );
    value.insert(
        "crew_role".into(),
        json!(enum_label!(
            state.crew_role,
            ActorCrewRole,
            "ACTOR_CREW_ROLE_"
        )),
    );
    value.insert("seat_name".into(), json!(state.seat_name));
    value.insert("uec_balance".into(), json!(state.uec_balance));
    if let Some(operator_mode) = state.operator_mode {
        value.insert(
            "operator_mode".into(),
            json!(enum_label!(
                operator_mode,
                ActorOperatorMode,
                "ACTOR_OPERATOR_MODE_"
            )),
        );
    }
    if let Some(location) = &state.location {
        value.insert(
            "location".into(),
            json!({
                "hierarchy": location.hierarchy.iter().map(location_json).collect::<Vec<_>>(),
                "jurisdiction": location.jurisdiction.as_ref().map(location_json),
                "armistice_zone": location.armistice_zone,
            }),
        );
    }
    if let Some(contract) = contract {
        let mut contracted = Map::new();
        contracted.insert("revision".into(), json!(contract.revision));
        contracted.insert("pending".into(), json!(contract.pending()));
        if let Some(details) = &contract.details {
            contracted.insert("details".into(), contract_details_json(details));
        }
        value.insert("tracked_contract".into(), Value::Object(contracted));
    }
    value.insert("crime_stat".into(), json!(state.crime_stat));
    value.insert("player_name".into(), json!(state.player_name));
    Value::Object(value)
}

fn environment_json(environment: &ActorEnvironment) -> Value {
    json!({
        "external_temperature": number_f32(environment.external_temperature),
        "ambient_radiation_rate": number_f32(environment.ambient_radiation_rate),
        "breathable_atmosphere": environment.breathable_atmosphere,
    })
}

fn vehicle_json(vehicle: &VehicleFrame) -> Option<Value> {
    vehicle.state.as_ref().map(vehicle_state_json)
}

fn vehicle_state_json(state: &VehicleState) -> Value {
    let mut value = Map::new();
    value.insert("name".into(), json!(state.name));
    value.insert("class_name".into(), json!(state.class_name));
    value.insert("manufacturer".into(), json!(state.manufacturer));
    value.insert(
        "type".into(),
        json!(enum_label!(state.r#type, VehicleType, "VEHICLE_TYPE_")),
    );
    value.insert("lights_enabled".into(), json!(state.lights_enabled));
    if let Some(doors) = &state.doors {
        value.insert("doors".into(), doors_json(doors));
    }
    if let Some(annunciators) = &state.annunciators {
        value.insert("annunciators".into(), annunciators_json(annunciators));
    }
    if let Some(flight) = &state.flight {
        value.insert("flight".into(), flight_json(flight));
    }
    if let Some(power) = &state.power {
        value.insert("power".into(), power_json(power));
    }
    if let Some(shields) = &state.shields {
        value.insert("shields".into(), shields_json(shields));
    }
    if let Some(health) = state.health {
        value.insert("health".into(), number_f32(health));
    }
    if let Some(master_mode) = &state.master_mode {
        value.insert(
            "master_mode".into(),
            json!({
                "mode": enum_label!(master_mode.mode, VehicleMasterMode, "VEHICLE_MASTER_MODE_"),
                "spooled": master_mode.spooled,
            }),
        );
    }
    if let Some(quantum_travel) = &state.quantum_travel {
        value.insert("quantum_travel".into(), quantum_travel_json(quantum_travel));
    }
    Value::Object(value)
}

fn doors_json(doors: &VehicleDoorState) -> Value {
    json!({
        "open_state": enum_label!(doors.open_state, DoorOpenState, "DOOR_OPEN_STATE_"),
        "lock_state": enum_label!(doors.lock_state, DoorLockState, "DOOR_LOCK_STATE_"),
    })
}

fn annunciators_json(annunciators: &VehicleAnnunciator) -> Value {
    let label = |value: i32| enum_label!(value, AnnunciatorState, "ANNUNCIATOR_STATE_");
    json!({
        "pwr": label(annunciators.pwr),
        "wpn": label(annunciators.wpn),
        "thr": label(annunciators.thr),
        "shld": label(annunciators.shld),
        "cool": label(annunciators.cool),
        "qdrv": label(annunciators.qdrv),
        "radr": label(annunciators.radr),
        "prox": label(annunciators.prox),
        "hit": label(annunciators.hit),
        "misl": label(annunciators.misl),
    })
}

fn flight_json(flight: &VehicleFlight) -> Value {
    let mut value = Map::new();
    if let Some(state) = &flight.state {
        value.insert("state".into(), flight_state_json(state));
    }
    if let Some(settings) = &flight.settings {
        value.insert("settings".into(), flight_settings_json(settings));
    }
    if let Some(instruments) = &flight.instruments {
        value.insert("instruments".into(), instruments_json(instruments));
    }
    Value::Object(value)
}

fn flight_state_json(state: &VehicleFlightState) -> Value {
    let mut value = Map::new();
    value.insert("is_landed".into(), json!(state.is_landed));
    if let Some(gear) = state.gear {
        value.insert(
            "gear".into(),
            json!(enum_label!(
                gear,
                VehicleComponentDeploymentState,
                "VEHICLE_COMPONENT_DEPLOYMENT_STATE_"
            )),
        );
    }
    if let Some(vtol) = state.vtol {
        value.insert(
            "vtol".into(),
            json!(enum_label!(
                vtol,
                VehicleComponentDeploymentState,
                "VEHICLE_COMPONENT_DEPLOYMENT_STATE_"
            )),
        );
    }
    if let Some(transformation) = state.transformation {
        value.insert(
            "transformation".into(),
            json!(enum_label!(
                transformation,
                VehicleComponentDeploymentState,
                "VEHICLE_COMPONENT_DEPLOYMENT_STATE_"
            )),
        );
    }
    Value::Object(value)
}

fn flight_settings_json(settings: &VehicleFlightSettings) -> Value {
    let mut value = Map::new();
    let availability = [
        ("ifcs_coupled", settings.ifcs_coupled.as_ref()),
        ("ifcs_esp", settings.ifcs_esp.as_ref()),
        (
            "ifcs_gravity_compensation",
            settings.ifcs_gravity_compensation.as_ref(),
        ),
        ("ifcs_g_safe", settings.ifcs_g_safe.as_ref()),
        ("ifcs_cruise_mode", settings.ifcs_cruise_mode.as_ref()),
        ("ifcs_speed_limiter", settings.ifcs_speed_limiter.as_ref()),
        (
            "ifcs_proximity_assist",
            settings.ifcs_proximity_assist.as_ref(),
        ),
        (
            "ifcs_proximity_assist_landing",
            settings.ifcs_proximity_assist_landing.as_ref(),
        ),
        ("ifcs_stability", settings.ifcs_stability.as_ref()),
        ("ifcs_core", settings.ifcs_core.as_ref()),
        (
            "ifcs_wind_compensation",
            settings.ifcs_wind_compensation.as_ref(),
        ),
        (
            "ifcs_command_behaviour",
            settings.ifcs_command_behaviour.as_ref(),
        ),
    ];
    for (key, entry) in availability {
        if let Some(entry) = entry {
            value.insert(key.into(), availability_json(entry));
        }
    }
    value.insert(
        "ifcs_spacebreak_enables_boost".into(),
        json!(settings.ifcs_spacebreak_enables_boost),
    );
    value.insert(
        "advanced_hud_enabled_scm".into(),
        json!(settings.advanced_hud_enabled_scm),
    );
    value.insert(
        "advanced_hud_enabled_nav".into(),
        json!(settings.advanced_hud_enabled_nav),
    );
    value.insert(
        "advanced_hud_labels".into(),
        json!(settings.advanced_hud_labels),
    );
    value.insert(
        "course_prediction".into(),
        json!(settings.course_prediction),
    );
    value.insert(
        "ifcs_g_safe_disabled_by_boost".into(),
        json!(settings.ifcs_g_safe_disabled_by_boost),
    );
    value.insert(
        "flight_light_amplification".into(),
        json!(settings.flight_light_amplification),
    );
    Value::Object(value)
}

fn instruments_json(instruments: &VehicleFlightInstruments) -> Value {
    let mut value = Map::new();
    value.insert("speed".into(), number_f32(instruments.speed));
    value.insert(
        "hydrogen_fuel".into(),
        number_f32(instruments.hydrogen_fuel),
    );
    if let Some(quantum_fuel) = instruments.quantum_fuel {
        value.insert("quantum_fuel".into(), number_f32(quantum_fuel));
    }
    if let Some(g_meter) = &instruments.g_meter {
        value.insert("g_meter".into(), gauge_json(g_meter));
    }
    if let Some(boost) = &instruments.boost {
        value.insert(
            "boost".into(),
            json!({
                "engaged": boost.engaged,
                "output": number_f32(boost.output),
                "reserves": number_f32(boost.reserves),
                "critical": boost.critical,
            }),
        );
    }
    if let Some(altitude) = instruments.altitude {
        value.insert("altitude".into(), number_f32(altitude));
    }
    value.insert(
        "radar_altitude".into(),
        radar_altitude_json(instruments.radar_altitude),
    );
    value.insert(
        "vertical_speed_indicator".into(),
        number_f32(instruments.vertical_speed_indicator),
    );
    value.insert(
        "atmospheric_density".into(),
        number_f32(instruments.atmospheric_density),
    );
    value.insert("heading".into(), number_f32(instruments.heading));
    Value::Object(value)
}

fn power_json(power: &VehiclePowerState) -> Value {
    json!({
        "powerplants": power.powerplants,
        "engines": power.engines,
        "weapons": power.weapons,
        "coolers": power.coolers,
        "life_support": power.life_support,
        "gravity_generators": power.gravity_generators,
        "sensors": power.sensors,
        "shield_generators": power.shield_generators,
        "shield_emitters": power.shield_emitters,
    })
}

fn shields_json(shields: &VehicleShields) -> Value {
    json!({
        "level": number_f32(shields.level),
        "faces": shields.faces.iter().map(|value| number_f32(*value)).collect::<Vec<_>>(),
    })
}

fn quantum_travel_json(quantum_travel: &VehicleQuantumTravel) -> Value {
    let mut value = Map::new();
    value.insert(
        "state".into(),
        json!(enum_label!(
            quantum_travel.state,
            QuantumTravelState,
            "QUANTUM_TRAVEL_STATE_"
        )),
    );
    value.insert("spool_ratio".into(), number_f32(quantum_travel.spool_ratio));
    value.insert(
        "calibration_ratio".into(),
        number_f32(quantum_travel.calibration_ratio),
    );
    if let Some(destination) = &quantum_travel.destination {
        value.insert("destination".into(), location_json(destination));
    }
    if let Some(eta_seconds) = quantum_travel.eta_seconds {
        value.insert("eta_seconds".into(), number_f32(eta_seconds));
    }
    if let Some(remaining_distance_m) = quantum_travel.remaining_distance_m {
        value.insert(
            "remaining_distance_m".into(),
            number_f64(remaining_distance_m),
        );
    }
    Value::Object(value)
}

fn weapons_json(weapons: &WeaponsFrame) -> Value {
    let mut value = Map::new();
    if let Some(settings) = &weapons.settings {
        value.insert(
            "settings".into(),
            json!({
                "fallback_convergence_distance": settings.fallback_convergence_distance,
                "magnified_ui": settings.magnified_ui,
                "precision_lines": settings.precision_lines,
                "staggered_fire": settings.staggered_fire,
                "use_lag_pips": settings.use_lag_pips,
                "use_single_pips": settings.use_single_pips,
                "use_fading_pips": settings.use_fading_pips,
                "gimbals_locked": settings.gimbals_locked,
            }),
        );
    }
    value.insert("preset_index".into(), json!(weapons.preset_index));
    value.insert("preset_name".into(), json!(weapons.preset_name));
    value.insert(
        "weapons".into(),
        Value::Array(
            weapons
                .weapons
                .iter()
                .map(|weapon| {
                    json!({
                        "name": weapon.name,
                        "is_powered": weapon.is_powered,
                        "ready_to_fire": weapon.ready_to_fire,
                        "contained_in_preset": weapon.contained_in_preset,
                    })
                })
                .collect(),
        ),
    );
    value.insert(
        "countermeasures".into(),
        Value::Array(
            weapons
                .countermeasures
                .iter()
                .map(|countermeasure| {
                    json!({
                        "type": enum_label!(
                            countermeasure.r#type,
                            CountermeasureType,
                            "COUNTERMEASURE_TYPE_"
                        ),
                        "amount": countermeasure.amount,
                    })
                })
                .collect(),
        ),
    );
    Value::Object(value)
}

fn axes_json(axes: Option<&FeedbackAxes>) -> Value {
    let mut value = Map::new();
    if let Some(axes) = axes {
        let axis = |entry: Option<&AxisFeedback>| {
            entry.map(|axis| {
                json!({
                    "resistance": number_f32(axis.resistance),
                    "damping": number_f32(axis.damping),
                })
            })
        };
        if let Some(x) = axis(axes.x.as_ref()) {
            value.insert("x".into(), x);
        }
        if let Some(y) = axis(axes.y.as_ref()) {
            value.insert("y".into(), y);
        }
        if let Some(z) = axis(axes.z.as_ref()) {
            value.insert("z".into(), z);
        }
    }
    Value::Object(value)
}

fn force_feedback_json(force_feedback: &ForceFeedbackFrame) -> Value {
    json!({
        "angular": axes_json(force_feedback.angular.as_ref()),
        "linear": axes_json(force_feedback.linear.as_ref()),
        "gunfire": number_f32(force_feedback.gunfire),
        "stick_shaker": number_f32(force_feedback.stick_shaker),
    })
}

fn turret_json(turret: &TurretFrame) -> Value {
    json!({
        "light_amplification": turret.light_amplification,
    })
}

pub fn frame_events(frame: &TelemetryStreamResponse, received_at_unix_ms: u64) -> Vec<Value> {
    let sequence = frame.header.as_ref().map(|header| header.sequence);
    frame
        .events
        .as_ref()
        .map(|events| {
            events
                .events
                .iter()
                .map(|event| {
                    json!({
                        "received_at_unix_ms": received_at_unix_ms,
                        "sequence": sequence,
                        "type": enum_label!(
                            event.r#type,
                            GameEventType,
                            "GAME_EVENT_TYPE_"
                        ),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

pub fn snapshot_json(
    frame: &TelemetryStreamResponse,
    contract: Option<&TrackedContract>,
    recent_events: &[Value],
) -> Value {
    let mut value = Map::new();
    if let Some(game) = &frame.game {
        value.insert("game".into(), game_json(game));
    }
    if let Some(actor) = &frame.actor {
        value.insert("actor".into(), actor_json(actor, contract));
    }
    if let Some(vehicle) = &frame.vehicle {
        if let Some(vehicle) = vehicle_json(vehicle) {
            value.insert("vehicle".into(), vehicle);
        }
    }
    if let Some(weapons) = &frame.weapons {
        value.insert("weapons".into(), weapons_json(weapons));
    }
    if !recent_events.is_empty() {
        value.insert("events".into(), json!({ "recent": recent_events }));
    }
    if let Some(force_feedback) = &frame.force_feedback {
        value.insert("force_feedback".into(), force_feedback_json(force_feedback));
    }
    if let Some(turret) = &frame.turret {
        value.insert("turret".into(), turret_json(turret));
    }
    Value::Object(value)
}

pub fn meta_json(
    frame: Option<&TelemetryStreamResponse>,
    source: &str,
    received_at_unix_ms: Option<u64>,
) -> Value {
    let header = frame.and_then(|frame| frame.header.as_ref());
    json!({
        "source": source,
        "sdk_version": "sc-5.0.4",
        "received_at_unix_ms": received_at_unix_ms,
        "sequence": header.map(|header| header.sequence),
        "game_time_unix_ms": header.map(|header| header.game_time_unix_ms),
    })
}

pub fn merge_patch(previous: &Value, current: &Value) -> Option<Value> {
    match (previous, current) {
        (Value::Object(previous), Value::Object(current)) => {
            let mut patch = Map::new();
            for (key, current_value) in current {
                match previous.get(key) {
                    Some(previous_value) => {
                        if let Some(nested) = merge_patch(previous_value, current_value) {
                            patch.insert(key.clone(), nested);
                        }
                    }
                    None => {
                        patch.insert(key.clone(), current_value.clone());
                    }
                }
            }
            for key in previous.keys() {
                if !current.contains_key(key) {
                    patch.insert(key.clone(), Value::Null);
                }
            }
            (!patch.is_empty()).then_some(Value::Object(patch))
        }
        _ => (previous != current).then(|| current.clone()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sc_telemetry_proto::v1::{GameFrame, TelemetryStreamResponse, VehiclePowerState};

    fn frame() -> TelemetryStreamResponse {
        TelemetryStreamResponse {
            game: Some(GameFrame {
                state: GameState::InGame as i32,
                game_mode: "SC_Default".into(),
                ..GameFrame::default()
            }),
            ..TelemetryStreamResponse::default()
        }
    }

    #[test]
    fn identical_frames_do_not_produce_a_patch() {
        let first = snapshot_json(&frame(), None, &[]);
        let second = snapshot_json(&frame(), None, &[]);
        assert_eq!(merge_patch(&first, &second), None);
    }

    #[test]
    fn changed_and_removed_fields_are_represented_in_the_patch() {
        let mut first_frame = frame();
        first_frame.game.as_mut().unwrap().menu_open = false;
        let first = snapshot_json(&first_frame, None, &[]);

        let mut second_frame = frame();
        second_frame.game.as_mut().unwrap().menu_open = true;
        let second = snapshot_json(&second_frame, None, &[]);

        let patch = merge_patch(&first, &second).expect("menu_open changed");
        assert_eq!(
            patch,
            json!({
                "game": {
                    "menu_open": true,
                }
            })
        );

        let third = snapshot_json(&TelemetryStreamResponse::default(), None, &[]);
        assert_eq!(merge_patch(&second, &third), Some(json!({ "game": null })));
    }

    #[test]
    fn all_vehicle_sections_are_decoded_with_readable_enums() {
        let mut second_frame = frame();
        second_frame.vehicle = Some(VehicleFrame {
            state: Some(VehicleState {
                name: "Test Ship".into(),
                power: Some(VehiclePowerState {
                    engines: true,
                    shield_generators: true,
                    ..VehiclePowerState::default()
                }),
                master_mode: Some(sc_telemetry_proto::v1::VehicleMasterModeState {
                    mode: VehicleMasterMode::Scm as i32,
                    spooled: true,
                }),
                ..VehicleState::default()
            }),
        });

        let snapshot = snapshot_json(&second_frame, None, &[]);
        assert_eq!(snapshot["vehicle"]["power"]["engines"], true);
        assert_eq!(snapshot["vehicle"]["power"]["shield_generators"], true);
        assert_eq!(snapshot["vehicle"]["master_mode"]["mode"], "SCM");
        assert_eq!(snapshot["game"]["state"], "IN_GAME");
    }

    #[test]
    fn radar_altitude_float_max_sentinel_is_missing() {
        let mut instruments = VehicleFlightInstruments {
            radar_altitude: f32::MAX,
            ..VehicleFlightInstruments::default()
        };
        let invalid = instruments_json(&instruments);
        assert_eq!(invalid["radar_altitude"], Value::Null);

        instruments.radar_altitude = 15.236;
        let valid = instruments_json(&instruments);
        assert_eq!(valid["radar_altitude"], json!(15.236));
    }
}
