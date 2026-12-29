import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import ProfileSidebar from './ProfileSidebar'
import type { Profile } from '../types'

const profiles: Profile[] = [
  {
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
    newest_post_ts: '2026-12-27T00:00:00Z',
  },
  {
    username: 'billgates',
    full_name: null,
    biography: null,
    profile_pic_url: null,
    url: null,
    followers_count: null,
    follows_count: null,
    posts_count: null,
    language: null,
    scraped_at: null,
    stored_posts: 0,
  },
]

const renderSidebar = (overrides: Partial<Parameters<typeof ProfileSidebar>[0]> = {}) =>
  render(
    <ProfileSidebar
      profiles={profiles}
      active="satyanadella"
      onSelect={vi.fn()}
      onDeleteProfile={vi.fn()}
      {...overrides}
    />,
  )

describe('ProfileSidebar account item menu', () => {
  it('shows a ··· options button per account that does not expand the item', () => {
    const { container } = renderSidebar()
    const trigger = screen.getByRole('button', { name: /opciones de @billgates/i })

    // overlaid, not an expanding row — the delete affordance lives on a
    // floating button + portal, not in document flow below the item
    expect(trigger.className).toContain('absolute')
    expect(trigger.className).toContain('opacity-0')
    expect(container.querySelectorAll('[role="menu"]')).toHaveLength(0)
  })

  it('opens the delete menu portaled to document.body', () => {
    const { container } = renderSidebar()
    fireEvent.click(screen.getByRole('button', { name: /opciones de @billgates/i }))

    const menu = screen.getByRole('menu')
    expect(menu.parentElement).toBe(document.body)
    expect(container.contains(menu)).toBe(false)
    expect(menu.className).toContain('fixed')
    expect(screen.getByRole('menuitem', { name: /eliminar cuenta/i })).toBeTruthy()
  })

  it('calls onDeleteProfile for the right account and closes the menu', () => {
    const onDelete = vi.fn()
    renderSidebar({ onDeleteProfile: onDelete })

    fireEvent.click(screen.getByRole('button', { name: /opciones de @billgates/i }))
    fireEvent.click(screen.getByRole('menuitem', { name: /eliminar cuenta/i }))

    expect(onDelete).toHaveBeenCalledWith('billgates')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('does not trigger account selection when opening the menu', () => {
    const onSelect = vi.fn()
    renderSidebar({ onSelect })

    fireEvent.click(screen.getByRole('button', { name: /opciones de @satyanadella/i }))
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('closes the menu on outside click', () => {
    renderSidebar()
    fireEvent.click(screen.getByRole('button', { name: /opciones de @billgates/i }))
    expect(screen.getByRole('menu')).toBeTruthy()

    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('menu')).toBeNull()
  })
})

describe('ProfileSidebar stable order', () => {
  const itemOrder = () =>
    screen
      .getAllByRole('button', { name: /opciones de @/i })
      .map((b) => b.getAttribute('aria-label'))

  it('keeps the list order — the active account does not jump to the top', () => {
    renderSidebar({ active: 'billgates' })
    expect(itemOrder()).toEqual([
      'Opciones de @satyanadella',
      'Opciones de @billgates',
    ])
  })

  it('expanding shows every account in the same order, active in place', () => {
    const many: Profile[] = [
      ...profiles,
      { ...profiles[0], username: 'third', full_name: 'Third' },
      { ...profiles[0], username: 'fourth', full_name: 'Fourth' },
    ]
    renderSidebar({ profiles: many, active: 'fourth' })

    // collapsed: first 3 only, original order (active 'fourth' is beyond)
    expect(itemOrder()).toEqual([
      'Opciones de @satyanadella',
      'Opciones de @billgates',
      'Opciones de @third',
    ])

    fireEvent.click(screen.getByRole('button', { name: /todas \(4\)/i }))
    expect(itemOrder()).toEqual([
      'Opciones de @satyanadella',
      'Opciones de @billgates',
      'Opciones de @third',
      'Opciones de @fourth',
    ])
  })

  it('does not keep the account highlight while the saved view is active', () => {
    renderSidebar({ active: 'satyanadella', savedActive: true, onSelectSaved: vi.fn() })
    const item = screen
      .getByRole('button', { name: /opciones de @satyanadella/i })
      .closest('.group') as HTMLElement
    expect(item.className).not.toContain('border-accent/50')
  })
})
