# 年度 / 月度数据报告（nikki.report）

侧边栏「年度报告」页面：按年/月汇总图库。

- 出片量（照片/视频）、环比、活跃天数、日均、收藏
- 12 个月趋势条；单月视图显示当月最活跃日期
- 场景、套装、相册 Top 5 排行
- 数据来自 `media:list` 分页（500/页），不联网、不改库

## 构建与安装

```bash
cd meow-star-map/plugins/nikki-report-plugin
npm install
npm run build && npm run typecheck
npm run pack   # release/nikki.report-1.0.5.zip
```

安装后菜单出现「年度报告」（一级入口，排在「同步」之后）。
