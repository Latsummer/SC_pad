use sc_telemetry_proto::v1::{Availability, Gauge, LocationName};
use serde_json::{json, Value};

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

pub(super) use enum_label;

pub(super) fn number_f32(value: f32) -> Value {
    if value.is_finite() {
        json!((f64::from(value) * 1000.0).round() / 1000.0)
    } else {
        Value::String(value.to_string())
    }
}

pub(super) fn number_f64(value: f64) -> Value {
    if value.is_finite() {
        json!((value * 1000.0).round() / 1000.0)
    } else {
        Value::String(value.to_string())
    }
}

pub(super) fn radar_altitude_json(value: f32) -> Value {
    if value.is_finite() && value.abs() < f32::MAX {
        number_f32(value)
    } else {
        Value::Null
    }
}

pub(super) fn gauge_json(gauge: &Gauge) -> Value {
    json!({
        "current": number_f32(gauge.current),
        "max": number_f32(gauge.max),
    })
}

pub(super) fn availability_json(availability: &Availability) -> Value {
    json!({
        "enabled": availability.enabled,
        "active": availability.active,
    })
}

pub(super) fn location_json(location: &LocationName) -> Value {
    json!({
        "id": location.id,
        "display_name": location.display_name,
    })
}
