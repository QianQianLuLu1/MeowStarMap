import { Component, type ReactNode } from 'react'

interface PluginErrorBoundaryProps {
  plugin: string
  onError: (plugin: string, error: Error) => void
  children: ReactNode
}

interface PluginErrorBoundaryState {
  message: string | null
}

/** 页面级兜底：插件渲染异常不拖垮 Shell，交给主进程做禁用/回滚判定 */
export class PluginErrorBoundary extends Component<
  PluginErrorBoundaryProps,
  PluginErrorBoundaryState
> {
  state: PluginErrorBoundaryState = { message: null }

  static getDerivedStateFromError(error: unknown): PluginErrorBoundaryState {
    return { message: error instanceof Error ? error.message : String(error) }
  }

  componentDidCatch(error: unknown): void {
    this.props.onError(
      this.props.plugin,
      error instanceof Error ? error : new Error(String(error))
    )
  }

  render(): ReactNode {
    if (this.state.message !== null) {
      return (
        <div role="alert" data-msm-motion="feedback" className="msm-feedback flex h-full flex-col items-center justify-center gap-4 text-ink">
          <h2 className="text-xl font-semibold text-danger">界面插件发生异常</h2>
          <p className="max-w-xl text-sm text-ink-2">
            插件「{this.props.plugin}」渲染失败：{this.state.message}
          </p>
          <button
            type="button"
            className="rounded bg-accent-soft px-4 py-2 text-sm text-accent-deep hover:bg-hover-strong"
            onClick={() => window.location.reload()}
          >
            重新加载
          </button>
        </div>
      )
    }
    return this.props.children
  }
}
