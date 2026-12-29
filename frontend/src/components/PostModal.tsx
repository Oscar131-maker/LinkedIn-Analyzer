import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check, ChevronLeft, ChevronRight, ClipboardCopy, Download, ExternalLink,
  FileText, Loader2, Music, Plus, Repeat2, Scissors, Tags, Trash2, Wand2, X,
} from 'lucide-react'
import { api, pollJob } from '../api'
import type { Category, PostDetail } from '../types'
import SlideAnnotator from './SlideAnnotator'
import TranscriptPanel from './TranscriptPanel'
import Progress from './Progress'
import { TYPE_LABEL } from './PostCard'

type Tab = 'media' | 'clips' | 'audio' | 'text' | 'comments' | 'metrics' | 'slides' | 'notes'

const fmt = (n: number | null | undefined): string =>
  n == null ? '—' : n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M`
    : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : `${n}`

const REACTION_LABEL: Record<string, string> = {
  like: 'Recomendar',
  celebrate: 'Celebrar',
  support: 'Apoyar',
  love: 'Encantar',
  insight: 'Interesante',
  funny: 'Divertido',
}

const KIND_LABEL: Record<string, string> = {
  works: 'Funciona',
  doesnt_work: 'No funciona',
  general: 'Nota',
}

export default function PostModal({ postId, onClose }: { postId: string; onClose: () => void }) {
  const [post, setPost] = useState<PostDetail | null>(null)
  const [tab, setTab] = useState<Tab>('media')
  const [cats, setCats] = useState<Category[]>([])
  const [newCat, setNewCat] = useState('')
  const [note, setNote] = useState('')
  const [noteKind, setNoteKind] = useState('general')
  const [busy, setBusy] = useState('')
  const [jobMsg, setJobMsg] = useState('')
  const [prog, setProg] = useState<number | null>(null)
  const [slideIdx, setSlideIdx] = useState(0)
  const [copied, setCopied] = useState(false)
  const boxRef = useRef<HTMLDivElement>(null)

  const reload = useCallback(async () => {
    setPost(await api.postDetail(postId))
  }, [postId])

  useEffect(() => {
    reload().catch(() => setPost(null))
    api.categories().then(setCats).catch(() => {})
  }, [reload])

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onClose])

  const runJob = async (label: string, start: () => Promise<{ job_id: string }>) => {
    if (busy) return
    setBusy(label)
    setJobMsg(`${label}…`)
    setProg(null)
    try {
      const { job_id } = await start()
      const job = await pollJob(job_id, (j) => setProg(j.progress ?? null))
      setJobMsg(job.status === 'error' ? `Error: ${job.detail}` : `Listo: ${job.detail}`)
      await reload()
    } catch (e) {
      setJobMsg(`Error: ${(e as Error).message}`)
    } finally {
      setBusy('')
    }
  }

  const visibleTabs = useMemo<Tab[]>(() => {
    if (!post) return ['text']
    const hasMedia = !!(
      post.media.image || post.media.video || post.media.document ||
      post.display_url || post.video_url ||
      post.article || post.document || post.reshared_post ||
      post.type === 'video' || post.type === 'carousel' || post.type === 'document'
    )
    const t: Tab[] = []
    if (hasMedia) t.push('media')
    if (post.type === 'video') t.push('clips', 'audio')
    t.push('text')
    if (post.comments.length > 0) t.push('comments')
    t.push('metrics')
    if (post.slides.length > 0 || post.type === 'carousel' || post.type === 'document') t.push('slides')
    t.push('notes')
    return t
  }, [post])

  useEffect(() => {
    if (post && !visibleTabs.includes(tab)) setTab(visibleTabs[0])
  }, [post, tab, visibleTabs])

  const copyCaption = async () => {
    await navigator.clipboard.writeText(post?.caption ?? '')
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const reactionRows = useMemo(() => {
    if (!post?.reactions) return []
    return Object.entries(post.reactions)
      .filter(([k, v]) => typeof v === 'number' && v > 0 && !['total_reactions', 'comments', 'reposts'].includes(k))
      .sort((a, b) => b[1] - a[1])
  }, [post])

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-label={post ? `Post de @${post.profile_username}` : 'Cargando post'}
        className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden overscroll-contain rounded-2xl border border-border bg-surface shadow-pop"
        onClick={(e) => e.stopPropagation()}
      >
        {!post ? (
          <div className="grid h-64 place-items-center text-sm text-gray-500">
            cargando post…
          </div>
        ) : (
          <>
            {/* Header */}
            <div className="flex items-center gap-3 border-b border-border px-5 py-3">
              <span className="rounded-md border border-border px-2 py-0.5 text-[10px] font-medium text-gray-300">
                {TYPE_LABEL[post.type] ?? post.type}
                {post.product_type === 'quote' && (
                  <span className="ml-1 text-sky-300">repost</span>
                )}
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-white">@{post.profile_username}</p>
                <p className="text-[11px] text-gray-500">
                  {post.timestamp ? new Date(post.timestamp).toLocaleString() : 'sin fecha'}
                  {post.short_code ? ` · ${post.short_code}` : ''}
                </p>
              </div>
              {post.url && (
                <a
                  href={post.url}
                  target="_blank"
                  rel="noreferrer"
                  className="ml-auto inline-flex items-center gap-1 text-xs text-sky-400 hover:underline"
                >
                  LinkedIn <ExternalLink size={11} aria-hidden />
                </a>
              )}
              <button onClick={onClose} aria-label="Cerrar" className="text-gray-400 hover:text-white">
                <X size={18} aria-hidden />
              </button>
            </div>

            {/* Tabs */}
            <div className="flex items-center gap-1 overflow-x-auto border-b border-border px-4 py-1">
              {visibleTabs.map((t) => (
                <button
                  key={t}
                  onClick={() => setTab(t)}
                  aria-current={tab === t ? 'page' : undefined}
                  className={`whitespace-nowrap border-b-2 px-3 py-2 text-xs capitalize transition ${
                    tab === t ? 'border-accent text-white' : 'border-transparent text-gray-500 hover:text-gray-300'
                  }`}
                >
                  {t === 'media' ? 'Media'
                    : t === 'clips' ? `Clips (${post.clips.length})`
                    : t === 'audio' ? 'Audio'
                    : t === 'text' ? 'Texto'
                    : t === 'comments' ? `Comentarios (${post.comments.length})`
                    : t === 'metrics' ? 'Métricas'
                    : t === 'slides' ? `Slides (${post.slides.length})`
                    : `Notas (${post.notes.length})`}
                </button>
              ))}
              {/* Categories inline */}
              <div className="ml-auto flex items-center gap-1 py-1">
                <Tags size={12} className="text-gray-500" aria-hidden />
                {cats.map((c) => {
                  const on = (post.categories ?? []).some((x) => x.id === c.id)
                  return (
                    <button
                      key={c.id}
                      onClick={async () => {
                        const ids = on
                          ? (post.categories ?? []).map((x) => x.id).filter((x) => x !== c.id)
                          : [...(post.categories ?? []).map((x) => x.id), c.id]
                        await api.setPostCategories(post.id, ids)
                        await reload()
                      }}
                      aria-pressed={on}
                      className={`rounded-full border px-2 py-0.5 text-[10px] transition ${on ? '' : 'border-border text-gray-500 hover:text-gray-300'}`}
                      style={on ? { borderColor: c.color ?? '#0a66c2', color: c.color ?? '#0a66c2' } : undefined}
                    >
                      {c.name}
                    </button>
                  )
                })}
                <input
                  value={newCat}
                  onChange={(e) => setNewCat(e.target.value)}
                  onKeyDown={async (e) => {
                    if (e.key === 'Enter' && newCat.trim()) {
                      const c = await api.createCategory(newCat.trim())
                      setCats((prev) => (prev.some((x) => x.id === c.id) ? prev : [...prev, c]))
                      await api.setPostCategories(
                        post.id, [...(post.categories ?? []).map((x) => x.id), c.id])
                      setNewCat('')
                      await reload()
                    }
                  }}
                  placeholder="+ categoría"
                  aria-label="Nueva categoría"
                  className="w-24 rounded border border-border bg-panel px-2 py-0.5 text-[10px] text-gray-300 outline-none focus:border-accent"
                />
              </div>
            </div>

            {/* Job progress */}
            {(busy || jobMsg) && (
              <div className="border-b border-border px-5 py-2">
                <Progress value={busy ? prog : 100} label={jobMsg} />
              </div>
            )}

            {/* Body */}
            <div className="flex-1 overflow-y-auto overscroll-contain p-5">
              {tab === 'media' && (
                <div className="space-y-4">
                  {post.media.video ? (
                    <video src={post.media.video} controls className="mx-auto max-h-[60vh] w-auto rounded-md" />
                  ) : post.type === 'video' ? (
                    <p className="text-sm text-gray-500">Video no descargado — pulsa “Descargar media”.</p>
                  ) : post.media.image ? (
                    <img src={post.media.image} alt="" className="mx-auto max-h-[60vh] rounded-md object-contain" />
                  ) : post.display_url ? (
                    <img src={post.display_url} alt="" className="mx-auto max-h-[60vh] rounded-md object-contain" />
                  ) : (
                    <p className="text-sm text-gray-500">Este post no tiene media adjunta.</p>
                  )}

                  {post.document && (
                    <div className="rounded-md border border-border bg-panel p-3 text-sm">
                      <p className="font-medium text-white">
                        <FileText size={14} className="mr-1 inline" aria-hidden />
                        {post.document.title ?? 'Documento adjunto'}
                        {post.document.page_count ? ` · ${post.document.page_count} páginas` : ''}
                      </p>
                      {post.media.document && (
                        <a href={post.media.document} target="_blank" rel="noreferrer" className="text-xs text-sky-400 hover:underline">
                          abrir documento descargado
                        </a>
                      )}
                    </div>
                  )}

                  {post.article && (
                    <a
                      href={post.article.url ?? undefined}
                      target="_blank"
                      rel="noreferrer"
                      className="block rounded-md border border-border bg-panel p-3 text-sm hover:border-accent"
                    >
                      <p className="font-medium text-white">{post.article.title ?? 'Artículo'}</p>
                      {post.article.subtitle && <p className="text-xs text-gray-400">{post.article.subtitle}</p>}
                    </a>
                  )}

                  {post.reshared_post && (
                    <div className="rounded-md border border-border bg-panel p-3">
                      <p className="mb-1 text-[11px] font-medium text-sky-300">
                        <Repeat2 size={11} className="mr-1 inline" aria-hidden />
                        Repost de {post.reshared_post.author?.first_name ?? ''} {post.reshared_post.author?.last_name ?? ''}
                      </p>
                      <p className="whitespace-pre-wrap text-xs text-gray-300 line-clamp-6">
                        {post.reshared_post.text}
                      </p>
                      {post.reshared_post.url && (
                        <a href={post.reshared_post.url} target="_blank" rel="noreferrer" className="mt-1 inline-block text-[11px] text-sky-400 hover:underline">
                          ver original <ExternalLink size={10} className="inline" aria-hidden />
                        </a>
                      )}
                    </div>
                  )}

                  <div className="flex gap-2">
                    <button
                      onClick={() => runJob('Descargando media', () => api.downloadMedia(post.id))}
                      disabled={!!busy}
                      className="rounded-md border border-border px-3 py-1.5 text-xs text-gray-300 hover:border-accent disabled:opacity-50"
                    >
                      <Download size={12} aria-hidden /> Descargar media
                    </button>
                  </div>
                </div>
              )}

              {tab === 'clips' && post.type === 'video' && (
                <div className="space-y-4">
                  <button
                    onClick={() => runJob('Detectando clips', () => api.detectClips(post.id))}
                    disabled={!!busy}
                    className="rounded-md border border-border px-3 py-1.5 text-xs text-gray-300 hover:border-accent disabled:opacity-50"
                  >
                    <Scissors size={12} aria-hidden /> Detectar clips (cortes de escena)
                  </button>
                  {post.clips.length === 0 ? (
                    <p className="text-sm text-gray-500">Sin clips todavía — ejecuta la detección.</p>
                  ) : (
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                      {post.clips.map((c) => (
                        <div key={c.id} className="overflow-hidden rounded-md border border-border bg-panel">
                          {c.thumb_url ? (
                            <img src={c.thumb_url} alt={`clip ${c.n}`} className="aspect-video w-full object-cover" />
                          ) : (
                            <div className="grid aspect-video place-items-center text-gray-600"><Scissors size={16} /></div>
                          )}
                          <p className="px-2 py-1 font-mono text-[10px] text-gray-400">
                            clip {c.n} · {c.start_s.toFixed(1)}s–{c.end_s.toFixed(1)}s
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {tab === 'audio' && post.type === 'video' && (
                <div className="space-y-4">
                  <div className="flex gap-2">
                    <button
                      onClick={() => runJob('Extrayendo audio', () => api.extractAudio(post.id))}
                      disabled={!!busy}
                      className="rounded-md border border-border px-3 py-1.5 text-xs text-gray-300 hover:border-accent disabled:opacity-50"
                    >
                      <Music size={12} aria-hidden /> Extraer audio
                    </button>
                    <button
                      onClick={() => runJob('Transcribiendo', () => api.transcribe(post.id))}
                      disabled={!!busy}
                      className="rounded-md border border-border px-3 py-1.5 text-xs text-gray-300 hover:border-accent disabled:opacity-50"
                    >
                      <Wand2 size={12} aria-hidden /> Transcribir
                    </button>
                  </div>
                  {post.audio_url && (
                    <audio src={post.audio_url} controls className="w-full" />
                  )}
                  {post.transcript ? (
                    <TranscriptPanel post={post} />
                  ) : (
                    <p className="text-sm text-gray-500">Sin transcripción todavía.</p>
                  )}
                </div>
              )}

              {tab === 'text' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] font-medium text-gray-500">Texto del post</p>
                    <button
                      onClick={copyCaption}
                      className="rounded border border-border bg-panel px-2 py-1 text-xs hover:border-gray-500"
                    >
                      {copied ? <><Check size={12} aria-hidden /> Copiado</> : <><ClipboardCopy size={12} aria-hidden /> Copiar</>}
                    </button>
                  </div>
                  <p className="whitespace-pre-wrap rounded-md bg-panel p-4 text-sm leading-6 text-gray-200">
                    {post.caption ?? <span className="text-gray-600">sin texto</span>}
                  </p>
                  {(post.hashtags?.length ?? 0) > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {post.hashtags!.map((h) => (
                        <span key={h} className="rounded-full border border-sky-500/40 px-2 py-0.5 text-[11px] text-sky-300">
                          #{h}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {tab === 'comments' && (
                <div className="space-y-3">
                  {post.comments.length === 0 ? (
                    <p className="text-sm text-gray-500">
                      El actor de LinkedIn no devuelve comentarios — aquí solo se muestra el
                      conteo: <b className="text-gray-300">{fmt(post.comments_count)}</b>.
                    </p>
                  ) : (
                    post.comments.map((c) => (
                      <div key={c.id} className="rounded-md border border-border bg-panel p-3">
                        <p className="text-xs text-gray-400">
                          @{c.owner_username ?? c.ownerUsername ?? '?'} · {c.likes_count ?? c.likesCount ?? 0} reacciones
                        </p>
                        <p className="mt-1 text-sm text-gray-200">{c.text}</p>
                      </div>
                    ))
                  )}
                </div>
              )}

              {tab === 'metrics' && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-md border border-border bg-panel p-4">
                    <p className="text-[11px] font-medium text-gray-500">Reacciones totales</p>
                    <p className="font-display text-2xl font-bold tabular-nums text-white">{fmt(post.likes_count)}</p>
                  </div>
                  <div className="rounded-md border border-border bg-panel p-4">
                    <p className="text-[11px] font-medium text-gray-500">Comentarios</p>
                    <p className="font-display text-2xl font-bold tabular-nums text-white">{fmt(post.comments_count)}</p>
                  </div>
                  <div className="rounded-md border border-border bg-panel p-4">
                    <p className="text-[11px] font-medium text-gray-500">Reposts</p>
                    <p className="font-display text-2xl font-bold tabular-nums text-white">{fmt(post.reposts_count)}</p>
                  </div>
                  {post.video_duration != null && (
                    <div className="rounded-md border border-border bg-panel p-4">
                      <p className="text-[11px] font-medium text-gray-500">Duración</p>
                      <p className="text-2xl font-bold text-white">{post.video_duration.toFixed(0)}s</p>
                    </div>
                  )}
                  {reactionRows.length > 0 && (
                    <div className="rounded-md border border-border bg-panel p-4 sm:col-span-2">
                      <p className="mb-2 text-[11px] font-medium text-gray-500">Desglose de reacciones</p>
                      <div className="space-y-1.5">
                        {reactionRows.map(([k, v]) => (
                          <div key={k} className="flex items-center gap-2 text-xs">
                            <span className="w-24 text-gray-400">{REACTION_LABEL[k] ?? k}</span>
                            <div
                              className="h-2 rounded bg-accent/70"
                              style={{ width: `${Math.max(4, (v / Math.max(...reactionRows.map(([,x]) => x))) * 70)}%` }}
                            />
                            <span className="font-mono text-gray-300">{v}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {tab === 'slides' && (
                <div className="space-y-4">
                  {post.slides.length === 0 ? (
                    <p className="text-sm text-gray-500">
                      Sin imágenes indexadas — pulsa “Descargar media” en la pestaña Media.
                    </p>
                  ) : (
                    <>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => setSlideIdx((i) => Math.max(0, i - 1))}
                          disabled={slideIdx === 0}
                          className="rounded border border-border p-1 disabled:opacity-40"
                          aria-label="Slide anterior"
                        >
                          <ChevronLeft size={14} aria-hidden />
                        </button>
                        <span className="text-xs text-gray-400">
                          {slideIdx + 1} / {post.slides.length}
                        </span>
                        <button
                          onClick={() => setSlideIdx((i) => Math.min(post.slides.length - 1, i + 1))}
                          disabled={slideIdx >= post.slides.length - 1}
                          className="rounded border border-border p-1 disabled:opacity-40"
                          aria-label="Slide siguiente"
                        >
                          <ChevronRight size={14} aria-hidden />
                        </button>
                        <button
                          onClick={() => runJob('Ejecutando OCR', () => api.ocr(post.id))}
                          disabled={!!busy}
                          className="ml-auto rounded-md border border-border px-3 py-1 text-xs text-gray-300 hover:border-accent disabled:opacity-50"
                        >
                          <Wand2 size={12} aria-hidden /> OCR en todos los slides
                        </button>
                      </div>
                      {post.slides[slideIdx] && (
                        <SlideAnnotator
                          key={post.slides[slideIdx].id}
                          slide={post.slides[slideIdx]}
                          postId={post.id}
                          onChanged={reload}
                        />
                      )}
                    </>
                  )}
                </div>
              )}

              {tab === 'notes' && (
                <div className="space-y-3">
                  <div className="flex gap-2">
                    <select
                      value={noteKind}
                      onChange={(e) => setNoteKind(e.target.value)}
                      aria-label="Tipo de nota"
                      className="rounded border border-border bg-panel px-2 py-1.5 text-xs text-gray-300"
                    >
                      {Object.entries(KIND_LABEL).map(([v, l]) => (
                        <option key={v} value={v}>{l}</option>
                      ))}
                    </select>
                    <input
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      onKeyDown={async (e) => {
                        if (e.key === 'Enter' && note.trim()) {
                          await api.addNote(post.id, noteKind, note.trim())
                          setNote('')
                          await reload()
                        }
                      }}
                      placeholder="Escribe una nota y pulsa Enter…"
                      aria-label="Escribir nota"
                      className="flex-1 rounded border border-border bg-panel px-3 py-1.5 text-xs text-gray-200 outline-none focus:border-accent"
                    />
                    <button
                      onClick={async () => {
                        if (!note.trim()) return
                        await api.addNote(post.id, noteKind, note.trim())
                        setNote('')
                        await reload()
                      }}
                      className="rounded border border-border px-2 py-1 text-xs text-gray-300 hover:border-accent"
                      aria-label="Añadir nota"
                    >
                      <Plus size={13} aria-hidden />
                    </button>
                  </div>
                  {post.notes.length === 0 && (
                    <p className="text-sm text-gray-500">Sin notas en este post.</p>
                  )}
                  {post.notes.map((n) => (
                    <div key={n.id} className="flex items-start gap-2 rounded-md border border-border bg-panel p-3">
                      <div className="flex-1">
                        <p className="text-[11px] text-gray-500">
                          {KIND_LABEL[n.kind] ?? n.kind} · {new Date(n.created_at).toLocaleDateString()}
                        </p>
                        <p className="mt-0.5 whitespace-pre-wrap text-sm text-gray-200">{n.text}</p>
                      </div>
                      <button
                        onClick={async () => { await api.deleteNote(n.id); await reload() }}
                        className="text-gray-500 hover:text-red-400"
                        aria-label="Borrar nota"
                      >
                        <Trash2 size={13} aria-hidden />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
