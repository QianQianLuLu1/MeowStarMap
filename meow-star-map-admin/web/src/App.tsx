import { useState } from 'react'
import { AuthProvider, useAuth } from './auth/AuthContext'
import type { PageId } from './auth/rbac'
import { Layout } from './components/Layout'
import { DashboardPage } from './pages/DashboardPage'
import { LoginPage } from './pages/LoginPage'
import { ReportsPage } from './pages/ReportsPage'
import { UsersPage } from './pages/UsersPage'

function Root() {
  const { status } = useAuth()
  const [page, setPage] = useState<PageId>('dashboard')

  if (status === 'loading') {
    return <div className="flex h-screen items-center justify-center text-slate-500">加载中…</div>
  }
  if (status === 'anonymous') {
    return <LoginPage />
  }
  return (
    <Layout currentPage={page} onNavigate={setPage}>
      {page === 'dashboard' && <DashboardPage />}
      {page === 'reports' && <ReportsPage />}
      {page === 'users' && <UsersPage />}
    </Layout>
  )
}

export function App() {
  return (
    <AuthProvider>
      <Root />
    </AuthProvider>
  )
}
