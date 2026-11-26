import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { DepotOverview, type Depot } from './DepotOverview'

const depots: Depot[] = [
  { id: 'c', code: 'CENTRAL', name: 'Depósito central', kind: 'central', sort_order: 1 },
  ...Array.from({ length: 5 }, (_, index) => ({ id: `s${index}`, code: `SEC-0${index + 1}`, name: `Depósito secundario ${index + 1}`, kind: 'secondary' as const, sort_order: index + 2 })),
]

describe('DepotOverview', () => {
  it('shows one central depot and five secondary depots', () => {
    render(<DepotOverview depots={depots} loading={false} error={null} />)
    expect(screen.getByText('Depósito central')).toBeInTheDocument()
    expect(screen.getAllByText('Secundario')).toHaveLength(5)
    expect(screen.getByText('6 depósitos')).toBeInTheDocument()
  })
})
