use napi::bindgen_prelude::{Error, Result};
use napi_derive::napi;
use serde_json::Value;
use std::collections::HashMap;

type Axes = HashMap<String, String>;

#[napi(object, namespace = "geocoder")]
pub struct DatasetPreset {
    pub id: String,
    pub audience: Option<String>,
    #[napi(ts_type = "Selection")]
    pub selections: HashMap<String, String>,
}

#[napi(
    namespace = "geocoder",
    ts_args_type = "presets: DatasetPreset[], axes: Record<string, { values: Record<string, unknown> }>, preset: string, overrides: Partial<Selection>",
    ts_return_type = "Selection"
)]
pub fn resolve_selection(
    presets: Vec<DatasetPreset>,
    axes: Value,
    preset: String,
    overrides: Axes,
) -> Result<Axes> {
    let mut selection = presets
        .into_iter()
        .find(|entry| {
            entry.id == preset
                && (preset == "cities" || entry.audience.as_deref() == Some("immich"))
        })
        .ok_or_else(|| Error::from_reason(format!("Unavailable geocoder preset: {preset}")))?
        .selections;
    for (axis, value) in overrides {
        if axes[&axis]["values"].get(&value).is_none() {
            return Err(Error::from_reason(format!(
                "Invalid geocoder {axis}: {value}"
            )));
        }
        selection.insert(axis, value);
    }
    Ok(selection)
}

#[napi(
    namespace = "geocoder",
    ts_args_type = "servingPreset: string, selection: Selection, preset: string, overrides: Partial<Selection>"
)]
pub fn matches_stamp(
    serving_preset: String,
    selection: Axes,
    preset: String,
    overrides: Axes,
) -> bool {
    preset == serving_preset
        && overrides
            .iter()
            .all(|(axis, value)| selection.get(axis) == Some(value))
}
