import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, ChevronDown, ChevronUp, ListFilter, Search, Tags, X } from 'lucide-react'
import { api } from '../api'
import type { Category, Post, PostType } from '../types'
import DatePicker from './DatePicker'
import MetricRange, { fmtShort } from './MetricRange'
import { TYPE_LABEL } from './PostCard'
import InfoTip from './InfoTip'
import { engagementRatio } from '../report/stats'

export { engagementRatio }

export type SortKey = 'recent' | 'likes' | 'comments' | 'reposts' | 'engagement' | 'duration' | 'saved'
export type TypeFilter = 'all' | PostType
export type PinnedFilter = 'all' | 'only' | 'none'

export interface FeedFilters {
  type: TypeFilter
  q: string          // free text — caption, hashtags, mentions, author
  pinned: PinnedFilter
  author: string     // profile_username of the post author ('' = all)
  dateFrom: string   // 'YYYY-MM-DD' | ''
  dateTo: string
  minLikes: string   // strings; '' = unconstrained (reactions)
  maxLikes: string
  minComments: string
  maxComments: string
  minReposts: string
  maxReposts: string
  minDuration: string
  maxDuration: string
  minEngagement: string // comments/reactions %
  maxEngagement: string
  catIds: number[]     // posts must have ANY selected category
  savedOn: string      // 'YYYY-MM-DD' | '' — filters by scraped_at (save date)
  sort: SortKey
}

export const EMPTY_FILTERS: FeedFilters = {
  type: 'all', q: '', pinned: 'all', author: '', dateFrom: '', dateTo: '',
  minLikes: '', maxLikes: '', minComments: '', maxComments: '',
  minReposts: '', maxReposts: '', minDuration: '', maxDuration: '',
  minEngagement: '', maxEngagement: '', catIds: [], savedOn: '', sort: 'recent',
}

export function applyFilters(posts: Post[], f: FeedFilters): Post[] {
  const q = f.q.trim().toLowerCase()
  return posts.filter((p) => {
    if (f.type !== 'all' && p.type !== f.type) return false
    if (q) {
      const hay = [p.caption, p.profile_username,
                   ...(p.hashtags ?? []), ...(p.mentions ?? [])]
        .join(' ').toLowerCase()
      if (!hay.includes(q)) return false
    }
    if (f.pinned === 'only' && !p.is_pinned) return false
    if (f.pinned === 'none' && p.is_pinned) return false
    if (f.author && p.profile_username !== f.author) return false
    if (f.dateFrom && (!p.timestamp || p.timestamp.slice(0, 10) < f.dateFrom)) return false
    if (f.dateTo && (!p.timestamp || p.timestamp.slice(0, 10) > f.dateTo)) return false
    if (f.minLikes && (p.likes_count ?? 0) < Number(f.minLikes)) return false
    if (f.maxLikes && (p.likes_count ?? 0) > Number(f.maxLikes)) return false
    if (f.minComments && (p.comments_count ?? 0) < Number(f.minComments)) return false
    if (f.maxComments && (p.comments_count ?? 0) > Number(f.maxComments)) return false
    if (f.minReposts && (p.reposts_count ?? 0) < Number(f.minReposts)) return false
    if (f.maxReposts && (p.reposts_count ?? 0) > Number(f.maxReposts)) return false
    if (f.minDuration && (p.video_duration ?? 0) < Number(f.minDuration)) return false
    if (f.maxDuration && (p.video_duration ?? 0) > Number(f.maxDuration)) return false
    if (f.minEngagement && engagementRatio(p) < Number(f.minEngagement)) return false
    if (f.maxEngagement && engagementRatio(p) > Number(f.maxEngagement)) return false
    if (f.catIds.length && !(p.categories ?? []).some((c) => f.catIds.includes(c.id))) return false
    if (f.savedOn && (!p.scraped_at || p.scraped_at.slice(0, 10) !== f.savedOn)) return false
    return true
  })
}

export function sortPosts(posts: Post[], sort: SortKey): Post[] {
  const arr = [...posts]
  const num = (v: number | null | undefined) => v ?? 0
  switch (sort) {
    case 'likes':      return arr.sort((a, b) => num(b.likes_count) - num(a.likes_count))
    case 'comments':   return arr.sort((a, b) => num(b.comments_count) - num(a.comments_count))
    case 'reposts':    return arr.sort((a, b) => num(b.reposts_count) - num(a.reposts_count))
    case 'engagement': return arr.sort((a, b) => engagementRatio(b) - engagementRatio(a))
    case 'duration':   return arr.sort((a, b) => num(b.video_duration) - num(a.video_duration))
    case 'saved':      return arr.sort((a, b) => (b.scraped_at ?? '').localeCompare(a.scraped_at ?? ''))
    default:           return arr // API already returns newest-first
  }
}

export function countActive(f: FeedFilters): number {
  let n = 0
  if (f.type !== 'all') n++
  if (f.q.trim()) n++
  if (f.pinned !== 'all') n++
  if (f.author) n++
  n += [f.dateFrom, f.dateTo, f.minLikes, f.maxLikes, f.minComments, f.maxComments,
        f.minReposts, f.maxReposts, f.minDuration, f.maxDuration,
        f.minEngagement, f.maxEngagement].filter(Boolean).length
  n += f.catIds.length
  if (f.savedOn) n++
  return n
}

function percentile(values: number[], q: number): number {
  if (!values.length) return 0
  const s = [...values].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]
}

const inputCls =
  'rounded-md bg-panel border border-border px-2 py-1.5 text-xs outline-none focus:border-accent text-gray-200'

const SORT_OPTIONS: { v: SortKey; label: string }[] = [
  { v: 'recent', label: 'Más recientes' },
  { v: 'likes', label: 'Más reacciones' },
  { v: 'comments', label: 'Más comentarios' },
  { v: 'reposts', label: 'Más compartidos' },
  { v: 'engagement', label: 'Mayor engagement' },
  { v: 'duration', label: 'Más largos' },
  { v: 'saved', label: 'Último guardado' },
]

const TYPE_FILTERS: TypeFilter[] = ['all', 'video', 'carousel', 'image', 'article', 'document', 'text']

export default function FilterBar({
  filters,
  onChange,
  matchCount,
  posts,
  compare,
  onCompare,
  showSavedDate = false,
}: {
  filters: FeedFilters
  onChange: (f: FeedFilters) => void
  matchCount: number
  posts: Post[]
  compare: boolean
  onCompare: (v: boolean) => void
  /** show the 'Fecha de guardado' single-date filter (saved posts feed) */
  showSavedDate?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [cats, setCats] = useState<Category[]>([])
  const active = countActive(filters)

  useEffect(() => {
    api.categories().then(setCats).catch(() => {})
  }, [open]) // refetch on open: categories created from post modals must appear

  const catName = (id: number) => cats.find((c) => c.id === id)?.name ?? `#${id}`

  // distinct authors — only meaningful when posts come from several profiles
  // (saved feed); a profile feed always has exactly one
  const authors = useMemo(() => {
    const m = new Map<string, number>()
    for (const p of posts) m.set(p.profile_username, (m.get(p.profile_username) ?? 0) + 1)
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  }, [posts])
  const toggleCat = (id: number) =>
    onChange({
      ...filters,
      catIds: filters.catIds.includes(id)
        ? filters.catIds.filter((x) => x !== id)
        : [...filters.catIds, id],
    })
  const set = (k: keyof FeedFilters) => (v: string) => onChange({ ...filters, [k]: v })

  // Real metric distributions + percentile thresholds from the account's data
  const stats = useMemo(() => {
    const vals = (get: (p: Post) => number | null | undefined) =>
      posts.map(get).filter((v): v is number => v != null && v > 0)
    const likes = vals((p) => p.likes_count)
    const ratios = posts.map(engagementRatio).filter((v) => v > 0)
    return {
      likes,
      comments: vals((p) => p.comments_count),
      reposts: vals((p) => p.reposts_count),
      durations: vals((p) => p.video_duration),
      engagements: ratios,
      p90Likes: percentile(likes, 0.9),
      p75Engagement: percentile(ratios, 0.75),
      medianLikes: percentile(likes, 0.5),
      monthAgo: new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10),
    }
  }, [posts])

  const presets = [
    { label: `Top 10% reacciones (≥${fmtShort(stats.p90Likes)})`,
      patch: { minLikes: String(Math.round(stats.p90Likes)) } },
    { label: `Top engagement (≥${stats.p75Engagement.toFixed(1)}%)`,
      patch: { minEngagement: stats.p75Engagement.toFixed(1) } },
    { label: 'Último mes',
      patch: { dateFrom: stats.monthAgo, dateTo: '' } },
    { label: `Underperformers (≤${fmtShort(stats.medianLikes)})`,
      patch: { maxLikes: String(Math.round(stats.medianLikes)) } },
  ]

  // Removable chips for every active constraint
  const chips: { key: keyof FeedFilters; label: string }[] = []
  if (filters.type !== 'all') chips.push({ key: 'type', label: TYPE_LABEL[filters.type] ?? filters.type })
  if (filters.q.trim()) chips.push({ key: 'q', label: `«${filters.q.trim()}»` })
  if (filters.pinned !== 'all') chips.push({ key: 'pinned', label: filters.pinned === 'only' ? 'fijados' : 'sin fijar' })
  if (filters.author) chips.push({ key: 'author', label: `@${filters.author}` })
  if (filters.dateFrom) chips.push({ key: 'dateFrom', label: `desde ${filters.dateFrom}` })
  if (filters.dateTo) chips.push({ key: 'dateTo', label: `hasta ${filters.dateTo}` })
  if (filters.minLikes) chips.push({ key: 'minLikes', label: `reacc. ≥ ${fmtShort(+filters.minLikes)}` })
  if (filters.maxLikes) chips.push({ key: 'maxLikes', label: `reacc. ≤ ${fmtShort(+filters.maxLikes)}` })
  if (filters.minComments) chips.push({ key: 'minComments', label: `coment. ≥ ${filters.minComments}` })
  if (filters.maxComments) chips.push({ key: 'maxComments', label: `coment. ≤ ${filters.maxComments}` })
  if (filters.minReposts) chips.push({ key: 'minReposts', label: `reposts ≥ ${filters.minReposts}` })
  if (filters.maxReposts) chips.push({ key: 'maxReposts', label: `reposts ≤ ${filters.maxReposts}` })
  if (filters.minDuration) chips.push({ key: 'minDuration', label: `≥ ${filters.minDuration}s` })
  if (filters.maxDuration) chips.push({ key: 'maxDuration', label: `≤ ${filters.maxDuration}s` })
  if (filters.minEngagement) chips.push({ key: 'minEngagement', label: `eng. ≥ ${filters.minEngagement}%` })
  if (filters.maxEngagement) chips.push({ key: 'maxEngagement', label: `eng. ≤ ${filters.maxEngagement}%` })
  if (filters.savedOn) chips.push({ key: 'savedOn', label: `guardado ${filters.savedOn}` })
  const clearChip = (key: keyof FeedFilters) =>
    onChange({ ...filters, [key]: EMPTY_FILTERS[key] })

  const rangeField = (
    label: string,
    minKey: keyof FeedFilters,
    maxKey: keyof FeedFilters,
    values: number[],
    step = 1,
  ) => (
    <MetricRange
      key={`${minKey}:${filters[minKey]}:${filters[maxKey]}`}
      label={label}
      values={values}
      min={filters[minKey] as string}
      max={filters[maxKey] as string}
      step={step}
      onChange={(min, max) => onChange({ ...filters, [minKey]: min, [maxKey]: max })}
    />
  )

  return (
    <div className="flex items-center gap-2 flex-wrap">
      {/* Free-text search — caption, hashtags, mentions, author */}
      <div className="relative">
        <Search size={12} aria-hidden className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-gray-500" />
        <input
          value={filters.q}
          onChange={(e) => set('q')(e.target.value)}
          placeholder="Buscar…"
          aria-label="Buscar en texto, hashtags y autor"
          className={`${inputCls} w-36 pl-7`}
        />
      </div>

      {/* Type quick filters */}
      <div className="flex gap-1">
        {TYPE_FILTERS.map((t) => (
          <button
            key={t}
            onClick={() => set('type')(t)}
            aria-pressed={filters.type === t}
            className={`px-3 py-1 rounded-full text-xs border ${
              filters.type === t ? 'border-accent text-white bg-accent/20' : 'border-border text-gray-400 hover:text-gray-200 hover:border-gray-600'
            }`}
          >
            {t === 'all' ? 'Todos' : (TYPE_LABEL[t] ?? t)}
          </button>
        ))}
      </div>

      <button
        onClick={() => setOpen((v) => !v)}
        className={`px-3 py-1 rounded-full text-xs border transition ${
          open || active > 0 ? 'border-accent text-white bg-accent/20' : 'border-border text-gray-400'
        }`}
      >
        <ListFilter size={13} aria-hidden />
        Filtros{active > 0 ? ` (${active})` : ''}
        {open ? <ChevronUp size={13} aria-hidden /> : <ChevronDown size={13} aria-hidden />}
      </button>

      <select
        value={filters.sort}
        onChange={(e) => set('sort')(e.target.value)}
        className={`${inputCls} !w-auto`}
        title="Ordenar posts"
        aria-label="Ordenar posts"
      >
        {SORT_OPTIONS.map((o) => (
          <option key={o.v} value={o.v}>{o.label}</option>
        ))}
      </select>

      <button
        onClick={() => onCompare(!compare)}
        title="Colorea los posts: verde sobre el promedio de reacciones, rojo bajo él"
        className={`px-3 py-1 rounded-full text-xs border transition ${
          compare ? 'border-emerald-500 text-emerald-300 bg-emerald-500/15' : 'border-border text-gray-400'
        }`}
      >
        vs promedio
      </button>

      {active > 0 && (
        <button
          onClick={() => onChange({ ...EMPTY_FILTERS, sort: filters.sort })}
          className="text-xs text-gray-500 hover:text-red-400"
        >
          limpiar
        </button>
      )}
      <span className="text-xs text-gray-500">{matchCount} posts</span>

      {/* Active filter chips */}
      {(chips.length > 0 || filters.catIds.length > 0) && (
        <div className="flex gap-1.5 flex-wrap">
          {chips.map((c) => (
            <button
              key={c.key}
              onClick={() => clearChip(c.key)}
              title="Quitar filtro"
              className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] bg-accent/15 border border-accent/40 text-sky-200 hover:border-red-400 hover:text-red-300 transition"
            >
              {c.label} <X size={12} aria-hidden />
            </button>
          ))}
          {filters.catIds.map((id) => (
            <button
              key={`cat-${id}`}
              onClick={() => toggleCat(id)}
              title="Quitar categoría"
              className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] bg-accent/15 border border-accent/40 text-sky-200 hover:border-red-400 hover:text-red-300 transition"
            >
              <Tags size={10} aria-hidden /> {catName(id)} <X size={12} aria-hidden />
            </button>
          ))}
        </div>
      )}

      {open && (
        <div className="w-full rounded-lg bg-panel border border-border p-4 mt-2 space-y-4">
          {/* Quick analysis presets — thresholds from the account's real data */}
          <div>
            <p className="text-[11px] font-medium text-gray-500 mb-2">
              Análisis rápido
              <InfoTip text="Atajos calculados con tus propios datos: un clic filtra por los umbrales que realmente importan en esta cuenta (top 10%, engagement alto, último mes o posts por debajo de tu mediana)." pos="bottom" />
            </p>
            <div className="flex gap-1.5 flex-wrap">
              {presets.map((p) => (
                <button
                  key={p.label}
                  onClick={() => onChange({ ...filters, ...p.patch })}
                  className="px-2.5 py-1 rounded-full text-[11px] border border-sky-500/40 text-sky-300 hover:bg-sky-500/15 transition"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* Date range */}
          <div>
            <p className="text-[11px] font-medium text-gray-500 mb-2">Rango de fechas</p>
            <div className="flex items-center gap-2 flex-wrap">
              <input type="date" value={filters.dateFrom} onChange={(e) => set('dateFrom')(e.target.value)} aria-label="Desde fecha" className={inputCls} />
              <ArrowRight size={13} className="text-gray-500" aria-hidden />
              <input type="date" value={filters.dateTo} onChange={(e) => set('dateTo')(e.target.value)} aria-label="Hasta fecha" className={inputCls} />
              <button
                onClick={() => onChange({ ...filters, dateFrom: '', dateTo: '' })}
                className="text-[11px] text-gray-500 hover:text-gray-300"
              >
                quitar fechas
              </button>
            </div>
          </div>

          {/* Save date — posts stored on a given day regardless of post date */}
          {showSavedDate && (
            <div>
              <p className="text-[11px] font-medium text-gray-500 mb-2">Fecha de guardado</p>
              <div className="flex items-center gap-2">
                <DatePicker
                  value={filters.savedOn}
                  onChange={(v) => set('savedOn')(v)}
                  placeholder="Guardado el…"
                  ariaLabel="Fecha de guardado"
                />
                <span className="text-[10px] leading-4 text-gray-600">
                  Filtra por cuándo lo guardaste, no por la fecha del post.
                </span>
              </div>
            </div>
          )}
          {/* Author + pinned — only surface the author picker when posts come
              from several profiles (saved feed) */}
          <div className="flex gap-8 flex-wrap">
            {showSavedDate && authors.length > 1 && (
              <div>
                <p className="text-[11px] font-medium text-gray-500 mb-2">Autor</p>
                <select
                  value={filters.author}
                  onChange={(e) => set('author')(e.target.value)}
                  aria-label="Filtrar por autor"
                  className={inputCls}
                >
                  <option value="">Todos ({posts.length})</option>
                  {authors.map(([name, n]) => (
                    <option key={name} value={name}>@{name} ({n})</option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <p className="text-[11px] font-medium text-gray-500 mb-2">Fijados</p>
              <select
                value={filters.pinned}
                onChange={(e) => set('pinned')(e.target.value)}
                aria-label="Filtrar por posts fijados"
                className={inputCls}
              >
                <option value="all">Todos</option>
                <option value="only">Solo fijados</option>
                <option value="none">Sin fijar</option>
              </select>
            </div>
          </div>

          {/* Categories — posts must have ANY selected category */}
          <div>
            <p className="text-[11px] font-medium text-gray-500 mb-2">Categorías</p>
            {cats.length === 0 ? (
              <p className="text-[11px] text-gray-600">
                Aún no hay categorías — créalas desde el modal de cualquier post.
              </p>
            ) : (
              <div className="flex gap-1.5 flex-wrap">
                {cats.map((c) => {
                  const on = filters.catIds.includes(c.id)
                  return (
                    <button
                      key={c.id}
                      onClick={() => toggleCat(c.id)}
                      aria-pressed={on}
                      className={`px-2.5 py-1 rounded-full text-[11px] border transition ${
                        on ? '' : 'border-border text-gray-400 hover:border-gray-600 hover:text-gray-200'
                      }`}
                      style={on ? {
                        borderColor: c.color ?? '#0a66c2',
                        color: c.color ?? '#0a66c2',
                        background: `${c.color ?? '#0a66c2'}22`,
                      } : undefined}
                    >
                      {c.name}
                      {c.post_count != null && c.post_count > 0 && (
                        <span className="ml-1 opacity-60">{c.post_count}</span>
                      )}
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          {/* Metric sliders — real distribution, dual-thumb ranges, all AND-combined */}
          <div>
            <p className="text-[11px] font-medium text-gray-500 mb-2">
              Métricas (se combinan)
              <InfoTip text="Cada control limita un rango de valores (mínimo–máximo) sobre la distribución real de tus posts. Todos se aplican a la vez: solo quedan los posts que cumplen TODAS las condiciones." pos="bottom" />
            </p>
            <div className="flex gap-6 flex-wrap">
              {rangeField('Reacciones', 'minLikes', 'maxLikes', stats.likes)}
              {rangeField('Comentarios', 'minComments', 'maxComments', stats.comments)}
              {rangeField('Reposts', 'minReposts', 'maxReposts', stats.reposts)}
              {rangeField('Duración (s)', 'minDuration', 'maxDuration', stats.durations)}
              {rangeField('Engagement %', 'minEngagement', 'maxEngagement', stats.engagements, 0.1)}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
