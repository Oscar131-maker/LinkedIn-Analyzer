// Post export helpers — CSV (flat, spreadsheet-ready) and JSON (full
// Apify-style metadata in an envelope that records scope + active filters).
import { EMPTY_FILTERS, engagementRatio, type FeedFilters } from './components/FilterBar'
import type { Post } from './types'

export type ExportScope = 'filtered' | 'all'

// ---------- filename ----------

export const exportFileName = (
  scope: ExportScope,
  ext: 'csv' | 'json',
  subject = 'guardados',
): string =>
  `posts-${subject}-${scope === 'filtered' ? 'filtrados' : 'todos'}-${new Date().toISOString().slice(0, 10)}.${ext}`

// ---------- CSV ----------

const csvCell = (v: unknown): string => {
  if (v == null) return ''
  const s = String(v)
  // RFC-4180 style: quote fields containing a comma, quote, or line break
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

const list = (xs: (string | null | undefined)[] | null | undefined) =>
  (xs ?? []).filter(Boolean).join(' | ')

const num2 = (n: number | null | undefined, dp = 2) =>
  n == null ? '' : String(Math.round(n * 10 ** dp) / 10 ** dp)

const REACTION_KEYS = ['like', 'celebrate', 'support', 'love', 'insight', 'funny'] as const

const resharedAuthor = (p: Post): string => {
  const a = p.reshared_post?.author
  if (!a) return ''
  return `${a.first_name ?? ''} ${a.last_name ?? ''}`.trim() || a.username || ''
}

const CSV_COLUMNS: { label: string; get: (p: Post) => string | number }[] = [
  { label: 'id', get: (p) => p.id },
  { label: 'short_code', get: (p) => p.short_code ?? '' },
  { label: 'type', get: (p) => p.type },
  { label: 'product_type', get: (p) => p.product_type ?? '' },
  { label: 'source', get: (p) => p.source ?? '' },
  { label: 'author_username', get: (p) => p.profile_username },
  { label: 'posted_at', get: (p) => p.timestamp ?? '' },
  { label: 'saved_at', get: (p) => p.scraped_at ?? '' },
  { label: 'caption', get: (p) => p.caption ?? '' },
  { label: 'hashtags', get: (p) => list(p.hashtags) },
  { label: 'mentions', get: (p) => list(p.mentions) },
  { label: 'categories', get: (p) => list(p.categories?.map((c) => c.name) ?? []) },
  { label: 'reactions_total', get: (p) => p.likes_count ?? '' },
  { label: 'comments', get: (p) => p.comments_count ?? '' },
  { label: 'reposts', get: (p) => p.reposts_count ?? '' },
  { label: 'engagement_pct', get: (p) => num2(engagementRatio(p)) },
  ...REACTION_KEYS.map((k) => ({
    label: `reaction_${k}`,
    get: (p: Post) => p.reactions?.[k] ?? '',
  })),
  { label: 'video_duration_s', get: (p) => p.video_duration ?? '' },
  { label: 'is_pinned', get: (p) => (p.is_pinned ? '1' : '0') },
  { label: 'url', get: (p) => p.url ?? '' },
  { label: 'article_title', get: (p) => p.article?.title ?? '' },
  { label: 'document_pages', get: (p) => p.document?.page_count ?? '' },
  { label: 'reshared_author', get: (p) => resharedAuthor(p) },
]

/** Flat CSV — one row per post; arrays pipe-joined, objects flattened. */
export function postsToCsv(posts: Post[]): string {
  const header = CSV_COLUMNS.map((c) => c.label).join(',')
  const rows = posts.map((p) => CSV_COLUMNS.map((c) => csvCell(c.get(p))).join(','))
  return [header, ...rows].join('\n')
}

// ---------- JSON ----------

/** Constraints that differ from EMPTY_FILTERS — recorded in the export. */
export function activeFilterSnapshot(f: FeedFilters): Partial<FeedFilters> | null {
  const out: Partial<FeedFilters> = {}
  for (const k of Object.keys(f) as (keyof FeedFilters)[]) {
    const v = f[k]
    const active = Array.isArray(v) ? v.length > 0 : v !== EMPTY_FILTERS[k]
    if (active) (out as Record<string, unknown>)[k] = v
  }
  return Object.keys(out).length ? out : null
}

/**
 * Full-metadata JSON: provenance envelope + the raw post objects exactly as
 * /api/saved-posts serves them (reaction breakdown, hashtags, media map,
 * categories, article/document payloads, save date).
 */
export function postsToJson(
  posts: Post[],
  scope: ExportScope,
  filters: FeedFilters | null,
  subject = 'guardados',
): string {
  return JSON.stringify(
    {
      generator: 'linkedin-analyzer',
      exported_at: new Date().toISOString(),
      scope,
      subject,
      filters: scope === 'filtered' && filters ? activeFilterSnapshot(filters) : null,
      count: posts.length,
      posts,
    },
    null,
    2,
  )
}

// ---------- download ----------

export function downloadFile(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  a.click()
  URL.revokeObjectURL(a.href)
}
