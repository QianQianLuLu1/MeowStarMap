# 自定义更新源（外部扩展插件）

从内置插件拆分出的示例：不渲染界面，只通过 `manifest.json` 声明一个可配置更新源。
安装并启用后，「关于」页会出现「自定义地址」，可填写 https 更新元数据地址。

```bash
npm install
npm run typecheck
npm run pack   # 产出 release/meow-star-map.custom-update-source-3.0.0.zip
```

上传 zip 到插件平台，审核通过后由平台写入市场签名。
