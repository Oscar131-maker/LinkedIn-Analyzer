// ---- LinkedIn Analyzer domain types ----

export interface Profile {
  username: string
  full_name: string | null
  biography: string | null        // LinkedIn headline
  profile_pic_url: string | null
  url: string | null
  followers_count: number | null  // not provided by the posts actor
  follows_count: number | null
  posts_count: number | null
  language: string | null
  scraped_at: string | null
  stored_posts?: number
  newest_post_ts?: string | null
}

/** Reaction breakdown from stats.* (like/support/love/insight/celebrate). */
export type Reactions = Record<string, number>

export interface LinkedInAuthor {
  first_name?: string
  last_name?: string
  headline?: string
  username?: string
  profile_url?: string
  profile_picture?: string
}

export interface Article {
  url?: string
  title?: string
  subtitle?: string
  thumbnail?: string
}

export interface LinkedInDocument {
  url?: string
  title?: string
  page_count?: number
  thumbnail?: string
}

export interface ResharedPost {
  urn?: string
  full_urn?: string
  text?: string
  url?: string
  posted_at?: { date?: string; relative?: string; timestamp?: number }
  author?: LinkedInAuthor
  media?: { type?: string; url?: string; thumbnail?: string }
}

/** Canonical content type derived from the actor payload. */
export type PostType =
  | 'image' | 'carousel' | 'video' | 'article' | 'document' | 'text'

export interface MediaMap {
  image?: string | null
  video?: string | null
  document?: string | null
  audio?: string | null
  slides?: Record<string, string>
}

export interface Post {
  id: string                      // LinkedIn URN
  short_code: string | null       // numeric activity id (display)
  type: PostType
  product_type: string | null     // actor post_type: regular | quote | …
  profile_username: string
  caption: string | null          // post text
  hashtags: string[] | null
  mentions: string[] | null
  url: string | null
  timestamp: string | null
  likes_count: number | null      // total reactions
  comments_count: number | null
  reposts_count: number | null
  video_duration: number | null
  is_pinned: number
  display_url: string | null
  video_url: string | null
  reactions?: Reactions | null
  article?: Article | null
  document?: LinkedInDocument | null
  reshared_post?: ResharedPost | null
  source?: string
  scraped_at?: string | null  // when the post was stored locally (save date)
  media: MediaMap
  categories?: Category[]
}

export interface Slide {
  id: number
  post_id: string
  n: number
  image_url: string | null
  local_path: string | null
  ocr_text: string | null
  ocr_status: string | null
  annotation_url: string | null
}

export interface Clip {
  id: number
  post_id: string
  n: number
  start_s: number
  end_s: number
  thumb_url: string | null
}

export interface Transcript {
  engine: string
  language: string | null
  text: string
  duration_s: number | null
  segments?: { start: number; end: number; text: string }[]
}

export interface Comment {
  id: string
  owner_username?: string
  ownerUsername?: string
  text: string
  timestamp: string
  likes_count?: number
  likesCount?: number
}

export interface PostNote {
  id: number
  post_id: string
  kind: string
  text: string
  created_at: string
}

export interface ProfileNote extends PostNote {
  post_type: string | null
  short_code: string | null
  post_timestamp: string | null
}

export interface PostDetail extends Post {
  slides: Slide[]
  clips: Clip[]
  transcript: Transcript | null
  comments: Comment[]
  notes: PostNote[]
  audio_url: string | null
  latest_comments?: Comment[]
}

export interface Category {
  id: number
  name: string
  color: string | null
  post_count?: number
}

export interface Job {
  id: string
  kind: string
  status: 'running' | 'done' | 'error'
  username: string | null
  detail: string | null
  progress?: number | null
  run_id?: string | null
  dataset_id?: string | null
}

export interface CostRow {
  id: number
  provider: string
  service: string
  operation: string
  profile_username: string | null
  post_id: string | null
  post_profile: string | null
  short_code: string | null
  post_url: string | null
  items: number | null
  units: number | null
  unit_kind: string | null
  cost_usd: number | null
  estimated: number
  created_at: string
}

export interface CostsResponse {
  rows: CostRow[]
  by_profile: { username: string; runs: number; cost_usd: number }[]
  by_post: { post_id: string; short_code: string | null; url: string | null; runs: number; cost_usd: number }[]
  summary: { total_usd: number; by_provider: Record<string, number>; count: number }
}
