/**
 * 插件市场公钥（公开信息，可入仓；私钥只保存在管理后台）。
 *
 * 客户端在构建期注入这份公钥，用于离线校验 `msm1:market` 签名。
 * 轮换流程：先把新旧 kid 都放进这里并发布客户端，再切换服务端签名密钥。
 * 本地/CI 构建默认使用本文件；需要临时覆盖时设置 MSM_MARKETPLACE_PUBKEYS。
 */
export const MARKETPLACE_PUBKEYS = [
  'msm-20261207:XuMqy3RuyBrKx6_V8FrYEjUpEzFGcSaM6BegXu-EQCY'
].join(',')
