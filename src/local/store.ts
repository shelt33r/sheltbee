import { create } from 'zustand'
import { queryClient } from '../app/queryClient'
import { toast } from '../app/toast'
import { pluralRu } from '../lib/format'
import { invoke, isTauri } from '../lib/tauri'
import type { Track } from '../vk/models'
import {
  localRecordToTrack,
  type LocalLibraryConfig,
  type LocalTrackRecord,
  type LocalViewMode,
  type TagUpdates,
} from './types'

interface LocalLibraryState {
  records: LocalTrackRecord[]
  tracks: Track[]
  folders: string[]
  initialized: boolean
  loaded: boolean
  scanning: boolean
  error: string | null
  viewMode: LocalViewMode

  init(): Promise<void>
  ensureFirstScan(): Promise<void>
  rescan(silent?: boolean): Promise<void>
  addFolder(): Promise<void>
  removeFolder(folderPath: string): Promise<void>
  setViewMode(mode: LocalViewMode): void
  setRating(trackKey: string, rating: number): Promise<void>
  incrementPlayCount(trackKey: string): Promise<void>
  updateTrackTags(localPaths: string[], updates: TagUpdates): Promise<void>
}

let initPromise: Promise<void> | null = null
let firstScanPromise: Promise<void> | null = null

async function persistConfig(cfg: LocalLibraryConfig): Promise<LocalLibraryConfig> {
  if (!isTauri()) return cfg
  return invoke<LocalLibraryConfig>('local_save_config', { config: cfg })
}

export const useLocalLibrary = create<LocalLibraryState>((set, get) => ({
  records: [],
  tracks: [],
  folders: [],
  initialized: false,
  loaded: false,
  scanning: false,
  error: null,
  viewMode: 'grid',

  async init() {
    if (get().loaded) return
    if (initPromise) return initPromise
    initPromise = (async () => {
      if (!isTauri()) {
        set({ loaded: true, initialized: true })
        return
      }
      try {
        const [cfg, recs] = await Promise.all([
          invoke<LocalLibraryConfig>('local_get_config'),
          invoke<LocalTrackRecord[]>('local_load_library'),
        ])
        set({
          folders: cfg.folders ?? [],
          initialized: Boolean(cfg.initialized),
          viewMode: cfg.viewMode === 'table' || cfg.viewMode === 'smart' ? cfg.viewMode : 'grid',
          records: recs ?? [],
          tracks: (recs ?? []).map(localRecordToTrack),
          loaded: true,
          error: null,
        })
      } catch (e) {
        set({
          loaded: true,
          error: e instanceof Error ? e.message : String(e),
        })
      } finally {
        initPromise = null
      }
    })()
    return initPromise
  },

  async ensureFirstScan() {
    if (firstScanPromise) return firstScanPromise
    firstScanPromise = (async () => {
      await get().init()
      const st = get()
      if (st.initialized || st.scanning || !isTauri()) return

      let folders = [...st.folders]
      if (folders.length === 0) {
        const defaultDir = await invoke<string | null>('local_default_music_dir').catch(() => null)
        if (defaultDir) folders = [defaultDir]
      }

      const saved = await persistConfig({
        folders,
        initialized: true,
        viewMode: st.viewMode,
      }).catch(() => ({ folders, initialized: true, viewMode: st.viewMode }))

      set({ folders: saved.folders, initialized: true })
      if (saved.folders.length > 0) {
        await get().rescan(true)
      }
    })().finally(() => {
      firstScanPromise = null
    })
    return firstScanPromise
  },

  async rescan(silent = false) {
    if (get().scanning || !isTauri()) return
    const folders = get().folders
    set({ scanning: true, error: null })
    try {
      const recs = await invoke<LocalTrackRecord[]>('scan_local_folders', { paths: folders })
      const tracks = (recs ?? []).map(localRecordToTrack)
      set({ records: recs ?? [], tracks, scanning: false, error: null })
      if (!silent) {
        toast(`Найдено ${tracks.length} ${pluralRu(tracks.length, 'трек', 'трека', 'треков')}`, 'info')
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      set({ scanning: false, error: msg })
      if (!silent) toast(`Ошибка сканирования: ${msg}`, 'error')
    }
  },

  async addFolder() {
    if (!isTauri()) {
      toast('Выбор локальных папок доступен в настольном приложении', 'info')
      return
    }
    const { open } = await import('@tauri-apps/plugin-dialog')
    const picked = await open({
      directory: true,
      multiple: false,
      title: 'Добавить папку с музыкой',
    })
    if (!picked || Array.isArray(picked)) return

    await get().init()
    const st = get()
    const exists = st.folders.some((f) => f.toLowerCase() === picked.toLowerCase())
    if (exists) {
      toast('Эта папка уже добавлена', 'info')
      return
    }
    const nextFolders = [...st.folders, picked]
    const saved = await persistConfig({
      folders: nextFolders,
      initialized: true,
      viewMode: st.viewMode,
    })
    set({ folders: saved.folders, initialized: true })
    await get().rescan(false)
  },

  async removeFolder(folderPath: string) {
    if (!isTauri()) return
    const st = get()
    const nextFolders = st.folders.filter((f) => f.toLowerCase() !== folderPath.toLowerCase())
    const saved = await persistConfig({
      folders: nextFolders,
      initialized: true,
      viewMode: st.viewMode,
    })
    set({ folders: saved.folders })
    await get().rescan(true)
  },

  setViewMode(mode: LocalViewMode) {
    const st = get()
    if (st.viewMode === mode) return
    set({ viewMode: mode })
    void persistConfig({
      folders: st.folders,
      initialized: st.initialized,
      viewMode: mode,
    }).catch(() => {})
  },

  async setRating(trackKey: string, rating: number) {
    const clamped = Math.max(0, Math.min(5, Math.round(rating)))
    set((st) => ({
      records: st.records.map((r) => (r.id === trackKey ? { ...r, rating: clamped } : r)),
      tracks: st.tracks.map((t) => (t.key === trackKey ? { ...t, rating: clamped } : t)),
    }))
    void import('../player/store').then((m) => m.usePlayer.getState().updateTrack(trackKey, { rating: clamped }))
    if (!isTauri()) return
    try {
      const updated = await invoke<LocalTrackRecord>('local_set_track_rating', {
        trackId: trackKey,
        rating: clamped,
      })
      const mapped = localRecordToTrack(updated)
      set((st) => ({
        records: st.records.map((r) => (r.id === trackKey ? updated : r)),
        tracks: st.tracks.map((t) => (t.key === trackKey ? mapped : t)),
      }))
    } catch (e) {
      toast(`Не удалось сохранить рейтинг: ${e instanceof Error ? e.message : String(e)}`, 'error')
    }
  },

  async incrementPlayCount(trackKey: string) {
    const curRec = get().records.find((r) => r.id === trackKey)
    const nextCount = (curRec?.playCount ?? 0) + 1
    set((st) => ({
      records: st.records.map((r) => (r.id === trackKey ? { ...r, playCount: nextCount } : r)),
      tracks: st.tracks.map((t) => (t.key === trackKey ? { ...t, playCount: nextCount } : t)),
    }))
    void import('../player/store').then((m) => m.usePlayer.getState().updateTrack(trackKey, { playCount: nextCount }))
    if (!isTauri()) return
    try {
      const updated = await invoke<LocalTrackRecord | null>('local_increment_play_count', { trackId: trackKey })
      if (updated) {
        const mapped = localRecordToTrack(updated)
        set((st) => ({
          records: st.records.map((r) => (r.id === trackKey ? updated : r)),
          tracks: st.tracks.map((t) => (t.key === trackKey ? mapped : t)),
        }))
        void import('../player/store').then((m) =>
          m.usePlayer.getState().updateTrack(trackKey, { playCount: mapped.playCount }),
        )
      }
    } catch {
      /* ignore background counter error */
    }
  },

  async updateTrackTags(localPaths: string[], updates: TagUpdates) {
    if (!isTauri()) {
      toast('Редактирование тегов доступно в настольном приложении', 'info')
      return
    }
    const recs = await invoke<LocalTrackRecord[]>('update_local_track_tags', {
      localPaths,
      updates,
    })
    const tracks = (recs ?? []).map(localRecordToTrack)
    set({ records: recs ?? [], tracks })
    const pathSet = new Set(localPaths.map((p) => p.toLowerCase()))
    const playerMod = await import('../player/store')
    const player = playerMod.usePlayer.getState()
    for (const t of tracks) {
      if (t.localPath && pathSet.has(t.localPath.toLowerCase())) {
        player.updateTrack(t.key, {
          title: t.title,
          artist: t.artist,
          album: t.album,
          albumArtist: t.albumArtist,
          genre: t.genre,
          year: t.year,
          trackNumber: t.trackNumber,
          cover: t.cover,
          artists: t.artists,
        })
        if (updates.lyrics !== undefined) {
          void queryClient.invalidateQueries({ queryKey: ['lyrics', t.key] })
        }
      }
    }
  },
}))
