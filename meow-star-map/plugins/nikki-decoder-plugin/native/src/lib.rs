// Bind only the upstream parameter formats. Native media IO stays in the plugin.
#[rustfmt::skip]
#[allow(dead_code, unused_imports, non_camel_case_types, unused_assignments, clippy::all)]
#[path = "../upstream/nuan5_params/mod.rs"]
mod nuan5_params;
#[rustfmt::skip]
#[allow(dead_code, unused_imports, clippy::all)]
#[path = "../upstream/serde_nuan5_json/mod.rs"]
mod serde_nuan5_json;

mod media;
mod transport;

#[cfg(test)]
mod tests;
