use std::collections::HashMap;
use super::nikki_photo_params::ClothParams;

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClothDiyParams{
  pub pose_id: Option<i64>,
  pub clothes: Vec<ClothParams>,
}

pub type DiyHistoryShareCodeParamsBox = Vec<DiyHistoryShareCodeParams>;

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiyHistoryShareCodeParams{
  pub role_id: String,
  pub time_stamp: f64,
  pub share_code: String,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClothDiyQrCodeParams{
  pub share_code: String,
}
