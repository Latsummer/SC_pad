use sc_telemetry_client::TrackedContract;
use sc_telemetry_proto::v1::{
    ActorCrewRole, ActorEnvironment, ActorFrame, ActorLocomotionState, ActorOperatorMode,
    ActorState, ActorVitals, ContractDetails, GameDebugInfo, GameFrame, GameState,
};
use serde_json::{json, Map, Value};

use super::json::{enum_label, gauge_json, location_json, number_f32};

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

pub(super) fn game_json(game: &GameFrame) -> Value {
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

pub(super) fn actor_json(actor: &ActorFrame, contract: Option<&TrackedContract>) -> Value {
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

fn actor_state_json(state: &ActorState, contract: Option<&TrackedContract>) -> Value {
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
