import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import LoginGate from './LoginGate'

vi.mock('../api', () => ({
  api: {
    authCheck: vi.fn().mockResolvedValue({ required: true, authenticated: false }),
    login: vi.fn(),
  },
}))

describe('LoginGate', () => {
  it('renders the dark surface backdrop (bg-surface, not the missing bg-bg)', async () => {
    const { container } = render(<LoginGate><div>app</div></LoginGate>)
    await screen.findByText(/inicia sesión/i)
    expect((container.firstChild as HTMLElement).className).toContain('bg-surface')
  })

  it('login form has labelled fields', async () => {
    render(<LoginGate><div>app</div></LoginGate>)
    expect(await screen.findByLabelText(/usuario/i)).toBeTruthy()
    expect(screen.getByLabelText(/contraseña/i)).toBeTruthy()
  })
})
