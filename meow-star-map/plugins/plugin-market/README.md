# 插件市场（外部插件）

浏览官方插件源、下载插件包，并通知宿主完成安装/更新。市场本身没有写插件目录或注册表的能力：宿主会重新解析清单、校验作者与市场签名，并在确认弹窗后落盘。

## 构建与打包

```bash
npm install
npm run typecheck
npm run pack   # release/meow-star-map.plugin-market-3.0.0.zip
```

## 发布

1. 在管理后台以 `meow-star-map.plugin-market` 创建插件，上传上面的 zip；
2. 审核通过并签名发布后，客户端安装一次本插件，之后即可在市场内检查更新；
3. 已安装版本与市场最新版本不一致时，市场按钮显示「更新到 vX」，下载后交宿主覆盖升级，插件数据与授权按插件名保留。

网络域名固定为 `api.qianqianlulu.cn`（只读 GET），首次安装后需在「插件管理」授权。
