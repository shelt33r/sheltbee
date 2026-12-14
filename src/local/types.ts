import { convertFileSrc } from '@tauri-apps/api/core'
import { isTauri } from '../lib/tauri'
import type { Cover, Track } from '../vk/models'

export type LocalViewMode = 'grid' | 'table' | 'smart'

export interface LocalTrackRecord {
  id: string
  path: string
  title: string
  artist: string
  album: string
  albumArtist: string
  genre: string
  year?: number | null
  trackNumber?: number | null
  duration: number
  bitrate?: number | null
  codec: string
  coverPath?: string | null
  rating?: number
  playCount?: number
  addedAt?: number
}

export interface TagUpdates {
  title?: string
  artist?: string
  album?: string
  albumArtist?: string
  genre?: string
  year?: number
  clearYear?: boolean
  trackNumber?: number
  clearTrackNumber?: boolean
  lyrics?: string
  coverImagePath?: string
  removeCover?: boolean
}

export interface LocalLibraryConfig {
  folders: string[]
  initialized: boolean
  viewMode?: LocalViewMode | null
}

export interface LocalAlbumGroup {
  key: string
  title: string
  artist: string
  year?: number
  cover?: string
  tracks: Track[]
  totalDuration: number
}

function hashId(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0) % 2_000_000_000 + 1
}

export function localAssetUrl(filePath: string | null | undefined): string | undefined {
  if (!filePath) return undefined
  return isTauri() ? convertFileSrc(filePath) : filePath
}

export function localRecordToTrack(rec: LocalTrackRecord): Track {
  const audioUrl = localAssetUrl(rec.path) ?? rec.path
  const coverUrl = localAssetUrl(rec.coverPath)
  const cover: Cover | undefined = coverUrl ? { s: coverUrl, m: coverUrl, l: coverUrl } : undefined
  const albumTitle = rec.album.trim()
  const numericId = hashId(rec.id)

  return {
    service: 'local',
    id: numericId,
    ownerId: 0,
    key: rec.id,
    artist: rec.artist || 'Неизвестный исполнитель',
    title: rec.title || 'Без названия',
    duration: rec.duration || 0,
    url: audioUrl,
    urlFetchedAt: Date.now(),
    cover,
    album: albumTitle ? { id: hashId(`${rec.albumArtist}::${albumTitle}`), ownerId: 0, title: albumTitle } : undefined,
    explicit: false,
    artists: [{ name: rec.artist || 'Неизвестный исполнитель' }],
    playable: true,
    hasLyrics: false,
    liked: false,
    localPath: rec.path,
    albumArtist: rec.albumArtist || rec.artist || 'Неизвестный исполнитель',
    genre: rec.genre || '',
    year: rec.year ?? undefined,
    trackNumber: rec.trackNumber ?? undefined,
    bitrate: rec.bitrate ?? undefined,
    codec: rec.codec || '',
    rating: rec.rating ?? 0,
    playCount: rec.playCount ?? 0,
    addedAt: rec.addedAt ?? 0,
  }
}

export function formatCodecBitrate(t: Pick<Track, 'codec' | 'bitrate'>): string {
  const codec = (t.codec ?? '').trim().toUpperCase()
  const br = typeof t.bitrate === 'number' && t.bitrate > 0 ? `${t.bitrate} kbps` : ''
  if (codec && br) return `${codec} · ${br}`
  return codec || br || '—'
}

export function groupLocalAlbums(tracks: Track[]): LocalAlbumGroup[] {
  const map = new Map<string, LocalAlbumGroup>()
  for (const t of tracks) {
    const albumTitle = t.album?.title?.trim() || 'Синглы и без альбома'
    const albumArtist = t.albumArtist?.trim() || t.artist || 'Неизвестный исполнитель'
    const isUnknownAlbum = !t.album?.title?.trim()
    const key = isUnknownAlbum
      ? '__singles__'
      : `${albumArtist.toLowerCase()}::${albumTitle.toLowerCase()}`

    let group = map.get(key)
    if (!group) {
      group = {
        key,
        title: albumTitle,
        artist: isUnknownAlbum ? 'Разные исполнители' : albumArtist,
        year: t.year,
        cover: t.cover?.l ?? t.cover?.m ?? t.cover?.s,
        tracks: [],
        totalDuration: 0,
      }
      map.set(key, group)
    }
    if (!group.cover && t.cover) {
      group.cover = t.cover.l || t.cover.m || t.cover.s
    }
    if (!group.year && t.year) {
      group.year = t.year
    }
    group.tracks.push(t)
    group.totalDuration += t.duration || 0
  }

  const groups = Array.from(map.values())
  for (const g of groups) {
    g.tracks.sort((a, b) => {
      const an = a.trackNumber ?? Number.MAX_SAFE_INTEGER
      const bn = b.trackNumber ?? Number.MAX_SAFE_INTEGER
      if (an !== bn) return an - bn
      return a.title.localeCompare(b.title, 'ru')
    })
  }
  groups.sort((a, b) => {
    if (a.key === '__singles__') return 1
    if (b.key === '__singles__') return -1
    return a.title.localeCompare(b.title, 'ru')
  })
  return groups
}
