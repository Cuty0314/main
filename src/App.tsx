import { useCallback, useEffect, useState } from 'react'
import { AuthProvider, useAuth } from './features/auth/AuthProvider'
import type { AppRole } from './features/auth/AuthProvider'
import { ChangeInitialPasswordPage } from './features/auth/ChangeInitialPasswordPage'
import { SignInPage } from './features/auth/SignInPage'
import { DepotOverview, type Depot } from './features/depots/DepotOverview'
import { UserManagementPage, type ManagedUser } from './features/users/UserManagementPage'
import { InventoryPage } from './features/inventory/InventoryPage'
import { PurchasingPage } from './features/purchasing/PurchasingPage'
import { ReportsPage } from './features/reports/ReportsPage'
import { ArchivePage } from './features/archive/ArchivePage'
import { supabase } from './lib/supabase'

function Application() {
  const auth = useAuth()
  const [section, setSection] = useState<'home' | 'depots' | 'users' | 'inventory' | 'purchasing' | 'reports' | 'archive'>('home')
  const [depots, setDepots] = useState<Depot[]>([])
  const [depotsLoading, setDepotsLoading] = useState(false)
  const [depotsError, setDepotsError] = useState<string | null>(null)
  const [users, setUsers] = useState<ManagedUser[]>([])
  const [usersLoading, setUsersLoading] = useState(false)
  const [usersError, setUsersError] = useState<string | null>(null)
  const isAdmin = auth.roles.includes('admin')
  const [assignedDepotId, setAssignedDepotId] = useState<string | null>(null)
  const centralDepotId = depots.find((depot) => depot.kind === 'central')?.id
  const isCentralResponsible = auth.roles.includes('stock_responsible') && assignedDepotId === centralDepotId

  const loadDepots = useCallback(async () => {
    if (!supabase) return
    setDepotsLoading(true); setDepotsError(null)
    const { data, error } = await supabase.from('depots').select('id, code, name, kind, sort_order').order('sort_order')
    if (error) setDepotsError('No se pudieron cargar los depósitos.')
    else setDepots((data ?? []) as Depot[])
    setDepotsLoading(false)
  }, [])

  const loadUsers = useCallback(async () => {
    if (!supabase || !isAdmin) return
    setUsersLoading(true); setUsersError(null)
    const { data, error } = await supabase.functions.invoke<{ users: ManagedUser[] }>('manage-users', { body: { action: 'list' } })
    if (error || !data) setUsersError('No se pudieron cargar las cuentas.')
    else setUsers(data.users)
    setUsersLoading(false)
  }, [isAdmin])

  useEffect(() => {
    if (auth.user && auth.isActive && !auth.mustChangePassword) void loadDepots()
  }, [auth.user, auth.isActive, auth.mustChangePassword, loadDepots])
  useEffect(() => { if (section === 'users' && isAdmin) void loadUsers() }, [section, isAdmin, loadUsers])
  useEffect(() => { if (!supabase || !auth.user) return; void supabase.from('depot_responsibles').select('depot_id').eq('user_id', auth.user.id).maybeSingle().then(({ data }) => setAssignedDepotId(data?.depot_id ?? null)) }, [auth.user])

  async function createUser(user: { email: string; fullName: string; initialPassword: string; roles: AppRole[]; depotId: string | null }) {
    if (!supabase) throw new Error('Supabase no está configurado')
    const { error } = await supabase.functions.invoke('manage-users', { body: { action: 'create', ...user } })
    if (error) throw error
    await loadUsers()
  }
  async function deactivateUser(userId: string) {
    if (!supabase) throw new Error('Supabase no está configurado')
    const { error } = await supabase.functions.invoke('manage-users', { body: { action: 'deactivate', userId } })
    if (error) throw error
    if (auth.user?.id === userId) { await auth.signOut(); return }
    await loadUsers()
  }
  async function updateAccess(userId: string, roles: AppRole[], depotId: string | null) {
    if (!supabase) throw new Error('Supabase no está configurado')
    const { error } = await supabase.functions.invoke('manage-users', { body: { action: 'set-access', userId, roles, depotId } })
    if (error) throw error
    await loadUsers()
  }
  async function changeInitialPassword(currentPassword: string, newPassword: string) {
    if (!supabase) throw new Error('Supabase no está configurado')
    const { error } = await supabase.functions.invoke('change-initial-password', { body: { currentPassword, newPassword } })
    if (error) throw error
    await auth.refreshAccess()
  }

  if (!auth.configured) return <main className="auth-layout"><section className="auth-card"><div className="brand brand-auth"><span className="brand-mark" aria-hidden="true">G</span><span>GMNOA</span></div><p className="eyebrow">Configuración</p><h1>Falta conectar Supabase</h1><p className="muted">Configura VITE_SUPABASE_URL y VITE_SUPABASE_PUBLISHABLE_KEY en el archivo local de entorno para habilitar el acceso.</p></section></main>
  if (auth.loading || auth.accessLoading) return <main className="auth-layout"><p role="status" className="muted">Verificando acceso…</p></main>
  if (!auth.user) return <SignInPage onSignIn={auth.signIn} />
  if (auth.mustChangePassword) return <ChangeInitialPasswordPage onChangePassword={changeInitialPassword} />
  if (auth.accessError) return <main className="auth-layout"><section className="auth-card"><h1>No se pudo cargar el perfil</h1><p className="form-error" role="alert">{auth.accessError}</p><button className="secondary-button" onClick={() => void auth.signOut()}>Cerrar sesión</button></section></main>
  if (!auth.isActive) return <main className="auth-layout"><section className="auth-card"><h1>Cuenta desactivada</h1><p className="muted">Contacta a un administrador para recuperar el acceso.</p><button className="secondary-button" onClick={() => void auth.signOut()}>Cerrar sesión</button></section></main>
  if (auth.roles.length === 0) return <main className="auth-layout"><section className="auth-card"><h1>Acceso pendiente</h1><p className="muted">Tu cuenta todavía no tiene un rol asignado. Contacta a un administrador.</p><button className="secondary-button" onClick={() => void auth.signOut()}>Cerrar sesión</button></section></main>

  return <div className="app-layout">
    <header className="topbar app-topbar"><a className="brand" href="/" aria-label="GMNOA, inicio" onClick={(event) => { event.preventDefault(); setSection('home') }}><span className="brand-mark" aria-hidden="true">G</span><span>GMNOA</span></a><div className="user-menu"><span>{auth.user.email}</span><button className="text-button" onClick={() => void auth.signOut()}>Cerrar sesión</button></div></header>
    <div className="workspace">
      <aside className="sidebar" aria-label="Navegación principal"><p className="sidebar-label">Aplicación</p><button className={section === 'home' ? 'nav-item selected' : 'nav-item'} onClick={() => setSection('home')}>Resumen</button><button className={section === 'depots' ? 'nav-item selected' : 'nav-item'} onClick={() => setSection('depots')}>Depósitos</button><button className={section === 'inventory' ? 'nav-item selected' : 'nav-item'} onClick={() => setSection('inventory')}>Inventario y solicitudes</button>{(isAdmin || isCentralResponsible) && <button className={section === 'purchasing' ? 'nav-item selected' : 'nav-item'} onClick={() => setSection('purchasing')}>Compras a proveedores</button>}{(isAdmin || auth.roles.includes('stock_responsible')) && <button className={section === 'reports' ? 'nav-item selected' : 'nav-item'} onClick={() => setSection('reports')}>Informes y auditoría</button>}{isAdmin && <button className={section === 'archive' ? 'nav-item selected' : 'nav-item'} onClick={() => setSection('archive')}>Archivo histórico</button>}{isAdmin && <button className={section === 'users' ? 'nav-item selected' : 'nav-item'} onClick={() => setSection('users')}>Usuarios y roles</button>}<div className="sidebar-note"><span className="status-dot" aria-hidden="true"/><span>Sesión protegida</span></div></aside>
      <main className="content-area">
        {section === 'home' && <section><p className="eyebrow">Panel principal</p><h1>Gestión de repuestos</h1><p className="muted welcome-copy">Sesión iniciada para <strong>{auth.user.email}</strong>. Los módulos se habilitan según tus roles.</p><div className="summary-cards"><article className="summary-card"><span className="summary-number">{depots.length}</span><span>Depósitos configurados</span></article><article className="summary-card"><span className="summary-number">{auth.roles.length}</span><span>Roles asignados</span></article></div></section>}
        {section === 'depots' && <DepotOverview depots={depots} loading={depotsLoading} error={depotsError} />}
        {section === 'inventory' && <InventoryPage depots={depots} userId={auth.user.id} isAdmin={isAdmin} isResponsible={auth.roles.includes('stock_responsible')} />}
        {section === 'purchasing' && <PurchasingPage isAdmin={isAdmin} isCentralResponsible={isCentralResponsible} />}
        {section === 'reports' && <ReportsPage depots={depots} isAdmin={isAdmin} userDepotId={assignedDepotId} />}
        {section === 'archive' && <ArchivePage isAdmin={isAdmin} />}
        {section === 'users' && isAdmin && <UserManagementPage users={users} depots={depots} loading={usersLoading} error={usersError} currentUserId={auth.user.id} onCreateUser={createUser} onDeactivateUser={deactivateUser} onUpdateAccess={updateAccess} />}
      </main>
    </div>
  </div>
}

function App() { return <AuthProvider><Application /></AuthProvider> }
export default App
