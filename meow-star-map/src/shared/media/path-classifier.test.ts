import { describe, expect, it } from 'vitest'
import {
  albumKeyFromPath,
  extractUidFromPath,
  gateAccountUid,
  isGamePlayPhotosTree,
  mediaSourceFromPath,
  resolveGamePhotoVariantPaths,
  resolveNativeThumbnailPath,
  sceneCategoryFromPath
} from './path-classifier'

describe('扫描路径分类', () => {
  it('UID 锚点优先于路径前方的无关数字段', () => {
    const p =
      'D:\\Games\\InfinityNikki\\X6Game\\Saved\\GamePlayPhotos\\100234567\\NikkiPhotos_HighQuality\\a.jpg'
    expect(extractUidFromPath(p)).toBe('100234567')
  })

  it('锚点后无纯数字目录时归 default，不回退到其他数字段', () => {
    const p = 'D:\\Games\\X6Game\\Saved\\GamePlayPhotos\\photo.jpg?x=123456'
    expect(extractUidFromPath(p)).toBe('default')
  })

  it('非官方相册路径沿用 6-12 位数字回退', () => {
    expect(extractUidFromPath('E:\\imports\\12345678\\a.jpg')).toBe('12345678')
    expect(extractUidFromPath('E:\\imports\\12345\\a.jpg')).toBe('default')
  })

  it('官方相册与兼容变体均识别', () => {
    expect(isGamePlayPhotosTree('D:/X6Game/Saved/GamePlayPhotos/1/a.jpg')).toBe(true)
    expect(isGamePlayPhotosTree('D:/X6Game/GamePlayPhotos/1/a.jpg')).toBe(true)
    expect(isGamePlayPhotosTree('C:/backup/GamePlayPhotos/a.jpg')).toBe(false)
  })

  it('相册键命中映射；官方相册下未收录目录保留原名，其余归 unknown', () => {
    expect(albumKeyFromPath('D:\\X6Game\\Saved\\GamePlayPhotos\\1\\NikkiPhotos_HighQuality\\a.jpg')).toBe(
      'nikkiphotos_highquality'
    )
    expect(albumKeyFromPath('D:\\X6Game\\Saved\\GamePlayPhotos\\1\\TravelJournal\\a.jpg')).toBe(
      'custom:TravelJournal'
    )
    expect(albumKeyFromPath('C:\\Users\\me\\Pictures\\Holiday\\a.jpg')).toBe('unknown')
  })

  it('媒体来源规则顺序敏感', () => {
    expect(mediaSourceFromPath('C:\\Program Files\\Launcher\\cache\\bg.webp')).toBe('launcher')
    expect(mediaSourceFromPath('D:\\X6Game\\Saved\\MallPic\\a.png')).toBe('launcher')
    expect(mediaSourceFromPath('D:\\X6Game\\Saved\\ScreenShot\\a.png')).toBe('launcher')
    expect(mediaSourceFromPath('D:\\X6Game\\ScreenShot\\a.png')).toBe('local_screenshot')
    expect(mediaSourceFromPath('D:\\X6Game\\Saved\\ScreenShot\\a.png')).toBe('launcher')
    expect(mediaSourceFromPath('D:\\CloudPhotos\\Temp\\a.jpg')).toBe('launcher')
    expect(mediaSourceFromPath('D:\\CloudPhotos\\a.jpg')).toBe('cloud')
    expect(
      mediaSourceFromPath('D:\\X6Game\\Saved\\GamePlayPhotos\\1\\NikkiPhotos_HighQuality\\a.jpg')
    ).toBe('game')
  })

  it('原生低清缩略图只在 HQ 目录段生效且保留分隔符形态', () => {
    expect(
      resolveNativeThumbnailPath(
        'D:\\X6Game\\Saved\\GamePlayPhotos\\1\\NikkiPhotos_HighQuality\\a.jpg'
      )
    ).toBe('D:\\X6Game\\Saved\\GamePlayPhotos\\1\\NikkiPhotos_LowQuality\\a.jpg')
    expect(resolveNativeThumbnailPath('D:\\Pictures\\NikkiPhotos_HighQuality\\a.jpg')).toBeNull()
  })

  it('UID 闸门：空允许集回退旧行为，非空时拦截虚拟数字段', () => {
    const gate = new Set(['100234567'])
    expect(gateAccountUid('100234567', gate)).toBe('100234567')
    expect(gateAccountUid('1700000000', gate)).toBe('default')
    expect(gateAccountUid('default', gate)).toBe('default')
    expect(gateAccountUid('1700000000', new Set())).toBe('1700000000')
  })

  it('场景分类按父目录特征', () => {
    expect(sceneCategoryFromPath('D:\\X6Game\\Saved\\GamePlayPhotos\\1\\NikkiPhotos_LowQuality\\a.jpg')).toBe(
      'thumbnail'
    )
    expect(sceneCategoryFromPath('D:\\X6Game\\Saved\\ScreenShot\\a.png')).toBe('screenshot')
    expect(sceneCategoryFromPath('D:\\X6Game\\Saved\\GamePlayPhotos\\1\\MagazinePhotos\\a.jpg')).toBe(
      'travel_journal'
    )
    expect(sceneCategoryFromPath('D:\\Pictures\\a.jpg')).toBe('other')
  })
})

describe('同图衍生副本路径推导', () => {
  it('标准布局下返回 LQ、ScreenShot、Saved\\ScreenShot 三个副本', () => {
    const hq = 'D:\\X6Game\\Saved\\GamePlayPhotos\\100234567\\NikkiPhotos_HighQuality\\a.jpg'
    expect(resolveGamePhotoVariantPaths(hq)).toEqual([
      'D:\\X6Game\\Saved\\GamePlayPhotos\\100234567\\NikkiPhotos_LowQuality\\a.jpg',
      'D:\\X6Game\\ScreenShot\\a.jpg',
      'D:\\X6Game\\Saved\\ScreenShot\\a.jpg'
    ])
  })

  it('保留原路径的分隔符形态（正斜杠路径不回退成反斜杠）', () => {
    const hq = 'D:/X6Game/Saved/GamePlayPhotos/42/NikkiPhotos_HighQuality/b.png'
    expect(resolveGamePhotoVariantPaths(hq)).toEqual([
      'D:/X6Game/Saved/GamePlayPhotos/42/NikkiPhotos_LowQuality/b.png',
      'D:/X6Game/ScreenShot/b.png',
      'D:/X6Game/Saved/ScreenShot/b.png'
    ])
  })

  it('非标准布局一律不推导，避免误伤同名用户文件', () => {
    expect(
      resolveGamePhotoVariantPaths(
        'D:\\X6Game\\Saved\\GamePlayPhotos\\alice\\NikkiPhotos_HighQuality\\a.jpg'
      )
    ).toEqual([])
    expect(
      resolveGamePhotoVariantPaths('D:\\Pictures\\NikkiPhotos_HighQuality\\a.jpg')
    ).toEqual([])
    expect(
      resolveGamePhotoVariantPaths('D:\\X6Game\\Saved\\GamePlayPhotos\\1\\NikkiPhotos_LowQuality\\a.jpg')
    ).toEqual([])
    expect(resolveGamePhotoVariantPaths('D:\\X6Game\\Saved\\GamePlayPhotos\\1\\a.jpg')).toEqual([])
  })
})
