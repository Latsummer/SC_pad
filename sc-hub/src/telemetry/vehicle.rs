use sc_telemetry_proto::v1::{
    vehicle_annunciator::AnnunciatorState,
    vehicle_door_state::{DoorLockState, DoorOpenState},
    QuantumTravelState, VehicleAnnunciator, VehicleComponentDeploymentState, VehicleDoorState,
    VehicleFlight, VehicleFlightInstruments, VehicleFlightSettings, VehicleFlightState,
    VehicleFrame, VehicleMasterMode, VehiclePowerState, VehicleQuantumTravel, VehicleShields,
    VehicleState, VehicleType,
};
use serde_json::{json, Map, Value};

use super::json::{
    availability_json, enum_label, gauge_json, location_json, number_f32, number_f64,
    radar_altitude_json,
};

pub(super) fn vehicle_json(vehicle: &VehicleFrame) -> Option<Value> {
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

pub(super) fn instruments_json(instruments: &VehicleFlightInstruments) -> Value {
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
