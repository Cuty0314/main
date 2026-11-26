import { useState } from 'react'
import type { FormEvent } from 'react'

export function SignInPage({ onSignIn }: { onSignIn: (email: string, password: string) => Promise<void> }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setSubmitting(true)
    try {
      await onSignIn(email, password)
    } catch {
      setError('No se pudo iniciar sesión. Revisa el correo y la contraseña.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="auth-layout">
      <section className="auth-card" aria-labelledby="signin-heading">
        <div className="brand brand-auth"><span className="brand-mark" aria-hidden="true">G</span><span>GMNOA</span></div>
        <p className="eyebrow">Administración agropecuaria</p>
        <h1 id="signin-heading">Iniciar sesión</h1>
        <p className="muted">Ingresa con la cuenta que te asignó un administrador.</p>
        <form className="form-stack" onSubmit={handleSubmit}>
          <label>Correo electrónico
            <input autoComplete="username" type="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
          </label>
          <label>Contraseña
            <input autoComplete="current-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} required />
          </label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="primary-button" disabled={submitting} type="submit">{submitting ? 'Ingresando…' : 'Ingresar'}</button>
        </form>
      </section>
    </main>
  )
}
