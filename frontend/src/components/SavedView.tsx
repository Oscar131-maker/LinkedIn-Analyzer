import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { BarChart3, Bookmark, Loader2 } from 'lucide-react'
import { api, pollJob } from '../api'
import type { Post } from '../types'
import ExportMenu from './ExportMenu'
import FilterBar, { applyFilters, countActive, EMPTY_FILTERS, sortPosts, type FeedFilters } from './FilterBar'
import PostCard from './PostCard'
import Progress from './Progress'
import ReportView from './ReportView'

/**
 * Saved posts — individual posts pulled by URL/id through the post-detail
 * actor. Same feed tooling as profiles: filters, categories, compare, report.
 */
export default function SavedView({
  onOpenPost,
  refreshKey = 0,
}: {
  onOpenPost: (id: string) => void
  /** bump to reload (e.g. after closing the post modal) */
  refreshKey?: number
}) {
  const [posts, setPosts] = useState<Post[]>([])
  const [urls, setUrls] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [prog, setProg] = useState<number | null>(null)
  const [filters, setFilters] = useState<FeedFilters>(EMPTY_FILTERS)
  const [compare, setCompare] = useState(false)
  const [showReport, setShowReport] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  const taRef = useRef<HTMLTextAreaElement>(null)

  const load = useCallback(async () => {
    try {
      setPosts(await api.savedPosts())
    } catch {
      setPosts([])
    }
  }, [])

  useEffect(() => { load() }, [load, refreshKey])

  const filtered = useMemo(
    () => sortPosts(applyFilters(posts, filters), filters.sort),
    [posts, filters],
  )

  // auto-grow with a soft cap — no native resize handle needed
  useLayoutEffect(() => {
    const el = taRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 68), 200)}px`
    el.style.overflowY = el.scrollHeight > 200 ? 'auto' : 'hidden'
  }, [urls])

  // rough token count matching the backend's split — feeds the cost hint
  const urlCount = useMemo(
    () => (urls.trim() ? urls.trim().split(/[\s,]+/).filter(Boolean).length : 0),
    [urls],
  )

  const avgLikes = filtered.length
    ? filtered.reduce((s, p) => s + (p.likes_count ?? 0), 0) / filtered.length
    : 0
  const delta = (p: Post) =>
    avgLikes > 0 ? Math.round((((p.likes_count ?? 0) - avgLikes) / avgLikes) * 100) : null

  const remove = async (p: Post) => {
    if (deletingId) return
    const first = (p.caption ?? '').trim().split('\n')[0].slice(0, 80)
    const what = first ? `«${first}»` : 'este post'
    if (!window.confirm(`¿Eliminar ${what}? Se borrará también su media y notas.`)) return
    setDeletingId(p.id)
    try {
      await api.deletePost(p.id)
      setPosts((prev) => prev.filter((x) => x.id !== p.id))
      setStatus('Post eliminado')
    } catch (e) {
      setStatus(`Error: ${(e as Error).message}`)
    } finally {
      setDeletingId(null)
    }
  }

  const submit = async () => {
    if (busy || !urls.trim()) return
    setBusy(true)
    setStatus('Extrayendo posts…')
    setProg(5)
    try {
      const { job_id } = await api.savePosts(urls)
      const job = await pollJob(job_id, (j) => {
        setProg(j.progress ?? null)
        if (j.detail) setStatus(j.detail)
      })
      if (job.status === 'error') throw new Error(job.detail ?? 'Error desconocido')
      setStatus(job.detail || 'Listo')
      setUrls('')
      await load()
    } catch (e) {
      setStatus(`Error: ${(e as Error).message}`)
    } finally {
      setBusy(false)
      setProg(null)
    }
  }

  return (
    <div className="max-w-5xl mx-auto px-6 py-5 space-y-5">
      {/* Add-by-URL form */}
      <section className="rounded-2xl border border-border bg-panel p-4 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-display inline-flex items-center gap-2 text-sm font-semibold text-white">
            <Bookmark size={15} className="text-accent2" aria-hidden /> Posts guardados
          </h2>
          <div className="flex items-center gap-2">
            <ExportMenu posts={posts} filtered={filtered} filters={filters} />
            <button
              onClick={() => setShowReport((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs transition ${
                showReport ? 'border-accent bg-accent/20 text-white' : 'border-border text-gray-300 hover:border-accent'
              }`}
            >
              <BarChart3 size={13} aria-hidden /> Reporte
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-raised transition focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/30">
          <textarea
            ref={taRef}
            value={urls}
            onChange={(e) => setUrls(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault()
                submit()
              }
            }}
            placeholder="Pega URLs de posts de LinkedIn, enlaces lnkd.in o ids…"
            aria-label="URLs de posts a guardar"
            rows={3}
            className="block w-full resize-none rounded-t-xl bg-transparent px-3 py-2.5 font-mono text-[12px] leading-5 text-gray-200 outline-none placeholder:font-sans placeholder:text-gray-600"
          />
          <div className="flex items-center justify-between gap-3 border-t border-border px-3 py-2">
            <p className="text-[11px] leading-4 text-gray-500">
              {urlCount > 0
                ? `${urlCount} ${urlCount === 1 ? 'post' : 'posts'} · ~$${(urlCount * 0.0025).toFixed(4)} est. · Ctrl+Enter para guardar`
                : 'Ej: linkedin.com/posts/…, lnkd.in/p/… o un id — uno por línea, coma o espacio. Cada URL llama al actor (~$0.0025 est.).'}
            </p>
            <button
              onClick={submit}
              disabled={busy || !urls.trim()}
              className="inline-flex flex-none items-center gap-1.5 rounded-lg bg-accent px-4 py-1.5 text-xs font-medium text-white transition hover:bg-accent/85 disabled:opacity-50"
            >
              {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : null}
              {busy ? 'Guardando…' : 'Guardar'}
            </button>
          </div>
        </div>

        <div aria-live="polite" className="space-y-2">
          {prog != null && <Progress value={prog} label={status} />}
          {status && !busy && (
            <p className={`text-[11px] ${status.startsWith('Error') ? 'text-red-400' : 'text-gray-400'}`}>
              {status}
            </p>
          )}
        </div>
      </section>

      {showReport ? (
        <ReportView
          posts={filtered}
          title="Guardados"
          followers={null}
          onClose={() => setShowReport(false)}
          onOpenPost={onOpenPost}
        />
      ) : (
        <>
          {posts.length > 0 && (
            <FilterBar
              filters={filters}
              onChange={setFilters}
              matchCount={filtered.length}
              posts={posts}
              compare={compare}
              onCompare={setCompare}
              showSavedDate
            />
          )}

          <div className="flex flex-col gap-2 pb-8">
            {filtered.map((p) => (
              <PostCard
                key={p.id}
                post={p}
                onOpen={() => onOpenPost(p.id)}
                delta={compare && countActive(filters) === 0 ? delta(p) : null}
                onDelete={() => remove(p)}
                deleting={deletingId === p.id}
              />
            ))}
            {filtered.length === 0 && (
              <p className="py-10 text-center text-sm text-gray-500">
                {posts.length === 0
                  ? 'Sin posts guardados — pega URLs arriba.'
                  : 'Ningún post coincide con los filtros.'}
              </p>
            )}
          </div>
        </>
      )}
    </div>
  )
}
