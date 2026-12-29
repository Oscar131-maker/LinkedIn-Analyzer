import { useLayoutEffect, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Braces, ChevronDown, Download, FileSpreadsheet } from 'lucide-react'
import type { Post } from '../types'
import {
  downloadFile, exportFileName, postsToCsv, postsToJson, type ExportScope,
} from '../export'
import { countActive, type FeedFilters } from './FilterBar'

/**
 * Export dropdown — CSV/JSON, filtered view or everything. The menu is
 * portaled so an ancestor's overflow can't clip it.
 */
export default function ExportMenu({
  posts,
  filtered,
  filters,
  subject = 'guardados',
}: {
  posts: Post[]
  filtered: Post[]
  filters: FeedFilters
  /** goes into the filename and the JSON envelope, e.g. a profile username */
  subject?: string
}) {
  const [open, setOpen] = useState(false)
  const btnRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [anchor, setAnchor] = useState<{ top: number; right: number } | null>(null)

  useEffect(() => {
    const close = (e: MouseEvent) => {
      const t = e.target as Node
      if (!btnRef.current?.contains(t) && !menuRef.current?.contains(t)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', esc)
    }
  }, [])

  useLayoutEffect(() => {
    if (!open) {
      setAnchor(null)
      return
    }
    const place = () => {
      const r = btnRef.current?.getBoundingClientRect()
      if (r) setAnchor({ top: r.bottom + 4, right: window.innerWidth - r.right })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open])

  const runExport = (fmt: 'csv' | 'json', scope: ExportScope) => {
    setOpen(false)
    const rows = scope === 'filtered' ? filtered : posts
    if (!rows.length) return
    if (fmt === 'csv') {
      // \uFEFF BOM so Excel opens UTF-8 captions with accents correctly
      downloadFile(
        exportFileName(scope, 'csv', subject),
        '\uFEFF' + postsToCsv(rows),
        'text/csv;charset=utf-8',
      )
    } else {
      downloadFile(
        exportFileName(scope, 'json', subject),
        postsToJson(rows, scope, filters, subject),
        'application/json',
      )
    }
  }

  return (
    <div ref={btnRef} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        disabled={posts.length === 0}
        aria-haspopup="menu"
        aria-expanded={open}
        className="inline-flex items-center gap-1 rounded-full border border-border px-3 py-1 text-xs text-gray-300 transition hover:border-accent disabled:opacity-50"
      >
        <Download size={13} aria-hidden /> Exportar <ChevronDown size={12} aria-hidden />
      </button>
      {open && anchor && createPortal(
        <div
          ref={menuRef}
          role="menu"
          aria-label="Opciones de exportación"
          style={{ top: anchor.top, right: anchor.right }}
          className="fixed z-50 w-72 rounded-xl border border-border bg-raised p-1.5 shadow-pop"
        >
          <p className="px-3 pb-1 pt-1 text-[10px] font-medium uppercase tracking-wide text-gray-500">
            Vista filtrada · {filtered.length} posts
            {countActive(filters) > 0 && ` · ${countActive(filters)} filtros`}
          </p>
          <button
            role="menuitem"
            onClick={() => runExport('csv', 'filtered')}
            disabled={filtered.length === 0}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-xs text-gray-200 hover:bg-white/5 disabled:opacity-40"
          >
            <FileSpreadsheet size={13} className="text-emerald-400" aria-hidden /> CSV — vista filtrada
          </button>
          <button
            role="menuitem"
            onClick={() => runExport('json', 'filtered')}
            disabled={filtered.length === 0}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-xs text-gray-200 hover:bg-white/5 disabled:opacity-40"
          >
            <Braces size={13} className="text-sky-400" aria-hidden /> JSON — vista filtrada
          </button>
          <p className="mt-1 border-t border-border px-3 pb-1 pt-1.5 text-[10px] font-medium uppercase tracking-wide text-gray-500">
            Todos · {posts.length} posts
          </p>
          <button
            role="menuitem"
            onClick={() => runExport('csv', 'all')}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-xs text-gray-200 hover:bg-white/5"
          >
            <FileSpreadsheet size={13} className="text-emerald-400" aria-hidden /> CSV — todos
          </button>
          <button
            role="menuitem"
            onClick={() => runExport('json', 'all')}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-xs text-gray-200 hover:bg-white/5"
          >
            <Braces size={13} className="text-sky-400" aria-hidden /> JSON — todos
          </button>
          <p className="px-3 pb-1.5 pt-1 text-[10px] leading-4 text-gray-600">
            El JSON guarda los metadatos completos (reacciones desglosadas, categorías, fecha de guardado) y los filtros aplicados.
          </p>
        </div>,
        document.body,
      )}
    </div>
  )
}
