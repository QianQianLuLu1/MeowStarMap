use std::collections::{HashMap, HashSet};
use crate::serde_nuan5_json::ext_type::{AdaptiveArray, IdMap, OptionMap};
use crate::nuan5_params::nuan5_structs::{image_custom_data, camera_params, diy_custom_data, build_data};
use crate::nuan5_params::parser::momo_camera_params_parser::*;
use crate::nuan5_params::parser::location_parser::parse_location;
use crate::nuan5_params::parser::cloth_parser::parse_cloth;
use crate::nuan5_params::parser::eureka_parser::parse_eureka;
use super::structs::{nikki_photo_params::*, clock_in_photo_params::*, collage_params::*, cloth_diy_params::*, camera_params::*, building_params::*};

pub(crate) fn convert_camera_params(data: &camera_params::CameraParams) -> CameraParams{
  match data{
    camera_params::CameraParams::V1(v1) => CameraParams{
      camera_actor_loc: (v1.dx_camera_actor, v1.dy_camera_actor, v1.dz_camera_actor),
      camera_actor_rot: (v1.d_yaw_camera_actor, v1.d_pitch_camera_actor, v1.d_roll_camera_actor),
      camera_component_loc: (v1.dx_camera_component, v1.dy_camera_component, v1.dz_camera_component),
      camera_component_rot: (v1.d_yaw_camera_component, v1.d_pitch_camera_component, v1.d_roll_camera_component),
      portrait_mode: v1.portrait_mode == 1,
      camera_focal_length: v1.camera_focal_length,
      aperture_section: v1.aperture_section,
      vignette_intensity: v1.vignette_intensity,
      bloom_intensity: parse_bloom_intensity(v1.bloom_intensity),
      bloom_threshold: parse_bloom_threshold(v1.bloom_threshold),
      brightness: parse_brightness(v1.brightness),
      exposure: parse_exposure(v1.exposure),
      contrast: parse_contrast(v1.contrast),
      saturation: parse_saturation(v1.saturation),
      vibrance: parse_vibrance(v1.vibrance),
      highlights: parse_highlights(v1.highlights),
      shadows: parse_shadows(v1.shadows),
      light: if v1.light_id == "None" {
        LightParams::None
      }else{
        LightParams::Some{
          id: v1.light_id.clone(),
          strength: v1.light_strength,
        }
      },
      filter: if v1.filter_id == "None" {
        FilterParams::None
      }else{
        FilterParams::Some{
          id: v1.filter_id.clone(),
          strength: v1.filter_strength,
        }
      },
      momo: None,
      nikki_pose_info: None,
    },
    camera_params::CameraParams::V2(v2) => CameraParams{
      camera_actor_loc: (v2.dx_camera_actor, v2.dy_camera_actor, v2.dz_camera_actor),
      camera_actor_rot: (v2.d_yaw_camera_actor, v2.d_pitch_camera_actor, v2.d_roll_camera_actor),
      camera_component_loc: (v2.dx_camera_component, v2.dy_camera_component, v2.dz_camera_component),
      camera_component_rot: (v2.d_yaw_camera_component, v2.d_pitch_camera_component, v2.d_roll_camera_component),
      portrait_mode: v2.portrait_mode == 1,
      camera_focal_length: v2.camera_focal_length,
      aperture_section: v2.aperture_section,
      vignette_intensity: v2.vignette_intensity,
      bloom_intensity: parse_bloom_intensity(v2.bloom_intensity),
      bloom_threshold: parse_bloom_threshold(v2.bloom_threshold),
      brightness: parse_brightness(v2.brightness),
      exposure: parse_exposure(v2.exposure),
      contrast: parse_contrast(v2.contrast),
      saturation: parse_saturation(v2.saturation),
      vibrance: parse_vibrance(v2.vibrance),
      highlights: parse_highlights(v2.highlights),
      shadows: parse_shadows(v2.shadows),
      light: if v2.light_id == "None" {
        LightParams::None
      }else{
        LightParams::Some{
          id: v2.light_id.clone(),
          strength: v2.light_strength,
        }
      },
      filter: if v2.filter_id == "None" {
        FilterParams::None
      }else{
        FilterParams::Some{
          id: v2.filter_id.clone(),
          strength: v2.filter_strength,
        }
      },
      momo: Some(match v2.momo{
        camera_params::CameraParamsV2MomoHidden::Enable => CameraParamsMomoHidden::Enable,
        camera_params::CameraParamsV2MomoHidden::Disable{
          momo_pose,
          horizontal,
          distance,
          height,
          rotate_momo,
          auto_ground_snap,
          floating_effect,
          pose_with_nikki,
        } => CameraParamsMomoHidden::Disable{
          momo_pose,
          momo_pose_time: 0.0,
          horizontal: parse_horizontal(horizontal),
          distance: parse_distance(distance),
          height: parse_height(height),
          rotate_momo: parse_rotate_momo(rotate_momo),
          auto_ground_snap: if auto_ground_snap == 1 { true } else { false },
          floating_effect: if floating_effect == 1 { true } else { false },
          pose_with_nikki: if pose_with_nikki == 1 { true } else { false },
        },
      }),
      nikki_pose_info: None,
    },
    camera_params::CameraParams::V3(v3) => CameraParams{
      camera_actor_loc: (v3.dx_camera_actor, v3.dy_camera_actor, v3.dz_camera_actor),
      camera_actor_rot: (v3.d_yaw_camera_actor, v3.d_pitch_camera_actor, v3.d_roll_camera_actor),
      camera_component_loc: (v3.dx_camera_component, v3.dy_camera_component, v3.dz_camera_component),
      camera_component_rot: (v3.d_yaw_camera_component, v3.d_pitch_camera_component, v3.d_roll_camera_component),
      portrait_mode: v3.portrait_mode == 1,
      camera_focal_length: v3.camera_focal_length,
      aperture_section: v3.aperture_section,
      vignette_intensity: v3.vignette_intensity,
      bloom_intensity: parse_bloom_intensity(v3.bloom_intensity),
      bloom_threshold: parse_bloom_threshold(v3.bloom_threshold),
      brightness: parse_brightness(v3.brightness),
      exposure: parse_exposure(v3.exposure),
      contrast: parse_contrast(v3.contrast),
      saturation: parse_saturation(v3.saturation),
      vibrance: parse_vibrance(v3.vibrance),
      highlights: parse_highlights(v3.highlights),
      shadows: parse_shadows(v3.shadows),
      light: if v3.light_id == "None" {
        LightParams::None
      }else{
        LightParams::Some{
          id: v3.light_id.clone(),
          strength: v3.light_strength,
        }
      },
      filter: if v3.filter_id == "None" {
        FilterParams::None
      }else{
        FilterParams::Some{
          id: v3.filter_id.clone(),
          strength: v3.filter_strength,
        }
      },
      momo: Some(match v3.momo{
        camera_params::CameraParamsV3MomoHidden::Enable => CameraParamsMomoHidden::Enable,
        camera_params::CameraParamsV3MomoHidden::Disable{
          momo_pose,
          horizontal,
          distance,
          height,
          rotate_momo,
          auto_ground_snap,
          floating_effect,
          pose_with_nikki,
          momo_pose_time,
        } => CameraParamsMomoHidden::Disable{
          momo_pose,
          momo_pose_time,
          horizontal: parse_horizontal(horizontal),
          distance: parse_distance(distance),
          height: parse_height(height),
          rotate_momo: parse_rotate_momo(rotate_momo),
          auto_ground_snap: if auto_ground_snap == 1 { true } else { false },
          floating_effect: if floating_effect == 1 { true } else { false },
          pose_with_nikki: if pose_with_nikki == 1 { true } else { false },
        },
      }),
      nikki_pose_info: v3.nikki_pose_info.as_ref().map(|info| CameraParamsNikkiPoseInfo{
        pose_id: info.pose_id,
        playing_percent: info.playing_percent,
        in_idle: info.in_idle == 1,
      }),
    },
  }
}

pub(crate) fn convert_nikki_photo_params(data: &image_custom_data::NikkiPhotoCustomData) -> NikkiPhotoParams{
  NikkiPhotoParams{
    multi_player: data.multi_player_handler.as_ref().map(convert_multi_player_params),
    photography: convert_nikki_photo_photography_params(data),
    camera: data.social_photo.as_ref().map(|social_photo|{
      convert_rich_camera_params(social_photo, &data.portrait_mode_handler)
    }),
    nikki: data.social_photo.as_ref().map(convert_nikki_params),
    momo: data.social_photo.as_ref()
      .map(|social_photo| &social_photo.da_miao_info)
      .map(convert_momo_params),
  }
}

pub(crate) fn convert_clock_in_photo_params(data: &image_custom_data::ClockInPhotoCustomData) -> ClockInPhotoParams{
  ClockInPhotoParams{
    tag: data.clock_game_plugin.tag,
    photography: convert_clock_in_photo_photography_params(&data),
    camera: data.social_photo.as_ref().map(|social_photo|{
      convert_rich_camera_params(social_photo, &data.portrait_mode_handler)
    }),
    nikki: data.social_photo.as_ref().map(convert_nikki_params),
    momo: data.social_photo.as_ref()
      .map(|social_photo| &social_photo.da_miao_info)
      .map(convert_momo_params),
  }
}

pub(crate) fn convert_collage_params(data: &image_custom_data::CollageCustomData) -> CollageParams{
  CollageParams{
    template_id: data.template_id,
    region_pictures: data.region_pictures.iter().map(|region_picture|{
      RegionPicture{
        position: (region_picture.position.x, region_picture.position.y),
        rotation: region_picture.rotation,
        scale: region_picture.scale,
        image_id: region_picture.image_id.clone(),
        ori_custom_data: convert_nikki_photo_params(&region_picture.ori_custom_data),
      }
    }).collect(),
  }
}

pub(crate) fn convert_diy_params(data: &image_custom_data::DIYCustomData) -> ClothDiyParams{
  ClothDiyParams{
    pose_id: data.content.pose_id,
    clothes: convert_cloth(
      &data.content.wearing_clothes,
      Some(&data.content.wearing_diy_infos),
      &data.content.pattern_data,
      &data.content.ns_hidden_data,
      &data.content.attachment_data,
    ),
  }
}

pub(crate) fn convert_multi_player_params(data: &image_custom_data::MultiPlayerHandler) -> MultiPlayerParams{
  MultiPlayerParams{
    role_id: data.role_id,
    pose_id: data.pose_id.as_value().cloned(),
    pose_playing_percent: data.pose_playing_percent.as_value().cloned(),
  }
}

pub(crate) fn convert_nikki_photo_photography_params(data: &image_custom_data::NikkiPhotoCustomData) -> PhotographyParams{
  PhotographyParams{
    photo_mode: data.normal_photo_info.as_ref().map(|info| info.photo_mode.clone()),
    edit: match &data.edit_photo_handler{
      Some(edit_photo_handler) => {
        EditPhotoState::Enabled(EditPhotoParams{
          has_sticker: edit_photo_handler.has_sticker,
          has_text: edit_photo_handler.has_text,
        })
      },
      None => EditPhotoState::Disabled,
    },
    date: data.social_photo.as_ref().map(|social_photo|{
      ShootingDate{
        day: social_photo.time.day,
      }
    }),
    time: data.social_photo.as_ref().map(|social_photo|{
      ShootingTime{
        hour: social_photo.time.hour,
        min: social_photo.time.min,
        sec: social_photo.time.sec,
      }
    }),
    location: data.social_photo.as_ref().map(|social_photo|{
      parse_location(
        social_photo.photo_info.nikki_loc_x,
        social_photo.photo_info.nikki_loc_y,
        social_photo.photo_info.nikki_loc_z,
        social_photo.track_info.as_ref(),
      )
    }),
    weather: data.social_photo.as_ref().map(|social_photo| social_photo.weather_type.clone()),
    wind_intensity: data.normal_photo_info.as_ref().map(|info| info.wind_intensity.clone()),
    wind_direction: data.normal_photo_info.as_ref().map(|info| info.wind_direction.clone()),
    photo_wall: match &data.photo_wall_plugin{
      Some(photo_wall) => photo_wall.photo_id.as_vec(),
      None => vec![],
    },
    task: convert_task_params(data),
  }
}

pub(crate) fn convert_clock_in_photo_photography_params(data: &image_custom_data::ClockInPhotoCustomData) -> PhotographyParams{
  PhotographyParams{
    photo_mode: None,
    edit: EditPhotoState::Disabled,
    date: data.social_photo.as_ref().map(|social_photo|{
      ShootingDate{
        day: social_photo.time.day,
      }
    }),
    time: data.social_photo.as_ref().map(|social_photo|{
      ShootingTime{
        hour: social_photo.time.hour,
        min: social_photo.time.min,
        sec: social_photo.time.sec,
      }
    }),
    location: data.social_photo.as_ref().map(|social_photo|{
      parse_location(
        social_photo.photo_info.nikki_loc_x,
        social_photo.photo_info.nikki_loc_y,
        social_photo.photo_info.nikki_loc_z,
        social_photo.track_info.as_ref(),
      )
    }),
    weather: data.social_photo.as_ref().map(|social_photo| social_photo.weather_type.clone()),
    wind_intensity: None,
    wind_direction: None,
    photo_wall: vec![],
    task: vec![],
  }
}

pub(crate) fn convert_rich_camera_params(data: &image_custom_data::SocialPhoto, portrait_data: &Option<image_custom_data::PortraitModeHandler>) -> RichCameraParams{
  const DEFAULT_CAMERA_PARAMS: CameraParams = CameraParams{
    camera_actor_loc: (0.0, 0.0, 0.0),
    camera_actor_rot: (0.0, 0.0, 0.0),
    camera_component_loc: (0.0, 0.0, 0.0),
    camera_component_rot: (0.0, 0.0, 0.0),
    portrait_mode: false,
    camera_focal_length: 0.0,
    aperture_section: 0,
    vignette_intensity: 0.0,
    bloom_intensity: 0.0,
    bloom_threshold: 0.0,
    brightness: 0.0,
    exposure: 0.0,
    contrast: 0.0,
    saturation: 0.0,
    vibrance: 0.0,
    highlights: 0.0,
    shadows: 0.0,
    light: LightParams::None,
    filter: FilterParams::None,
    momo: None,
    nikki_pose_info: None,
  };

  let params = parse_camera_params(&data.camera_params).as_ref().map(convert_camera_params);

  RichCameraParams{
    params: data.camera_params.clone(),
    portrait_mode: match portrait_data{
      Some(portrait_mode_handler) => {
        if portrait_mode_handler.portrait_mode == 1 { true } else { false }
      },
      None => false,
    },
    zoom: {
      let i = &data.photo_info;
      let dx = i.nikki_loc_x - i.camera_actor_loc_x;
      let dy = i.nikki_loc_y - i.camera_actor_loc_y;
      let dz = i.nikki_loc_z - i.camera_actor_loc_z;
      let distance = (dx * dx + dy * dy + dz * dz).sqrt();
      -0.0035 * distance + 6.45
    },
    focal_length: data.photo_info.camera_focal_length,
    rotation: data.photo_info.camera_actor_rot_roll,
    aperture_section: data.photo_info.aperture_section,
    vignette_intensity: data.photo_info.vignette_intensity,
    bloom_intensity: params.as_ref().unwrap_or(&DEFAULT_CAMERA_PARAMS).bloom_intensity,
    bloom_threshold: params.as_ref().unwrap_or(&DEFAULT_CAMERA_PARAMS).bloom_threshold,
    brightness: params.as_ref().unwrap_or(&DEFAULT_CAMERA_PARAMS).brightness,
    exposure: params.as_ref().unwrap_or(&DEFAULT_CAMERA_PARAMS).exposure,
    contrast: params.as_ref().unwrap_or(&DEFAULT_CAMERA_PARAMS).contrast,
    saturation: params.as_ref().unwrap_or(&DEFAULT_CAMERA_PARAMS).saturation,
    vibrance: params.as_ref().unwrap_or(&DEFAULT_CAMERA_PARAMS).vibrance,
    highlights: params.as_ref().unwrap_or(&DEFAULT_CAMERA_PARAMS).highlights,
    shadows: params.as_ref().unwrap_or(&DEFAULT_CAMERA_PARAMS).shadows,
    light: if data.photo_info.light_id == "None" {
      LightParams::None
    }else{
      LightParams::Some{
        id: data.photo_info.light_id.clone(),
        strength: data.photo_info.light_strength,
      }
    },
    filter: if data.photo_info.filter_id == "None" {
      FilterParams::None
    }else{
      FilterParams::Some{
        id: data.photo_info.filter_id.clone(),
        strength: data.photo_info.filter_strength,
      }
    },
    pose: data.photo_info.pose_id,
    framed_moment: 0,
    momo: params.as_ref().unwrap_or(&DEFAULT_CAMERA_PARAMS).momo.clone().map(|momo_hidden|{
      match momo_hidden{
        CameraParamsMomoHidden::Enable => RichCameraParamsMomoHidden::Enable,
        CameraParamsMomoHidden::Disable{
          momo_pose,
          momo_pose_time,
          horizontal,
          distance,
          height,
          rotate_momo,
          auto_ground_snap,
          floating_effect,
          pose_with_nikki,
        } => RichCameraParamsMomoHidden::Disable{
          momo_pose,
          momo_pose_time,
          horizontal,
          distance,
          height,
          rotate_momo,
          auto_ground_snap,
          floating_effect,
          pose_with_nikki,
        },
      }
    }),
    nikki_pose_info: params.as_ref().unwrap_or(&DEFAULT_CAMERA_PARAMS).nikki_pose_info.as_ref().map(|info| RichCameraParamsNikkiPoseInfo{
      pose_id: info.pose_id,
      playing_percent: info.playing_percent,
      in_idle: info.in_idle,
    })
  }
}

pub(crate) fn convert_nikki_params(data: &image_custom_data::SocialPhoto) -> NikkiParams{
  NikkiParams{
    giant_state: if let Some(true) = data.giant_state { true } else { false },
    hidden: data.photo_info.nikki_hidden,
    loc: (data.photo_info.nikki_loc_x, data.photo_info.nikki_loc_y, data.photo_info.nikki_loc_z),
    rot: (data.photo_info.nikki_rot_yaw, data.photo_info.nikki_rot_pitch, data.photo_info.nikki_rot_roll),
    scale: (data.photo_info.nikki_scale_x, data.photo_info.nikki_scale_y, data.photo_info.nikki_scale_z),
    dressing: DressingParams{
      clothes: data.photo_info.nikki_clothes.as_ref().map(|nikki_clothes|{
        convert_cloth(nikki_clothes, Some(&data.photo_info.nikki_diy), &data.photo_info.pattern_data, &None, &data.photo_info.nikki_attachment_data)
      }).unwrap_or(vec![]),
      eureka: data.photo_info.magicball_color_ids.clone().unwrap_or(vec![]).iter().map(parse_eureka).collect(),
    },
    weapon: data.weapon_snap_shot.as_ref().map(|weapon_snap_shot|{
      WeaponParams{
        id: weapon_snap_shot.weapon_id,
        slot_type: weapon_snap_shot.slot_type.clone(),
        state: weapon_snap_shot.custom_state.clone(),
      }
    }),
    interactions: data.interactions.as_vec().iter().map(|interaction|{
      ObjectParams{
        id: interaction.cfg_id,
        loc: (interaction.loc_x, interaction.loc_y, interaction.loc_z),
        rot: (interaction.rot_yaw, interaction.rot_pitch, interaction.rot_roll),
        scale: (interaction.scale_x, interaction.scale_y, interaction.scale_z),
      }
    }).collect(),
    mount: match &data.mount_info{
      Some(mount_info) => {
        mount_info.as_option_ref().map(|mount|{
          ObjectParams{
            id: mount.config_id.clone(),
            loc: (mount.loc_x, mount.loc_y, mount.loc_z),
            rot: (mount.rot_yaw, mount.rot_pitch, mount.rot_roll),
            scale: (mount.scale_x, mount.scale_y, mount.scale_z),
          }
        })
      },
      None => None,
    },
    carrier: data.carrier_info.as_ref().map(|carrier|{
      ObjectParams{
        id: carrier.config_obj_id.clone(),
        loc: (carrier.loc_x, carrier.loc_y, carrier.loc_z),
        rot: (carrier.rot_yaw, carrier.rot_pitch, carrier.rot_roll),
        scale: (carrier.scale_x, carrier.scale_y, carrier.scale_z),
      }
    }),
  }
}

pub(crate) fn convert_momo_params(data: &OptionMap<image_custom_data::DaMiaoInfo>) -> MomoHiddenState{
  match &data{
    OptionMap::None{} => MomoHiddenState::Enabled,
    OptionMap::Some(momo_data) => {
      MomoHiddenState::Disabled(MomoParams{
        loc: (momo_data.loc_x, momo_data.loc_y, momo_data.loc_z),
        rot: (momo_data.rot_yaw, momo_data.rot_pitch, momo_data.rot_roll),
        scale: (momo_data.scale_x, momo_data.scale_y, momo_data.scale_z),
        clothes: convert_cloth(&momo_data.cloth_ids, None, &None, &None, &None),
      })
    },
  }
}

pub(crate) fn convert_task_params(data: &image_custom_data::NikkiPhotoCustomData) -> Vec<TaskParams>{
  let mut res = Vec::new();

  if let Some(puzzle_game) = &data.puzzle_game_plugin{
    if puzzle_game.tag != -1 {
      res.push(TaskParams::Puzzle(puzzle_game.tag));
    }
  };

  if let Some(risk_photo) = &data.risk_photo{
    if !risk_photo.is_empty() {
      res.push(TaskParams::Risk(risk_photo.as_map()))
    }
  };

  if let Some(interactive_photo) = &data.interactive_photo{
    if !interactive_photo.is_empty() {
      res.push(TaskParams::Interactive(interactive_photo.as_map()))
    }
  };

  res
}

pub(crate) fn convert_cloth(
  data: &Vec<i64>,
  data_nikki_diy: Option<&AdaptiveArray<image_custom_data::NikkiDIY>>,
  data_pattern_data: &Option<IdMap<i64>>,
  data_effect_hidden: &Option<IdMap<i64>>,
  data_attachment_data: &Option<IdMap<HashMap<i32, HashMap<String, image_custom_data::NikkiAttachmentData>>>>,
) -> Vec<ClothParams>{
  let mut res = Vec::new();

  let mut set = HashSet::new();
  if let Some(nikki_diy) = data_nikki_diy {
    let diy_clothes = convert_nikki_diy(nikki_diy);

    set.extend(diy_clothes.iter().map(|param| param.cloth.id));
    res.extend_from_slice(&diy_clothes);
  }

  for cloth in data {
    if !set.contains(cloth) {
      res.push(ClothParams{
        cloth: parse_cloth(cloth),
        diy: None,
        pattern_mode: None,
        effect_hidden: None,
        attachment_data: HashMap::new(),
      })
    }
  }

  if let Some(pattern_data) = data_pattern_data {
    for cloth_params in res.iter_mut() {
      cloth_params.pattern_mode = pattern_data.get(&cloth_params.cloth.id).copied();
    }
  }

  if let Some(effect_hidden) = data_effect_hidden {
    for cloth_params in res.iter_mut() {
      cloth_params.effect_hidden = effect_hidden.get(&cloth_params.cloth.id).map(|value| *value == 1);
    }
  }

  if let Some(attachment_data) = data_attachment_data.as_ref() {
    for cloth_params in res.iter_mut() {
      cloth_params.attachment_data = attachment_data.get(&cloth_params.cloth.id).map(convert_attachment_data_box).unwrap_or(HashMap::new());
    }
  }

  res
}

pub(crate) fn convert_attachment_data_box(data: &HashMap<i32, HashMap<String, image_custom_data::NikkiAttachmentData>>) -> HashMap<i32, HashMap<String, AttachmentData>>{
  data.iter().map(|(k, v)|{
    (k.clone(), v.iter().map(|(k, v)|{
      (k.clone(), convert_attachment_data(v))
    }).collect())
  }).collect()
}

pub(crate) fn convert_attachment_data(data: &image_custom_data::NikkiAttachmentData) -> AttachmentData{
  AttachmentData{
    bone_name: data.bone_name.clone(),
    ref_bone_name: data.ref_bone_name.clone(),
    enable_cloth_match: data.enable_cloth_match,
    hidden: data.hidden,
    partially_modified: data.partially_modified,
    offset: AttachmentOffset{
      translation: AttachmentTranslation{
        x: data.offset.translation.x,
        y: data.offset.translation.y,
        z: data.offset.translation.z,
      },
      rotation: AttachmentRotation{
        x: data.offset.rotation.x,
        y: data.offset.rotation.y,
        z: data.offset.rotation.z,
        w: data.offset.rotation.w,
      },
      scale: AttachmentScale{
        x: data.offset.scale.x,
        y: data.offset.scale.y,
        z: data.offset.scale.z,
      },
    },
  }
}

pub(crate) fn convert_nikki_diy(data: &AdaptiveArray<image_custom_data::NikkiDIY>) -> Vec<ClothParams>{
  fn convert_color_params(data_color: &Option<image_custom_data::Color>, data_grid: &Option<i64>) -> Option<DyeColorParams>{
    match (data_color, data_grid){
      (Some(color), Some(grid)) => {
        Some(DyeColorParams{
          color: (color.r, color.g, color.b, color.a),
          color_grid: grid.clone(),
        })
      },
      (_, _) => None,
    }
  }

  #[inline]
  fn convert_hair(item: &image_custom_data::NikkiDIY, hair: &image_custom_data::HairCoreData) -> OutfitDyeData{
    OutfitDyeData::Hair(OutfitDyeHairData{
      target_group_id: item.target_group_id,
      feature_tag: item.feature_tag,
      color_0: DyeColorParams{
        color: if let Some(color) = &hair.target_color_0 { (color.r, color.g, color.b, color.a) } else { (0.0, 0.0, 0.0, 0.0) },
        color_grid: hair.color_grid_id_0,
      },
      color_1: convert_color_params(&hair.target_color_1, &hair.color_grid_id_1),
      roughness: hair.roughness_offset,
      color_mode: hair.hair_color_mode,
    })
  }
  #[inline]
  fn convert_general(item: &image_custom_data::NikkiDIY, general: &image_custom_data::GeneralCoreData) -> OutfitDyeData{
    OutfitDyeData::General(OutfitDyeGeneralData{
      target_group_id: item.target_group_id,
      feature_tag: item.feature_tag,
      color: DyeColorParams{
        color: (general.r, general.g, general.b, general.a),
        color_grid: general.color_grid_id,
      },
    })
  }
  #[inline]
  fn convert_special_effect(item: &image_custom_data::NikkiDIY, special_effect: &image_custom_data::SpecialEffectCoreData) -> SpecialEffectData{
    SpecialEffectData{
      target_group_id: item.target_group_id,
      feature_tag: item.feature_tag,
      color_grid: special_effect.color_grid_id,
      cover_diy_color: special_effect.cover_diy_color,
    }
  }
  #[inline]
  fn convert_pattern_creation(item: &image_custom_data::NikkiDIY, pattern_creation: &image_custom_data::PatternCreationCoreData) -> PatternCreationData{
    PatternCreationData{
      target_group_id: item.target_group_id,
      feature_tag: item.feature_tag,
      texture_id: pattern_creation.replace_texture_id,
      override_pattern_a: pattern_creation.override_pattern_a,
      tiling: 0.0,
    }
  }
  #[inline]
  fn convert_pattern_creation_ext(item: &image_custom_data::NikkiDIY, pattern_creation_ext: &image_custom_data::PatternCreationExtCoreData) -> PatternCreationData{
    PatternCreationData{
      target_group_id: item.target_group_id,
      feature_tag: item.feature_tag,
      texture_id: 0,
      override_pattern_a: None,
      tiling: pattern_creation_ext.tiling_data,
    }
  }

  fn resolve_item(item: &image_custom_data::NikkiDIY) -> ClothParams{
    ClothParams{
      cloth: parse_cloth(&item.target_cloth_id),
      diy: Some(match &item.core_data{
        image_custom_data::CoreData::Hair(hair) => DiyData{
          outfit_dye: vec![convert_hair(item, hair)],
          special_effect: vec![],
          pattern_creation: vec![],
        },
        image_custom_data::CoreData::General(general) => DiyData{
          outfit_dye: vec![convert_general(item, general)],
          special_effect: vec![],
          pattern_creation: vec![],
        },
        image_custom_data::CoreData::SpecialEffect(special_effect) => DiyData{
          outfit_dye: vec![],
          special_effect: vec![convert_special_effect(item, special_effect)],
          pattern_creation: vec![],
        },
        image_custom_data::CoreData::PatternCreation(pattern_creation) => DiyData{
          outfit_dye: vec![],
          special_effect: vec![],
          pattern_creation: vec![convert_pattern_creation(item, pattern_creation)],
        },
        image_custom_data::CoreData::PatternCreationExt(pattern_creation_ext) => DiyData{
          outfit_dye: vec![],
          special_effect: vec![],
          pattern_creation: vec![convert_pattern_creation_ext(item, pattern_creation_ext)],
        },
      }),
      pattern_mode: None,
      effect_hidden: None,
      attachment_data: HashMap::new(),
    }
  }


  let mut clothes: HashMap<i64, ClothParams> = HashMap::new();

  match data{
    AdaptiveArray::Array(items) => {
      // PatternCreationData 由 image_custom_data::CoreData::PatternCreation 与 image_custom_data::CoreData::PatternCreationExt 的数据组成
      // 将 image_custom_data::CoreData::PatternCreationExt (tiling_data字段) 单独收集
      // items 遍历完毕后, 再把 tiling_data 插回到 对应的 image_custom_data::CoreData::PatternCreation
      // {(cloth_id, target_group_id): tiling}
      let mut pattern_creation_tiling: HashMap<(i64, i64), f64> = HashMap::new();

      for item in items {
        match clothes.get_mut(&item.target_cloth_id){
          Some(params) => {
            match &item.core_data{
              image_custom_data::CoreData::Hair(hair) => {
                params.diy.as_mut().unwrap().outfit_dye.push(convert_hair(item, hair));
              },
              image_custom_data::CoreData::General(general) => {
                params.diy.as_mut().unwrap().outfit_dye.push(convert_general(item, general));
              }
              image_custom_data::CoreData::SpecialEffect(special_effect) => {
                params.diy.as_mut().unwrap().special_effect.push(convert_special_effect(item, special_effect));
              }
              image_custom_data::CoreData::PatternCreation(pattern_creation) => {
                params.diy.as_mut().unwrap().pattern_creation.push(convert_pattern_creation(item, pattern_creation));
              }
              image_custom_data::CoreData::PatternCreationExt(pattern_creation_ext) => {
                pattern_creation_tiling.insert((item.target_cloth_id, item.target_group_id), pattern_creation_ext.tiling_data);
              }
            };
          },
          None => {
            if let image_custom_data::CoreData::PatternCreationExt(pattern_creation_ext) = &item.core_data {
              pattern_creation_tiling.insert((item.target_cloth_id, item.target_group_id), pattern_creation_ext.tiling_data);
            }else{
              clothes.insert(item.target_cloth_id, resolve_item(item));
            }
          },
        }
      }

      for (id, params) in clothes.iter_mut() {
        if let Some(diy_data) = params.diy.as_mut() {
          for pattern_creation in &mut diy_data.pattern_creation {
            pattern_creation.tiling = match pattern_creation_tiling.get(&((*id, pattern_creation.target_group_id))){
              Some(tiling) => tiling.clone(),
              None => 1.0,
            }
          }
        }
      }
    },
    // 处理单例
    // 理论上不应该出现 image_custom_data::CoreData::PatternCreationExt
    AdaptiveArray::Item(item) => {
      clothes.insert(item.target_cloth_id, resolve_item(item));
    },
    AdaptiveArray::Empty{} => {},
  };

  let mut ordered: Vec<_> = clothes.into_values().collect();
  ordered.sort_by_key(|c| c.cloth.id);
  ordered
}

pub(crate) fn convert_net_cloth_diy_params(data: &diy_custom_data::NetDIYCustomData) -> ClothDiyParams{
  ClothDiyParams{
    pose_id: data.content.content.pose_id,
    clothes: convert_cloth(
      &data.content.content.wearing_clothes,
      Some(&data.content.content.wearing_diy_infos),
      &data.content.content.pattern_data,
      &data.content.content.ns_hidden_data,
      &data.content.content.attachment_data,
    ),
  }
}

pub(crate) fn convert_diy_history_share_code_params(data: &diy_custom_data::DiyHistoryShareCode) -> DiyHistoryShareCodeParams{
  DiyHistoryShareCodeParams{
    role_id: data.role_id.clone(),
    time_stamp: data.time_stamp,
    share_code: data.share_code.clone(),
  }
}

pub(crate) fn convert_diy_history_share_code_box(data: &diy_custom_data::DiyHistoryShareCodeBox) -> DiyHistoryShareCodeParamsBox{
  data.iter().map(convert_diy_history_share_code_params).collect()
}

pub(crate) fn convert_cloth_diy_qr_code(data: &diy_custom_data::ClothDiyQrCodeCustomData) -> ClothDiyQrCodeParams{
  ClothDiyQrCodeParams{
    share_code: data.content.share_code.clone(),
  }
}


pub(crate) fn convert_rich_build_data(data: &build_data::RichBuildData) -> RichBuildingParams{
  RichBuildingParams{
    name: data.name.clone(),
    cover_image: data.cover_image.clone(),
    map_id: data.map_id,
    last_modify_time: data.last_modify_time,
    uid: data.uid,
    game_area: data.game_area.clone(),
    template_type: data.template_type,
    furniture_count: data.place_info.len() as i32,
    version: data.extra_info.content.version.clone(),
  }
}
