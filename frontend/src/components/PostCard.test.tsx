import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import PostCard from './PostCard'
import type { Post } from '../types'

const basePost: Post = {
  id: 'urn:li:activity:1',
  short_code: '1',
  type: 'article',
  product_type: null,
  profile_username: 'satyanadella',
  caption: 'The attacker-agent alignment problem',
  hashtags: null,
  mentions: null,
  url: null,
  timestamp: '2026-12-23T00:00:00Z',
  likes_count: 5300,
  comments_count: 496,
  reposts_count: 331,
  video_duration: null,
  is_pinned: 0,
  display_url: 'https://media.example/broken-thumb.png',
  video_url: null,
  media: {},
}

const renderCard = (post: Partial<Post> = {}) =>
  render(<PostCard post={{ ...basePost, ...post }} onOpen={vi.fn()} />)

describe('PostCard', () => {
  it('clamps the caption and never pairs `block` with `line-clamp-2` (cascade regression)', () => {
    renderCard()
    const caption = screen.getByText(basePost.caption!)
    expect(caption.className).toContain('line-clamp-2')
    // `block` would override display:-webkit-box and silently disable the clamp
    expect(caption.className).not.toMatch(/\bblock\b/)
  })

  it('renders the thumbnail image when a thumb URL exists', () => {
    const { container } = renderCard()
    const img = container.querySelector('img')
    expect(img).toBeTruthy()
    expect(img!.src).toContain('broken-thumb.png')
  })

  it('falls back to the type glyph when the thumbnail fails to load', () => {
    const { container } = renderCard()
    const img = container.querySelector('img')!
    fireEvent.error(img)
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByText('sin media')).toBeTruthy()
  })

  it('renders the type glyph directly when there is no thumb', () => {
    const { container } = renderCard({ type: 'text', display_url: null })
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByText('sin media')).toBeTruthy()
  })

  it('fires onOpen when clicked', () => {
    const onOpen = vi.fn()
    render(<PostCard post={basePost} onOpen={onOpen} />)
    fireEvent.click(screen.getByRole('button'))
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('renders no delete control without onDelete prop', () => {
    renderCard()
    expect(screen.queryByRole('button', { name: /eliminar post/i })).toBeNull()
  })

  it('fires onDelete but not onOpen when the delete button is clicked', () => {
    const onOpen = vi.fn()
    const onDelete = vi.fn()
    render(<PostCard post={basePost} onOpen={onOpen} onDelete={onDelete} />)
    fireEvent.click(screen.getByRole('button', { name: /eliminar post/i }))
    expect(onDelete).toHaveBeenCalledTimes(1)
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('disables the delete button while a deletion is in flight', () => {
    render(<PostCard post={basePost} onOpen={vi.fn()} onDelete={vi.fn()} deleting />)
    const btn = screen.getByRole('button', { name: /eliminar post/i }) as HTMLButtonElement
    expect(btn.disabled).toBe(true)
  })
})
