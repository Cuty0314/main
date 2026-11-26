import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ChangeInitialPasswordPage } from './ChangeInitialPasswordPage'

describe('ChangeInitialPasswordPage', () => {
  it('rejects the initial password as the new password', () => {
    const onChangePassword = vi.fn()
    render(<ChangeInitialPasswordPage onChangePassword={onChangePassword} />)
    fireEvent.change(screen.getByLabelText('Contraseña inicial'), { target: { value: 'same-pass' } })
    fireEvent.change(screen.getByLabelText('Nueva contraseña'), { target: { value: 'same-pass' } })
    fireEvent.change(screen.getByLabelText('Repetir nueva contraseña'), { target: { value: 'same-pass' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar contraseña' }))
    expect(screen.getByRole('alert')).toHaveTextContent('La nueva contraseña debe ser diferente')
    expect(onChangePassword).not.toHaveBeenCalled()
  })
})
