import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Loader2, RefreshCw } from 'lucide-react'
import { api, pollJob } from '../api'
import type { Profile } from '../types'

const est = (n: number) =>
  n * 0.0025 < 0.01 ? '<$0.01 est.' : `~$${(n * 0.0025).toFixed(2)} est.`

type Mode = 'new' | 'window' | 'full'

const MODES: { v: Mode; label: string; hint: (n: number) => string }[] = [
  {
    v: 'new',
    label: 'Solo nuevos',
    hint: () => 'Trae la página más reciente y guarda solo los posts posteriores al último conocido.',
  },
  {
    v: 'window',
    label: 'Últimos 30 días',
    hint: () => 'Re-scrapea posts del último mes para actualizar reacciones/comentarios/reposts.',
  },
  {
    v: 'full',
    label: 'Re-scrape completo',
    hint: (n) => `Descarga de nuevo todos los posts (${est(Math.max(n, 100))}).`,
  },
]

export default function RefreshMenu({ profile, onDone }: { profile: Profile; onDone: () => void }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const boxRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  // anchor for the fixed-position portal — the parent <section> has overflow-hidden
  // and would clip an absolutely-positioned dropdown
  const [anchor, setAnchor] = useState<{ top: number; right: number } | null>(null)

  useEffect(() => {
    const close = (e: MouseEvent) => {
      const t = e.target as Node
      if (!boxRef.current?.contains(t) && !menuRef.current?.contains(t)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])

  // keep the portal anchored to the button while scrolling/resizing
  useLayoutEffect(() => {
    if (!open && !msg) {
      setAnchor(null)
      return
    }
    const place = () => {
      const r = boxRef.current?.getBoundingClientRect()
      if (r) setAnchor({ top: r.bottom + 4, right: window.innerWidth - r.right })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open, msg])

  const run = async (mode: Mode) => {
    setOpen(false)
    setBusy(true)
    setMsg('actualizando…')
    try {
      const limit = mode === 'full' ? Math.max(profile.stored_posts ?? 0, 500) : 100
      const { job_id } = await api.refreshProfile(profile.username, mode, limit)
      const job = await pollJob(job_id)
      setMsg(job.status === 'error' ? `Error: ${job.detail}` : job.detail ?? 'listo')
      if (job.status !== 'error') onDone()
    } catch (e) {
      setMsg(`Error: ${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div ref={boxRef} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        disabled={busy}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex items-center gap-1 rounded-full border border-border px-3 py-1 text-xs text-gray-300 hover:border-accent disabled:opacity-60"
      >
        {busy ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <RefreshCw size={13} aria-hidden />}
        Actualizar <ChevronDown size={12} aria-hidden />
      </button>
      {open && anchor && createPortal(
        <div
          ref={menuRef}
          role="menu"
          style={{ top: anchor.top, right: anchor.right }}
          className="fixed z-50 w-72 rounded-xl border border-border bg-raised p-1.5 shadow-pop"
        >
          {MODES.map((m) => (
            <button
              key={m.v}
              role="menuitem"
              onClick={() => run(m.v)}
              className="block w-full rounded-lg px-3 py-2 text-left hover:bg-white/5"
            >
              <span className="block text-xs font-medium text-gray-200">{m.label}</span>
              <span className="block text-[10px] leading-4 text-gray-500">
                {m.hint(profile.stored_posts ?? 0)}
              </span>
            </button>
          ))}
          <p className="px-3 pb-1.5 pt-1 text-[10px] leading-4 text-gray-600">
            El actor no filtra por fecha en el servidor: la comparación se hace
            en local tras traer la página de resultados ({est(100)} por página de 100).
          </p>
        </div>,
        document.body,
      )}
      {msg && !open && anchor && createPortal(
        <p
          style={{ top: anchor.top, right: anchor.right }}
          className="fixed z-40 whitespace-nowrap rounded-md border border-border bg-raised px-2 py-1 text-[10px] text-gray-300 shadow-pop"
        >
          {msg}
        </p>,
        document.body,
      )}
    </div>
  )
}
