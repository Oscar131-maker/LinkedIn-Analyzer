import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  BarChart3, Bookmark, Briefcase, CalendarDays, ChevronDown, ChevronUp,
  ListFilter, ListOrdered, MoreVertical, Search, Trash2, User, UserPlus,
} from 'lucide-react'
import type { Profile } from '../types'

const fmt = (n: number | null | undefined) =>
  n == null ? '' : n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M`
    : n >= 1000 ? `${(n / 1000).toFixed(0)}K` : `${n}`

const POSTS_BUCKETS = [
  { id: 'lt10', label: '<10', test: (n: number) => n < 10 },
  { id: '10-99', label: '10–99', test: (n: number) => n >= 10 && n < 100 },
  { id: '100+', label: '100+', test: (n: number) => n >= 100 },
]

export default function ProfileSidebar({
  profiles,
  active,
  onSelect,
  onDeleteProfile,
  logsActive,
  onSelectLogs,
  savedActive,
  onSelectSaved,
  newActive,
  onSelectNew,
}: {
  profiles: Profile[]
  active: string | null
  onSelect: (username: string) => void
  onDeleteProfile: (username: string) => void
  logsActive?: boolean
  onSelectLogs?: () => void
  savedActive?: boolean
  onSelectSaved?: () => void
  newActive?: boolean
  onSelectNew?: () => void
}) {
  const [expanded, setExpanded] = useState(false)
  const [search, setSearch] = useState('')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [postBucket, setPostBucket] = useState('')
  const [daysSince, setDaysSince] = useState<number | null>(null)
  const [langFilter, setLangFilter] = useState('')

  // per-item "···" menu — portaled so it can't grow or clip inside the scrollable list
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const menuBtnRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [menuAnchor, setMenuAnchor] = useState<{ top: number; right: number } | null>(null)

  useEffect(() => {
    const close = (e: MouseEvent) => {
      const t = e.target as Node
      if (!menuBtnRef.current?.contains(t) && !menuRef.current?.contains(t)) setMenuFor(null)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])

  // close the menu if the profile list changes underneath it
  useEffect(() => { setMenuFor(null) }, [profiles])

  useLayoutEffect(() => {
    if (!menuFor) {
      setMenuAnchor(null)
      return
    }
    const place = () => {
      const r = menuBtnRef.current?.getBoundingClientRect()
      if (r) setMenuAnchor({ top: r.bottom + 4, right: window.innerWidth - r.right })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [menuFor])

  const activeFilters = [postBucket, daysSince, langFilter].filter(Boolean).length
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return profiles.filter((p) => {
      if (q) {
        const u = p.username.toLowerCase()
        const n = (p.full_name ?? '').toLowerCase()
        if (!u.includes(q) && !n.includes(q)) return false
      }
      if (postBucket) {
        const b = POSTS_BUCKETS.find((b2) => b2.id === postBucket)
        if (b && !b.test(p.stored_posts ?? 0)) return false
      }
      if (daysSince != null) {
        const ts = p.newest_post_ts ? new Date(p.newest_post_ts).getTime() : null
        if (ts == null || (Date.now() - ts) / 86400e3 > daysSince) return false
      }
      if (langFilter && (p.language ?? 'auto') !== langFilter) return false
      return true
    })
  }, [profiles, search, postBucket, daysSince, langFilter])

  // stable order — the active account keeps its position instead of
  // jumping to the top on every click
  const visible = expanded ? filtered : filtered.slice(0, 3)

  const languages = useMemo(() =>
    [...new Set(profiles.map((p) => p.language ?? 'auto'))].sort(),
  [profiles])

  const toggleCls = (on: boolean) =>
    `px-2 py-0.5 rounded-full text-[10px] border transition ${
      on ? 'border-accent text-white bg-accent/20' : 'border-border text-gray-500 hover:text-gray-300'
    }`

  const pill = (label: string, icon: React.ReactNode, sel: string, onPick: (v: string) => void, opts: string[]) => (
    <span className="relative inline-flex items-center group/pill">
      <button className="flex items-center gap-1 px-2 py-1 rounded-full border border-border bg-raised text-[10px] text-gray-400 hover:border-gray-500">
        {icon}{sel || label}<ChevronDown size={10} aria-hidden />
      </button>
      <div className="hidden group-hover/pill:block group-focus-within/pill:block absolute top-full left-0 z-30 mt-1 min-w-28 rounded-lg border border-border bg-raised shadow-pop py-1">
        {opts.map((o) => (
          <button key={o} onClick={() => onPick(o === '…' ? '' : o)}
            className="block w-full px-3 py-1.5 text-left text-[11px] text-gray-300 hover:bg-white/5">
            {o}
          </button>
        ))}
      </div>
    </span>
  )

  return (
    <aside className="w-64 shrink-0 border-r border-border bg-panel flex flex-col">
      {/* Brand */}
      <div className="border-b border-border px-4 py-4">
        <h1 className="font-display text-sm font-bold text-white inline-flex items-center gap-2">
          <BarChart3 size={16} className="text-accent2" aria-hidden /> LinkedIn Analyzer
        </h1>
        <p className="mt-0.5 text-[10px] text-gray-500">Analiza posts públicos de LinkedIn</p>
      </div>

      {/* Search + sort */}
      <div className="flex items-center gap-1.5 px-3 pt-3">
        <div className="relative flex-1">
          <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-gray-600" aria-hidden />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar cuenta…"
            aria-label="Buscar cuenta"
            className="w-full rounded-md border border-border bg-raised py-1.5 pl-7 pr-2 text-xs text-gray-200 outline-none focus:border-accent"
          />
        </div>
        <button
          onClick={() => setFiltersOpen((v) => !v)}
          title="Filtros de cuentas"
          aria-expanded={filtersOpen}
          className={`grid h-7 w-7 place-items-center rounded-md border transition ${
            filtersOpen || activeFilters ? 'border-accent text-accent2' : 'border-border text-gray-500 hover:text-gray-300'
          }`}
        >
          <ListFilter size={13} aria-hidden />
        </button>
      </div>

      {/* Account filters */}
      {filtersOpen && (
        <div className="mx-3 mt-2 rounded-md border border-border bg-raised/60 p-2.5">
          <div className="flex flex-wrap gap-1.5">
            {pill('Posts', <ListOrdered size={10} aria-hidden />, postBucket,
              (v) => setPostBucket(v), ['…', ...POSTS_BUCKETS.map((b) => b.id)])}
            {pill('Últ. post', <CalendarDays size={10} aria-hidden />,
              daysSince != null ? `≤${daysSince}d` : '',
              (v) => setDaysSince(v === '…' || v === '' ? null : Number(v)),
              ['…', '7', '30', '90'])}
            {pill('Idioma', <User size={10} aria-hidden />, langFilter,
              (v) => setLangFilter(v), ['…', ...languages])}
          </div>
          {activeFilters > 0 && (
            <button
              onClick={() => { setPostBucket(''); setDaysSince(null); setLangFilter('') }}
              className="mt-2 text-[10px] text-gray-500 hover:text-red-400"
            >
              limpiar filtros
            </button>
          )}
        </div>
      )}

      {/* Add-account entry — visually distinct from the account list */}
      {onSelectNew && (
        <button
          onClick={onSelectNew}
          aria-pressed={newActive}
          className={`mx-3 mt-3 flex items-center gap-2.5 rounded-lg border border-dashed p-2 text-left transition ${
            newActive
              ? 'border-accent bg-accent/15 text-accent2'
              : 'border-accent/40 text-accent2/80 hover:border-accent hover:bg-accent/10 hover:text-accent2'
          }`}
        >
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent/15 ring-1 ring-accent/30">
            <UserPlus size={14} aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-xs font-semibold">Añadir nueva cuenta</span>
            <span className="block text-[10px] opacity-70">Scrapear un perfil de LinkedIn</span>
          </span>
        </button>
      )}

      {/* Account list */}
      <div className="mt-2 flex-1 overflow-y-auto px-2 pb-2">
        {visible.map((p) => (
          <div
            key={p.username}
            className={`group relative mb-1 rounded-lg border transition ${
              active === p.username && !logsActive && !savedActive
                ? 'border-accent/50 bg-accent/10'
                : 'border-transparent hover:bg-white/5'
            }`}
          >
            <button
              onClick={() => onSelect(p.username)}
              className="flex w-full items-center gap-2.5 p-2 text-left"
            >
              <span className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-full bg-raised ring-1 ring-border">
                {p.profile_pic_url
                  ? <img src={p.profile_pic_url} alt="" className="h-full w-full object-cover" />
                  : <User size={14} className="text-gray-500" aria-hidden />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium text-gray-200">
                  {p.full_name ?? `@${p.username}`}
                </span>
                <span className="block truncate text-[10px] text-gray-500">
                  @{p.username}
                  {p.stored_posts != null && ` · ${p.stored_posts} posts`}
                </span>
                {p.newest_post_ts && (
                  <span className="block text-[10px] text-gray-600">
                    último {new Date(p.newest_post_ts).toLocaleDateString()}
                  </span>
                )}
              </span>
              {p.followers_count != null && (
                <span className="text-[10px] text-gray-500" title="seguidores">
                  {fmt(p.followers_count)}
                </span>
              )}
            </button>
            {/* overlaid ··· menu — appears on hover/focus without changing item height */}
            <button
              onClick={(e) => {
                e.stopPropagation()
                menuBtnRef.current = e.currentTarget
                setMenuFor((v) => (v === p.username ? null : p.username))
              }}
              aria-label={`Opciones de @${p.username}`}
              aria-haspopup="menu"
              aria-expanded={menuFor === p.username}
              className="absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-md text-gray-600 opacity-0 transition hover:bg-white/10 hover:text-gray-300 focus:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100"
            >
              <MoreVertical size={13} aria-hidden />
            </button>
          </div>
        ))}
        {filtered.length === 0 && (
          <p className="px-2 py-6 text-center text-[11px] text-gray-600">
            {profiles.length === 0 ? 'Aún no hay cuentas' : 'Sin coincidencias'}
          </p>
        )}

        {filtered.length > 3 && (
          <button
            onClick={() => setExpanded((v) => !v)}
            className="mt-1 flex w-full items-center justify-center gap-1 rounded-md border border-border py-1.5 text-[11px] text-gray-400 hover:text-gray-200"
          >
            {expanded
              ? <><ChevronUp size={12} aria-hidden /> Menos</>
              : <><ChevronDown size={12} aria-hidden /> Todas ({filtered.length})</>}
          </button>
        )}

        {menuFor && menuAnchor && createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{ top: menuAnchor.top, right: menuAnchor.right }}
            className="fixed z-50 min-w-36 rounded-lg border border-border bg-raised py-1 shadow-pop"
          >
            <button
              role="menuitem"
              onClick={() => {
                setMenuFor(null)
                onDeleteProfile(menuFor)
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[11px] text-red-300 hover:bg-red-500/10"
            >
              <Trash2 size={11} aria-hidden /> Eliminar cuenta
            </button>
          </div>,
          document.body,
        )}

        {/* Saved posts entry */}
        {onSelectSaved && (
          <button
            onClick={onSelectSaved}
            className={`mt-2 flex w-full items-center gap-2.5 rounded-lg border p-2 text-left transition ${
              savedActive ? 'border-accent/50 bg-accent/10' : 'border-transparent hover:bg-white/5'
            }`}
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-raised ring-1 ring-border">
              <Bookmark size={14} className="text-gray-400" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-medium text-gray-200">Guardados</span>
              <span className="block text-[10px] text-gray-500">Posts individuales por URL</span>
            </span>
          </button>
        )}

        {/* Logs entry */}
        {onSelectLogs && (
          <button
            onClick={onSelectLogs}
            className={`mt-2 flex w-full items-center gap-2.5 rounded-lg border p-2 text-left transition ${
              logsActive ? 'border-accent/50 bg-accent/10' : 'border-transparent hover:bg-white/5'
            }`}
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-raised ring-1 ring-border">
              <BarChart3 size={14} className="text-gray-400" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-medium text-gray-200">Logs</span>
              <span className="block text-[10px] text-gray-500">Costos de Apify + OpenAI</span>
            </span>
          </button>
        )}
      </div>

      <div className="border-t border-border px-4 py-2 text-[10px] text-gray-600">
        <Briefcase size={10} className="mr-1 inline" aria-hidden />
        uso local — Apify + OpenAI
      </div>
    </aside>
  )
}
