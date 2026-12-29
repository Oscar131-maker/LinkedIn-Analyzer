import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import NotesModal from './NotesModal'

vi.mock('../api', () => ({
  api: {
    profileNotes: vi.fn().mockResolvedValue([]),
    deleteNote: vi.fn(),
  },
}))

describe('NotesModal', () => {
  it('renders a labelled modal dialog (a11y)', async () => {
    render(<NotesModal username="acct1" onOpenPost={vi.fn()} onClose={vi.fn()} />)
    const dialog = await screen.findByRole('dialog', { name: /notas de @acct1/i })
    expect(dialog.getAttribute('aria-modal')).toBe('true')
  })

  it('empty state uses typographic quotes', async () => {
    render(<NotesModal username="acct1" onOpenPost={vi.fn()} onClose={vi.fn()} />)
    expect(await screen.findByText(/“Notas”/)).toBeTruthy()
  })
})
