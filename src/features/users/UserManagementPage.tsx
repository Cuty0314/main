import { useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import type { AppRole } from '../auth/AuthProvider'
import type { Depot } from '../depots/DepotOverview'

export type ManagedUser = {
  userId: string
  email: string
  fullName: string
  isActive: boolean
  mustChangePassword: boolean
  roles: AppRole[]
  depotId: string | null
  depotName: string | null
  createdAt: string
}

type NewUser = { email: string; fullName: string; initialPassword: string; roles: AppRole[]; depotId: string | null }
const roleLabels: Record<AppRole, string> = {
  admin: 'Administrador',
  stock_responsible: 'Responsable de stock',
  requester: 'Usuario solicitante',
}
const allRoles = Object.keys(roleLabels) as AppRole[]

export function UserManagementPage({ users, depots, loading, error, currentUserId, onCreateUser, onDeactivateUser, onUpdateAccess }: {
  users: ManagedUser[]
  depots: Depot[]
  loading: boolean
  error: string | null
  currentUserId: string
  onCreateUser: (newUser: NewUser) => Promise<void>
  onDeactivateUser: (userId: string) => Promise<void>
  onUpdateAccess: (userId: string, roles: AppRole[], depotId: string | null) => Promise<void>
}) {
  const [email, setEmail] = useState('')
  const [fullName, setFullName] = useState('')
  const [initialPassword, setInitialPassword] = useState('')
  const [passwordConfirmation, setPasswordConfirmation] = useState('')
  const [roles, setRoles] = useState<AppRole[]>(['requester'])
  const [depotId, setDepotId] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [busyUserId, setBusyUserId] = useState<string | null>(null)
  const [editingUserId, setEditingUserId] = useState<string | null>(null)
  const [draftRoles, setDraftRoles] = useState<AppRole[]>([])
  const [draftDepotId, setDraftDepotId] = useState('')
  const assignedDepotIds = useMemo(() => new Set(users.filter((user) => user.isActive && user.depotId).map((user) => user.depotId)), [users])
  const editingUser = users.find((user) => user.userId === editingUserId)

  function toggleRole(role: AppRole) {
    setRoles((current) => current.includes(role) ? current.filter((item) => item !== role) : [...current, role])
  }

  function toggleDraftRole(role: AppRole) {
    setDraftRoles((current) => current.includes(role) ? current.filter((item) => item !== role) : [...current, role])
    if (role === 'stock_responsible' && draftRoles.includes(role)) setDraftDepotId('')
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFormError(null)
    if (initialPassword !== passwordConfirmation) { setFormError('Las contraseñas iniciales no coinciden.'); return }
    if (roles.length === 0) { setFormError('Selecciona al menos un rol.'); return }
    if (roles.includes('stock_responsible') && !depotId) { setFormError('Asigna un depósito al responsable de stock.'); return }
    if (!roles.includes('stock_responsible') && depotId) { setFormError('El depósito solo se asigna a un responsable de stock.'); return }

    setSubmitting(true)
    try {
      await onCreateUser({ email, fullName, initialPassword, roles, depotId: depotId || null })
      setEmail(''); setFullName(''); setInitialPassword(''); setPasswordConfirmation(''); setRoles(['requester']); setDepotId('')
    } catch {
      setFormError('No se pudo crear la cuenta. Verifica los datos y vuelve a intentarlo.')
    } finally { setSubmitting(false) }
  }

  function startEditing(user: ManagedUser) {
    setEditingUserId(user.userId)
    setDraftRoles(user.roles)
    setDraftDepotId(user.depotId ?? '')
    setFormError(null)
  }

  async function saveAccess(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editingUser) return
    if (draftRoles.length === 0) { setFormError('Selecciona al menos un rol.'); return }
    if (draftRoles.includes('stock_responsible') && !draftDepotId) { setFormError('Asigna un depósito al responsable de stock.'); return }
    if (!draftRoles.includes('stock_responsible') && draftDepotId) { setFormError('El depósito solo se asigna a un responsable de stock.'); return }
    setBusyUserId(editingUser.userId)
    setFormError(null)
    try {
      await onUpdateAccess(editingUser.userId, draftRoles, draftDepotId || null)
      setEditingUserId(null)
    } catch {
      setFormError('No se pudo actualizar el acceso. Verifica que el depósito no esté asignado a otra persona.')
    } finally { setBusyUserId(null) }
  }

  async function handleDeactivate(user: ManagedUser) {
    if (!window.confirm(`¿Desactivar la cuenta de ${user.email}?`)) return
    setBusyUserId(user.userId)
    setFormError(null)
    try { await onDeactivateUser(user.userId) }
    catch { setFormError('No se pudo desactivar la cuenta. Inténtalo nuevamente.') }
    finally { setBusyUserId(null) }
  }

  return (
    <section aria-labelledby="users-heading">
      <div className="section-heading">
        <div><p className="eyebrow">Accesos</p><h2 id="users-heading">Usuarios y roles</h2></div>
        <span className="count-pill">{users.length} cuentas</span>
      </div>
      <div className="management-grid">
        <form className="panel form-stack" onSubmit={handleCreate}>
          <div><h3>Crear cuenta</h3><p className="muted">La contraseña inicial deberá cambiarse en el primer ingreso.</p></div>
          <label>Nombre y apellido<input autoComplete="name" value={fullName} onChange={(event) => setFullName(event.target.value)} required /></label>
          <label>Correo electrónico<input autoComplete="email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
          <label>Contraseña inicial<input autoComplete="new-password" type="password" value={initialPassword} onChange={(event) => setInitialPassword(event.target.value)} required /></label>
          <label>Repetir contraseña inicial<input autoComplete="new-password" type="password" value={passwordConfirmation} onChange={(event) => setPasswordConfirmation(event.target.value)} required /></label>
          <fieldset className="role-options"><legend>Roles</legend>
            {allRoles.map((role) => <label className="check-row" key={role}><input type="checkbox" checked={roles.includes(role)} onChange={() => toggleRole(role)} />{roleLabels[role]}</label>)}
          </fieldset>
          {roles.includes('stock_responsible') && <label>Depósito asignado
            <select value={depotId} onChange={(event) => setDepotId(event.target.value)} required>
              <option value="">Seleccionar depósito</option>
              {depots.map((depot) => <option key={depot.id} value={depot.id} disabled={assignedDepotIds.has(depot.id)}>{depot.name}{assignedDepotIds.has(depot.id) ? ' · ya asignado' : ''}</option>)}
            </select>
          </label>}
          {formError && !editingUser && <p className="form-error" role="alert">{formError}</p>}
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="primary-button" type="submit" disabled={submitting}>{submitting ? 'Creando…' : 'Crear cuenta'}</button>
        </form>

        <div className="panel users-list-panel">
          <div><h3>Cuentas registradas</h3><p className="muted">La información visible depende de tus permisos.</p></div>
          {loading ? <p className="muted" role="status">Cargando usuarios…</p> : users.length === 0 ? <p className="empty-state">No hay usuarios para mostrar.</p> : (
            <div className="table-scroll"><table><thead><tr><th>Usuario</th><th>Roles</th><th>Depósito</th><th>Estado</th><th><span className="sr-only">Acciones</span></th></tr></thead>
              <tbody>{users.map((user) => <tr key={user.userId}>
                <td><strong>{user.fullName || 'Sin nombre'}</strong><span className="table-subtitle">{user.email}</span></td>
                <td>{user.roles.map((role) => roleLabels[role]).join(', ') || 'Sin rol'}</td>
                <td>{user.depotName ?? '—'}</td>
                <td><span className={`state-badge ${user.isActive ? 'active' : 'inactive'}`}>{user.isActive ? (user.mustChangePassword ? 'Debe cambiar contraseña' : 'Activa') : 'Desactivada'}</span></td>
                <td className="action-cell">{user.isActive && <><button className="text-button" type="button" onClick={() => startEditing(user)}>Editar roles</button><button className="text-button danger-text" type="button" disabled={busyUserId === user.userId} onClick={() => void handleDeactivate(user)}>{busyUserId === user.userId ? 'Desactivando…' : user.userId === currentUserId ? 'Desactivar mi cuenta' : 'Desactivar'}</button></>}</td>
              </tr>)}</tbody>
            </table></div>
          )}
          {editingUser && <form className="access-editor form-stack" onSubmit={(event) => void saveAccess(event)}>
            <div><h3>Editar acceso: {editingUser.email}</h3><p className="muted">Una persona puede tener varios roles; cada responsable se asigna a un solo depósito.</p></div>
            <fieldset className="role-options"><legend>Roles</legend>{allRoles.map((role) => <label className="check-row" key={role}><input type="checkbox" checked={draftRoles.includes(role)} onChange={() => toggleDraftRole(role)} />{roleLabels[role]}</label>)}</fieldset>
            {draftRoles.includes('stock_responsible') && <label>Depósito asignado<select value={draftDepotId} onChange={(event) => setDraftDepotId(event.target.value)} required><option value="">Seleccionar depósito</option>{depots.map((depot) => { const occupied = assignedDepotIds.has(depot.id) && depot.id !== editingUser.depotId; return <option key={depot.id} value={depot.id} disabled={occupied}>{depot.name}{occupied ? ' · ya asignado' : ''}</option> })}</select></label>}
            {editingUser && formError && <p className="form-error" role="alert">{formError}</p>}
            <div className="button-row"><button className="primary-button" type="submit" disabled={busyUserId === editingUser.userId}>{busyUserId === editingUser.userId ? 'Guardando…' : 'Guardar acceso'}</button><button className="secondary-button" type="button" onClick={() => { setEditingUserId(null); setFormError(null) }}>Cancelar</button></div>
          </form>}
          {formError && !editingUser && <p className="form-error" role="alert">{formError}</p>}
        </div>
      </div>
    </section>
  )
}
