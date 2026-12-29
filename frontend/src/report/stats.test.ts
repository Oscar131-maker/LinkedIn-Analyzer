import { describe, expect, it } from 'vitest'
import type { Post } from '../types'
import { engagementRatio, featureCompare, reactionMix } from './stats'

const post = (over: Partial<Post> = {}): Post => ({
  id: 'urn:li:activity:1',
  short_code: '1',
  type: 'text',
  product_type: null,
  profile_username: 'acme',
  caption: null,
  hashtags: null,
  mentions: null,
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

describe('engagementRatio', () => {
  it('computes comments-per-reaction percent', () => {
    expect(engagementRatio(post({ likes_count: 200, comments_count: 10 }))).toBe(5)
    expect(engagementRatio(post({ likes_count: 0, comments_count: 5 }))).toBe(0)
  })
})

describe('reactionMix', () => {
  it('sums per-kind reactions and skips totals/non-kind keys', () => {
    const rows = reactionMix([
      post({ reactions: { like: 80, love: 15, total_reactions: 100, comments: 5, reposts: 2 } }),
      post({ reactions: { like: 20, support: 10 } }),
      post(), // no breakdown
    ])
    expect(rows.map((r) => r.kind)).toEqual(['like', 'love', 'support'])
    expect(rows[0].total).toBe(100)
    // like=100, love=15, support=10 -> grand 125
    expect(rows[0].pct).toBeCloseTo(80, 0)
    expect(rows[1].label).toBe('Me encanta')
  })

  it('returns [] when no post exposes a breakdown', () => {
    expect(reactionMix([post(), post()])).toEqual([])
  })
})

describe('featureCompare', () => {
  it('compares with/without averages only when both groups exist', () => {
    const rows = featureCompare([
      post({ caption: 'Comenta abajo! #ia', hashtags: ['ia'], likes_count: 100 }),
      post({ caption: 'Texto plano', likes_count: 10 }),
    ])
    const cta = rows.find((r) => r.label.includes('CTA'))
    const tags = rows.find((r) => r.label.includes('hashtag'))
    expect(cta).toBeTruthy()
    expect(cta!.withAvg).toBe(100)
    expect(cta!.withoutAvg).toBe(10)
    expect(tags).toBeTruthy()
  })

  it('skips a feature when every post has it (nothing to compare)', () => {
    const rows = featureCompare([
      post({ caption: '#a', hashtags: ['a'] }),
      post({ caption: '#b #c', hashtags: ['b', 'c'] }),
    ])
    expect(rows.find((r) => r.label.includes('hashtag'))).toBeUndefined()
  })
})
