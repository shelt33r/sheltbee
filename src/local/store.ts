import { create } from 'zustand'
import { toast } from '../app/toast'
import { pluralRu } from '../lib/format'
import { invoke, isTauri } from '../lib/tauri'
import type { Track } from '../vk/models'
import {
  localRecordToTrack,
  type LocalLibraryConfig,
  type LocalTrackRecord,
  type LocalViewMode,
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
          viewMode: cfg.viewMode === 'table' ? 'table' : 'grid',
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
}))
