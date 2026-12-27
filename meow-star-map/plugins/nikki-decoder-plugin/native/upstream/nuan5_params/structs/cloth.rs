
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Cloth{
  pub id: i64,
  pub outfit: Option<i64>,
  pub species: u16,
  pub cloth_type: u8,
  pub state: u8,
}
