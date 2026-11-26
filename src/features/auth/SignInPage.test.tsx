import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SignInPage } from './SignInPage'

describe('SignInPage', () => {
  it('submits the email and password provided by the user', async () => {
    const onSignIn = vi.fn().mockResolvedValue(undefined)
    render(<SignInPage onSignIn={onSignIn} />)
    fireEvent.change(screen.getByLabelText('Correo electrónico'), { target: { value: 'persona@empresa.com' } })
    fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: 'initial-pass' } })
    fireEvent.click(screen.getByRole('button', { name: 'Ingresar' }))
    await waitFor(() => expect(onSignIn).toHaveBeenCalledWith('persona@empresa.com', 'initial-pass'))
  })
})
