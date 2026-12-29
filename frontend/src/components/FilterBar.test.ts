import { describe, expect, it } from 'vitest'
import type { Post } from '../types'
import { applyFilters, countActive, EMPTY_FILTERS, sortPosts } from './FilterBar'

const post = (over: Partial<Post> = {}): Post => ({
  id: 'urn:li:activity:1',
  short_code: '1',
  type: 'text',
  product_type: null,
  profile_username: 'acme',
  caption: 'Hola mundo',
  hashtags: ['ia'],
  mentions: ['satya'],
  url: null,
  timestamp: '2026-12-01T10:00:00Z',
  likes_count: 10,
  comments_count: 0,
  reposts_count: 0,
  video_duration: null,
  is_pinned: 0,
  display_url: null,
  video_url: null,
  media: {},
  ...over,
})

describe('applyFilters — new fields', () => {
  const posts = [
    post({ id: 'a', caption: 'IA generativa en la empresa', profile_username: 'satya' }),
    post({ id: 'b', caption: 'Gestión de producto', profile_username: 'ana', is_pinned: 1 }),
  ]

  it('q matches caption, hashtags, mentions and author', () => {
    expect(applyFilters(posts, { ...EMPTY_FILTERS, q: 'generativa' })).toHaveLength(1)
    expect(applyFilters(posts, { ...EMPTY_FILTERS, q: 'ia' })).toHaveLength(2) // caption + hashtag
    expect(applyFilters(posts, { ...EMPTY_FILTERS, q: 'ana' })).toHaveLength(1) // author
    expect(applyFilters(posts, { ...EMPTY_FILTERS, q: 'zzz' })).toHaveLength(0)
  })

  it('pinned filters only/none', () => {
    expect(applyFilters(posts, { ...EMPTY_FILTERS, pinned: 'only' })).toEqual([posts[1]])
    expect(applyFilters(posts, { ...EMPTY_FILTERS, pinned: 'none' })).toEqual([posts[0]])
    expect(applyFilters(posts, EMPTY_FILTERS)).toHaveLength(2)
  })

  it('author filters by profile_username', () => {
    expect(applyFilters(posts, { ...EMPTY_FILTERS, author: 'ana' })).toEqual([posts[1]])
  })
})

describe('countActive — new fields', () => {
  it('counts q, pinned and author', () => {
    expect(countActive(EMPTY_FILTERS)).toBe(0)
    expect(countActive({ ...EMPTY_FILTERS, q: 'x' })).toBe(1)
    expect(countActive({ ...EMPTY_FILTERS, pinned: 'only' })).toBe(1)
    expect(countActive({ ...EMPTY_FILTERS, author: 'acme' })).toBe(1)
    expect(countActive({ ...EMPTY_FILTERS, q: '  ' })).toBe(0)
  })
})

describe('sortPosts — saved', () => {
  it('orders by scraped_at desc (last saved first)', () => {
    const posts = [
      post({ id: 'old', scraped_at: '2026-11-01T10:00:00Z' }),
      post({ id: 'new', scraped_at: '2026-12-28T10:00:00Z' }),
      post({ id: 'mid', scraped_at: '2026-12-01T10:00:00Z' }),
    ]
    expect(sortPosts(posts, 'saved').map((p) => p.id)).toEqual(['new', 'mid', 'old'])
  })
})
