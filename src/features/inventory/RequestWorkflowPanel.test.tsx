import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { RequestWorkflowPanel } from './RequestWorkflowPanel'

const depots = [
  { id: 'central', code: 'C', name: 'Central', kind: 'central' as const },
  { id: 'secondary', code: 'S', name: 'Secundario', kind: 'secondary' as const },
]
const base = {
  depots,
  requests: [],
  units: [],
  operations: [],
  isAdmin: false,
  isCentralResponsible: false,
  responsibleDepotId: null,
  busy: false,
  message: '',
  onApproveRequest: vi.fn(),
  onRecordDispatch: vi.fn(),
  onRequestTransfer: vi.fn(),
  onApproveOperation: vi.fn(),
}

describe('request workflow permissions', () => {
  it('shows request approval only to administrators', () => {
    const request = { id: 'r1', request_number: 1, status: 'pending', submitted_at: '2026-11-24T10:00:00Z', destination_depot_id: 'secondary', stock_request_lines: [{ id: 'l1', quantity: 2, fulfilled_quantity: 0, approved_at: null, parts: { internal_code: 'P1', description: 'Filtro' } }] }
    const { rerender } = render(<RequestWorkflowPanel {...base} requests={[request]} isAdmin />)
    expect(screen.getByRole('button', { name: 'Aprobar y reservar' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Aprobar y reservar' }))
    expect(base.onApproveRequest).toHaveBeenCalledWith('l1')
    rerender(<RequestWorkflowPanel {...base} requests={[request]} />)
    expect(screen.queryByRole('button', { name: 'Aprobar y reservar' })).not.toBeInTheDocument()
  })

  it('exposes transfer approval only to the assigned source depot responsible', () => {
    const operation = { id: 'o1', operation_number: 1, kind: 'transfer', status: 'pending_approval', source_depot_id: 'secondary', destination_depot_id: 'central', request_line_id: 'l1', quantity: 1, administrator_approved_at: null, responsible_approved_at: null }
    const { rerender } = render(<RequestWorkflowPanel {...base} operations={[operation]} responsibleDepotId="secondary" />)
    expect(screen.getByRole('button', { name: 'Aceptar salida' })).toBeInTheDocument()
    rerender(<RequestWorkflowPanel {...base} operations={[operation]} responsibleDepotId="central" />)
    expect(screen.queryByRole('button', { name: 'Aceptar salida' })).not.toBeInTheDocument()
  })
})
