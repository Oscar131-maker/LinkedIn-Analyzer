import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import SavedView from './SavedView'
import type { Post } from '../types'

vi.mock('../api', () => ({
  api: {
    savedPosts: vi.fn(),
    savePosts: vi.fn().mockResolvedValue({ job_id: 'job-1' }),
    deletePost: vi.fn().mockResolvedValue({ ok: true }),
    categories: vi.fn().mockResolvedValue([]),
  },
  pollJob: vi.fn().mockResolvedValue({ status: 'done', detail: '1 posts guardados' }),
}))

// real serializers; only the DOM download is stubbed (URL.createObjectURL
// doesn't exist in jsdom)
vi.mock('../export', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../export')>()
  return { ...mod, downloadFile: vi.fn() }
})

const savedPost: Post = {
  id: 'urn:li:activity:77',
  short_code: '77',
  type: 'article',
  product_type: null,
  profile_username: 'satyanadella',
  caption: 'A saved article about agents',
  hashtags: null,
  mentions: null,
  url: null,
  timestamp: '2026-12-20T00:00:00Z',
  likes_count: 120,
  comments_count: 8,
  reposts_count: 3,
  video_duration: null,
  is_pinned: 0,
  display_url: null,
  video_url: null,
  media: {},
  source: 'saved',
}

const renderView = async () => {
  const { api } = await import('../api')
  vi.mocked(api.savedPosts).mockResolvedValue([savedPost])
  return render(<SavedView onOpenPost={vi.fn()} />)
}

describe('SavedView', () => {
  it('lists saved posts with the feed filter bar', async () => {
    await renderView()
    expect(await screen.findByText('A saved article about agents')).toBeTruthy()
    // full filter tooling is available on the saved feed
    expect(screen.getByRole('button', { name: /filtros/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^todos$/i })).toBeTruthy()
    // sort select carries an accessible name (a11y)
    expect(screen.getByRole('combobox', { name: /ordenar posts/i })).toBeTruthy()
  })

  it('submits pasted urls to savePosts and reloads the list', async () => {
    const { api, pollJob } = await import('../api')
    render(<SavedView onOpenPost={vi.fn()} />)

    fireEvent.change(
      screen.getByLabelText(/urls de posts a guardar/i),
      { target: { value: 'https://www.linkedin.com/posts/x_activity-1\n7302346926123798528' } },
    )
    fireEvent.click(screen.getByRole('button', { name: /^guardar$/i }))

    expect(api.savePosts).toHaveBeenCalledWith(
      'https://www.linkedin.com/posts/x_activity-1\n7302346926123798528',
    )
    await waitFor(() => expect(pollJob).toHaveBeenCalledWith('job-1', expect.any(Function)))
    expect(await screen.findByText('1 posts guardados')).toBeTruthy()
  })

  it('disables the save button with an empty textarea', () => {
    render(<SavedView onOpenPost={vi.fn()} />)
    const btn = screen.getByRole('button', { name: /^guardar$/i })
    expect((btn as HTMLButtonElement).disabled).toBe(true)
  })

  it('shows the empty state hint when there are no saved posts', async () => {
    const { api } = await import('../api')
    vi.mocked(api.savedPosts).mockResolvedValue([])
    render(<SavedView onOpenPost={vi.fn()} />)
    expect(await screen.findByText(/sin posts guardados/i)).toBeTruthy()
  })

  it('toggles the report view', async () => {
    await renderView()
    fireEvent.click(screen.getByRole('button', { name: /reporte/i }))
    expect(await screen.findByText(/reporte — guardados/i)).toBeTruthy()
  })

  it('exports the filtered view and all posts in CSV/JSON', async () => {
    const { downloadFile } = await import('../export')
    await renderView()
    // wait until posts are loaded — Exportar is disabled while empty
    await screen.findByText('A saved article about agents')

    fireEvent.click(screen.getByRole('button', { name: /exportar/i }))
    const menu = await screen.findByRole('menu')
    expect(menu.textContent).toContain('Vista filtrada · 1 posts')
    expect(menu.textContent).toContain('Todos · 1 posts')

    fireEvent.click(screen.getByRole('menuitem', { name: /csv — vista filtrada/i }))
    expect(downloadFile).toHaveBeenCalledWith(
      expect.stringMatching(/^posts-guardados-filtrados-.*\.csv$/),
      expect.stringContaining('\uFEFF'),
      'text/csv;charset=utf-8',
    )

    fireEvent.click(screen.getByRole('button', { name: /exportar/i }))
    fireEvent.click(await screen.findByRole('menuitem', { name: /json — todos/i }))
    expect(downloadFile).toHaveBeenLastCalledWith(
      expect.stringMatching(/^posts-guardados-todos-.*\.json$/),
      expect.stringContaining('"scope": "all"'),
      'application/json',
    )
  })

  it('deletes a saved post after confirmation', async () => {
    const { api } = await import('../api')
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    await renderView()
    expect(await screen.findByText('A saved article about agents')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /eliminar post/i }))
    await waitFor(() => expect(api.deletePost).toHaveBeenCalledWith('urn:li:activity:77'))
    // the card leaves the list and the status line confirms it
    expect(screen.queryByText('A saved article about agents')).toBeNull()
    expect(await screen.findByText('Post eliminado')).toBeTruthy()
    vi.mocked(window.confirm).mockRestore()
  })

  it('does nothing when the deletion is canceled', async () => {
    const { api } = await import('../api')
    vi.mocked(api.deletePost).mockClear()
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    await renderView()
    expect(await screen.findByText('A saved article about agents')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /eliminar post/i }))
    expect(api.deletePost).not.toHaveBeenCalled()
    expect(screen.getByText('A saved article about agents')).toBeTruthy()
    vi.mocked(window.confirm).mockRestore()
  })

  it('disables export when there are no saved posts', async () => {
    const { api } = await import('../api')
    vi.mocked(api.savedPosts).mockResolvedValue([])
    render(<SavedView onOpenPost={vi.fn()} />)
    await screen.findByText(/sin posts guardados/i)
    expect((screen.getByRole('button', { name: /exportar/i }) as HTMLButtonElement).disabled).toBe(true)
  })
})
