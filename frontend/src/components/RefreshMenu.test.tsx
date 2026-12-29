import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import RefreshMenu from './RefreshMenu'
import type { Profile } from '../types'

vi.mock('../api', () => ({
  api: {
    refreshProfile: vi.fn().mockResolvedValue({ job_id: 'job-1' }),
  },
  pollJob: vi.fn().mockResolvedValue({ status: 'done', detail: '12 posts nuevos' }),
}))

const profile: Profile = {
  username: 'satyanadella',
  full_name: 'Microsoft',
  biography: null,
  profile_pic_url: null,
  url: null,
  followers_count: null,
  follows_count: null,
  posts_count: null,
  language: null,
  scraped_at: null,
  stored_posts: 15,
}

const renderMenu = (onDone = vi.fn()) =>
  render(<RefreshMenu profile={profile} onDone={onDone} />)

describe('RefreshMenu', () => {
  it('opens the dropdown portaled to document.body so ancestors cannot clip it', () => {
    const { container } = renderMenu()
    fireEvent.click(screen.getByRole('button', { name: /actualizar/i }))

    const menu = screen.getByRole('menu')
    // rendered via createPortal — outside the component subtree, at body level
    expect(menu.parentElement).toBe(document.body)
    expect(container.contains(menu)).toBe(false)
    expect(menu.className).toContain('fixed')

    expect(screen.getByText('Solo nuevos')).toBeTruthy()
    expect(screen.getByText('Últimos 30 días')).toBeTruthy()
    expect(screen.getByText('Re-scrape completo')).toBeTruthy()
  })

  it('exposes menu semantics on the trigger', () => {
    renderMenu()
    const trigger = screen.getByRole('button', { name: /actualizar/i })
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
  })

  it('runs a refresh job and calls onDone after it finishes', async () => {
    const { api, pollJob } = await import('../api')
    const onDone = vi.fn()
    renderMenu(onDone)

    fireEvent.click(screen.getByRole('button', { name: /actualizar/i }))
    fireEvent.click(screen.getByText('Solo nuevos'))

    expect(api.refreshProfile).toHaveBeenCalledWith('satyanadella', 'new', 100)
    await waitFor(() => expect(pollJob).toHaveBeenCalledWith('job-1'))
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(await screen.findByText('12 posts nuevos')).toBeTruthy()
  })

  it('requests a bigger limit for a full re-scrape', async () => {
    const { api } = await import('../api')
    vi.mocked(api.refreshProfile).mockClear()
    renderMenu()

    fireEvent.click(screen.getByRole('button', { name: /actualizar/i }))
    fireEvent.click(screen.getByText('Re-scrape completo'))

    // full mode: max(stored_posts, 500)
    expect(api.refreshProfile).toHaveBeenCalledWith('satyanadella', 'full', 500)
  })

  it('closes the menu on outside click', () => {
    renderMenu()
    fireEvent.click(screen.getByRole('button', { name: /actualizar/i }))
    expect(screen.getByRole('menu')).toBeTruthy()

    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('menu')).toBeNull()
  })
})
