import type {
  Category, CostsResponse, Job, Post, PostDetail, PostNote,
  Profile, ProfileNote, Clip,
} from './types'

const BASE = '/api'

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`${BASE}${path}`, init)
  if (r.status === 401) {
    window.dispatchEvent(new Event('la:unauthorized'))
    throw new Error('unauthorized')
  }
  if (!r.ok) {
    let detail = `${r.status} ${r.statusText}`
    try {
      const body = await r.json()
      if (body?.detail) detail = String(body.detail)
    } catch { /* non-JSON error */ }
    throw new Error(detail)
  }
  return r.json() as Promise<T>
}

const post = <T>(path: string, body?: unknown): Promise<T> =>
  req<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  })

const put = <T>(path: string, body: unknown): Promise<T> =>
  req<T>(path, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

const del = <T>(path: string): Promise<T> => req<T>(path, { method: 'DELETE' })

/** Poll a background job until it leaves 'running'. */
export async function pollJob(
  jobId: string,
  onTick?: (j: Job) => void,
  intervalMs = 1200,
): Promise<Job> {
  for (;;) {
    const j = await api.job(jobId)
    onTick?.(j)
    if (j.status !== 'running') return j
    await new Promise((r) => setTimeout(r, intervalMs))
  }
}

export const api = {
  // auth
  authCheck: () => req<{ required: boolean; authenticated: boolean }>('/auth/check'),
  login: (username: string, password: string) =>
    post<{ ok: boolean }>('/auth/login', { username, password }),
  logout: () => post<{ ok: boolean }>('/auth/logout'),

  // profiles
  profiles: () => req<Profile[]>('/profiles'),
  profilePosts: (username: string) => req<Post[]>(`/profiles/${username}/posts`),
  deleteProfile: (username: string) => del<{ ok: boolean }>(`/profiles/${username}`),
  profileNotes: (username: string) => req<ProfileNote[]>(`/profiles/${username}/notes`),
  refreshProfile: (username: string, mode: 'new' | 'window' | 'full', resultsLimit = 100) =>
    post<{ job_id: string }>(`/profiles/${username}/refresh`, { mode, results_limit: resultsLimit }),

  // saved posts (per-post detail actor)
  savedPosts: () => req<Post[]>('/saved-posts'),
  savePosts: (urls: string, downloadMedia = true) =>
    post<{ job_id: string }>('/saved-posts', { urls, download_media: downloadMedia }),

  // scraping
  scrape: (body: {
    url: string
    language?: string
    results_limit?: number
    only_newer_than?: string | null
    download_media?: boolean
  }) => post<{ job_id: string; username: string }>('/scrape', body),

  // jobs
  jobs: () => req<Job[]>('/jobs'),
  job: (id: string) => req<Job>(`/jobs/${id}`),
  recoverJob: (id: string) => post<{ job_id: string; recovered_from: string }>(`/jobs/${id}/recover`),

  // posts
  postDetail: (id: string) => req<PostDetail>(`/posts/${id}`),
  deletePost: (id: string) => del<{ ok: boolean }>(`/posts/${id}`),
  downloadMedia: (id: string) => post<{ job_id: string }>(`/posts/${id}/download-media`),
  transcribe: (id: string, language?: string) =>
    post<{ job_id: string }>(`/posts/${id}/transcribe${language ? `?language=${language}` : ''}`),
  extractAudio: (id: string) => post<{ job_id: string }>(`/posts/${id}/extract-audio`),
  detectClips: (id: string) => post<{ job_id: string }>(`/posts/${id}/clips`),
  clips: (id: string) => req<Clip[]>(`/posts/${id}/clips`),
  ocr: (id: string) => post<{ job_id: string }>(`/posts/${id}/ocr`),
  updateSlideOcr: (slideId: number, text: string) =>
    put<{ ok: boolean }>(`/slides/${slideId}/ocr`, { ocr_text: text }),
  saveAnnotation: async (postId: string, n: number, blob: Blob) => {
    const form = new FormData()
    form.append('file', blob, `annotation_${n}.png`)
    const r = await fetch(`${BASE}/posts/${postId}/annotations/${n}`, {
      method: 'POST',
      body: form,
    })
    if (!r.ok) throw new Error(`${r.status}`)
    return r.json() as Promise<{ ok: boolean; url: string }>
  },

  // categories
  categories: () => req<Category[]>('/categories'),
  createCategory: (name: string) => post<Category>('/categories', { name }),
  deleteCategory: (id: number) => del<{ ok: boolean }>(`/categories/${id}`),
  setPostCategories: (postId: string, ids: number[]) =>
    put<{ categories: Category[] }>(`/posts/${postId}/categories`, { category_ids: ids }),

  // notes
  addNote: (postId: string, kind: string, text: string) =>
    post<PostNote>(`/posts/${postId}/notes`, { kind, text }),
  deleteNote: (id: number) => del<{ ok: boolean }>(`/notes/${id}`),

  // costs
  costs: (params: { from?: string; to?: string; provider?: string; scope?: string }) => {
    const qs = new URLSearchParams()
    if (params.from) qs.set('frm', params.from)
    if (params.to) qs.set('to', params.to)
    if (params.provider) qs.set('provider', params.provider)
    if (params.scope) qs.set('scope', params.scope)
    return req<CostsResponse>(`/costs?${qs.toString()}`)
  },
}
