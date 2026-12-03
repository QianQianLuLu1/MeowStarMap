import type { ReactNode } from 'react'
import { useAuth } from '../auth/AuthContext'
import { visibleNavItems, type PageId } from '../auth/rbac'

interface LayoutProps {
  currentPage: PageId
  onNavigate: (page: PageId) => void
  children: ReactNode
}

const ROLE_LABEL: Record<string, string> = {
  admin: '管理员',
  operator: '运营（只读）'
}

export function Layout({ currentPage, onNavigate, children }: LayoutProps) {
  const { user, ability, logout } = useAuth()
  const navItems = ability ? visibleNavItems(ability) : []
  const currentVisible = navItems.some((item) => item.id === currentPage)

  return (
    <div className="flex h-screen">
      <aside className="flex w-56 flex-col border-r border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-4 py-4">
          <div className="text-base font-semibold">喵星图 · 管理控制台</div>
          <div className="mt-1 text-xs text-slate-500">
            {user?.username}（{ROLE_LABEL[user?.role ?? ''] ?? user?.role}）
          </div>
        </div>
        <nav className="flex-1 space-y-1 p-3">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              className={`w-full rounded-md px-3 py-2 text-left text-sm transition ${
                currentPage === item.id
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>
        <div className="border-t border-slate-200 p-3">
          <button
            type="button"
            onClick={() => void logout()}
            className="w-full rounded-md px-3 py-2 text-left text-sm text-red-600 hover:bg-red-50"
          >
            退出登录
          </button>
        </div>
      </aside>
      <main className="flex-1 overflow-y-auto p-6">
        {currentVisible ? (
          children
        ) : (
          <div className="flex h-full items-center justify-center text-slate-400">
            没有访问该页面的权限
          </div>
        )}
      </main>
    </div>
  )
}
