import { describe, expect, it } from 'vitest'
import {
  activeFilterSnapshot, exportFileName, postsToCsv, postsToJson,
} from './export'
import { EMPTY_FILTERS } from './components/FilterBar'
import type { Post } from './types'

const post = (over: Partial<Post> = {}): Post => ({
  id: 'urn:li:activity:1',
  short_code: '1',
  type: 'image',
  product_type: 'regular',
  profile_username: 'acct1',
  caption: 'hola',
  hashtags: ['ai', 'ml'],
  mentions: ['alice'],
  url: 'https://linkedin.com/x',
  timestamp: '2026-12-20T00:00:00Z',
  likes_count: 100,
  comments_count: 10,
  reposts_count: 5,
  video_duration: null,
  is_pinned: 0,
  display_url: null,
  video_url: null,
  source: 'saved',
  scraped_at: '2026-12-28T10:00:00Z',
  reactions: { like: 80, love: 15, celebrate: 5 },
  media: {},
  categories: [{ id: 1, name: 'IA', color: null }],
  ...over,
})

describe('postsToCsv', () => {
  it('emits header + one row per post with apify-style metadata columns', () => {
    const csv = postsToCsv([post()])
    const [header, row] = csv.split('\n')
    expect(header).toBe(
      'id,short_code,type,product_type,source,author_username,posted_at,saved_at,' +
      'caption,hashtags,mentions,categories,reactions_total,comments,reposts,engagement_pct,' +
      'reaction_like,reaction_celebrate,reaction_support,reaction_love,reaction_insight,reaction_funny,' +
      'video_duration_s,is_pinned,url,article_title,document_pages,reshared_author',
    )
    expect(row).toContain('urn:li:activity:1')
    expect(row).toContain('acct1')
    expect(row).toContain('saved')
    expect(row).toContain('2026-12-28T10:00:00Z') // saved_at
    expect(row).toContain('ai | ml')             // pipe-joined hashtags
    expect(row).toContain('IA')                  // category name
    expect(row).toContain('80')                  // reaction_like breakdown
    expect(row).toContain('10')                  // engagement_pct = 10/100*100
  })

  it('escapes commas, quotes and newlines in captions', () => {
    const csv = postsToCsv([post({ caption: 'línea "con", comas\ny salto' })])
    // quoted fields legitimately contain raw newlines — check the full output
    expect(csv).toContain('"línea ""con"", comas\ny salto"')
  })

  it('leaves missing fields empty instead of "null"', () => {
    const csv = postsToCsv([post({ video_duration: null, article: null, url: null })])
    expect(csv).not.toContain('null')
  })
})

describe('postsToJson', () => {
  it('wraps posts in a provenance envelope', () => {
    const env = JSON.parse(postsToJson([post()], 'all', EMPTY_FILTERS))
    expect(env.generator).toBe('linkedin-analyzer')
    expect(env.exported_at).toBeTruthy()
    expect(env.scope).toBe('all')
    expect(env.filters).toBeNull()
    expect(env.count).toBe(1)
    expect(env.posts[0].reactions.like).toBe(80) // full metadata kept raw
  })

  it('records the applied constraints on a filtered export', () => {
    const f = { ...EMPTY_FILTERS, minLikes: '50', savedOn: '2026-12-28' }
    const env = JSON.parse(postsToJson([post()], 'filtered', f))
    expect(env.scope).toBe('filtered')
    expect(env.filters).toEqual({ minLikes: '50', savedOn: '2026-12-28' })
  })
})

describe('activeFilterSnapshot', () => {
  it('returns null when nothing is active', () => {
    expect(activeFilterSnapshot(EMPTY_FILTERS)).toBeNull()
  })

  it('captures only non-empty constraints (incl. category ids)', () => {
    const f = { ...EMPTY_FILTERS, catIds: [2], type: 'video' as const }
    expect(activeFilterSnapshot(f)).toEqual({ catIds: [2], type: 'video' })
  })
})

describe('exportFileName', () => {
  it('names files by scope and date', () => {
    expect(exportFileName('filtered', 'csv')).toMatch(/^posts-guardados-filtrados-\d{4}-\d{2}-\d{2}\.csv$/)
    expect(exportFileName('all', 'json')).toMatch(/^posts-guardados-todos-\d{4}-\d{2}-\d{2}\.json$/)
  })

  it('uses the subject when provided (profile exports)', () => {
    expect(exportFileName('all', 'csv', 'satyanadella'))
      .toMatch(/^posts-satyanadella-todos-\d{4}-\d{2}-\d{2}\.csv$/)
  })
})
