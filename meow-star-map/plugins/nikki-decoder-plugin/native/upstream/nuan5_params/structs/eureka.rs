#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Eureka{
  pub id: i64,
  pub outfit: i64,
  pub attachment_point: u8,
  pub level: u8,
  pub color: u8,
}
