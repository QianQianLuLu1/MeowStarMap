use std::collections::HashMap;
use super::world::Location;
use super::cloth::Cloth;
use super::eureka::Eureka;


#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NikkiPhotoMainParams{
  pub camera: Option<RichCameraParams>,
  pub dressing: DressingParams,
  pub time: Option<ShootingTime>,
  pub weather: Option<i64>,
  pub location: Option<LocationParams>,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NikkiPhotoParams{
  pub multi_player: Option<MultiPlayerParams>,
  pub photography: PhotographyParams,
  pub camera: Option<RichCameraParams>,
  pub nikki: Option<NikkiParams>,
  pub momo: Option<MomoHiddenState>,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MultiPlayerParams{
  pub role_id: i64,
  pub pose_id: Option<i64>,
  pub pose_playing_percent: Option<f64>,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PhotographyParams{
  pub photo_mode: Option<i8>,
  pub edit: EditPhotoState,
  pub date: Option<ShootingDate>,
  pub time: Option<ShootingTime>,
  pub location: Option<LocationParams>,
  pub weather: Option<i8>,
  pub wind_intensity: Option<i8>,
  pub wind_direction: Option<i8>,
  pub photo_wall: Vec<i64>,
  pub task: Vec<TaskParams>,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RichCameraParams{
  #[serde(skip_serializing)]
  pub params: String,
  pub portrait_mode: bool,
  pub zoom: f64,
  pub focal_length: f64,
  pub rotation: f64,
  pub aperture_section: u8,
  pub vignette_intensity: f64,
  pub bloom_intensity: f64,
  pub bloom_threshold: f64,
  pub brightness: f64,
  pub exposure: f64,
  pub contrast: f64,
  pub saturation: f64,
  pub vibrance: f64,
  pub highlights: f64,
  pub shadows: f64,
  pub light: LightParams,
  pub filter: FilterParams,
  pub pose: i64,
  pub framed_moment: i64,
  pub momo: Option<RichCameraParamsMomoHidden>,
  pub nikki_pose_info: Option<RichCameraParamsNikkiPoseInfo>,
}

#[derive(Clone, serde::Serialize)]
#[serde(tag = "kind", content = "value", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum RichCameraParamsMomoHidden{
  Enable,
  Disable{
    momo_pose: i64,
    momo_pose_time: f64,
    horizontal: f64,
    distance: f64,
    height: f64,
    rotate_momo: f64,
    auto_ground_snap: bool,
    floating_effect: bool,
    pose_with_nikki: bool,
  },
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RichCameraParamsNikkiPoseInfo{
  pub pose_id: i64,
  pub playing_percent: Option<f64>,
  pub in_idle: bool,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NikkiParams{
  pub giant_state: bool,
  pub hidden: bool,
  pub loc: (f64, f64, f64),
  pub rot: (f64, f64, f64),
  pub scale: (f64, f64, f64),
  pub dressing: DressingParams,
  pub weapon: Option<WeaponParams>,
  pub interactions: Vec<ObjectParams>,
  pub mount: Option<ObjectParams>,
  pub carrier: Option<ObjectParams>,
}

#[derive(Clone, serde::Serialize)]
#[serde(tag = "kind", content = "value", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum MomoHiddenState{
  Enabled,
  Disabled(MomoParams),
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MomoParams{
  pub loc: (f64, f64, f64),
  pub rot: (f64, f64, f64),
  pub scale: (f64, f64, f64),
  pub clothes: Vec<ClothParams>,
}



#[derive(Clone, serde::Serialize)]
#[serde(tag = "kind", content = "value", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum EditPhotoState{
  Enabled(EditPhotoParams),
  Disabled,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditPhotoParams{
  pub has_sticker: bool,
  pub has_text: bool,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShootingDate{
  pub day: i64,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShootingTime{
  pub hour: u8,
  pub min: u8,
  pub sec: f64,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocationParams{
  pub pos: (f64, f64, f64),
  pub world_id: Option<i64>,
  // pub loc: LocationType,
}

#[derive(Clone, serde::Serialize)]
#[serde(tag = "kind", content = "value", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum LocationType{
  Unknown,
  Exact(Location),
  Guessed(Vec<Location>),
}

#[derive(Clone, serde::Serialize)]
#[serde(tag = "kind", content = "value", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum TaskParams{
  Puzzle(i64),
  Risk(HashMap<i64, bool>),
  Interactive(HashMap<i64, bool>),
}

#[derive(Clone, serde::Serialize)]
#[serde(tag = "kind", content = "value", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum LightParams{
  Some{
    id: String,
    strength: f64,
  },
  None,
}

#[derive(Clone, serde::Serialize)]
#[serde(tag = "kind", content = "value", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum FilterParams{
  Some{
    id: String,
    strength: f64,
  },
  None,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DressingParams{
  pub clothes: Vec<ClothParams>,
  pub eureka: Vec<Eureka>,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClothParams{
  pub cloth: Cloth,
  pub diy: Option<DiyData>,
  pub pattern_mode: Option<i64>,
  pub effect_hidden: Option<bool>,
  pub attachment_data : HashMap<i32, HashMap<String, AttachmentData>>,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiyData{
  pub outfit_dye: Vec<OutfitDyeData>,
  pub special_effect: Vec<SpecialEffectData>,
  pub pattern_creation: Vec<PatternCreationData>,
}

#[derive(Clone, serde::Serialize)]
#[serde(tag = "kind", content = "value", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum OutfitDyeData{
  Hair(OutfitDyeHairData),
  General(OutfitDyeGeneralData),
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutfitDyeHairData{
  pub target_group_id: i64,
  pub feature_tag: i64,
  pub color_0: DyeColorParams,
  pub color_1: Option<DyeColorParams>,
  pub roughness: f64,
  pub color_mode: Option<i64>,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutfitDyeGeneralData{
  pub target_group_id: i64,
  pub feature_tag: i64,
  pub color: DyeColorParams,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpecialEffectData{
  pub target_group_id: i64,
  pub feature_tag: i64,
  pub color_grid: i64,
  pub cover_diy_color: bool,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PatternCreationData{
  pub target_group_id: i64,
  pub feature_tag: i64,
  pub texture_id: i64,
  pub override_pattern_a: Option<bool>,
  pub tiling: f64,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DyeColorParams{
  pub color: (f64, f64, f64, f64),
  pub color_grid: i64,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WeaponParams{
  pub id: i64,
  pub slot_type: String,
  pub state: Option<String>,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ObjectParams{
  pub id: i64,
  pub loc: (f64, f64, f64),
  pub rot: (f64, f64, f64),
  pub scale: (f64, f64, f64),
}


#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentData{
  pub bone_name: String,
  pub ref_bone_name: Option<String>,
  pub enable_cloth_match: bool,
  pub hidden: bool,
  pub partially_modified: bool,
  pub offset: AttachmentOffset,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentOffset{
  pub translation: AttachmentTranslation,
  pub rotation: AttachmentRotation,
  pub scale: AttachmentScale,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentTranslation{
  pub x: f64,
  pub y: f64,
  pub z: f64,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentRotation{
  pub x: f64,
  pub y: f64,
  pub z: f64,
  pub w: f64,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentScale{
  pub x: f64,
  pub y: f64,
  pub z: f64,
}
