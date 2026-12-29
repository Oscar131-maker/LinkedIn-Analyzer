import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { api, pollJob } from '../api'
import type { Job } from '../types'
import Progress from './Progress'

const LANGUAGES = [
  { v: 'auto', label: 'Auto' },
  { v: 'es', label: 'ES' },
  { v: 'en', label: 'EN' },
  { v: 'pt', label: 'PT' },
  { v: 'fr', label: 'FR' },
  { v: 'de', label: 'DE' },
]

const LIMITS = [10, 25, 50, 100, 200, 500]

// Indicative Apify cost per post (~$2.5/1k) — plan-dependent
const est = (n: number) =>
  n * 0.0025 < 0.01 ? '<$0.01 est.' : `~$${(n * 0.0025).toFixed(2)} est.`

export default function ScrapeForm({ onDone }: { onDone: (username: string) => void }) {
  const [url, setUrl] = useState('')
  const [language, setLanguage] = useState('auto')
  const [limit, setLimit] = useState(50)
  const [newerThan, setNewerThan] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [prog, setProg] = useState<number | null>(null)
  const [recoverable, setRecoverable] = useState<Job | null>(null)

  /** Poll a job to completion, updating progress UI along the way. */
  const watch = async (jobId: string, onFinish?: (j: Job) => void) => {
    setBusy(true)
    try {
      const job = await pollJob(jobId, (j) => {
        setProg(j.progress && j.progress > 0 ? j.progress : null)
        setStatus(
          j.status === 'running'
            ? j.detail || 'Scrapeando y descargando media…'
            : j.status,
        )
      })
      setStatus(job.status === 'error' ? `Error: ${job.detail}` : `Listo: ${job.detail}`)
      if (job.status !== 'error') onFinish?.(job)
    } catch (e) {
      setStatus(`Error: ${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  // Re-attach to a job still running on the server, and offer free recovery
  // for an interrupted one whose Apify dataset was already paid for.
  useEffect(() => {
    let cancelled = false
    api.jobs().then((list) => {
      if (cancelled) return
      const running = list.find(
        (j) => j.status === 'running' && (j.kind === 'scrape' || j.kind === 'recover'))
      if (running) {
        watch(running.id, () => running.username && onDone(running.username))
        return
      }
      const interrupted = list.find(
        (j) => j.status === 'error' && j.kind === 'scrape' && j.dataset_id)
      if (interrupted) setRecoverable(interrupted)
    }).catch(() => {})
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const submit = async () => {
    const value = url.trim()
    if (!value || busy) return
    setStatus('Lanzando actor…')
    try {
      const { job_id, username } = await api.scrape({
        url: value,
        language,
        results_limit: limit,
        only_newer_than: newerThan || null,
        download_media: true,
      })
      await watch(job_id, () => { setUrl(''); onDone(username) })
    } catch (e) {
      setStatus(`Error: ${(e as Error).message}`)
      setBusy(false)
    }
  }

  const inputCls =
    'rounded-md bg-panel border border-border px-3 py-2 text-sm text-gray-200 outline-none focus:border-accent'

  return (
    <div className="rounded-lg border border-border bg-panel p-4 space-y-3">
      <div className="flex gap-2 flex-wrap">
        <input
          value={url}
          autoFocus
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
          placeholder="linkedin.com/in/usuario, /company/página o slug"
          aria-label="Perfil de LinkedIn"
          className={`${inputCls} min-w-64 flex-1`}
        />
        <select
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
          title="Idioma de transcripción"
          aria-label="Idioma de transcripción"
          className={`${inputCls} !w-auto text-xs`}
        >
          {LANGUAGES.map((l) => (
            <option key={l.v} value={l.v}>{l.label}</option>
          ))}
        </select>
        <select
          value={limit}
          onChange={(e) => setLimit(Number(e.target.value))}
          title="Máximo de posts a scrapear"
          aria-label="Máximo de posts a scrapear"
          className={`${inputCls} !w-auto text-xs`}
        >
          {LIMITS.map((n) => (
            <option key={n} value={n}>{n} posts</option>
          ))}
        </select>
        <input
          type="date"
          value={newerThan}
          onChange={(e) => setNewerThan(e.target.value)}
          title="Solo posts posteriores a esta fecha (se filtra en local)"
          aria-label="Solo posts más nuevos que"
          className={`${inputCls} !w-auto text-xs [color-scheme:dark]`}
        />
        <button
          onClick={submit}
          disabled={busy || !url.trim()}
          className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-blue-600 disabled:opacity-50"
        >
          {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : null}
          {busy ? 'Analizando…' : 'Analizar'}
        </button>
      </div>

      <div className="flex items-center gap-3 text-[11px] text-gray-500">
        <span>{limit} resultados = {est(limit)}</span>
        <span>El actor pagina en bloques de 100 posts — el filtro de fecha se aplica en local.</span>
      </div>

      <div aria-live="polite" className="space-y-3">
        {busy && <Progress value={prog} label={status} />}
        {recoverable && !busy && (
          <div className="flex items-center gap-2 rounded-md border border-amber-600/40 bg-amber-600/10 px-3 py-2 text-[11px] text-amber-200">
            <span className="flex-1">
              Un scrape se interrumpió pero su dataset de Apify ya está pagado —
              puedes recuperarlo sin costo.
            </span>
            <button
              onClick={async () => {
                const job = recoverable
                setRecoverable(null)
                try {
                  const { job_id } = await api.recoverJob(job.id)
                  await watch(job_id, () => job.username && onDone(job.username))
                } catch (e) {
                  setStatus(`Error: ${(e as Error).message}`)
                }
              }}
              className="rounded bg-amber-600 px-2 py-0.5 font-medium text-white hover:bg-amber-500"
            >
              Recuperar
            </button>
          </div>
        )}
        {status && !busy && (
          <p className={`text-[11px] ${status.startsWith('Error') ? 'text-red-400' : 'text-gray-400'}`}>
            {status}
          </p>
        )}
      </div>
    </div>
  )
}
