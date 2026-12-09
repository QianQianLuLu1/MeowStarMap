import { StudioPanel } from './studio'
import { openStudioWindow } from './studio-window'
import type { MediaFile, PluginContext } from './shared'

function workshopTitle(files: MediaFile[]): string {
  return files[0]?.fileType === 'video' ? '视频工坊' : '照片工坊'
}

export function activate(ctx: PluginContext & {
  registerMediaAction(action: {
    id: string
    label: string
    order?: number
    when?: { fileTypes?: string[]; minFiles?: number; maxFiles?: number }
    run(files: MediaFile[]): void | Promise<void>
  }): void
}): void {
  const open = (files: MediaFile[]): void => {
    const openOverlay = (): void => {
      ctx.ui.openOverlay({
        id: 'nikki.photostudio.panel',
        title: workshopTitle(files),
        size: 'lg',
        component: () => (
          <StudioPanel ctx={ctx} files={files} />
        )
      })
    }
    openStudioWindow(ctx, files, openOverlay)
  }

  ctx.registerMediaAction({
    id: 'nikki.photostudio.open',
    label: '照片工坊',
    order: 40,
    when: { fileTypes: ['image'], minFiles: 1, maxFiles: 100 },
    run(files) {
      open(files)
    }
  })

  ctx.registerMediaAction({
    id: 'nikki.photostudio.video',
    label: '视频工坊',
    order: 41,
    when: { fileTypes: ['video'], minFiles: 1, maxFiles: 100 },
    run(files) {
      open(files)
    }
  })
}
