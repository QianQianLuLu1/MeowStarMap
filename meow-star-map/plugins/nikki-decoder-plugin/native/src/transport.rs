use crate::{media, serde_nuan5_json::de};
use serde_json::{json, Value};
use std::{collections::BTreeMap, io::Cursor, ptr, slice};

const MAX_BYTES: usize = 32 * 1024 * 1024;

// Nuan5 writes integer keys in ParamBox maps. JSON encoders normally convert them to strings.
type Manifest = BTreeMap<u8, Vec<BTreeMap<u8, Value>>>;

fn box_read(input: &[u8]) -> Option<Value> {
    let mut cursor = Cursor::new(input);
    let mut decoder = rmp_serde::Deserializer::new(&mut cursor);
    decoder.set_max_depth(16);
    let map: Manifest = serde::Deserialize::deserialize(&mut decoder).ok()?;
    if cursor.position() != input.len() as u64 {
        return None;
    }
    serde_json::to_value(map).ok()
}

fn qr(input: &[u8]) -> Option<Value> {
    use image::ImageReader;
    let mut reader = ImageReader::new(Cursor::new(input))
        .with_guessed_format()
        .ok()?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(128 * 1024 * 1024);
    reader.limits(limits);
    let mut img = reader.decode().ok()?.into_luma8();
    if img.width().max(img.height()) > 2400 {
        img = image::DynamicImage::ImageLuma8(img)
            .thumbnail(2400, 2400)
            .into_luma8();
    }
    if img.width() < 21 || img.height() < 21 {
        return None;
    }
    let mut prepared = rqrr::PreparedImage::prepare(img);
    let mut codes = Vec::new();
    for grid in prepared.detect_grids().iter().take(16) {
        if let Ok((_, text)) = grid.decode() {
            if !codes.contains(&text) {
                codes.push(text);
            }
        }
    }
    Some(json!(codes))
}

fn json_safe(value: &mut Value) {
    // JS cannot faithfully represent all game role IDs. Preserve large integers as decimal text.
    match value {
        Value::Number(n)
            if n.as_i64()
                .is_some_and(|i| i.unsigned_abs() > 9_007_199_254_740_991)
                || n.as_u64().is_some_and(|i| i > 9_007_199_254_740_991) =>
        {
            *value = Value::String(n.to_string());
        }
        Value::Array(items) => items.iter_mut().for_each(json_safe),
        Value::Object(map) => map.values_mut().for_each(json_safe),
        _ => {}
    }
}

pub(crate) fn dispatch(op: u32, input: &[u8]) -> Option<Vec<u8>> {
    if input.is_empty() || input.len() > MAX_BYTES {
        return None;
    }
    let mut data = match op {
        1 => de::from_slice::<Value>(input).ok()?,
        2 => media::camera(input)?,
        3 => media::photo(serde_json::from_slice(input).ok()?)?,
        4 => media::cloth(serde_json::from_slice(input).ok()?)?,
        5 => media::home(serde_json::from_slice(input).ok()?)?,
        6 => media::history(input)?,
        7 => media::qr_text(input)?,
        8 => qr(input)?,
        9 => box_read(input)?,
        10 => return rmp_serde::to_vec(&serde_json::from_slice::<Manifest>(input).ok()?).ok(),
        _ => return None,
    };
    json_safe(&mut data);
    serde_json::to_vec(&data).ok()
}

#[no_mangle]
pub extern "C" fn nikki_params_abi() -> u32 {
    1
}

/// # Safety
/// The host owns a readable input of len bytes and a writable four-byte out_len.
/// Return buffers are owned by this library until nikki_params_free.
#[no_mangle]
pub unsafe extern "C" fn nikki_params_parse(
    op: u32,
    data: *const u8,
    len: u32,
    out_len: *mut u32,
) -> *mut u8 {
    if out_len.is_null() || data.is_null() || len == 0 || len as usize > MAX_BYTES {
        return ptr::null_mut();
    }
    out_len.write_unaligned(0);
    let input = slice::from_raw_parts(data, len as usize);
    match std::panic::catch_unwind(|| dispatch(op, input)) {
        Ok(Some(out)) if !out.is_empty() && out.len() <= MAX_BYTES => {
            out_len.write_unaligned(out.len() as u32);
            Box::into_raw(out.into_boxed_slice()).cast::<u8>()
        }
        _ => ptr::null_mut(),
    }
}

/// # Safety
/// Use the original pointer and length returned by nikki_params_parse exactly once.
#[no_mangle]
pub unsafe extern "C" fn nikki_params_free(data: *mut u8, len: u32) {
    if !data.is_null() {
        drop(Box::from_raw(ptr::slice_from_raw_parts_mut(
            data,
            len as usize,
        )));
    }
}
