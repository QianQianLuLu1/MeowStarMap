use crate::nuan5_params::{
    converter::*,
    nuan5_structs::{
        build_data, camera_params::CameraParams, diy_custom_data, image_custom_data as img,
    },
};
use crate::serde_nuan5_json::de;
use serde::de::DeserializeOwned;
use serde_json::{json, Map, Value};

type Object = Map<String, Value>;

fn typed<T: DeserializeOwned>(v: Value) -> Option<T> {
    serde_json::from_value(v).ok()
}

// Older exports use snake_case or a different capitalization of ID.
fn keys(value: &mut Value, names: &[&str]) {
    let Some(map) = value.as_object_mut() else {
        return;
    };
    for key in map.keys().cloned().collect::<Vec<_>>() {
        if let Some(&name) = names
            .iter()
            .find(|name| name.eq_ignore_ascii_case(&key.replace('_', "")))
        {
            if key != name && !map.contains_key(name) {
                if let Some(value) = map.remove(&key) {
                    map.insert(name.into(), value);
                }
            }
        }
    }
}

fn defaults(target: &mut Object, values: Value) {
    if let Value::Object(map) = values {
        for (name, value) in map {
            target.entry(name).or_insert(value);
        }
    }
}

fn integer(value: &mut Value) {
    if let Some(n) = value.as_str().and_then(|s| s.parse::<i64>().ok()) {
        *value = json!(n);
    }
}

// An unrecognized optional record must not invalidate the surrounding photograph.
fn optional<T: DeserializeOwned>(map: &mut Object, field: &str, omitted: &mut Vec<String>) {
    if map
        .get(field)
        .is_some_and(|v| !v.is_null() && T::deserialize(v).is_err())
    {
        map.remove(field);
        omitted.push(field.into());
    }
}

fn filter_ids(map: &mut Object, key: &str, field: &str, omitted: &mut Vec<String>) {
    let Some(value) = map.get_mut(key) else {
        return;
    };
    if value.is_null() {
        return;
    }
    if !value.is_array() {
        *value = if value.as_object().is_some_and(Object::is_empty) {
            json!([])
        } else {
            Value::Array(vec![value.take()])
        };
    }
    if let Some(ids) = value.as_array_mut() {
        let count = ids.len();
        ids.retain_mut(|id| {
            integer(id);
            id.is_i64()
        });
        if count != ids.len() {
            omitted.push(field.into());
        }
    }
}

fn transform(map: &mut Object, prefix: &str, scale: bool) {
    for field in [
        "LocX", "LocY", "LocZ", "RotYaw", "RotPitch", "RotRoll", "ScaleX", "ScaleY", "ScaleZ",
    ] {
        let is_scale = field.starts_with("Scale");
        if !scale && is_scale {
            continue;
        }
        let name = format!("{prefix}{field}");
        if !map.contains_key(&name) {
            let variant = map
                .keys()
                .find(|k| k.replace('_', "").eq_ignore_ascii_case(&name))
                .cloned();
            let value = variant
                .and_then(|key| map.remove(&key))
                .unwrap_or(json!(if is_scale { 1 } else { 0 }));
            map.insert(name, value);
        }
    }
}

/// The game stores an aperture index, some legacy JSON exports store a literal f-number.
pub(crate) fn camera_data(bytes: &[u8]) -> Option<(CameraParams, Option<f64>)> {
    let mut row: Vec<Value> = de::from_slice(bytes).ok()?;
    let length = row.len();
    if !matches!(length, 31 | 32 | 40 | 44) {
        return None;
    }
    let literal = row[15]
        .as_f64()
        .filter(|v| v.is_finite() && *v > 0.0 && v.fract() != 0.0);
    if literal.is_some() {
        row[15] = json!(0);
    }
    let row = Value::Array(row);
    let parsed = match length {
        31 => CameraParams::V1(typed(row)?),
        32 | 40 => CameraParams::V2(typed(row)?),
        44 => CameraParams::V3(typed(row)?),
        _ => return None,
    };
    Some((parsed, literal))
}

pub(crate) fn camera(input: &[u8]) -> Option<Value> {
    let (params, literal) = camera_data(input)?;
    let mut result = serde_json::to_value(convert_camera_params(&params)).ok()?;
    if let Some(value) = literal {
        result["apertureSection"] = Value::Null;
        result["apertureValue"] = json!(value);
    }
    Some(result)
}

fn array(value: Value) -> Vec<Value> {
    match value {
        Value::Array(items) => items,
        Value::Object(map) if !map.is_empty() => vec![Value::Object(map)],
        Value::Number(_) => vec![value],
        _ => vec![],
    }
}

// Preserve valid siblings when a new game update adds an unknown DIY variant.
fn outfit(
    map: &mut Object,
    clothes: &str,
    diy: &str,
    attachments: &str,
    omitted: &mut Vec<String>,
) {
    let mut ids = array(map.remove(clothes).unwrap_or_default());
    ids.retain_mut(|id| {
        integer(id);
        if id.as_i64().is_some_and(|n| n > 0) {
            true
        } else {
            omitted.push(clothes.into());
            false
        }
    });
    map.insert(clothes.into(), Value::Array(ids));
    let mut items = array(map.remove(diy).unwrap_or_default());
    items.retain_mut(|item| {
        if let Some(obj) = item.as_object_mut() {
            obj.entry("FeatureTag").or_insert(json!(0));
            obj.entry("TargetGroupID").or_insert(json!(0));
            if let Some(core) = obj.get_mut("CoreData").and_then(Value::as_object_mut) {
                if core.contains_key("ColorGridID0") {
                    core.entry("RoughnessOffset").or_insert(json!(0));
                }
            }
        }
        if typed::<img::NikkiDIY>(item.clone()).is_some() {
            true
        } else {
            omitted.push(diy.into());
            false
        }
    });
    map.insert(diy.into(), Value::Array(items));
    for field in [attachments, "patternData", "nsHiddenData"] {
        let Some(mut value) = map.remove(field) else {
            continue;
        };
        if value.is_null() || value.as_array().is_some_and(Vec::is_empty) {
            continue;
        }
        if let Some(text) = value.as_str() {
            if let Ok(parsed) = de::from_str::<Value>(text) {
                value = parsed;
            }
        }
        let Some(entries) = value.as_object_mut() else {
            omitted.push(field.into());
            continue;
        };
        let mut partial = false;
        entries.retain(|k, v| {
            let keep = if k.parse::<i64>().is_err() {
                false
            } else if field == attachments {
                retain_attachments(v, &mut partial)
            } else {
                integer(v);
                v.as_i64().is_some()
            };
            partial |= !keep;
            keep
        });
        if partial {
            omitted.push(field.into());
        }
        map.insert(field.into(), value);
    }
}

fn retain_attachments(value: &mut Value, partial: &mut bool) -> bool {
    let Some(groups) = value.as_object_mut() else {
        return false;
    };
    groups.retain(|group, value| {
        let Some(bones) = value
            .as_object_mut()
            .filter(|_| group.parse::<i32>().is_ok())
        else {
            *partial = true;
            return false;
        };
        bones.retain(|_, bone| {
            let valid = typed::<img::NikkiAttachmentData>(bone.clone()).is_some();
            *partial |= !valid;
            valid
        });
        !bones.is_empty()
    });
    !groups.is_empty()
}

pub(crate) fn cloth(mut input: Value) -> Option<Value> {
    let mut omitted = Vec::new();
    let inner = if input["Content"]["Content"].is_object() {
        &mut input["Content"]["Content"]
    } else if input["Content"].is_object() {
        &mut input["Content"]
    } else {
        &mut input
    };
    let obj = inner.as_object_mut()?;
    if !obj.get("wearingClothes").is_some_and(Value::is_array) {
        return None;
    }
    outfit(
        obj,
        "wearingClothes",
        "wearingDIYInfos",
        "attachmentData",
        &mut omitted,
    );
    let data: img::Content = typed(inner.take())?;
    let mut result =
        serde_json::to_value(convert_diy_params(&img::DIYCustomData { content: data })).ok()?;
    result["kind"] = json!("diy");
    add_omissions(&mut result, omitted);
    Some(result)
}

fn add_omissions(result: &mut Value, mut omitted: Vec<String>) {
    if !omitted.is_empty() {
        omitted.sort();
        omitted.dedup();
        result["partialFields"] = json!(omitted);
    }
}

fn prepare_social(value: &mut Value, omitted: &mut Vec<String>) -> Option<()> {
    keys(
        value,
        &[
            "CameraParams",
            "CarrierInfo",
            "DaMiaoInfo",
            "GiantState",
            "Interactions",
            "MountInfo",
            "PhotoInfo",
            "Time",
            "TrackInfo",
            "WeaponSnapShot",
            "WeatherType",
        ],
    );
    let map = value.as_object_mut()?;
    defaults(
        map,
        json!({"CameraParams":"","DaMiaoInfo":{},"Interactions":[],
        "LocalTransforms":"","StaticInfos":{},"Time":{},"WeatherType":-1,"PhotoInfo":{}}),
    );
    if let Some(t) = map.get_mut("Time") {
        keys(t, &["day", "hour", "min", "sec"]);
        let fields = t.as_object_mut()?;
        for (long, short) in [("minute", "min"), ("second", "sec")] {
            if let Some(v) = fields.remove(long) {
                fields.entry(short).or_insert(v);
            }
        }
        defaults(fields, json!({"day":0,"hour":0,"min":0,"sec":0}));
    }
    if let Some(t) = map.get_mut("TrackInfo") {
        keys(t, &["WorldID"]);
        if let Some(id) = t.get_mut("WorldID") {
            integer(id);
        }
        if !t["WorldID"].is_number() {
            map.remove("TrackInfo");
        }
    }
    for key in ["DaMiaoInfo", "MountInfo", "CarrierInfo"] {
        let Some(v) = map.get_mut(key) else { continue };
        if let Some(fields) = v.as_object_mut().filter(|o| !o.is_empty()) {
            transform(fields, "", true);
            if key == "DaMiaoInfo" {
                defaults(fields, json!({"ClothIDS":[],"Action":""}));
                filter_ids(fields, "ClothIDS", key, omitted);
            } else {
                fields.entry("Pose").or_insert(json!(""));
            }
        } else if key == "DaMiaoInfo" {
            *v = json!({});
        } else {
            map.remove(key);
        }
    }
    optional::<img::MountInfo>(map, "MountInfo", omitted);
    optional::<img::CarrierInfo>(map, "CarrierInfo", omitted);
    optional::<img::WeaponSnapShot>(map, "WeaponSnapShot", omitted);
    optional::<bool>(map, "GiantState", omitted);
    let mut interactions = array(map.remove("Interactions").unwrap_or_default());
    interactions.retain_mut(|item| {
        if let Some(obj) = item.as_object_mut() {
            transform(obj, "", true);
        }
        if typed::<img::Interactions>(item.clone()).is_some() {
            true
        } else {
            omitted.push("Interactions".into());
            false
        }
    });
    map.insert("Interactions".into(), Value::Array(interactions));
    let info = map.get_mut("PhotoInfo")?;
    keys(
        info,
        &[
            "apertureSection",
            "cameraFocalLength",
            "filterId",
            "filterStrength",
            "lightId",
            "lightStrength",
            "magicballColorIds",
            "nikkiClothes",
            "nikkiDIY",
            "patternData",
            "nikkiAttachmentData",
            "nikkiHidden",
            "poseId",
            "vignetteIntensity",
        ],
    );
    let info = info.as_object_mut()?;
    defaults(
        info,
        json!({"apertureSection":0,"cameraFocalLength":0,"filterId":"None",
        "filterStrength":0,"lightId":"None","lightStrength":0,"nikkiHidden":false,
        "poseId":0,"vignetteIntensity":0}),
    );
    transform(info, "nikki", true);
    transform(info, "cameraActor", false);
    transform(info, "cameraComponent", false);
    filter_ids(info, "magicballColorIds", "magicballColorIds", omitted);
    optional::<String>(info, "nikkiWeaponTagName", omitted);
    outfit(
        info,
        "nikkiClothes",
        "nikkiDIY",
        "nikkiAttachmentData",
        omitted,
    );
    Some(())
}

fn prepare(value: &mut Value, omitted: &mut Vec<String>) -> Result<Option<Value>, ()> {
    keys(
        value,
        &[
            "SocialPhoto",
            "NormalPhotoInfo",
            "MultiPlayerHandler",
            "EditPhotoHandler",
            "PortraitModeHandler",
            "PhotoWallPlugin",
            "PuzzleGamePlugin",
            "InteractivePhoto",
            "RiskPhoto",
            "ClockGamePlugin",
        ],
    );
    for field in ["InteractivePhoto", "RiskPhoto"] {
        if let Some(map) = value.get_mut(field) {
            if let Some(pairs) = map.as_object_mut() {
                pairs.retain(|id, flag| {
                    let valid = id.parse::<i64>().is_ok() && flag.is_boolean();
                    if !valid {
                        omitted.push(field.into());
                    }
                    valid
                });
            } else {
                if !map.is_null() {
                    omitted.push(field.into());
                }
                *map = Value::Null;
            }
        }
    }
    if let Some(social) = value.get_mut("SocialPhoto").filter(|v| !v.is_null()) {
        prepare_social(social, omitted).ok_or(())?;
    }
    let mut dressing = None;
    if let Some(normal) = value.get_mut("NormalPhotoInfo") {
        keys(
            normal,
            &["PhotoMode", "WindIntensity", "WindDirection", "PhotoInfo"],
        );
        if let Some(obj) = normal.as_object_mut() {
            if let Some(info) = obj.remove("PhotoInfo").filter(|v| !v.is_null()) {
                dressing = normal_outfit(info, omitted);
                if dressing.is_none() {
                    omitted.push("NormalPhotoInfo.PhotoInfo".into());
                }
            }
            defaults(
                obj,
                json!({"PhotoMode":-1,"WindIntensity":-1,"WindDirection":-1,"PlaceableObjIDs":[]}),
            );
        }
    }
    if let Some(multi) = value.get_mut("MultiPlayerHandler") {
        keys(multi, &["RoleID", "PoseID", "PosePlayingPercent"]);
        if let Some(id) = multi.get_mut("RoleID") {
            integer(id);
        }
        if let Some(obj) = multi.as_object_mut() {
            defaults(
                obj,
                json!({"PoseID":"","PosePlayingPercent":"","LocalPoseID":"","LocalPlayType":0,"OtherPlayType":0}),
            );
        }
    }
    if let Some(portrait) = value.get_mut("PortraitModeHandler") {
        keys(portrait, &["PortraitMode"]);
    }
    let map = value.as_object_mut().ok_or(())?;
    if let Some(wall) = map
        .get_mut("PhotoWallPlugin")
        .and_then(Value::as_object_mut)
    {
        filter_ids(wall, "photoID", "PhotoWallPlugin", omitted);
    }
    optional::<img::EditPhotoHandler>(map, "EditPhotoHandler", omitted);
    optional::<img::MultiPlayerHandler>(map, "MultiPlayerHandler", omitted);
    optional::<img::NormalPhotoInfo>(map, "NormalPhotoInfo", omitted);
    optional::<img::PhotoWallPlugin>(map, "PhotoWallPlugin", omitted);
    optional::<img::PortraitModeHandler>(map, "PortraitModeHandler", omitted);
    optional::<img::PuzzleGamePlugin>(map, "PuzzleGamePlugin", omitted);
    Ok(dressing)
}

fn normal_outfit(mut info: Value, omitted: &mut Vec<String>) -> Option<Value> {
    keys(
        &mut info,
        &[
            "IsOutfitReplayable",
            "nikkiClothes",
            "nikkiDIY",
            "magicballColorIds",
        ],
    );
    let obj = info.as_object_mut()?;
    outfit(
        obj,
        "nikkiClothes",
        "nikkiDIY",
        "nikkiAttachmentData",
        omitted,
    );
    obj.entry("IsOutfitReplayable").or_insert(json!(false));
    filter_ids(obj, "magicballColorIds", "magicballColorIds", omitted);
    optional::<String>(obj, "nikkiWeaponTagName", omitted);
    let data: img::NormalOutfitInfo = typed(info)?;
    let clothes = convert_cloth(
        &data.nikki_clothes.as_vec(),
        Some(&data.nikki_diy),
        &None,
        &None,
        &None,
    );
    let eureka: Vec<_> = data
        .magicball_color_ids
        .map(|arr| arr.as_vec())
        .unwrap_or_default()
        .iter()
        .map(crate::nuan5_params::parser::eureka_parser::parse_eureka)
        .collect();
    Some(json!({"clothes":clothes,"eureka":eureka,"replayable":data.is_outfit_replayable}))
}

pub(crate) fn photo(mut input: Value) -> Option<Value> {
    let mut omitted = vec![];
    let mut result = if input["RegionPictures"].is_array() {
        let template_id = input["TemplateId"].as_i64()?;
        let regions = input.get_mut("RegionPictures")?.as_array_mut()?;
        if regions.len() > 128 {
            return None;
        }
        let mut region_pictures = Vec::new();
        let mut dressings = Vec::new();
        let mut indices = Vec::new();
        for (index, region) in regions.iter_mut().enumerate() {
            let dressing = region
                .get_mut("oriCustomData")
                .and_then(|src| prepare(src, &mut omitted).ok());
            if let Some((dressing, picture)) =
                dressing.zip(typed::<img::RegionPicture>(region.take()))
            {
                dressings.push(dressing);
                indices.push(index);
                region_pictures.push(picture);
            } else {
                omitted.push(format!("regionPictures[{index}]"));
            }
        }
        let data = img::CollageCustomData {
            template_id,
            region_pictures,
        };
        let mut out = serde_json::to_value(convert_collage_params(&data)).ok()?;
        for (picture, dressing) in out["regionPictures"]
            .as_array_mut()?
            .iter_mut()
            .zip(dressings)
        {
            if let Some(dressing) = dressing {
                picture["oriCustomData"]["normalDressing"] = dressing;
            }
        }
        if indices.len() != regions.len() {
            out["regionIndices"] = json!(indices);
        }
        out["kind"] = json!("collage");
        out
    } else if input["Content"]["wearingClothes"].is_array()
        || input["Content"]["Content"]["wearingClothes"].is_array()
    {
        return cloth(input);
    } else {
        let normal = prepare(&mut input, &mut omitted).ok()?;
        if input.get("ClockGamePlugin").is_some() {
            let data: img::ClockInPhotoCustomData = typed(input)?;
            let mut out = serde_json::to_value(convert_clock_in_photo_params(&data)).ok()?;
            out["kind"] = json!("clock-in");
            out
        } else {
            let data: img::NikkiPhotoCustomData = typed(input)?;
            let mut out = serde_json::to_value(convert_nikki_photo_params(&data)).ok()?;
            if let Some(dressing) = normal {
                out["normalDressing"] = dressing;
            }
            out["kind"] = json!("nikki-photo");
            out
        }
    };
    add_omissions(&mut result, omitted);
    Some(result)
}

pub(crate) fn home(mut input: Value) -> Option<Value> {
    if input["Content"].is_object() && !input["Name"].is_string() {
        input = input["Content"].take();
    }
    let map = input.as_object_mut()?;
    integer(map.get_mut("Uid")?);
    // Only the count is in the upstream output. Old exports may omit furniture transforms.
    let count = map.remove("PlaceInfo")?.as_array()?.len();
    map.insert("PlaceInfo".into(), json!([]));
    if !input["ExtraInfo"]["Content"].is_object() {
        input["ExtraInfo"] = json!({"Content":{}});
    }
    let data: build_data::RichBuildData = typed(input)?;
    let mut result = convert_rich_build_data(&data);
    result.furniture_count = count.try_into().ok()?;
    let mut out = serde_json::to_value(&result).ok()?;
    out["uid"] = json!(result.uid.to_string());
    out["kind"] = json!("home-build");
    Some(out)
}

pub(crate) fn history(input: &[u8]) -> Option<Value> {
    let data: diy_custom_data::DiyHistoryShareCodeBox = de::from_slice(input).ok()?;
    serde_json::to_value(convert_diy_history_share_code_box(&data)).ok()
}

pub(crate) fn qr_text(input: &[u8]) -> Option<Value> {
    let data: diy_custom_data::ClothDiyQrCodeCustomData = de::from_slice(input).ok()?;
    Some(json!(convert_cloth_diy_qr_code(&data).share_code))
}
