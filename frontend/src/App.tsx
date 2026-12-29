import { useCallback, useEffect, useMemo, useState } from 'react'
import { BarChart3, ExternalLink, StickyNote, User } from 'lucide-react'
import { api } from './api'
import type { Post, Profile } from './types'
import ExportMenu from './components/ExportMenu'
import FilterBar, { applyFilters, countActive, EMPTY_FILTERS, sortPosts, type FeedFilters } from './components/FilterBar'
import LogPanel from './components/LogPanel'
import LogsView from './components/LogsView'
import NotesModal from './components/NotesModal'
import PostCard from './components/PostCard'
import PostModal from './components/PostModal'
import ProfileSidebar from './components/ProfileSidebar'
import RefreshMenu from './components/RefreshMenu'
import ReportView from './components/ReportView'
import SavedView from './components/SavedView'
import ScrapeForm from './components/ScrapeForm'

export default function App() {
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [posts, setPosts] = useState<Post[]>([])
  const [filters, setFilters] = useState<FeedFilters>(EMPTY_FILTERS)
  const [compare, setCompare] = useState(false)
  const [openPost, setOpenPost] = useState<string | null>(null)
  const [showReport, setShowReport] = useState(false)
  const [showNotes, setShowNotes] = useState(false)
  const [showLogs, setShowLogs] = useState(false)
  const [showSaved, setShowSaved] = useState(false)
  const [savedTick, setSavedTick] = useState(0) // bump to reload SavedView
  const [scrapeKey, setScrapeKey] = useState(0) // remount ScrapeForm per account

  const loadProfiles = useCallback(async () => {
    try {
      setProfiles(await api.profiles())
    } catch { /* backend unreachable */ }
  }, [])

  const loadPosts = useCallback(async (username: string) => {
    try {
      setPosts(await api.profilePosts(username))
    } catch {
      setPosts([])
    }
  }, [])

  useEffect(() => { loadProfiles() }, [loadProfiles])

  const select = useCallback((username: string) => {
    setSelected(username)
    setShowReport(false)
    setShowNotes(false)
    setShowLogs(false)
    setShowSaved(false)
    setFilters(EMPTY_FILTERS)
    setCompare(false)
    setScrapeKey((k) => k + 1)
    loadPosts(username)
  }, [loadPosts])

  // 'Añadir nueva cuenta' — deselect everything so the main panel is just
  // the ScrapeForm, and remount it clean
  const selectNew = useCallback(() => {
    setSelected(null)
    setPosts([])
    setShowReport(false)
    setShowNotes(false)
    setShowLogs(false)
    setShowSaved(false)
    setFilters(EMPTY_FILTERS)
    setCompare(false)
    setScrapeKey((k) => k + 1)
  }, [])

  const profile = profiles.find((p) => p.username === selected) ?? null

  const onScrapeDone = useCallback(async (username: string) => {
    await loadProfiles()
    select(username)
  }, [loadProfiles, select])

  const filtered = useMemo(() => sortPosts(applyFilters(posts, filters), filters.sort), [posts, filters])

  // aggregate stats for the profile header strip
  const agg = useMemo(() => {
    const n = posts.length
    const t = posts.reduce((a, p) => ({
      likes: a.likes + (p.likes_count ?? 0),
      comments: a.comments + (p.comments_count ?? 0),
      reposts: a.reposts + (p.reposts_count ?? 0),
    }), { likes: 0, comments: 0, reposts: 0 })
    return n ? {
      avgLikes: Math.round(t.likes / n),
      avgComments: Math.round(t.comments / n),
      avgReposts: Math.round(t.reposts / n),
    } : null
  }, [posts])

  const fmtK = (n: number | null | undefined) =>
    n == null ? '—' : n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M`
      : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : `${n}`

  // company pages often report followers inside biography text
  const followersLabel = useMemo(() => {
    if (profile?.followers_count != null) return fmtK(profile.followers_count)
    const m = profile?.biography?.match(/([\d.,]+\s*[KMB]?)\s*followers?/i)
    return m ? m[1].trim() : null
  }, [profile])
  const showBio = profile?.biography && !/followers?/i.test(profile.biography)

  // compare mode: color posts above/below the filtered mean reactions
  const avgLikes = filtered.length
    ? filtered.reduce((s, p) => s + (p.likes_count ?? 0), 0) / filtered.length
    : 0
  const delta = (p: Post) =>
    avgLikes > 0 ? Math.round((((p.likes_count ?? 0) - avgLikes) / avgLikes) * 100) : null

  return (
    <div className="flex h-full">
      <ProfileSidebar
        profiles={profiles}
        active={selected}
        onSelect={select}
        onDeleteProfile={async (u) => {
          if (!window.confirm(`¿Eliminar @${u} y todos sus posts guardados?`)) return
          await api.deleteProfile(u)
          if (selected === u) { setSelected(null); setPosts([]) }
          loadProfiles()
        }}
        logsActive={showLogs}
        onSelectLogs={() => { setShowLogs(true); setShowSaved(false); setShowReport(false) }}
        savedActive={showSaved}
        onSelectSaved={() => { setShowSaved(true); setShowLogs(false); setShowReport(false) }}
        newActive={!selected && !showLogs && !showSaved}
        onSelectNew={selectNew}
      />

      <main className="flex-1 min-w-0 overflow-y-auto">
        {showLogs ? (
          <LogsView onOpenPost={setOpenPost} onClose={() => setShowLogs(false)} />
        ) : showSaved ? (
          <SavedView onOpenPost={setOpenPost} refreshKey={savedTick} />
        ) : (
          <div className="max-w-5xl mx-auto px-6 py-5 space-y-5">
            <ScrapeForm key={scrapeKey} onDone={onScrapeDone} />

            {profile && (
              <section className="overflow-hidden rounded-2xl border border-border bg-panel">
                <div className="flex items-start gap-4 p-5">
                  <span className="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-xl bg-raised ring-1 ring-accent/30">
                    {profile.profile_pic_url
                      ? <img src={profile.profile_pic_url} alt="" className="h-full w-full object-cover" />
                      : <User size={22} className="text-gray-500" aria-hidden />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2 className="font-display truncate text-lg font-semibold text-white">
                      {profile.full_name ?? `@${profile.username}`}
                    </h2>
                    <a
                      href={profile.url ?? `https://www.linkedin.com/in/${profile.username}/`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-sky-400 hover:underline"
                    >
                      @{profile.username} <ExternalLink size={10} aria-hidden />
                    </a>
                    {showBio && (
                      <p className="mt-1 line-clamp-2 text-xs text-gray-400">{profile.biography}</p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      onClick={() => setShowNotes(true)}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs border border-border text-gray-300 hover:border-accent"
                    >
                      <StickyNote size={13} aria-hidden /> Notas
                    </button>
                    <RefreshMenu profile={profile} onDone={() => { loadProfiles(); loadPosts(profile.username) }} />
                    <ExportMenu posts={posts} filtered={filtered} filters={filters} subject={profile.username} />
                    <button
                      onClick={() => setShowReport((v) => !v)}
                      className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs border transition ${
                        showReport ? 'border-accent text-white bg-accent/20' : 'border-border text-gray-300 hover:border-accent'
                      }`}
                    >
                      <BarChart3 size={13} aria-hidden /> Reporte
                    </button>
                  </div>
                </div>

                {/* stat strip — the numbers are the product */}
                <div className="grid grid-cols-3 divide-x divide-border border-t border-border sm:grid-cols-5">
                  {([
                    ['Posts', `${profile.stored_posts ?? posts.length}`],
                    ['Reacc./post', agg ? fmtK(agg.avgLikes) : '—'],
                    ['Coment./post', agg ? fmtK(agg.avgComments) : '—'],
                    ['Reposts/post', agg ? fmtK(agg.avgReposts) : '—'],
                    [followersLabel ? 'Seguidores' : 'Último post',
                     followersLabel
                       ?? (profile.newest_post_ts
                         ? new Date(profile.newest_post_ts).toLocaleDateString()
                         : '—')],
                  ] as [string, string][]).map(([label, value]) => (
                    <div key={label} className="px-4 py-2.5 text-center">
                      <p className="font-display text-sm font-semibold text-white">{value}</p>
                      <p className="text-[10px] text-gray-500">{label}</p>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {selected && !showReport && (
              <FilterBar
                filters={filters}
                onChange={setFilters}
                matchCount={filtered.length}
                posts={posts}
                compare={compare}
                onCompare={setCompare}
              />
            )}

            {selected && showReport && (
              <ReportView
                posts={filtered}
                title={`@${selected}`}
                followers={profile?.followers_count ?? null}
                onClose={() => setShowReport(false)}
                onOpenPost={setOpenPost}
              />
            )}

            {selected && !showReport && (
              <div className="flex flex-col gap-2 pb-8">
                {filtered.map((p) => (
                  <PostCard
                    key={p.id}
                    post={p}
                    onOpen={() => setOpenPost(p.id)}
                    delta={compare && countActive(filters) === 0 ? delta(p) : null}
                  />
                ))}
                {filtered.length === 0 && (
                  <p className="py-10 text-center text-sm text-gray-500">
                    {posts.length === 0
                      ? 'Sin posts guardados — lanza un scrape arriba.'
                      : 'Ningún post coincide con los filtros.'}
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </main>

      {showNotes && selected && (
        <NotesModal
          username={selected}
          onOpenPost={(pid) => { setShowNotes(false); setOpenPost(pid) }}
          onClose={() => setShowNotes(false)}
        />
      )}
      {openPost && (
        <PostModal
          postId={openPost}
          onClose={() => {
            setOpenPost(null)
            if (selected) loadPosts(selected)
            if (showSaved) setSavedTick((t) => t + 1)
          }}
        />
      )}
      <LogPanel />
    </div>
  )
}
