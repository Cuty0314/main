import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('../../lib/supabase', () => ({ supabase: null }))
import { ReportsPage } from './ReportsPage'

const depots = [
 { id: 'central', name: 'Depósito central', code: 'CENTRAL', kind: 'central' as const, sort_order: 1 },
 { id: 'secondary', name: 'Depósito secundario 1', code: 'SEC-01', kind: 'secondary' as const, sort_order: 2 },
]

describe('ReportsPage role controls', () => {
 it('shows consumption and valuation to a stock responsible without audit access', () => {
  render(<ReportsPage depots={depots} isAdmin={false} userDepotId="secondary" />)
  expect(screen.getByRole('heading', { name: 'Informes y auditoría' })).toBeInTheDocument()
  expect(screen.getByRole('tab', { name: 'Consumo' })).toBeInTheDocument()
  expect(screen.getByRole('tab', { name: 'Valoración' })).toBeInTheDocument()
  expect(screen.queryByRole('tab', { name: 'Auditoría' })).not.toBeInTheDocument()
  expect(screen.getByLabelText('Depósito')).toHaveValue('secondary')
 })
 it('shows the audit tab to an administrator', () => {
  render(<ReportsPage depots={depots} isAdmin userDepotId={null} />)
  expect(screen.getByRole('tab', { name: 'Auditoría' })).toBeInTheDocument()
  expect(screen.getByRole('option', { name: 'Todos los depósitos' })).toBeInTheDocument()
 })
})
