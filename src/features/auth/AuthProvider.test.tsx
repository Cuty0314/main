import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AuthProvider, useAuth } from './AuthProvider'

vi.mock('../../lib/supabase', () => ({ supabase: null }))

function AuthStatus() {
  const auth = useAuth()
  return <span>{auth.configured ? 'configurado' : 'sin configuración'}</span>
}

describe('AuthProvider', () => {
  it('reports an unconfigured Supabase client without exposing protected views', () => {
    render(<AuthProvider><AuthStatus /></AuthProvider>)
    expect(screen.getByText('sin configuración')).toBeInTheDocument()
  })
})
