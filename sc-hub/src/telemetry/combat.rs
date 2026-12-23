use sc_telemetry_proto::v1::{
    countermeasures::CountermeasureType, AxisFeedback, FeedbackAxes, ForceFeedbackFrame,
    TurretFrame, WeaponsFrame,
};
use serde_json::{json, Map, Value};

use super::json::{enum_label, number_f32};

pub(super) fn weapons_json(weapons: &WeaponsFrame) -> Value {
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

pub(super) fn force_feedback_json(force_feedback: &ForceFeedbackFrame) -> Value {
    json!({
        "angular": axes_json(force_feedback.angular.as_ref()),
        "linear": axes_json(force_feedback.linear.as_ref()),
        "gunfire": number_f32(force_feedback.gunfire),
        "stick_shaker": number_f32(force_feedback.stick_shaker),
    })
}

pub(super) fn turret_json(turret: &TurretFrame) -> Value {
    json!({
        "light_amplification": turret.light_amplification,
    })
}
