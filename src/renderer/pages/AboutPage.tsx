import React from 'react'
import { useTranslation } from 'react-i18next'
// 组件复用：关于内容不另写一份实现，直接消费设置页时代沉淀在 about-sections.tsx 的
// 三块（应用信息 + 联系方式由 AboutOverviewSection 组合，致谢与开源协议单独成块）。
import { AboutOverviewSection, AboutLicenseSection } from './settings/about-sections'

/**
 * 关于页（`about` 视图）。
 *
 * 原为 `SettingsPage` 的 `about` 分组（两节：应用信息与联系方式 / 致谢与开源协议），
 * 迁出为侧边栏一级板块后由本页承载。页面本身只负责页头与纵向排布，内容全部复用
 * `about-sections.tsx` 的既有块组件——检查更新、剪贴板、外链、版本号降级等行为
 * 因而与迁移前完全一致。
 */
export const AboutPage: React.FC = () => {
  const { t } = useTranslation()

  return (
    <div className="h-full flex flex-col">
      <h2 className="text-2xl font-semibold mb-4" style={{ color: 'var(--text-primary)' }}>
        {t('nav.about')}
      </h2>
      <div className="flex-1 min-h-0 overflow-y-auto max-w-2xl space-y-4">
        <AboutOverviewSection />
        <AboutLicenseSection />
      </div>
    </div>
  )
}
