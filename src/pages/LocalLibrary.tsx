import {
  ArrowLeft,
  ArrowUpDown,
  Folder,
  FolderPlus,
  HardDrive,
  LayoutGrid,
  List,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Shuffle,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useSheet } from '../app/sheetStore'
import { openTrackMenu } from '../app/trackActions'
import { Artwork } from '../components/Artwork'
import { EmptyState } from '../components/cards'
import { Button, EqualizerBars, IconButton, Spinner } from '../components/controls'
import { IconMore, IconPlay } from '../components/Icons'
import { PageHeader } from '../components/PageHeader'
import { StarRating } from '../components/StarRating'
import { AlbumAddButton } from '../components/TrackButtons'
import { formatLongDuration, formatTime, pluralRu } from '../lib/format'
import {
  BUILTIN_SMART_PLAYLISTS,
  describeSmartRule,
  evaluateSmartPlaylist,
  useSmartPlaylists,
  type SmartPlaylist,
} from '../local/smartPlaylists'
import { useLocalLibrary } from '../local/store'
import { formatCodecBitrate, groupLocalAlbums, type LocalAlbumGroup } from '../local/types'
import { usePlayer } from '../player/store'
import type { Track } from '../vk/models'
import s from './LocalLibrary.module.css'
import p from './pages.module.css'

type SortKey = 'trackNumber' | 'title' | 'artist' | 'album' | 'codec' | 'rating' | 'duration'

function matchesLocalFilter(t: Track, q: string): boolean {
  if (!q) return true
  const s = q.toLowerCase()
  return (
    t.title.toLowerCase().includes(s) ||
    t.artist.toLowerCase().includes(s) ||
    (t.album?.title.toLowerCase().includes(s) ?? false) ||
    (t.codec?.toLowerCase().includes(s) ?? false) ||
    (t.genre?.toLowerCase().includes(s) ?? false)
  )
}

function LocalTable({
  tracks,
  sourceLabel,
  defaultSort,
}: {
  tracks: Track[]
  sourceLabel: string
  defaultSort?: { key: SortKey; asc: boolean }
}) {
  const currentKey = usePlayer((x) => x.current?.key)
  const isPlaying = usePlayer((x) => x.isPlaying)
  const [sortKey, setSortKey] = useState<SortKey | null>(defaultSort?.key ?? null)
  const [sortAsc, setSortAsc] = useState(defaultSort?.asc ?? true)
  const [selectedKeys, setSelectedKeys] = useState<string[]>([])
  const lastClickedIdxRef = useRef<number | null>(null)

  const sorted = useMemo(() => {
    if (!sortKey) return tracks
    const copy = [...tracks]
    const dir = sortAsc ? 1 : -1
    copy.sort((a, b) => {
      if (sortKey === 'trackNumber') {
        const hasA = typeof a.trackNumber === 'number' && a.trackNumber > 0
        const hasB = typeof b.trackNumber === 'number' && b.trackNumber > 0
        if (hasA !== hasB) return hasA ? -1 : 1
        if (hasA && hasB && a.trackNumber !== b.trackNumber) {
          return (a.trackNumber! - b.trackNumber!) * dir
        }
        return a.title.localeCompare(b.title, 'ru')
      }
      if (sortKey === 'rating') {
        const diff = ((a.rating ?? 0) - (b.rating ?? 0)) * dir
        return diff !== 0 ? diff : a.title.localeCompare(b.title, 'ru')
      }
      if (sortKey === 'duration') return (a.duration - b.duration) * dir
      const av =
        sortKey === 'title'
          ? a.title
          : sortKey === 'artist'
            ? a.artist
            : sortKey === 'album'
              ? (a.album?.title ?? '')
              : formatCodecBitrate(a)
      const bv =
        sortKey === 'title'
          ? b.title
          : sortKey === 'artist'
            ? b.artist
            : sortKey === 'album'
              ? (b.album?.title ?? '')
              : formatCodecBitrate(b)
      return av.localeCompare(bv, 'ru') * dir
    })
    return copy
  }, [tracks, sortKey, sortAsc])

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      if (sortAsc) setSortAsc(false)
      else setSortKey(null)
    } else {
      setSortKey(key)
      setSortAsc(true)
    }
  }

  const playAt = (index: number) => {
    usePlayer.getState().playList(sorted, index, {
      shuffle: false,
      source: { kind: 'list', service: 'local', label: sourceLabel },
    })
  }

  const headBtn = (key: SortKey, label: string, alignRight = false) => (
    <button
      type="button"
      className={s.sortBtn}
      style={alignRight ? { justifyContent: 'flex-end', width: '100%' } : undefined}
      data-active={sortKey === key || undefined}
      onClick={() => toggleSort(key)}
    >
      {label}
      <ArrowUpDown size={11} strokeWidth={2} />
    </button>
  )

  const selectedSet = useMemo(() => new Set(selectedKeys), [selectedKeys])
  const selectedTracks = useMemo(() => sorted.filter((t) => selectedSet.has(t.key)), [sorted, selectedSet])

  const handleRowSelection = (index: number, key: string, ctrlOrMeta: boolean, shift: boolean): boolean => {
    if (shift && lastClickedIdxRef.current !== null) {
      const start = Math.min(lastClickedIdxRef.current, index)
      const end = Math.max(lastClickedIdxRef.current, index)
      const rangeKeys = sorted.slice(start, end + 1).map((t) => t.key)
      setSelectedKeys((prev) => Array.from(new Set([...prev, ...rangeKeys])))
      return true
    }
    if (ctrlOrMeta) {
      lastClickedIdxRef.current = index
      setSelectedKeys((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]))
      return true
    }
    if (selectedKeys.length > 0) setSelectedKeys([])
    lastClickedIdxRef.current = index
    return false
  }

  return (
    <>
      {selectedTracks.length > 1 && (
        <div className={s.selectionBar}>
          <span>
            Выбрано {selectedTracks.length} {pluralRu(selectedTracks.length, 'трек', 'трека', 'треков')}
          </span>
          <div className={s.selectionActions}>
            <Button
              variant="tinted"
              onClick={() => useSheet.getState().open({ kind: 'local-tag-editor', tracks: selectedTracks })}
            >
              <Tag size={13} /> Редактировать теги
            </Button>
            <Button onClick={() => setSelectedKeys([])}>
              Снять выделение
            </Button>
          </div>
        </div>
      )}
      <div className={s.tableWrap} role="table" aria-label={sourceLabel}>
        <div className={s.tableHeader} role="row">
          <div>{headBtn('trackNumber', '#')}</div>
          <div>{headBtn('title', 'Название')}</div>
          <div>{headBtn('artist', 'Артист')}</div>
          <div>{headBtn('album', 'Альбом')}</div>
          <div>{headBtn('codec', 'Формат / битрейт')}</div>
          <div>{headBtn('rating', 'Рейтинг')}</div>
          <div>{headBtn('duration', 'Время', true)}</div>
          <div />
        </div>
        {sorted.map((t, index) => {
          const isCurrent = t.key === currentKey
          const isSelected = selectedSet.has(t.key)
          const extraBatch =
            isSelected && selectedTracks.length > 1
              ? [
                  {
                    label: `Редактировать теги (${selectedTracks.length} треков)`,
                    icon: <Tag size={16} strokeWidth={1.9} />,
                    onSelect: () => useSheet.getState().open({ kind: 'local-tag-editor', tracks: selectedTracks }),
                  },
                ]
              : undefined
          return (
            <div
              key={t.key}
              role="row"
              tabIndex={0}
              className={s.tableRow}
              data-current={isCurrent || undefined}
              data-selected={isSelected || undefined}
              onClick={(e) => {
                if ((e.target as HTMLElement).closest('button')) return
                if (handleRowSelection(index, t.key, e.ctrlKey || e.metaKey, e.shiftKey)) return
                playAt(index)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  playAt(index)
                }
              }}
              onContextMenu={(e) => {
                e.preventDefault()
                openTrackMenu(e, t, {
                  list: sorted,
                  index,
                  source: { kind: 'list', service: 'local', label: sourceLabel },
                  extra: extraBatch,
                })
              }}
            >
              <div className={s.cellIndex}>
                {isCurrent ? (
                  <EqualizerBars playing={isPlaying} height={12} />
                ) : (
                  <>
                    <span className={s.cellIndexNum}>{t.trackNumber ?? index + 1}</span>
                    <button type="button" className={s.rowPlayBtn} aria-label={`Играть «${t.title}»`} onClick={() => playAt(index)}>
                      <IconPlay size={14} />
                    </button>
                  </>
                )}
              </div>
              <div className={s.cellTitle}>
                <Artwork src={t.cover?.s} size={30} radius={6} seed={t.key} />
                <span className={s.titleText}>{t.title}</span>
              </div>
              <div className={s.cellText}>{t.artist}</div>
              <div className={s.cellText}>{t.album?.title || '—'}</div>
              <div>
                <span className={s.codecPill}>{formatCodecBitrate(t)}</span>
              </div>
              <div className={s.cellRating}>
                <StarRating
                  value={t.rating ?? 0}
                  onChange={(r) => void useLocalLibrary.getState().setRating(t.key, r)}
                  size={12}
                  compact
                />
              </div>
              <div className={s.cellDuration}>{formatTime(t.duration)}</div>
              <div className={s.cellActions}>
                <AlbumAddButton track={t} size={26} iconSize={14} />
                <IconButton
                  size={26}
                  label="Действия"
                  onClick={(e) =>
                    openTrackMenu(e, t, {
                      list: sorted,
                      index,
                      source: { kind: 'list', service: 'local', label: sourceLabel },
                      extra: extraBatch,
                    })
                  }
                >
                  <IconMore size={14} />
                </IconButton>
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}

function AlbumDetailView({ album, onBack }: { album: LocalAlbumGroup; onBack(): void }) {
  const playAlbum = (shuffle: boolean) => {
    usePlayer.getState().playList(album.tracks, 0, {
      shuffle,
      source: { kind: 'list', service: 'local', label: album.title },
    })
  }

  return (
    <>
      <button type="button" className={s.backBtn} onClick={onBack}>
        <ArrowLeft size={14} strokeWidth={2.2} /> Все альбомы
      </button>
      <div className={p.hero}>
        <Artwork src={album.cover} size={232} radius={14} seed={album.title} className={p.heroArt} />
        <div style={{ minWidth: 0 }}>
          <div className={p.heroKind}>Локальный альбом</div>
          <h1 className={p.heroTitle}>{album.title}</h1>
          <div className={p.heroOwner}>{album.artist}</div>
          <div className={p.heroMeta}>
            {[
              album.year ? String(album.year) : null,
              `${album.tracks.length} ${pluralRu(album.tracks.length, 'трек', 'трека', 'треков')}`,
              album.totalDuration ? formatLongDuration(album.totalDuration) : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </div>
          <div className={p.heroActions}>
            <Button variant="primary" disabled={!album.tracks.length} onClick={() => playAlbum(false)}>
              <IconPlay size={15} /> Слушать
            </Button>
            <Button variant="tinted" disabled={!album.tracks.length} onClick={() => playAlbum(true)}>
              <Shuffle size={15} strokeWidth={2.2} /> Перемешать
            </Button>
            <Button
              disabled={!album.tracks.length}
              onClick={() => useSheet.getState().open({ kind: 'local-tag-editor', tracks: album.tracks })}
            >
              <Tag size={15} strokeWidth={2.1} /> Теги альбома
            </Button>
          </div>
        </div>
      </div>
      <LocalTable tracks={album.tracks} sourceLabel={album.title} defaultSort={{ key: 'trackNumber', asc: true }} />
    </>
  )
}

function SmartPlaylistDetailView({
  playlist,
  tracks,
  onBack,
}: {
  playlist: SmartPlaylist
  tracks: Track[]
  onBack(): void
}) {
  const totalSec = useMemo(() => tracks.reduce((sum, t) => sum + (t.duration || 0), 0), [tracks])
  const cover = tracks.find((t) => t.cover?.l || t.cover?.m)?.cover?.l ?? tracks.find((t) => t.cover?.m)?.cover?.m

  const playAll = (shuffle: boolean) => {
    if (!tracks.length) return
    usePlayer.getState().playList(tracks, 0, {
      shuffle,
      source: { kind: 'list', service: 'local', label: playlist.name },
    })
  }

  return (
    <>
      <button type="button" className={s.backBtn} onClick={onBack}>
        <ArrowLeft size={14} strokeWidth={2.2} /> Все умные плейлисты
      </button>
      <div className={p.hero}>
        <Artwork src={cover} size={212} radius={14} seed={playlist.name} className={p.heroArt} />
        <div style={{ minWidth: 0 }}>
          <div className={p.heroKind}>Умный плейлист</div>
          <h1 className={p.heroTitle}>{playlist.name}</h1>
          <div className={p.heroMeta}>
            {`${tracks.length} ${pluralRu(tracks.length, 'трек', 'трека', 'треков')}${totalSec ? ` · ${formatLongDuration(totalSec)}` : ''}`}
          </div>
          <div className={s.ruleChips}>
            {playlist.rules.map((r) => (
              <span key={r.id} className={s.ruleChip}>
                {describeSmartRule(r)}
              </span>
            ))}
          </div>
          <div className={p.heroActions}>
            <Button variant="primary" disabled={!tracks.length} onClick={() => playAll(false)}>
              <IconPlay size={15} /> Слушать
            </Button>
            <Button variant="tinted" disabled={!tracks.length} onClick={() => playAll(true)}>
              <Shuffle size={15} strokeWidth={2.2} /> Перемешать
            </Button>
            {!playlist.builtin && (
              <Button onClick={() => useSheet.getState().open({ kind: 'smart-playlist-editor', playlist })}>
                <Pencil size={14} strokeWidth={2.1} /> Изменить правила
              </Button>
            )}
          </div>
        </div>
      </div>
      {tracks.length > 0 ? (
        <LocalTable tracks={tracks} sourceLabel={playlist.name} />
      ) : (
        <EmptyState
          icon={<Sparkles size={26} />}
          title="Нет подходящих треков"
          text="Измените правила умного плейлиста или поставьте оценки трекам в таблице медиатеки."
        />
      )}
    </>
  )
}

export function LocalLibrary() {
  const { tracks, folders, scanning, loaded, viewMode, ensureFirstScan, rescan, addFolder, removeFolder, setViewMode } =
    useLocalLibrary()
  const customSmart = useSmartPlaylists((x) => x.custom)
  const [filter, setFilter] = useState('')
  const [selectedAlbumKey, setSelectedAlbumKey] = useState<string | null>(null)
  const [selectedSmartId, setSelectedSmartId] = useState<string | null>(null)

  useEffect(() => {
    void ensureFirstScan()
    void useSmartPlaylists.getState().init()
  }, [ensureFirstScan])

  const filteredTracks = useMemo(() => {
    const q = filter.trim()
    return q ? tracks.filter((t) => matchesLocalFilter(t, q)) : tracks
  }, [tracks, filter])

  const albums = useMemo(() => groupLocalAlbums(filteredTracks), [filteredTracks])
  const selectedAlbum = useMemo(
    () => (selectedAlbumKey ? albums.find((a) => a.key === selectedAlbumKey) ?? null : null),
    [albums, selectedAlbumKey],
  )

  const allSmartPlaylists = useMemo(
    () => [...BUILTIN_SMART_PLAYLISTS, ...customSmart],
    [customSmart],
  )
  const smartEntries = useMemo(
    () =>
      allSmartPlaylists.map((pl) => ({
        playlist: pl,
        tracks: evaluateSmartPlaylist(pl, filteredTracks),
      })),
    [allSmartPlaylists, filteredTracks],
  )
  const selectedSmart = useMemo(
    () => (selectedSmartId ? smartEntries.find((e) => e.playlist.id === selectedSmartId) ?? null : null),
    [smartEntries, selectedSmartId],
  )

  const totalSec = useMemo(() => tracks.reduce((sum, t) => sum + (t.duration || 0), 0), [tracks])

  if (selectedAlbum) {
    return <AlbumDetailView album={selectedAlbum} onBack={() => setSelectedAlbumKey(null)} />
  }
  if (selectedSmart) {
    return (
      <SmartPlaylistDetailView
        playlist={selectedSmart.playlist}
        tracks={selectedSmart.tracks}
        onBack={() => setSelectedSmartId(null)}
      />
    )
  }

  return (
    <>
      <PageHeader
        title="Медиатека"
        subtitle={
          scanning && tracks.length === 0
            ? 'Сканируем локальные папки…'
            : tracks.length > 0
              ? `${tracks.length} ${pluralRu(tracks.length, 'трек', 'трека', 'треков')} · ${albums.length} ${pluralRu(albums.length, 'альбом', 'альбома', 'альбомов')} · ${formatLongDuration(totalSec)}`
              : 'Локальные аудиофайлы на вашем компьютере'
        }
        actions={
          <>
            <Button onClick={() => void addFolder()} disabled={scanning}>
              <FolderPlus size={15} strokeWidth={2.2} /> Добавить папку
            </Button>
            <Button variant="tinted" onClick={() => void rescan(false)} disabled={scanning || folders.length === 0}>
              <RefreshCw size={15} strokeWidth={2.2} className={scanning ? s.spin : undefined} /> Пересканировать
            </Button>
          </>
        }
      />

      {folders.length > 0 && (
        <div className={s.foldersBar} aria-label="Отслеживаемые папки">
          {folders.map((dir) => (
            <div key={dir} className={s.folderChip} title={dir}>
              <Folder size={13} strokeWidth={2.1} />
              <span className={s.folderChipText}>{dir}</span>
              <button
                type="button"
                className={s.folderRemove}
                aria-label={`Удалить папку ${dir}`}
                onClick={() => void removeFolder(dir)}
              >
                <X size={12} strokeWidth={2.4} />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className={p.toolbar}>
        <Button
          variant="primary"
          disabled={!filteredTracks.length}
          onClick={() =>
            usePlayer.getState().playList(filteredTracks, 0, {
              shuffle: false,
              source: { kind: 'list', service: 'local', label: 'Медиатека' },
            })
          }
        >
          <IconPlay size={15} /> Слушать
        </Button>
        <Button
          variant="tinted"
          disabled={!filteredTracks.length}
          onClick={() =>
            usePlayer.getState().playList(filteredTracks, 0, {
              shuffle: true,
              source: { kind: 'list', service: 'local', label: 'Медиатека' },
            })
          }
        >
          <Shuffle size={15} strokeWidth={2.2} /> Перемешать
        </Button>
        <label className={p.filter}>
          <Search size={15} strokeWidth={2.2} />
          <input
            placeholder="Поиск по трекам, артистам, формату"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            spellCheck={false}
          />
        </label>
        <div className={s.viewSwitch} role="group" aria-label="Вид медиатеки">
          <button
            type="button"
            className={s.viewBtn}
            data-active={viewMode === 'grid'}
            aria-pressed={viewMode === 'grid'}
            onClick={() => setViewMode('grid')}
          >
            <LayoutGrid size={14} strokeWidth={2.2} /> Альбомы
          </button>
          <button
            type="button"
            className={s.viewBtn}
            data-active={viewMode === 'table'}
            aria-pressed={viewMode === 'table'}
            onClick={() => setViewMode('table')}
          >
            <List size={14} strokeWidth={2.2} /> Треки
          </button>
          <button
            type="button"
            className={s.viewBtn}
            data-active={viewMode === 'smart'}
            aria-pressed={viewMode === 'smart'}
            onClick={() => setViewMode('smart')}
          >
            <Sparkles size={14} strokeWidth={2.2} /> Умные плейлисты
          </button>
        </div>
      </div>

      {(!loaded || scanning) && tracks.length === 0 ? (
        <div className={s.scanningState}>
          <Spinner size={18} />
          <span>Сканируем локальную медиатеку…</span>
        </div>
      ) : tracks.length === 0 ? (
        <EmptyState
          icon={<HardDrive size={26} />}
          title="В медиатеке пока пусто"
          text="Добавьте папку с музыкой (MP3, FLAC, WAV, OGG, M4A, AAC, OPUS) — SheltBee проиндексирует теги и обложки."
          action={
            <Button variant="primary" onClick={() => void addFolder()}>
              <FolderPlus size={15} strokeWidth={2.2} /> Добавить папку с музыкой
            </Button>
          }
        />
      ) : filteredTracks.length === 0 ? (
        <div className={p.hint}>Ничего не нашлось по запросу «{filter}»</div>
      ) : viewMode === 'grid' ? (
        <div className={s.albumGrid}>
          {albums.map((alb) => (
            <div key={alb.key} className={s.albumCard}>
              <div className={s.albumCoverWrap}>
                <button
                  type="button"
                  className={s.albumCoverBtn}
                  aria-label={alb.title}
                  onClick={() => setSelectedAlbumKey(alb.key)}
                >
                  <Artwork src={alb.cover} size="100%" radius={12} seed={alb.title} style={{ aspectRatio: '1', height: 'auto' }} />
                </button>
                <button
                  type="button"
                  className={s.albumPlayBtn}
                  aria-label={`Слушать альбом «${alb.title}»`}
                  onClick={() =>
                    usePlayer.getState().playList(alb.tracks, 0, {
                      shuffle: false,
                      source: { kind: 'list', service: 'local', label: alb.title },
                    })
                  }
                >
                  <IconPlay size={16} />
                </button>
              </div>
              <button type="button" className={s.albumTitle} onClick={() => setSelectedAlbumKey(alb.key)}>
                {alb.title}
              </button>
              <div className={s.albumSub}>
                {[alb.artist, alb.year ? String(alb.year) : null, `${alb.tracks.length} ${pluralRu(alb.tracks.length, 'трек', 'трека', 'треков')}`]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            </div>
          ))}
        </div>
      ) : viewMode === 'smart' ? (
        <div className={s.smartSection}>
          <div className={s.smartHead}>
            <div className={s.smartLead}>Автоматические подборки по правилам в стиле MusicBee</div>
            <Button variant="primary" onClick={() => useSheet.getState().open({ kind: 'smart-playlist-editor' })}>
              <Plus size={15} strokeWidth={2.2} /> Создать умный плейлист
            </Button>
          </div>
          <div className={s.smartGrid}>
            {smartEntries.map(({ playlist: pl, tracks: matched }) => {
              const cover = matched.find((t) => t.cover?.m || t.cover?.s)?.cover?.m
              return (
                <div key={pl.id} className={s.smartCard} onClick={() => setSelectedSmartId(pl.id)}>
                  <div className={s.smartCardTop}>
                    <Artwork src={cover} size={56} radius={10} seed={pl.name} />
                    <div className={s.smartCardMeta}>
                      <div className={s.smartCardTitle}>{pl.name}</div>
                      <div className={s.smartCardSub}>
                        {matched.length} {pluralRu(matched.length, 'трек', 'трека', 'треков')} ·{' '}
                        {pl.builtin ? 'Пресет' : 'Свои правила'}
                      </div>
                    </div>
                  </div>
                  <div className={s.ruleChips}>
                    {pl.rules.slice(0, 2).map((r) => (
                      <span key={r.id} className={s.ruleChip}>
                        {describeSmartRule(r)}
                      </span>
                    ))}
                  </div>
                  <div className={s.smartCardActions} onClick={(e) => e.stopPropagation()}>
                    <Button
                      variant="tinted"
                      disabled={matched.length === 0}
                      onClick={() =>
                        usePlayer.getState().playList(matched, 0, {
                          shuffle: false,
                          source: { kind: 'list', service: 'local', label: pl.name },
                        })
                      }
                    >
                      <IconPlay size={13} /> Играть
                    </Button>
                    {!pl.builtin && (
                      <>
                        <IconButton
                          size={28}
                          label="Редактировать правила"
                          onClick={() => useSheet.getState().open({ kind: 'smart-playlist-editor', playlist: pl })}
                        >
                          <Pencil size={13} />
                        </IconButton>
                        <IconButton
                          size={28}
                          label="Удалить плейлист"
                          onClick={() => useSmartPlaylists.getState().deletePlaylist(pl.id)}
                        >
                          <Trash2 size={13} />
                        </IconButton>
                      </>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      ) : (
        <LocalTable tracks={filteredTracks} sourceLabel="Медиатека" defaultSort={{ key: 'trackNumber', asc: true }} />
      )}
    </>
  )
}
