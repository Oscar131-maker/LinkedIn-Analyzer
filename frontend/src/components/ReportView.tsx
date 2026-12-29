import { useMemo } from 'react'
import { Download, FileDown, X } from 'lucide-react'
import {
  Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer,
  Scatter, ScatterChart, Tooltip, XAxis, YAxis,
} from 'recharts'
import type { Post } from '../types'
import {
  aggregate, byCategory, byDayHour, durBucket, engagementRatio, featureCompare,
  groupAvg, hasCta, histogram, emojiCount, pearson, questionCount, reactionMix,
  slidesBucket, topTerms,
} from '../report/stats'
import { fmtShort } from './MetricRange'
import { TYPE_LABEL } from './PostCard'
import InfoTip from './InfoTip'
import { downloadFile, postsToCsv } from '../export'

const ACCENT = '#0a66c2'
const SKY = '#38bdf8'
const EMERALD = '#34d399'
const AMBER = '#fbbf24'
const ROSE = '#fb7185'
const VIOLET = '#a78bfa'

const durOrder = ['sin video', '≤15s', '15-60s', '>60s']
const slidesOrder = ['2-3', '4-6', '7-9', '10+']
const DOW = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']

/** Pages of a document/carousel post, if the actor exposed it. */
const pageCount = (p: Post): number | null => p.document?.page_count ?? null

export default function ReportView({
  posts,
  title,
  followers,
  onClose,
  onOpenPost,
}: {
  posts: Post[]
  title: string
  followers?: number | null
  onClose: () => void
  /** open a stored post in the analyzer modal (falls back to the LinkedIn link) */
  onOpenPost?: (postId: string) => void
}) {
  const stats = useMemo(() => aggregate(posts), [posts])
  const cat = useMemo(() => byCategory(posts), [posts])
  const dayHour = useMemo(() => byDayHour(posts), [posts])

  const hourly = useMemo(() => {
    const m = new Map<number, { likes: number; n: number }>()
    for (const r of dayHour) {
      const e = m.get(r.hour) ?? { likes: 0, n: 0 }
      e.likes += r.eng * r.posts
      e.n += r.posts
      m.set(r.hour, e)
    }
    return [...m.entries()]
      .map(([hour, v]) => ({ hora: `${hour}h`, reacciones: Math.round(v.likes / v.n), posts: v.n }))
      .sort((a, b) => Number(a.hora.replace('h', '')) - Number(b.hora.replace('h', '')))
  }, [dayHour])

  const byType = useMemo(() => groupAvg(posts, (p) => TYPE_LABEL[p.type] ?? p.type), [posts])
  const byDur = useMemo(
    () => groupAvg(posts.filter((p) => p.type === 'video'), (p) => durBucket(p.video_duration))
      .sort((a, b) => durOrder.indexOf(a.name) - durOrder.indexOf(b.name)),
    [posts],
  )
  const byPages = useMemo(() => {
    const withPages = posts.filter((p) => pageCount(p) != null)
    return groupAvg(withPages, (p) => slidesBucket(pageCount(p)!))
      .sort((a, b) => slidesOrder.indexOf(a.name) - slidesOrder.indexOf(b.name))
  }, [posts])

  const byMonth = useMemo(() => {
    const m = new Map<string, { likes: number[]; posts: number }>()
    for (const p of posts) {
      if (!p.timestamp) continue
      const mk = p.timestamp.slice(0, 7)
      const e = m.get(mk) ?? { likes: [], posts: 0 }
      e.likes.push(p.likes_count ?? 0)
      e.posts += 1
      m.set(mk, e)
    }
    return [...m.entries()]
      .map(([month, v]) => ({
        month,
        media: Math.round(v.likes.reduce((s, x) => s + x, 0) / v.likes.length),
        posts: v.posts,
      }))
      .sort((a, b) => a.month.localeCompare(b.month))
  }, [posts])

  const likesHist = useMemo(() => histogram(stats.likes), [stats])

  // comments-per-reaction % — the real engagement chart (was mislabeled before)
  const engagementRatios = useMemo(
    () => posts.map(engagementRatio).filter((v) => v > 0),
    [posts],
  )
  const meanEng = engagementRatios.length
    ? engagementRatios.reduce((s, v) => s + v, 0) / engagementRatios.length
    : 0
  const engHist = useMemo(() => histogram(engagementRatios), [engagementRatios])

  // Apify per-kind reaction breakdown (like/love/celebrate/…) — was unused
  const mix = useMemo(() => reactionMix(posts), [posts])
  // caption features vs performance (CTA, hashtags, question, emoji)
  const feats = useMemo(() => featureCompare(posts), [posts])
  // per-author performance — only meaningful for multi-author sets (saved feed)
  const byAuthor = useMemo(() => {
    if (new Set(posts.map((p) => p.profile_username)).size < 2) return []
    return groupAvg(posts, (p) => `@${p.profile_username}`).slice(0, 12)
  }, [posts])
  const pinnedCount = useMemo(() => posts.filter((p) => p.is_pinned).length, [posts])

  // Correlations
  const textVsReacts = posts.filter((p) => p.caption)
    .map((p) => ({ len: p.caption!.length, reacciones: p.likes_count ?? 0 }))
  const durVsReacts = posts.filter((p) => p.type === 'video' && p.video_duration)
    .map((p) => ({ len: Math.round(p.video_duration!), reacciones: p.likes_count ?? 0 }))
  const tagsVsReacts = posts.filter((p) => p.caption)
    .map((p) => ({ n: (p.hashtags ?? []).length, reacciones: p.likes_count ?? 0 }))
  const rLen = pearson(textVsReacts.map((d) => d.len), textVsReacts.map((d) => d.reacciones))
  const rDur = pearson(durVsReacts.map((d) => d.len), durVsReacts.map((d) => d.reacciones))
  const rTags = pearson(tagsVsReacts.map((d) => d.n), tagsVsReacts.map((d) => d.reacciones))

  const tagFreq = topTerms(posts, 'hashtags', 24)
  const topWords = topTerms(posts, 'caption', 15)

  // Caption pattern stats
  const captionStats = useMemo(() => {
    const texts = posts.filter((p) => p.caption)
    if (!texts.length) return null
    const pct = (fn: (t: string) => boolean) =>
      Math.round((texts.filter((p) => fn(p.caption!)).length / texts.length) * 100)
    const avg = (fn: (t: string) => number) =>
      Math.round(texts.reduce((s, p) => s + fn(p.caption!), 0) / texts.length)
    return [
      { label: 'Longitud media (caracteres)', value: avg((t) => t.length) },
      { label: 'Emojis medios por post', value: avg(emojiCount) },
      { label: 'Preguntas medias por post', value: avg(questionCount) },
      { label: '% con CTA detectable', value: `${pct(hasCta)}%` },
      { label: '% con hashtags', value: `${pct((t) => t.includes('#'))}%` },
      { label: '% con menciones @', value: `${pct((t) => t.includes('@'))}%` },
    ]
  }, [posts])

  const corrLabel = (r: number) =>
    Math.abs(r) < 0.1 ? 'sin relación'
      : Math.abs(r) < 0.3 ? 'relación débil'
        : Math.abs(r) < 0.6 ? 'correlación moderada' : 'correlación fuerte'

  const bestWindow = useMemo(() => {
    if (!dayHour.length) return null
    const best = [...dayHour].sort((a, b) => b.eng - a.eng)[0]
    return { hour: best.hour, day: DOW[best.dow], eng: best.eng }
  }, [dayHour])

  const meanComments = posts.length
    ? posts.reduce((s, p) => s + (p.comments_count ?? 0), 0) / posts.length : 0
  const meanReposts = posts.length
    ? posts.reduce((s, p) => s + (p.reposts_count ?? 0), 0) / posts.length : 0

  const downloadJson = (name: string, data: unknown) => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = name
    a.click()
    URL.revokeObjectURL(a.href)
  }
  // full-metadata CSV (escaping + reaction breakdown + categories) — same file
  // the saved feed's Exportar menu produces
  const exportCsv = () =>
    downloadFile('reporte-posts.csv', '\uFEFF' + postsToCsv(posts), 'text/csv;charset=utf-8')

  const tt = {
    contentStyle: { background: '#1c202b', border: '1px solid #272c39', borderRadius: 10, fontSize: 12 },
    labelStyle: { color: '#e5e7eb', fontWeight: 600, marginBottom: 4 },
    itemStyle: { color: '#9ca3af' },
    cursor: { fill: 'rgba(10,102,194,0.10)' },
  }
  const axis = { fontSize: 10, fill: '#6e768a' }
  const chartBox = 'rounded-lg border border-border bg-surface p-3'

  return (
    <div className="rounded-xl border border-border bg-panel p-5 space-y-6">
      <div className="flex items-center gap-3">
        <h3 className="text-lg font-bold text-white">Reporte — {title}</h3>
        <div className="ml-auto flex items-center gap-2">
          <button onClick={exportCsv}
            className="flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1 text-[11px] text-gray-300 hover:border-accent">
            <FileDown size={12} aria-hidden /> CSV
          </button>
          <button onClick={() => downloadJson('reporte.json', { title, stats, cat })}
            className="flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1 text-[11px] text-gray-300 hover:border-accent">
            <Download size={12} aria-hidden /> JSON
          </button>
          <button onClick={onClose} aria-label="Cerrar reporte"
            className="grid h-7 w-7 place-items-center rounded-md border border-border text-gray-400 hover:text-white">
            <X size={14} aria-hidden />
          </button>
        </div>
      </div>

      {/* KPIs — every card carries a plain-language explainer */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        {[
          ['Posts', stats.n, '', 'Número de posts incluidos en este análisis — los mismos que ves en la lista con los filtros actuales.'],
          ['Reacciones media', fmtShort(stats.meanLikes), `mediana ${fmtShort(stats.medLikes)}`, 'Promedio de reacciones por post. La mediana es el valor del post del medio: si difiere mucho de la media, unos pocos posts extremos están inflando el promedio.'],
          ['Comentarios media', fmtShort(meanComments), '', 'Promedio de comentarios por post. Comentarios altos suelen indicar conversación real, no solo lectura.'],
          ['Reposts media', fmtShort(meanReposts), '', 'Promedio de veces que cada post fue compartido — la métrica que más alcance nuevo genera.'],
          ['Hits (>1σ)', stats.hits.length, 'sobre la media', 'Posts que superan a la media en más de una desviación estándar: destacan estadísticamente, no por intuición.'],
          ['Virales (>2σ)', stats.viral.length, '', 'Posts que superan la media en más de dos desviaciones — outliers claros, tus casos excepcionales.'],
          pinnedCount > 0 ? ['Fijados', pinnedCount, '', 'Posts fijados por el autor en su perfil — el autor los eligió a mano, su rendimiento no es comparable directamente.'] : null,
          followers != null ? ['Seguidores', fmtShort(followers), '', 'Seguidores de la cuenta analizada, si el actor los devolvió.'] : null,
        ].filter(Boolean).map((k) => {
          const [label, value, sub, tip] = k as [string, string | number, string, string]
          return (
            <div key={label} className="rounded-lg border border-border bg-surface px-3 py-2.5">
              <p className="flex items-center gap-1 text-[10px] text-gray-500">
                {label} <InfoTip text={tip} pos="bottom" />
              </p>
              <p className="font-display text-lg font-bold tabular-nums text-white">{value}</p>
              {sub && <p className="text-[10px] text-gray-600">{sub}</p>}
            </div>
          )
        })}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className={chartBox}>
          <h4 className="mb-2 flex items-center gap-1 text-xs font-semibold text-gray-300">
            Reacciones medias por mes
            <InfoTip text="Cómo leerla — eje horizontal (X): los meses en formato año-mes; eje vertical (Y): la cantidad. La línea azul continua es la media de reacciones por post de ese mes y la línea celeste discontinua es cuántos posts publicaste. Sirve para ver tendencias: si la línea azul sube mejoras, si baja empeoras, y la discontinua te dice si publicas más o menos." />
          </h4>
          {byMonth.length === 0 ? <p className="py-8 text-center text-xs text-gray-600">sin datos</p> : (
            <ResponsiveContainer width="100%" height={170}>
              <LineChart data={byMonth} margin={{ top: 4, right: 8, bottom: 0, left: -14 }}>
                <CartesianGrid stroke="#272c39" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="month" tick={axis} axisLine={false} tickLine={false} />
                <YAxis tick={axis} axisLine={false} tickLine={false} />
                <Tooltip {...tt} />
                <Line type="monotone" dataKey="media" stroke={ACCENT} strokeWidth={2} dot={false} name="reacciones" />
                <Line type="monotone" dataKey="posts" stroke={SKY} strokeWidth={1} dot={false} strokeDasharray="4 3" name="posts" />
              </LineChart>
            </ResponsiveContainer>
          )}
        </section>

        <section className={chartBox}>
          <h4 className="mb-2 flex items-center gap-1 text-xs font-semibold text-gray-300">
            Distribución de reacciones
            <InfoTip text="Cómo leerla — eje horizontal (X): rangos de reacciones (p. ej. posts con entre 175 y 372 reacciones); eje vertical (Y): cuántos posts caen en cada rango. Cada barra agrupa posts con reacciones parecidas y la curva celeste es la forma de campana 'normal' ideal: si tus barras se amontonan a la izquierda con una cola larga hacia la derecha, unos pocos posts concentran casi todo el rendimiento." />
          </h4>
          {likesHist.length === 0 ? <p className="py-8 text-center text-xs text-gray-600">sin datos</p> : (
            <ResponsiveContainer width="100%" height={170}>
              <BarChart data={likesHist} margin={{ top: 4, right: 8, bottom: 0, left: -18 }}>
                <CartesianGrid stroke="#272c39" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" tick={axis} axisLine={false} tickLine={false} />
                <YAxis tick={axis} axisLine={false} tickLine={false} />
                <Tooltip {...tt} />
                <Bar dataKey="count" fill={ACCENT} radius={[3, 3, 0, 0]} maxBarSize={36} name="posts" />
                <Line type="monotone" dataKey="bell" stroke={SKY} dot={false} strokeWidth={1.5} name="campana" />
              </BarChart>
            </ResponsiveContainer>
          )}
        </section>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <section className={chartBox}>
          <h4 className="mb-2 flex items-center gap-1 text-xs font-semibold text-gray-300">
            Reacciones medias por formato
            <InfoTip text="Cómo leerla — eje horizontal (X): el formato del post (imagen, texto, video…); eje vertical (Y): la media de reacciones de los posts de ese formato. La barra más alta es el formato que mejor rinde. Ojo: no demuestra que el formato cause el resultado — quizá tus mejores temas salen en video." />
          </h4>
          <ResponsiveContainer width="100%" height={160}>
            <BarChart data={byType} margin={{ top: 4, right: 8, bottom: 0, left: -18 }}>
              <CartesianGrid stroke="#272c39" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="name" tick={axis} axisLine={false} tickLine={false} />
              <YAxis tick={axis} axisLine={false} tickLine={false} />
              <Tooltip {...tt} />
              <Bar dataKey="avgLikes" fill={ACCENT} radius={[3, 3, 0, 0]} maxBarSize={36} name="reacciones" />
            </BarChart>
          </ResponsiveContainer>
        </section>

        <section className={chartBox}>
          <h4 className="mb-2 flex items-center gap-1 text-xs font-semibold text-gray-300">
            Videos — reacciones por duración
            <InfoTip text="Cómo leerla — eje horizontal (X): tramos de duración del video (menos de 30s, 30–60s, más de 60s…); eje vertical (Y): la media de reacciones de los videos de ese tramo. La barra más alta indica la longitud que mejor funciona en tu cuenta." />
          </h4>
          {byDur.length === 0 ? <p className="py-10 text-center text-xs text-gray-600">sin videos</p> : (
            <ResponsiveContainer width="100%" height={160}>
              <BarChart data={byDur} margin={{ top: 4, right: 8, bottom: 0, left: -18 }}>
                <CartesianGrid stroke="#272c39" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" tick={axis} axisLine={false} tickLine={false} />
                <YAxis tick={axis} axisLine={false} tickLine={false} />
                <Tooltip {...tt} />
                <Bar dataKey="avgLikes" fill={VIOLET} radius={[3, 3, 0, 0]} maxBarSize={36} name="reacciones" />
              </BarChart>
            </ResponsiveContainer>
          )}
        </section>

        <section className={chartBox}>
          <h4 className="mb-2 flex items-center gap-1 text-xs font-semibold text-gray-300">
            Docs/carruseles — por nº de páginas
            <InfoTip text="Cómo leerla — eje horizontal (X): tramos según el número de páginas del documento o carrusel; eje vertical (Y): la media de reacciones de los posts de ese tramo. Compara si tus documentos con más o menos páginas rinden mejor." />
          </h4>
          {byPages.length === 0 ? <p className="py-10 text-center text-xs text-gray-600">sin documentos</p> : (
            <ResponsiveContainer width="100%" height={160}>
              <BarChart data={byPages} margin={{ top: 4, right: 8, bottom: 0, left: -18 }}>
                <CartesianGrid stroke="#272c39" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" tick={axis} axisLine={false} tickLine={false} />
                <YAxis tick={axis} axisLine={false} tickLine={false} />
                <Tooltip {...tt} />
                <Bar dataKey="avgLikes" fill={EMERALD} radius={[3, 3, 0, 0]} maxBarSize={36} name="reacciones" />
              </BarChart>
            </ResponsiveContainer>
          )}
        </section>
      </div>

      {byAuthor.length > 0 && (
        <section className={chartBox}>
          <h4 className="mb-1 flex items-center gap-1 text-xs font-semibold text-gray-300">
            Reacciones medias por autor
            <InfoTip text="Cómo leerla — es horizontal: el eje vertical (izquierda) lista los autores y el eje horizontal (abajo) muestra la media de reacciones de sus posts. Barras más largas = autores cuyo contenido rinde más. Útil para detectar qué referentes de verdad funcionan y merece la pena seguir de cerca." />
          </h4>
          <p className="mb-2 text-[10px] text-gray-600">posts de varias cuentas — la cifra en el tooltip es el nº de posts de cada autor</p>
          <ResponsiveContainer width="100%" height={Math.max(120, byAuthor.length * 30)}>
            <BarChart data={byAuthor} layout="vertical" margin={{ top: 4, right: 24, bottom: 0, left: 4 }}>
              <CartesianGrid stroke="#272c39" strokeDasharray="3 3" horizontal={false} />
              <XAxis type="number" tick={axis} axisLine={false} tickLine={false} />
              <YAxis type="category" dataKey="name" tick={{ fontSize: 11, fill: '#9ca3af' }} axisLine={false} tickLine={false} width={110} />
              <Tooltip {...tt} formatter={(v, _n, item) => [`${v} reacc. media · ${(item as { payload?: { posts?: number } }).payload?.posts ?? 0} posts`, '']} />
              <Bar dataKey="avgLikes" radius={[0, 3, 3, 0]} maxBarSize={16} fill={SKY} name="reacciones media" />
            </BarChart>
          </ResponsiveContainer>
        </section>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <section className={chartBox}>
          <h4 className="mb-1 flex items-center gap-1 text-xs font-semibold text-gray-300">
            Mejor franja de publicación
            <InfoTip text="Cómo leerla — eje horizontal (X): la hora del día en que publicaste; eje vertical (Y): el engagement medio (reacciones + comentarios por post) de lo publicado a esa hora. La barra más alta es tu mejor franja. Ten en cuenta que refleja cuándo publicas normalmente — prueba la franja sugerida antes de sacar conclusiones." />
          </h4>
          <p className="mb-2 text-[10px] text-gray-500">
            {bestWindow
              ? <>Mejor hora <b className="text-emerald-300">{bestWindow.hour}:00</b> · mejor día{' '}
                <b className="text-emerald-300">{bestWindow.day}</b> (engagement medio {fmtShort(bestWindow.eng)})</>
              : 'Sin datos suficientes'}
          </p>
          {hourly.length === 0 ? <p className="py-8 text-center text-xs text-gray-600">sin datos</p> : (
            <ResponsiveContainer width="100%" height={150}>
              <BarChart data={hourly} margin={{ top: 4, right: 8, bottom: 0, left: -18 }}>
                <CartesianGrid stroke="#272c39" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="hora" tick={axis} axisLine={false} tickLine={false} />
                <YAxis tick={axis} axisLine={false} tickLine={false} />
                <Tooltip {...tt} />
                <Bar dataKey="reacciones" fill={AMBER} radius={[3, 3, 0, 0]} maxBarSize={24} name="reacciones" />
              </BarChart>
            </ResponsiveContainer>
          )}
        </section>

        <section className={chartBox}>
          <h4 className="mb-1 flex items-center gap-1 text-xs font-semibold text-gray-300">
            Engagement (comentarios/reacciones)
            <InfoTip text="Cómo leerla — eje horizontal (X): rangos del porcentaje de comentarios sobre reacciones; eje vertical (Y): cuántos posts caen en cada rango. Alto = contenido que genera conversación; bajo = la gente reacciona pero no opina. Si la mayoría de barras están a la izquierda tus posts provocan pocos comentarios en proporción." />
          </h4>
          <p className="mb-2 text-[10px] text-gray-500">
            media {meanEng.toFixed(2)}% · distribución del % de engagement por post
          </p>
          {engHist.length === 0 ? (
            <p className="py-8 text-center text-xs text-gray-600">sin comentarios</p>
          ) : (
            <ResponsiveContainer width="100%" height={150}>
              <BarChart data={engHist} margin={{ top: 4, right: 8, bottom: 0, left: -18 }}>
                <CartesianGrid stroke="#272c39" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" tick={axis} axisLine={false} tickLine={false} />
                <YAxis tick={axis} axisLine={false} tickLine={false} />
                <Tooltip {...tt} />
                <Bar dataKey="count" fill={SKY} radius={[3, 3, 0, 0]} maxBarSize={24} name="posts" />
              </BarChart>
            </ResponsiveContainer>
          )}
        </section>
      </div>

      {mix.length > 0 && (
        <section className={chartBox}>
          <h4 className="mb-1 flex items-center gap-1 text-xs font-semibold text-gray-300">
            Reacciones por tipo
            <InfoTip text="Cómo leerla — es horizontal: el eje vertical (izquierda) lista cada tipo de reacción de LinkedIn ('Me gusta', 'Me encanta', 'Apoyo'…) y el eje horizontal (abajo) muestra el total acumulado de ese tipo en todos tus posts. Te dice si tu contenido provoca reacciones intensas o solo 'Me gusta' genéricos." />
          </h4>
          <p className="mb-2 text-[10px] text-gray-600">total acumulado de cada tipo de reacción</p>
          <ResponsiveContainer width="100%" height={Math.max(110, mix.length * 30)}>
            <BarChart data={mix} layout="vertical" margin={{ top: 4, right: 40, bottom: 0, left: 4 }}>
              <CartesianGrid stroke="#272c39" strokeDasharray="3 3" horizontal={false} />
              <XAxis type="number" tick={axis} axisLine={false} tickLine={false} />
              <YAxis type="category" dataKey="label" tick={{ fontSize: 11, fill: '#9ca3af' }} axisLine={false} tickLine={false} width={86} />
              <Tooltip {...tt} formatter={(v, _n, item) => [`${fmtShort(Number(v))} (${((item as { payload?: { pct?: number } }).payload?.pct ?? 0).toFixed(1)}%)`, 'reacciones']} />
              <Bar dataKey="total" radius={[0, 3, 3, 0]} maxBarSize={16} fill={VIOLET} name="total" />
            </BarChart>
          </ResponsiveContainer>
        </section>
      )}

      {cat.rows.length > 0 && (
        <section className={chartBox}>
          <h4 className="mb-1 flex items-center gap-1 text-xs font-semibold text-gray-300">
            Categorías (lift vs media global {fmtShort(cat.globalAvgLikes)})
            <InfoTip text="Cómo leerla — es horizontal: el eje vertical (izquierda) lista tus categorías y el eje horizontal (abajo) muestra el lift en porcentaje. Lift = cuánto rinde una categoría por encima o debajo de tu media global: +30% significa que los posts de esa categoría reciben un 30% más de reacciones que tu promedio; valores negativos rinden peor." />
          </h4>
          <p className="mb-2 text-[10px] text-gray-600">{cat.uncategorized} posts sin categoría</p>
          <ResponsiveContainer width="100%" height={Math.max(120, cat.rows.length * 34)}>
            <BarChart data={cat.rows} layout="vertical" margin={{ top: 4, right: 24, bottom: 0, left: 4 }}>
              <CartesianGrid stroke="#272c39" strokeDasharray="3 3" horizontal={false} />
              <XAxis type="number" tick={axis} axisLine={false} tickLine={false} tickFormatter={(v) => `${v}%`} />
              <YAxis type="category" dataKey="name" tick={{ fontSize: 11, fill: '#9ca3af' }} axisLine={false} tickLine={false} width={90} />
              <Tooltip {...tt} formatter={(v) => [`${Number(v).toFixed(0)}%`, 'lift']} />
              <Bar dataKey="lift" radius={[0, 3, 3, 0]} maxBarSize={18} fill={ACCENT} />
            </BarChart>
          </ResponsiveContainer>
        </section>
      )}

      <section className="grid gap-4 lg:grid-cols-3">
        {[
          { title: 'Longitud de texto vs reacciones', data: textVsReacts, r: rLen, xKey: 'len', xName: 'caracteres', fill: ACCENT,
            tip: 'Cómo leerla — cada punto es un post: el eje horizontal (X) es la longitud de su texto en caracteres y el eje vertical (Y) las reacciones que recibió.' },
          { title: 'Duración de video vs reacciones', data: durVsReacts, r: rDur, xKey: 'len', xName: 'segundos', fill: VIOLET,
            tip: 'Cómo leerla — cada punto es un video: el eje horizontal (X) es su duración en segundos y el eje vertical (Y) las reacciones que recibió.' },
          { title: 'Nº de hashtags vs reacciones', data: tagsVsReacts, r: rTags, xKey: 'n', xName: 'hashtags', fill: ROSE,
            tip: 'Cómo leerla — cada punto es un post: el eje horizontal (X) es cuántos hashtags usa y el eje vertical (Y) las reacciones que recibió.' },
        ].map((c) => (
          <div key={c.title} className={chartBox}>
            <h4 className="mb-1 flex items-center gap-1 text-xs font-semibold text-gray-300">
              {c.title}
              <InfoTip text={`${c.tip} Si los puntos suben hacia la derecha, más X implica más reacciones; si bajan, lo contrario; si están dispersos sin forma, no hay relación. La r lo mide: cerca de +1 o −1 hay patrón claro; cerca de 0 no hay relación — en ese caso esa variable no explica el rendimiento.`} />
            </h4>
            <p className="mb-2 text-[10px] text-gray-500">r = {c.r.toFixed(2)} · {corrLabel(c.r)}</p>
            <ResponsiveContainer width="100%" height={140}>
              <ScatterChart margin={{ top: 4, right: 8, bottom: 0, left: -18 }}>
                <CartesianGrid stroke="#272c39" strokeDasharray="3 3" />
                <XAxis dataKey={c.xKey} name={c.xName} tick={axis} axisLine={false} tickLine={false} />
                <YAxis dataKey="reacciones" name="reacciones" tick={axis} axisLine={false} tickLine={false} />
                <Tooltip {...tt} cursor={{ strokeDasharray: '3 3' }} />
                <Scatter data={c.data} fill={c.fill} />
              </ScatterChart>
            </ResponsiveContainer>
          </div>
        ))}
      </section>

      {(tagFreq.length > 0 || topWords.length > 0 || captionStats || feats.length > 0) && (
        <section className="grid gap-4 lg:grid-cols-3">
          <div className={chartBox}>
            <h4 className="mb-2 flex items-center gap-1 text-xs font-semibold text-gray-300">
              Hashtags con mejor rendimiento
              <InfoTip text="Hashtags usados en al menos 2 posts, ordenados por las reacciones medias de los posts donde aparecen. Te dice qué etiquetas acompañan a tu mejor contenido." />
            </h4>
            {tagFreq.length === 0 ? <p className="py-6 text-center text-xs text-gray-600">sin hashtags</p> : (
              <div className="flex flex-wrap gap-1.5">
                {tagFreq.map((t) => (
                  <span key={t.term} title={`${fmtShort(t.avgLikes)} reacciones media`}
                    className="rounded-full border border-sky-500/40 px-2 py-0.5 text-[11px] text-sky-300">
                    #{t.term} <span className="text-gray-500">×{t.posts}</span>
                  </span>
                ))}
              </div>
            )}
            {topWords.length > 0 && (
              <>
                <h4 className="mb-2 mt-4 flex items-center gap-1 text-xs font-semibold text-gray-300">
                  Términos del texto
                  <InfoTip text="Palabras frecuentes en tus textos (mínimo 2 posts) ordenadas por las reacciones medias de los posts que las usan — tus temas con mejor rendimiento." />
                </h4>
                <div className="flex flex-wrap gap-1.5">
                  {topWords.map((t) => (
                    <span key={t.term} title={`${fmtShort(t.avgLikes)} reacciones media`}
                      className="rounded-full border border-border px-2 py-0.5 text-[11px] text-gray-300">
                      {t.term} <span className="text-gray-500">×{t.posts}</span>
                    </span>
                  ))}
                </div>
              </>
            )}
          </div>
          <div className={chartBox}>
            <h4 className="mb-2 flex items-center gap-1 text-xs font-semibold text-gray-300">
              Patrones del texto
              <InfoTip text="Rasgos medios de tus textos: longitud en caracteres, emojis, preguntas, si pides alguna acción (CTA) y uso de hashtags/menciones." />
            </h4>
            <ul className="space-y-1.5 text-xs text-gray-400">
              {captionStats?.map((s) => (
                <li key={s.label} className="flex items-center justify-between">
                  <span>{s.label}</span>
                  <span className="font-mono text-gray-300">{s.value}</span>
                </li>
              ))}
            </ul>
          </div>
          {feats.length > 0 && (
            <div className={chartBox}>
              <h4 className="mb-1 flex items-center gap-1 text-xs font-semibold text-gray-300">
                Patrones que rinden más
                <InfoTip text="Cómo leerla — para cada recurso (preguntas, emojis, hashtags…) hay dos barras horizontales: la azul es la media de reacciones de los posts que sí lo usan y la gris la de los que no; el número a la derecha de cada barra es esa media. Si la azul es claramente más larga, ese recurso se asocia a mejor rendimiento en tu cuenta — más fiable que las reglas genéricas de 'gurús'." />
              </h4>
              <p className="mb-2 text-[9px] text-gray-600">
                <span className="text-accent2">■</span> con el recurso · <span className="text-gray-600">■</span> sin él
              </p>
              <ul className="space-y-3">
                {feats.map((f) => {
                  const max = Math.max(f.withAvg, f.withoutAvg, 1)
                  return (
                    <li key={f.label}>
                      <p className="text-[11px] text-gray-400">{f.label}</p>
                      <div className="mt-1 flex items-center gap-1.5">
                        <div className="h-1.5 rounded-full bg-accent" style={{ width: `${(f.withAvg / max) * 100}%` }} />
                        <span className="font-mono text-[10px] tabular-nums text-gray-300">{fmtShort(f.withAvg)}</span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5">
                        <div className="h-1.5 rounded-full bg-gray-600" style={{ width: `${(f.withoutAvg / max) * 100}%` }} />
                        <span className="font-mono text-[10px] tabular-nums text-gray-500">{fmtShort(f.withoutAvg)}</span>
                      </div>
                      <p className="text-[9px] text-gray-600">{f.withN} posts con · {f.withoutN} sin</p>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
        </section>
      )}

      {(stats.viral.length > 0 || stats.hits.length > 0) && (
        <section className={chartBox}>
          <h4 className="mb-2 flex items-center gap-1 text-xs font-semibold text-gray-300">
            Posts destacados (z-score sobre la media)
            <InfoTip text="Los posts que más se separan de tu media de reacciones: tus aciertos estadísticos. Clic en cualquiera para abrirlo y analizar qué lo hizo funcionar." />
          </h4>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {[...stats.viral, ...stats.hits.filter((p) => !stats.viral.includes(p))].slice(0, 8).map((p) => {
              const card = (
                <>
                  <p className="truncate font-medium text-gray-200">{TYPE_LABEL[p.type] ?? p.type}</p>
                  <p className="font-mono text-[10px] tabular-nums text-gray-400">
                    {fmtShort(p.likes_count ?? 0)} reacc. · {fmtShort(p.comments_count ?? 0)} coment. · {fmtShort(p.reposts_count ?? 0)} reposts
                  </p>
                  <p className="mt-0.5 line-clamp-2 text-[10px] text-gray-500">{p.caption}</p>
                </>
              )
              const cls = 'block w-full rounded-md border border-border bg-panel p-2 text-left text-xs hover:border-accent'
              return onOpenPost ? (
                <button key={p.id} onClick={() => onOpenPost(p.id)} className={cls}>
                  {card}
                </button>
              ) : (
                <a key={p.id} href={p.url ?? '#'} target="_blank" rel="noreferrer" className={cls}>
                  {card}
                </a>
              )
            })}
          </div>
        </section>
      )}

      {cat.rows.length > 0 && (
        <section className={chartBox}>
          <h4 className="mb-2 flex items-center gap-1 text-xs font-semibold text-gray-300">
            Mejor formato por categoría
            <InfoTip text="Qué formato (video, carrusel…) obtiene más reacciones medias dentro de cada categoría que tú mismo asignaste a los posts." />
          </h4>
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border text-[10px] text-gray-500">
                <th scope="col" className="pb-1.5 font-medium">Categoría</th>
                <th scope="col" className="pb-1.5 font-medium">Posts</th>
                <th scope="col" className="pb-1.5 font-medium">Reacciones media</th>
                <th scope="col" className="pb-1.5 font-medium">Lift</th>
                <th scope="col" className="pb-1.5 font-medium">Formato ganador</th>
              </tr>
            </thead>
            <tbody>
              {cat.rows.map((r) => (
                <tr key={r.name} className="border-b border-border/40 text-gray-300">
                  <td className="py-1.5" style={{ color: r.color ?? undefined }}>{r.name}</td>
                  <td className="py-1.5">{r.posts}</td>
                  <td className="py-1.5">{fmtShort(r.avgLikes)}</td>
                  <td className="py-1.5">{r.lift >= 0 ? '+' : ''}{r.lift.toFixed(0)}%</td>
                  <td className="py-1.5 text-gray-400">{r.bestFormat ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  )
}
