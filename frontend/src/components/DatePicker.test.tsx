import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import DatePicker from './DatePicker'
import { applyFilters, EMPTY_FILTERS, countActive } from './FilterBar'
import type { Post } from '../types'

const post = (over: Partial<Post>): Post => ({
  id: 'urn:li:activity:1',
  short_code: '1',
  type: 'text',
  product_type: null,
  profile_username: 'acct',
  caption: 'x',
  hashtags: null,
  mentions: null,
  url: null,
  timestamp: '2026-12-14T00:00:00Z',
  likes_count: 0,
  comments_count: 0,
  reposts_count: 0,
  video_duration: null,
  is_pinned: 0,
  display_url: null,
  video_url: null,
  media: {},
  ...over,
})

describe('applyFilters — savedOn (fecha de guardado)', () => {
  const posts = [
    // post created on the 14th, saved on the 28th — the user's exact case
    post({ id: 'saved-28', timestamp: '2026-12-14T00:00:00Z',
           scraped_at: '2026-12-28T21:30:00+00:00' }),
    post({ id: 'saved-20', timestamp: '2026-12-19T00:00:00Z',
           scraped_at: '2026-12-20T10:00:00+00:00' }),
    post({ id: 'no-scraped', timestamp: '2026-12-28T00:00:00Z' }),
  ]

  it('filters by scraped_at, independent of the post timestamp', () => {
    const out = applyFilters(posts, { ...EMPTY_FILTERS, savedOn: '2026-12-28' })
    expect(out.map((p) => p.id)).toEqual(['saved-28'])
  })

  it('savedOn ignores post creation date — a Dec-14 post saved Dec-28 matches', () => {
    const f = { ...EMPTY_FILTERS, savedOn: '2026-12-28' }
    const out = applyFilters(posts, f)
    expect(out[0].timestamp).toContain('2026-12-14')
  })

  it('posts without scraped_at never match a savedOn filter', () => {
    const out = applyFilters(posts, { ...EMPTY_FILTERS, savedOn: '2026-12-28' })
    expect(out.some((p) => p.id === 'no-scraped')).toBe(false)
  })

  it('combines with the post date range', () => {
    const f = { ...EMPTY_FILTERS, dateFrom: '2026-12-18', savedOn: '2026-12-20' }
    expect(applyFilters(posts, f).map((p) => p.id)).toEqual(['saved-20'])
  })

  it('counts savedOn as an active filter', () => {
    expect(countActive({ ...EMPTY_FILTERS, savedOn: '2026-12-28' })).toBe(1)
    expect(countActive(EMPTY_FILTERS)).toBe(0)
  })
})

describe('DatePicker', () => {
  it('renders the trigger with the placeholder when empty', () => {
    render(<DatePicker value="" onChange={vi.fn()} placeholder="Guardado el…" />)
    expect(screen.getByRole('button', { name: /fecha/i }).textContent)
      .toContain('Guardado el…')
  })

  it('opens a portaled calendar dialog and picks a day', () => {
    const onChange = vi.fn()
    const { container } = render(
      <DatePicker value="2026-12-15" onChange={onChange} />,
    )
    fireEvent.click(screen.getByRole('button', { name: /fecha/i }))

    const dialog = screen.getByRole('dialog')
    expect(dialog.parentElement).toBe(document.body)
    expect(container.contains(dialog)).toBe(false)

    // December 2026 is displayed — pick the 28th
    expect(dialog.textContent).toContain('diciembre 2026')
    fireEvent.click(screen.getByRole('button', { name: '28' }))
    expect(onChange).toHaveBeenCalledWith('2026-12-28')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('navigates months with the chevrons', () => {
    render(<DatePicker value="2026-12-15" onChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /fecha/i }))
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('diciembre 2026')

    fireEvent.click(screen.getByRole('button', { name: 'Mes anterior' }))
    expect(dialog.textContent).toContain('noviembre 2026')
    fireEvent.click(screen.getByRole('button', { name: 'Mes siguiente' }))
    fireEvent.click(screen.getByRole('button', { name: 'Mes siguiente' }))
    expect(dialog.textContent).toContain('enero 2027')
  })

  it('marks the selected day and clears via Limpiar', () => {
    const onChange = vi.fn()
    render(<DatePicker value="2026-12-28" onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: /fecha/i }))

    expect(screen.getByRole('button', { name: '28' })
      .getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(screen.getByRole('button', { name: /limpiar/i }))
    expect(onChange).toHaveBeenCalledWith('')
  })

  it('closes on Escape and on outside click', () => {
    render(<DatePicker value="" onChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /fecha/i }))
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /fecha/i }))
    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
