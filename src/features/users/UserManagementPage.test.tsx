import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { UserManagementPage } from './UserManagementPage'

describe('UserManagementPage', () => {
  it('creates an account with selected requester role and initial password', async () => {
    const onCreateUser = vi.fn().mockResolvedValue(undefined)
    render(<UserManagementPage users={[]} depots={[]} loading={false} error={null} currentUserId="admin" onCreateUser={onCreateUser} onDeactivateUser={vi.fn()} onUpdateAccess={vi.fn()} />)
    fireEvent.change(screen.getByLabelText('Nombre y apellido'), { target: { value: 'Ana Pérez' } })
    fireEvent.change(screen.getByLabelText('Correo electrónico'), { target: { value: 'ana@empresa.com' } })
    fireEvent.change(screen.getByLabelText('Contraseña inicial'), { target: { value: 'initial-pass' } })
    fireEvent.change(screen.getByLabelText('Repetir contraseña inicial'), { target: { value: 'initial-pass' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Crear cuenta' }).closest('form')!)
    expect(await screen.findByRole('heading', { name: 'Cuentas registradas' })).toBeInTheDocument()
    expect(onCreateUser).toHaveBeenCalledWith({ email: 'ana@empresa.com', fullName: 'Ana Pérez', initialPassword: 'initial-pass', roles: ['requester'], depotId: null })
  })

  it('requires a depot when the stock responsible role is selected', () => {
    render(<UserManagementPage users={[]} depots={[]} loading={false} error={null} currentUserId="admin" onCreateUser={vi.fn()} onDeactivateUser={vi.fn()} onUpdateAccess={vi.fn()} />)
    fireEvent.click(screen.getByLabelText('Responsable de stock'))
    fireEvent.submit(screen.getByRole('button', { name: 'Crear cuenta' }).closest('form')!)
    expect(screen.getAllByRole('alert')[0]).toHaveTextContent('Asigna un depósito')
  })
})
