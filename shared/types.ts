export type PostState = 'draft' | 'published' | 'paused';
export type DisplayStatus = 'draft' | 'scheduled' | 'live' | 'paused' | 'ended';
export type Transition = 'cut' | 'fade' | 'slide-left' | 'slide-right';
export type Watermark = 'off' | 'white' | 'color';
export type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
export type FillColor = 'tomato' | 'orange' | 'charcoal' | 'white';

export const TRANSITIONS: readonly Transition[] = ['cut', 'fade', 'slide-left', 'slide-right'];
export const WATERMARKS: readonly Watermark[] = ['off', 'white', 'color'];
export const CORNERS: readonly Corner[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
export const FILL_COLORS: readonly FillColor[] = ['tomato', 'orange', 'charcoal', 'white'];

/** Configuração visual e de agenda que o operador edita. */
export interface PostSettings {
  title: string;
  seconds: number;
  transition: Transition;
  transition_ms: number;
  starts_at: string | null;
  ends_at: string | null;
  watermark: Watermark;
  watermark_corner: Corner;
  watermark_width: number;
  watermark_opacity: number;
  fill_color: FillColor;
}

/** Linha de public.bravox_posts. */
export interface PostRow extends PostSettings {
  id: string;
  state: PostState;
  is_demo: boolean;
  position: number;
  original_path: string;
  original_width: number;
  original_height: number;
  display_path: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
}

/** Publicação como o admin recebe da API. */
export interface AdminPost extends PostRow {
  status: DisplayStatus;
  original_url: string | null;
  display_url: string | null;
}

export interface AdminSettings {
  default_seconds: number;
  default_transition: Transition;
  default_transition_ms: number;
  default_watermark: Watermark;
  default_corner: Corner;
  default_fill: FillColor;
}

export interface SessionInfo {
  authenticated: boolean;
  email?: string;
  is_admin?: boolean;
  csrf?: string;
}

export interface PostsResponse {
  now: string;
  posts: AdminPost[];
  demo: AdminPost | null;
  demo_status: 'pending' | 'imported' | 'removed';
  settings: AdminSettings;
}

/** Item da programação pública da TV: somente o necessário. */
export interface PlaylistItem {
  id: string;
  url: string;
  seconds: number;
  transition: Transition;
  transition_ms: number;
  ends_at: string | null;
}

export interface PlaylistResponse {
  now: string;
  items: PlaylistItem[];
}
