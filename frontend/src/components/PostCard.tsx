import { useState } from 'react'
import { Eye, FileText, Heart, Images, MessageCircle, Newspaper, Play, Repeat2, Type } from 'lucide-react'
import type { Post } from '../types'

const fmt = (n: number | null | undefined): string =>
  n == null ? '—' : n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M`
    : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : `${n}`

export const TYPE_LABEL: Record<string, string> = {
  video: 'Video',
  carousel: 'Carrusel',
  image: 'Imagen',
  article: 'Artículo',
  document: 'Documento',
  text: 'Texto',
}

const TYPE_ICON: Record<string, typeof Play> = {
  video: Play,
  carousel: Images,
  image: Eye,
  article: Newspaper,
  document: FileText,
  text: Type,
}

export default function PostCard({
  post,
  onOpen,
  delta,
}: {
  post: Post
  onOpen: () => void
  delta?: number | null
}) {
  const thumb = post.media.image ?? post.display_url
  const Icon = TYPE_ICON[post.type] ?? Type
  // LinkedIn CDN links expire — fall back to the type glyph on load error
  const [imgFailed, setImgFailed] = useState(false)

  return (
    <button
      onClick={onOpen}
      className="group flex w-full items-center gap-3.5 rounded-xl border border-border bg-panel px-4 py-3 text-left transition hover:border-accent hover:bg-white/[0.02]"
    >
      {/* media slot — fixed size so every row aligns, media or type glyph */}
      <span className="relative h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-raised ring-1 ring-border">
        {thumb && !imgFailed ? (
          <img
            src={thumb}
            alt=""
            width={64}
            height={64}
            loading="lazy"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <span className="grid h-full w-full place-items-center text-gray-600">
            <Icon size={18} aria-hidden />
            <span className="sr-only">sin media</span>
          </span>
        )}
      </span>

      {/* text-first body — most LinkedIn posts are text */}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2 text-[11px]">
          <span className="inline-flex items-center gap-1 font-medium text-gray-400">
            <Icon size={11} aria-hidden />
            {TYPE_LABEL[post.type] ?? post.type}
          </span>
          {post.product_type === 'quote' && (
            <span className="text-sky-300">repost</span>
          )}
          <span className="text-gray-500">
            {post.timestamp ? new Date(post.timestamp).toLocaleDateString() : ''}
          </span>
          {delta != null && (
            <span
              className={`ml-auto rounded px-1.5 py-0.5 font-mono text-[10px] ${
                delta >= 0 ? 'bg-emerald-500/15 text-emerald-400' : 'bg-red-500/15 text-red-400'
              }`}
            >
              {delta >= 0 ? '+' : ''}{delta}%
            </span>
          )}
        </span>
        {/* no `block` here — it would override line-clamp's display:-webkit-box and break the clamp */}
        <span className="mt-1 line-clamp-2 whitespace-pre-line text-sm leading-5 text-gray-200">
          {post.caption ?? <span className="text-gray-600">sin texto</span>}
        </span>
        <span className="mt-1.5 flex items-center gap-4 text-[11px] text-gray-400">
          <span className="inline-flex items-center gap-1" title="reacciones">
            <Heart size={11} aria-hidden /> {fmt(post.likes_count)}
          </span>
          <span className="inline-flex items-center gap-1" title="comentarios">
            <MessageCircle size={11} aria-hidden /> {fmt(post.comments_count)}
          </span>
          <span className="inline-flex items-center gap-1" title="reposts">
            <Repeat2 size={11} aria-hidden /> {fmt(post.reposts_count)}
          </span>
        </span>
      </span>
    </button>
  )
}
