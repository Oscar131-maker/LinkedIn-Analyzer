import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import ReportView from './ReportView'
import type { Post } from '../types'

const post = (id: string, likes: number, caption = `post ${id}`): Post => ({
  id,
  short_code: id,
  type: 'image',
  product_type: null,
  profile_username: 'acct1',
  caption,
  hashtags: null,
  mentions: null,
  url: 'https://linkedin.com/x',
  timestamp: '2026-12-20T00:00:00Z',
  likes_count: likes,
  comments_count: 1,
  reposts_count: 0,
  video_duration: null,
  is_pinned: 0,
  display_url: null,
  video_url: null,
  media: {},
})

// 9 flat posts + 1 statistical hit (>1σ) → the standout section renders
const posts = [
  ...Array.from({ length: 9 }, (_, i) => post(`p${i}`, 10)),
  post('hit-1', 300, 'HIT POST CAPTION'),
]

describe('ReportView', () => {
  it('standout posts open the analyzer modal via onOpenPost', () => {
    const onOpenPost = vi.fn()
    render(
      <ReportView posts={posts} title="@acct1" followers={null}
        onClose={vi.fn()} onOpenPost={onOpenPost} />,
    )

    expect(screen.getByText(/posts destacados/i)).toBeTruthy()
    // the hit card is a real <button> (not an external link) when onOpenPost exists
    const card = screen.getByText('HIT POST CAPTION').closest('button')
    expect(card).toBeTruthy()
    fireEvent.click(card!)
    expect(onOpenPost).toHaveBeenCalledWith('hit-1')
  })

  it('falls back to external links without onOpenPost', () => {
    render(
      <ReportView posts={posts} title="@acct1" followers={null}
        onClose={vi.fn()} />,
    )
    const card = screen.getByText('HIT POST CAPTION').closest('a')
    expect(card?.getAttribute('target')).toBe('_blank')
  })

  it('table headers are scoped for screen readers', () => {
    const categorized = posts.map((p) => ({
      ...p,
      categories: [{ id: 1, name: 'IA', color: null }],
    }))
    render(
      <ReportView posts={categorized} title="@acct1" followers={null}
        onClose={vi.fn()} />,
    )
    expect(
      screen.getAllByRole('columnheader').every(
        (th) => th.getAttribute('scope') === 'col'),
    ).toBe(true)
  })

  it('shows the per-kind reaction breakdown when posts expose it', () => {
    const withMix = posts.map((p) => ({
      ...p,
      reactions: { like: 80, love: 15, support: 5 },
    }))
    const { unmount } = render(
      <ReportView posts={withMix} title="@acct1" followers={null}
        onClose={vi.fn()} />,
    )
    expect(screen.getByText(/reacciones por tipo/i)).toBeTruthy()
    expect(screen.getByText(/total acumulado de cada tipo/i)).toBeTruthy()
    unmount()

    // without a breakdown the section must not render at all
    render(
      <ReportView posts={posts} title="@acct1" followers={null}
        onClose={vi.fn()} />,
    )
    expect(screen.queryByText(/reacciones por tipo/i)).toBeNull()
  })

  it('hides the author chart for a single-author set and shows it for saved posts', () => {
    const { unmount } = render(
      <ReportView posts={posts} title="@acct1" followers={null}
        onClose={vi.fn()} />,
    )
    expect(screen.queryByText(/reacciones medias por autor/i)).toBeNull()
    unmount()

    const multi = [
      ...posts,
      post('other-1', 50), post('other-2', 70),
    ].map((p, i) => (i >= posts.length ? { ...p, profile_username: 'author-b' } : p))
    render(
      <ReportView posts={multi} title="Guardados" followers={null}
        onClose={vi.fn()} />,
    )
    expect(screen.getByText(/reacciones medias por autor/i)).toBeTruthy()
    expect(screen.getByText(/posts de varias cuentas/i)).toBeTruthy()
  })

  it('the engagement section charts comment/reaction ratio, not video duration', () => {
    render(
      <ReportView posts={posts} title="@acct1" followers={null}
        onClose={vi.fn()} />,
    )
    const head = screen.getByText(/engagement \(comentarios\/reacciones\)/i)
    const section = head.closest('section')!
    expect(section.textContent).toContain('distribución del % de engagement')
    expect(section.textContent).not.toContain('histograma de duración de videos')
  })

  it('exposes plain-language InfoTip explanations on KPIs and sections', () => {
    render(
      <ReportView posts={posts} title="@acct1" followers={null}
        onClose={vi.fn()} />,
    )
    // every (i) carries its explanation as an accessible name
    const tips = document.querySelectorAll('[role="tooltip"]')
    expect(tips.length).toBeGreaterThanOrEqual(10)
    expect(
      screen.getByText('Promedio de comentarios por post. Comentarios altos suelen indicar conversación real, no solo lectura.'),
    ).toBeTruthy()
  })
})
