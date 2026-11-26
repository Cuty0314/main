import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('../../lib/supabase', () => ({ supabase: null }))
import { PurchasingPage } from './PurchasingPage'

describe('PurchasingPage access', () => {
  it('denies visibility to other users', () => {
    render(<PurchasingPage isAdmin={false} isCentralResponsible={false} />)
    expect(screen.getByText(/Acceso disponible para el responsable del depósito central/)).toBeInTheDocument()
  })
  it('shows purchasing forms to the central responsible', () => {
    render(<PurchasingPage isAdmin={false} isCentralResponsible />)
    expect(screen.getByRole('heading', { name: 'Compras a proveedores' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Solicitudes y respuestas de presupuestos' })).toBeInTheDocument()
  })
  it('shows the order approval queue to admins', () => {
    render(<PurchasingPage isAdmin isCentralResponsible={false} />)
    expect(screen.getByRole('heading', { name: 'Pedidos y recepciones' })).toBeInTheDocument()
  })
})
