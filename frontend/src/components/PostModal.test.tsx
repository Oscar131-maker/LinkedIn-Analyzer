import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import PostModal from './PostModal'
import type { PostDetail } from '../types'

vi.mock('../api', () => ({
  api: {
    postDetail: vi.fn(),
    categories: vi.fn().mockResolvedValue([]),
  },
  pollJob: vi.fn(),
}))

const detail: PostDetail = {
  id: 'urn:li:activity:9',
  short_code: '9',
  type: 'image',
  product_type: null,
  profile_username: 'satyanadella',
  caption: 'Un post de prueba',
  hashtags: null,
  mentions: null,
  url: null,
  timestamp: '2026-12-20T00:00:00Z',
  likes_count: 10,
  comments_count: 2,
  reposts_count: 1,
  video_duration: null,
  is_pinned: 0,
  display_url: null,
  video_url: null,
  media: {},
  slides: [],
  clips: [],
  transcript: null,
  comments: [],
  notes: [],
  audio_url: null,
  reactions: null,
  categories: [],
}

describe('PostModal', () => {
  it('renders a labelled modal dialog (a11y)', async () => {
    const { api } = await import('../api')
    vi.mocked(api.postDetail).mockResolvedValue(detail)
    render(<PostModal postId={detail.id} onClose={vi.fn()} />)

    const dialog = await screen.findByRole('dialog')
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.getAttribute('aria-label')).toContain('@satyanadella')
  })

  it('closes on Escape', async () => {
    const { api } = await import('../api')
    vi.mocked(api.postDetail).mockResolvedValue(detail)
    const onClose = vi.fn()
    render(<PostModal postId={detail.id} onClose={onClose} />)

    await screen.findByRole('dialog')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
  })

  it('renders metric numerals in the display face', async () => {
    const { api } = await import('../api')
    vi.mocked(api.postDetail).mockResolvedValue(detail)
    render(<PostModal postId={detail.id} onClose={vi.fn()} />)

    fireEvent.click(await screen.findByRole('button', { name: /métricas/i }))
    const likes = screen.getByText('10')
    expect(likes.className).toContain('font-display')
    expect(likes.className).toContain('tabular-nums')
  })
})
