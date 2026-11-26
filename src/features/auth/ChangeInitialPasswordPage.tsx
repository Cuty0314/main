import { useState } from 'react'
import type { FormEvent } from 'react'

export function ChangeInitialPasswordPage({ onChangePassword }: { onChangePassword: (currentPassword: string, newPassword: string) => Promise<void> }) {
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    if (newPassword !== confirmation) {
      setError('Las contraseñas nuevas no coinciden.')
      return
    }
    if (currentPassword === newPassword) {
      setError('La nueva contraseña debe ser diferente de la inicial.')
      return
    }
    setSubmitting(true)
    try {
      await onChangePassword(currentPassword, newPassword)
    } catch {
      setError('No se pudo actualizar la contraseña. Verifica la contraseña inicial e inténtalo nuevamente.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="auth-layout">
      <section className="auth-card" aria-labelledby="password-heading">
        <div className="brand brand-auth"><span className="brand-mark" aria-hidden="true">G</span><span>GMNOA</span></div>
        <p className="eyebrow">Primer ingreso</p>
        <h1 id="password-heading">Actualiza tu contraseña</h1>
        <p className="muted">Por seguridad, debes cambiar la contraseña inicial antes de acceder a la aplicación.</p>
        <form className="form-stack" onSubmit={handleSubmit}>
          <label>Contraseña inicial
            <input autoComplete="current-password" type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required />
          </label>
          <label>Nueva contraseña
            <input autoComplete="new-password" type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} required />
          </label>
          <label>Repetir nueva contraseña
            <input autoComplete="new-password" type="password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} required />
          </label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="primary-button" disabled={submitting} type="submit">{submitting ? 'Actualizando…' : 'Cambiar contraseña'}</button>
        </form>
      </section>
    </main>
  )
}
