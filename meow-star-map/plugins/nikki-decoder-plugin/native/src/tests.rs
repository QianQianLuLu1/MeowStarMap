use crate::transport::dispatch;
use serde_json::{json, Value};
use std::io::Cursor;

fn call(op: u32, input: &[u8]) -> Value {
    serde_json::from_slice(&dispatch(op, input).expect("unsupported shape")).unwrap()
}
fn invoke(op: u32, input: Value) -> Value {
    call(op, &serde_json::to_vec(&input).unwrap())
}

const CAMERA: &str = include_str!("../../test/fixtures/camera-v3.json");

#[test]
fn camera_math_and_version_tails() {
    for (raw, len) in [
        (include_str!("../../test/fixtures/camera-v1.json"), 31),
        (include_str!("../../test/fixtures/camera-v2.json"), 40),
        (CAMERA, 44),
    ] {
        let mut row: Value = serde_json::from_str(raw).unwrap();
        row[15] = json!(3);
        row[20] = json!(2);
        row[22] = json!(0.9);
        row[24] = json!(2.0);
        row[26] = json!(0.3);
        let out = invoke(2, row);
        assert_eq!(out["apertureSection"], 3);
        assert_eq!(out["bloomIntensity"], 0.25);
        assert!((out["brightness"].as_f64().unwrap() - 0.5).abs() < 1e-6);
        assert_eq!(out["contrast"], 1.0);
        assert_eq!(out["vibrance"], 0.6);
        assert_eq!(out["filter"]["value"]["id"], "FilterWarm");
        assert_eq!(out["momo"].is_object(), len >= 40);
        if len >= 40 {
            assert_eq!(out["momo"]["value"]["distance"], 80.0);
        }
        if len == 44 {
            assert_eq!(out["nikkiPoseInfo"]["poseId"], 777);
        }
    }
    assert_eq!(call(2, CAMERA.as_bytes())["apertureValue"], 2.8);
    assert!(dispatch(2, b"[1,2,3]").is_none());
}

#[test]
fn typed_and_untyped_maps() {
    let data = call(
        1,
        br#"{"test":"[:42:1]","n":[ :12:[:1:{"v":true}],13:[]],"r":9007199254740993}"#,
    );
    assert_eq!(data["test"], "[:42:1]");
    assert_eq!(data["n"]["12"]["1"]["v"], true);
    assert_eq!(data["r"], "9007199254740993");
    assert!(dispatch(1, b"[:5:").is_none());
}

#[test]
fn cloth_payload_and_attachment() {
    let sample: Value =
        serde_json::from_str(include_str!("../../test/fixtures/cloth-diy-payload.json")).unwrap();
    let mut payload = call(1, sample["payload"].as_str().unwrap().as_bytes());
    let inner = &mut payload["Content"]["Content"];
    inner["wearingDIYInfos"][4]["TargetGroupID"] = json!(4);
    inner["attachmentData"] = json!({"1020600092":{"1":{"clip":{
        "BoneName":"head","bHidden":false,"bPartiallyModified":true,"bEnableClothMatch":true,
        "Offset":{"Translation":{"X":1,"Y":2,"Z":3},"Rotation":{"X":0,"Y":0,"Z":0,"W":1},
                  "Scale3D":{"X":1,"Y":1,"Z":1}}
    }}}});
    let payload = invoke(4, payload);
    assert_eq!(payload["poseId"], 55);
    let first = &payload["clothes"][0];
    assert_eq!(
        first["attachmentData"]["1"]["clip"]["offset"]["translation"]["z"],
        3.0
    );
    assert_eq!(first["patternMode"], 0);
    assert_eq!(first["effectHidden"], true);
    assert_eq!(first["diy"]["outfitDye"][0]["kind"], "hair");
    assert_eq!(first["diy"]["outfitDye"][1]["kind"], "general");
    assert_eq!(
        payload["clothes"][1]["diy"]["specialEffect"][0]["colorGrid"],
        5
    );
    assert_eq!(
        payload["clothes"][1]["diy"]["patternCreation"][0]["tiling"],
        9.0
    );
}

#[test]
fn partial_customization_keeps_valid_patterns_and_attachment_bones() {
    let attachment = json!({
        "BoneName":"head","bHidden":false,"bEnableClothMatch":true,"bPartiallyModified":false,
        "Offset":{"Translation":{"X":1,"Y":2,"Z":3},"Rotation":{"X":0,"Y":0,"Z":0,"W":1},
        "Scale3D":{"X":1,"Y":1,"Z":1}}
    });
    let payload = invoke(
        4,
        json!({"Content":{"Content":{
            "wearingClothes":[1020600092,1021830003],
            "patternData":{"1020600092":0,"1021830003":"unknown"},
            "nsHiddenData":{"1020600092":1,"other":1},
            "attachmentData":{"1020600092":{"1":{"clip":attachment,"new":{}}}}
        }}}),
    );
    let first = &payload["clothes"][0];
    assert_eq!(first["patternMode"], 0);
    assert_eq!(first["effectHidden"], true);
    assert_eq!(first["attachmentData"]["1"]["clip"]["boneName"], "head");
    assert_eq!(payload["clothes"].as_array().unwrap().len(), 2);
    assert_eq!(
        payload["partialFields"],
        json!(["attachmentData", "nsHiddenData", "patternData"])
    );
}

#[test]
fn qr_in_large_screenshots_keeps_its_aspect_ratio() {
    use image::{DynamicImage, GrayImage, ImageFormat, Luma};
    let text = r#"{"Content":{"Content":"TEST-CODE#"}}"#;
    let code = qrcode::QrCode::new(text.as_bytes())
        .unwrap()
        .render::<Luma<u8>>()
        .min_dimensions(280, 280)
        .build();
    for (width, height) in [(3200, 720), (540, 5600)] {
        let mut screenshot = GrayImage::from_pixel(width, height, Luma([245]));
        image::imageops::replace(
            &mut screenshot,
            &code,
            i64::from(width - 400),
            i64::from(height - 410),
        );
        let mut bytes = Cursor::new(Vec::new());
        DynamicImage::ImageLuma8(screenshot)
            .write_to(&mut bytes, ImageFormat::Png)
            .unwrap();
        let found = call(8, bytes.get_ref());
        assert_eq!(found, json!([text]), "{width}x{height}");
    }
}

#[test]
fn malformed_optional_fields_do_not_erase_the_rest_of_the_photo() {
    let mut photo: Value =
        serde_json::from_str(include_str!("../../test/fixtures/photo-v3.json")).unwrap();
    photo["PhotoWallPlugin"] = json!({"photoID":[31,"bad",32]});
    photo["PuzzleGamePlugin"] = json!({"Tag":"bad"});
    photo["social_photo"]["CarrierInfo"] = json!({"ConfigObjID":false});
    photo["social_photo"]["WeaponSnapShot"] = json!({"weaponID":"bad"});
    photo["social_photo"]["photo_info"]["magicball_color_ids"] = json!([10031, null, "bad"]);
    let out = invoke(3, photo);
    assert_eq!(
        out["nikki"]["dressing"]["clothes"][0]["cloth"]["id"],
        1020600092
    );
    assert_eq!(out["nikki"]["dressing"]["eureka"][0]["id"], 10031);
    assert_eq!(out["multiPlayer"]["roleId"], 123);
    assert_eq!(out["photography"]["photoWall"], json!([31, 32]));
    assert_eq!(
        out["partialFields"],
        json!([
            "CarrierInfo",
            "PhotoWallPlugin",
            "PuzzleGamePlugin",
            "WeaponSnapShot",
            "magicballColorIds"
        ])
    );
}

#[test]
fn optional_sections_recover_per_field_in_normal_and_social_photos() {
    let photo = json!({
        "NormalPhotoInfo": {"PlaceableObjIDs":false,"PhotoInfo":{
            "nikkiClothes":[1020600092],"magicballColorIds":["10031","bad"]}},
        "SocialPhoto":{
            "GiantState":{},"MountInfo":{"ConfigID":"bad"},
            "DaMiaoInfo":{"ClothIDS":[1234567890,null]},
            "PhotoInfo":{"nikkiClothes":[1020600092], "nikkiWeaponTagName":123}},
        "MultiPlayerHandler":{"RoleID":12,"LocalPlayType":{}},
        "PortraitModeHandler":{"PortraitMode":[]},
        "EditPhotoHandler":{"hasText":"new"}
    });
    let out = invoke(3, photo);
    assert_eq!(out["normalDressing"]["eureka"][0]["id"], 10031);
    assert_eq!(
        out["nikki"]["dressing"]["clothes"][0]["cloth"]["id"],
        1020600092
    );
    assert_eq!(
        out["momo"]["value"]["clothes"][0]["cloth"]["id"],
        1234567890
    );
    assert!(out["partialFields"]
        .as_array()
        .unwrap()
        .contains(&json!("MountInfo")));
    assert!(out["partialFields"]
        .as_array()
        .unwrap()
        .contains(&json!("PortraitModeHandler")));
    assert!(out["partialFields"]
        .as_array()
        .unwrap()
        .contains(&json!("EditPhotoHandler")));
}

#[test]
fn actor_and_album_variants() {
    let mut photo: Value =
        serde_json::from_str(include_str!("../../test/fixtures/photo-v3.json")).unwrap();
    let s = &mut photo["social_photo"];
    s["CameraParams"] = json!(CAMERA);
    s["DaMiaoInfo"] = json!({"ClothIDS":[1234567890]});
    s["GiantState"] = json!(true);
    s["Interactions"] = json!({"CfgID":65,"LocX":4});
    s["MountInfo"] = json!({"ConfigID":99});
    s["CarrierInfo"] = json!({"ConfigObjID":22});
    s["WeaponSnapShot"] = json!({"weaponID":11,"slotType":"bow"});
    photo["InteractivePhoto"] = json!({"121":true});
    photo["PuzzleGamePlugin"] = json!({"Tag":8});
    photo["PhotoWallPlugin"] = json!({"photoID":[34]});
    photo["PortraitModeHandler"] = json!({"PortraitMode":1});
    let out = invoke(3, photo.clone());
    assert_eq!(
        out["nikki"]["dressing"]["clothes"][0]["cloth"]["id"],
        1020600092
    );
    assert_eq!(out["nikki"]["dressing"]["eureka"][0]["color"], 1);
    assert_eq!(out["nikki"]["weapon"]["id"], 11);
    assert_eq!(out["nikki"]["mount"]["id"], 99);
    assert_eq!(out["nikki"]["carrier"]["id"], 22);
    assert_eq!(out["nikki"]["giantState"], true);
    assert_eq!(out["nikki"]["interactions"][0]["loc"][0], 4.0);
    assert_eq!(
        out["momo"]["value"]["clothes"][0]["cloth"]["id"],
        1234567890
    );
    assert_eq!(out["multiPlayer"]["roleId"], 123);
    assert_eq!(out["camera"]["portraitMode"], true);
    assert_eq!(out["camera"]["nikkiPoseInfo"]["poseId"], 777);
    assert_eq!(out["photography"]["photoWall"][0], 34);
    assert_eq!(out["photography"]["task"][1]["value"]["121"], true);
    assert!(out["camera"].get("params").is_none());
    let collage = invoke(
        3,
        json!({"TemplateId":5,"RegionPictures":[{"Position":{"x":1,"y":2},
        "ImageId":"abc","Rotation":0,"Scale":1,"oriCustomData":photo}]}),
    );
    assert_eq!(
        collage["regionPictures"][0]["oriCustomData"]["nikki"],
        out["nikki"]
    );
    photo["ClockGamePlugin"] = json!({"Tag":42});
    let clock = invoke(3, photo);
    assert_eq!(clock["tag"], 42);
    assert_eq!(clock["kind"], "clock-in");
    let diy = invoke(3, json!({"Content":{"wearingClothes":[1020600092]}}));
    assert_eq!(diy["kind"], "diy");
    assert_eq!(diy["clothes"][0]["cloth"]["id"], 1020600092);
}

#[test]
fn home_history_and_qr() {
    let home = invoke(
        5,
        json!({"Name":"garden","MapID":9,"Uid":"1234567890123456","LastModifyTime":222,
        "GameArea":"A","TemplateType":3,"PlaceInfo":[{},{}],"ExtraInfo":{"Content":{"version":"V"}}}),
    );
    assert_eq!(home["furnitureCount"], 2);
    assert_eq!(home["version"], "V");
    assert_eq!(home["uid"], "1234567890123456");
    let data = invoke(
        6,
        json!([{"RoleID":"98","ShareCode":"VALUE","TimeStamp":42.5}]),
    );
    assert_eq!(data[0]["timeStamp"], 42.5);
    let text = r#"{"Content":{"Content":"ABC12345"}}"#;
    let code = qrcode::QrCode::new(text.as_bytes()).unwrap();
    let image = code.render::<image::Luma<u8>>().build();
    for format in [
        image::ImageFormat::Png,
        image::ImageFormat::Jpeg,
        image::ImageFormat::WebP,
    ] {
        let mut file = Cursor::new(Vec::new());
        if format == image::ImageFormat::WebP {
            image::DynamicImage::ImageLuma8(image.clone())
                .to_rgb8()
                .write_to(&mut file, format)
                .unwrap();
        } else {
            image.write_to(&mut file, format).unwrap();
        }
        let qr = call(8, file.get_ref());
        assert_eq!(qr[0], text);
        assert_eq!(call(7, qr[0].as_str().unwrap().as_bytes()), "ABC12345");
    }
    assert!(dispatch(8, b"no image").is_none());
}

#[test]
fn manifest_uses_numeric_keys_and_checks_trailing_bytes() {
    let raw = [0x83, 1, 0x90, 2, 0x90, 3, 0x91, 0x81, 1, 0xa1, b'x'];
    let json = dispatch(9, &raw).unwrap();
    assert_eq!(dispatch(10, &json).unwrap(), raw);
    assert!(dispatch(9, &[&raw[..], b"\0"].concat()).is_none());
    assert!(dispatch(9, &raw[..7]).is_none());
}

#[test]
fn ffi_releases_and_rejects_invalid_inputs() {
    use crate::transport::{nikki_params_free, nikki_params_parse};
    unsafe {
        let mut len = 0;
        let ptr = nikki_params_parse(1, b"{}".as_ptr(), 2, &mut len);
        assert!(!ptr.is_null());
        assert_eq!(len, 2);
        nikki_params_free(ptr, len);
        assert!(nikki_params_parse(99, b"[]".as_ptr(), 2, &mut len).is_null());
        assert_eq!(len, 0);
        assert!(nikki_params_parse(1, std::ptr::null(), 4, &mut len).is_null());
    }
}
