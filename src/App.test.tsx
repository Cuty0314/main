import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import App from './App'

describe('application shell', () => {
  it('fails closed when no Supabase client is configured', () => {
    render(<App />)
    expect(screen.getByRole('heading', { name: 'Falta conectar Supabase' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Gestión de repuestos' })).not.toBeInTheDocument()
  })
})
