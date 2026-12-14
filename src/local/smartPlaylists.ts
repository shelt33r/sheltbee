import { create } from 'zustand'
import { loadJSON, saveJSON } from '../lib/persist'
import type { Track } from '../vk/models'

export type SmartRuleField =
  | 'genre'
  | 'codec'
  | 'year'
  | 'rating'
  | 'playCount'
  | 'duration'
  | 'artist'
  | 'album'
  | 'addedDaysAgo'

export type SmartRuleOp = 'contains' | 'equals' | 'notEquals' | 'gte' | 'lte'

export interface SmartRule {
  id: string
  field: SmartRuleField
  op: SmartRuleOp
  value: string
}

export type SmartSortBy = 'rating' | 'playCount' | 'addedAt' | 'title' | 'year' | 'duration'

export interface SmartPlaylist {
  id: string
  name: string
  matchMode: 'all' | 'any'
  rules: SmartRule[]
  sortBy?: SmartSortBy
  sortDir?: 'asc' | 'desc'
  limit?: number
  builtin?: boolean
}

export const SMART_FIELD_META: Record<SmartRuleField, { label: string; kind: 'text' | 'number' }> = {
  genre: { label: 'Жанр', kind: 'text' },
  codec: { label: 'Формат / Кодек', kind: 'text' },
  artist: { label: 'Исполнитель', kind: 'text' },
  album: { label: 'Альбом', kind: 'text' },
  year: { label: 'Год', kind: 'number' },
  rating: { label: 'Рейтинг (0–5)', kind: 'number' },
  playCount: { label: 'Прослушивания', kind: 'number' },
  duration: { label: 'Длительность (сек)', kind: 'number' },
  addedDaysAgo: { label: 'Добавлен (дней назад)', kind: 'number' },
}

export const SMART_OP_LABELS: Record<SmartRuleOp, string> = {
  contains: 'содержит',
  equals: 'равно',
  notEquals: 'не равно',
  gte: 'не меньше (≥)',
  lte: 'не больше (≤)',
}

export const BUILTIN_SMART_PLAYLISTS: readonly SmartPlaylist[] = [
  {
    id: 'builtin_favorites',
    name: 'Любимые 4–5★',
    matchMode: 'all',
    rules: [{ id: 'r_fav', field: 'rating', op: 'gte', value: '4' }],
    sortBy: 'rating',
    sortDir: 'desc',
    builtin: true,
  },
  {
    id: 'builtin_recent',
    name: 'Недавно добавленные',
    matchMode: 'all',
    rules: [{ id: 'r_rec', field: 'addedDaysAgo', op: 'lte', value: '30' }],
    sortBy: 'addedAt',
    sortDir: 'desc',
    limit: 100,
    builtin: true,
  },
  {
    id: 'builtin_lossless',
    name: 'Lossless / FLAC',
    matchMode: 'any',
    rules: [
      { id: 'r_flac', field: 'codec', op: 'equals', value: 'FLAC' },
      { id: 'r_wav', field: 'codec', op: 'equals', value: 'WAV' },
    ],
    sortBy: 'title',
    sortDir: 'asc',
    builtin: true,
  },
  {
    id: 'builtin_top',
    name: 'Часто слушаемые',
    matchMode: 'all',
    rules: [{ id: 'r_top', field: 'playCount', op: 'gte', value: '3' }],
    sortBy: 'playCount',
    sortDir: 'desc',
    limit: 50,
    builtin: true,
  },
]

function trackTextField(t: Track, field: SmartRuleField): string {
  switch (field) {
    case 'genre':
      return (t.genre ?? '').trim()
    case 'codec':
      return (t.codec ?? '').trim()
    case 'artist':
      return (t.artist ?? '').trim()
    case 'album':
      return (t.album?.title ?? '').trim()
    default:
      return ''
  }
}

function trackNumberField(t: Track, field: SmartRuleField, nowMs: number): number | null {
  switch (field) {
    case 'year':
      return typeof t.year === 'number' && t.year > 0 ? t.year : null
    case 'rating':
      return t.rating ?? 0
    case 'playCount':
      return t.playCount ?? 0
    case 'duration':
      return t.duration ?? 0
    case 'addedDaysAgo': {
      const added = t.addedAt ?? 0
      if (!added) return null
      return Math.max(0, (nowMs - added) / 86_400_000)
    }
    default:
      return null
  }
}

export function matchesSmartRule(track: Track, rule: SmartRule, nowMs: number): boolean {
  const meta = SMART_FIELD_META[rule.field]
  const rawVal = rule.value.trim()
  if (!rawVal) return true

  if (meta.kind === 'number') {
    const target = Number(rawVal)
    if (!Number.isFinite(target)) return true
    const actual = trackNumberField(track, rule.field, nowMs)
    if (actual === null) return false
    switch (rule.op) {
      case 'equals':
        return Math.abs(actual - target) < 1e-6
      case 'notEquals':
        return Math.abs(actual - target) >= 1e-6
      case 'gte':
        return actual >= target
      case 'lte':
        return actual <= target
      case 'contains':
        return String(actual).includes(rawVal)
    }
  }

  const actualText = trackTextField(track, rule.field).toLowerCase()
  const needle = rawVal.toLowerCase()
  switch (rule.op) {
    case 'contains':
      return actualText.includes(needle)
    case 'equals':
      return actualText === needle
    case 'notEquals':
      return actualText !== needle
    case 'gte':
      return actualText.localeCompare(needle, 'ru') >= 0
    case 'lte':
      return actualText.localeCompare(needle, 'ru') <= 0
  }
}

export function evaluateSmartPlaylist(playlist: SmartPlaylist, tracks: Track[], nowMs = Date.now()): Track[] {
  const rules = playlist.rules.filter((r) => r.value.trim().length > 0)
  const matched =
    rules.length === 0
      ? [...tracks]
      : tracks.filter((t) =>
          playlist.matchMode === 'any'
            ? rules.some((r) => matchesSmartRule(t, r, nowMs))
            : rules.every((r) => matchesSmartRule(t, r, nowMs)),
        )

  const sortBy = playlist.sortBy ?? 'title'
  const dir = playlist.sortDir === 'desc' ? -1 : 1

  matched.sort((a, b) => {
    switch (sortBy) {
      case 'rating': {
        const diff = ((a.rating ?? 0) - (b.rating ?? 0)) * dir
        return diff !== 0 ? diff : a.title.localeCompare(b.title, 'ru')
      }
      case 'playCount': {
        const diff = ((a.playCount ?? 0) - (b.playCount ?? 0)) * dir
        return diff !== 0 ? diff : a.title.localeCompare(b.title, 'ru')
      }
      case 'addedAt': {
        const diff = ((a.addedAt ?? 0) - (b.addedAt ?? 0)) * dir
        return diff !== 0 ? diff : a.title.localeCompare(b.title, 'ru')
      }
      case 'year': {
        const diff = ((a.year ?? 0) - (b.year ?? 0)) * dir
        return diff !== 0 ? diff : a.title.localeCompare(b.title, 'ru')
      }
      case 'duration':
        return (a.duration - b.duration) * dir
      case 'title':
      default:
        return a.title.localeCompare(b.title, 'ru') * dir
    }
  })

  if (playlist.limit && playlist.limit > 0) {
    return matched.slice(0, playlist.limit)
  }
  return matched
}

export function describeSmartRule(rule: SmartRule): string {
  const field = SMART_FIELD_META[rule.field]?.label ?? rule.field
  const op = SMART_OP_LABELS[rule.op] ?? rule.op
  return `${field} ${op} «${rule.value}»`
}

const KEY_SMART = 'local-smart-playlists-v1'

interface SmartPlaylistState {
  custom: SmartPlaylist[]
  loaded: boolean
  init(): Promise<void>
  createPlaylist(input: Omit<SmartPlaylist, 'id' | 'builtin'>): SmartPlaylist
  updatePlaylist(id: string, patch: Omit<SmartPlaylist, 'id' | 'builtin'>): void
  deletePlaylist(id: string): void
}

let initPromise: Promise<void> | null = null

export const useSmartPlaylists = create<SmartPlaylistState>((set, get) => ({
  custom: [],
  loaded: false,

  async init() {
    if (get().loaded) return
    if (initPromise) return initPromise
    initPromise = (async () => {
      const saved = await loadJSON<SmartPlaylist[]>(KEY_SMART).catch(() => null)
      set({
        custom: Array.isArray(saved) ? saved.filter((p) => p && typeof p.id === 'string' && !p.builtin) : [],
        loaded: true,
      })
    })().finally(() => {
      initPromise = null
    })
    return initPromise
  },

  createPlaylist(input) {
    const created: SmartPlaylist = {
      ...input,
      id: `smart_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      builtin: false,
    }
    const next = [...get().custom, created]
    set({ custom: next })
    void saveJSON(KEY_SMART, next)
    return created
  },

  updatePlaylist(id, patch) {
    const next = get().custom.map((p) => (p.id === id ? { ...patch, id, builtin: false } : p))
    set({ custom: next })
    void saveJSON(KEY_SMART, next)
  },

  deletePlaylist(id) {
    const next = get().custom.filter((p) => p.id !== id)
    set({ custom: next })
    void saveJSON(KEY_SMART, next)
  },
}))
