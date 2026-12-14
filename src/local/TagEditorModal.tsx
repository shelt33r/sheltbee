import { ImagePlus, Trash2 } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { useSheet, type SheetRequest } from '../app/sheetStore'
import { toast } from '../app/toast'
import { Artwork } from '../components/Artwork'
import { Button, Spinner } from '../components/controls'
import { pluralRu } from '../lib/format'
import { invoke, isTauri } from '../lib/tauri'
import type { Track } from '../vk/models'
import { useLocalLibrary } from './store'
import s from './TagEditorModal.module.css'
import { localAssetUrl, type TagUpdates } from './types'

function sharedString(tracks: Track[], pick: (t: Track) => string | undefined): { value: string; mixed: boolean } {
  if (tracks.length === 0) return { value: '', mixed: false }
  const first = (pick(tracks[0]!) ?? '').trim()
  for (let i = 1; i < tracks.length; i++) {
    const v = (pick(tracks[i]!) ?? '').trim()
    if (v !== first) return { value: '', mixed: true }
  }
  return { value: first, mixed: false }
}

function sharedNumber(tracks: Track[], pick: (t: Track) => number | undefined): { value: string; mixed: boolean } {
  if (tracks.length === 0) return { value: '', mixed: false }
  const first = pick(tracks[0]!)
  for (let i = 1; i < tracks.length; i++) {
    if (pick(tracks[i]!) !== first) return { value: '', mixed: true }
  }
  return { value: first && first > 0 ? String(first) : '', mixed: false }
}

export function TagEditorBody({ req }: { req: Extract<SheetRequest, { kind: 'local-tag-editor' }> }) {
  const close = useSheet((x) => x.close)
  const tracks = req.tracks.filter((t) => Boolean(t.localPath))
  const isBatch = tracks.length > 1
  const single = tracks.length === 1 ? tracks[0]! : null

  const initTitle = sharedString(tracks, (t) => t.title)
  const initArtist = sharedString(tracks, (t) => t.artist)
  const initAlbum = sharedString(tracks, (t) => t.album?.title)
  const initAlbumArtist = sharedString(tracks, (t) => t.albumArtist)
  const initGenre = sharedString(tracks, (t) => t.genre)
  const initYear = sharedNumber(tracks, (t) => t.year)
  const initTrackNum = sharedNumber(tracks, (t) => t.trackNumber)

  const [title, setTitle] = useState(initTitle.value)
  const [artist, setArtist] = useState(initArtist.value)
  const [album, setAlbum] = useState(initAlbum.value)
  const [albumArtist, setAlbumArtist] = useState(initAlbumArtist.value)
  const [genre, setGenre] = useState(initGenre.value)
  const [year, setYear] = useState(initYear.value)
  const [trackNumber, setTrackNumber] = useState(initTrackNum.value)
  const [lyrics, setLyrics] = useState('')
  const [lyricsLoaded, setLyricsLoaded] = useState(false)

  const [dirty, setDirty] = useState<Record<string, boolean>>({})
  const [pickedCoverPath, setPickedCoverPath] = useState<string | null>(null)
  const [removeCover, setRemoveCover] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!single?.localPath || !isTauri()) {
      setLyricsLoaded(true)
      return
    }
    let alive = true
    void invoke<string | null>('local_read_embedded_lyrics', { localPath: single.localPath })
      .then((res) => {
        if (alive && res) setLyrics(res)
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setLyricsLoaded(true)
      })
    return () => {
      alive = false
    }
  }, [single?.localPath])

  const markDirty = (key: string) => setDirty((d) => (d[key] ? d : { ...d, [key]: true }))

  const pickCover = async () => {
    if (!isTauri()) {
      toast('Выбор обложки доступен в настольном приложении', 'info')
      return
    }
    const { open } = await import('@tauri-apps/plugin-dialog')
    const picked = await open({
      directory: false,
      multiple: false,
      title: 'Выбрать обложку альбома',
      filters: [{ name: 'Изображения', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] }],
    })
    if (!picked || Array.isArray(picked)) return
    setPickedCoverPath(picked)
    setRemoveCover(false)
  }

  const previewCover = removeCover
    ? undefined
    : pickedCoverPath
      ? localAssetUrl(pickedCoverPath)
      : tracks.find((t) => t.cover?.l || t.cover?.m || t.cover?.s)?.cover?.l ??
        tracks.find((t) => t.cover?.m || t.cover?.s)?.cover?.m

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const paths = tracks.map((t) => t.localPath!).filter(Boolean)
    if (!paths.length) {
      setError('Локальные файлы не найдены')
      return
    }

    const updates: TagUpdates = {}
    if (!isBatch || dirty.title) updates.title = title
    if (!isBatch || dirty.artist) updates.artist = artist
    if (!isBatch || dirty.album) updates.album = album
    if (!isBatch || dirty.albumArtist) updates.albumArtist = albumArtist
    if (!isBatch || dirty.genre) updates.genre = genre

    if (!isBatch || dirty.year) {
      const yTrim = year.trim()
      if (!yTrim) {
        updates.clearYear = true
      } else {
        const parsed = Number.parseInt(yTrim, 10)
        if (!Number.isFinite(parsed) || parsed < 1000 || parsed > 2999) {
          setError('Укажите корректный год (например, 2024)')
          return
        }
        updates.year = parsed
      }
    }

    if (!isBatch || dirty.trackNumber) {
      const nTrim = trackNumber.trim()
      if (!nTrim) {
        updates.clearTrackNumber = true
      } else {
        const parsed = Number.parseInt(nTrim, 10)
        if (!Number.isFinite(parsed) || parsed < 1 || parsed > 9999) {
          setError('Укажите корректный номер трека')
          return
        }
        updates.trackNumber = parsed
      }
    }

    if ((!isBatch && dirty.lyrics) || (isBatch && dirty.lyrics)) {
      updates.lyrics = lyrics
    }
    if (removeCover) {
      updates.removeCover = true
    } else if (pickedCoverPath) {
      updates.coverImagePath = pickedCoverPath
    }

    setBusy(true)
    setError('')
    try {
      await useLocalLibrary.getState().updateTrackTags(paths, updates)
      toast(
        isBatch ? `Теги обновлены для ${paths.length} ${pluralRu(paths.length, 'трека', 'треков', 'треков')}` : 'Теги и обложка сохранены',
        'added',
      )
      close()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  return (
    <form className={s.form} onSubmit={submit}>
      <div className={s.header}>
        <div>
          <h2 className={s.title}>
            {isBatch
              ? `Редактировать теги · ${tracks.length} ${pluralRu(tracks.length, 'трек', 'трека', 'треков')}`
              : 'Свойства и теги'}
          </h2>
          <p className={s.subtitle} title={single?.localPath ?? undefined}>
            {single?.localPath ?? 'Изменённые поля запишутся во все выбранные аудиофайлы'}
          </p>
        </div>
      </div>

      <div className={s.coverSection}>
        <div className={s.coverPreview}>
          <Artwork src={previewCover} size={112} radius={14} seed={single?.key ?? 'batch'} />
        </div>
        <div className={s.coverActions}>
          <div className={s.coverHint}>Обложка альбома (встраивается в файл)</div>
          <div className={s.coverBtns}>
            <Button onClick={() => void pickCover()} disabled={busy}>
              <ImagePlus size={14} strokeWidth={2.1} /> Выбрать картинку…
            </Button>
            {(previewCover || !removeCover) && (
              <Button
                variant="danger"
                disabled={busy}
                onClick={() => {
                  setPickedCoverPath(null)
                  setRemoveCover(true)
                }}
              >
                <Trash2 size={14} strokeWidth={2.1} /> Удалить
              </Button>
            )}
          </div>
        </div>
      </div>

      <div className={s.grid}>
        <label className={s.field}>
          <span className={s.label}>Название</span>
          <input
            className={s.input}
            value={title}
            placeholder={initTitle.mixed ? '<Несколько значений>' : 'Название трека'}
            onChange={(e) => {
              markDirty('title')
              setTitle(e.target.value)
            }}
          />
        </label>

        <label className={s.field}>
          <span className={s.label}>Исполнитель</span>
          <input
            className={s.input}
            value={artist}
            placeholder={initArtist.mixed ? '<Несколько значений>' : 'Исполнитель'}
            onChange={(e) => {
              markDirty('artist')
              setArtist(e.target.value)
            }}
          />
        </label>

        <label className={s.field}>
          <span className={s.label}>Альбом</span>
          <input
            className={s.input}
            value={album}
            placeholder={initAlbum.mixed ? '<Несколько значений>' : 'Название альбома'}
            onChange={(e) => {
              markDirty('album')
              setAlbum(e.target.value)
            }}
          />
        </label>

        <label className={s.field}>
          <span className={s.label}>Исполнитель альбома</span>
          <input
            className={s.input}
            value={albumArtist}
            placeholder={initAlbumArtist.mixed ? '<Несколько значений>' : 'Исполнитель альбома'}
            onChange={(e) => {
              markDirty('albumArtist')
              setAlbumArtist(e.target.value)
            }}
          />
        </label>

        <label className={s.field}>
          <span className={s.label}>Жанр</span>
          <input
            className={s.input}
            value={genre}
            placeholder={initGenre.mixed ? '<Несколько значений>' : 'Жанр'}
            onChange={(e) => {
              markDirty('genre')
              setGenre(e.target.value)
            }}
          />
        </label>

        <div className={s.rowPair}>
          <label className={s.field}>
            <span className={s.label}>Год</span>
            <input
              className={s.input}
              inputMode="numeric"
              value={year}
              placeholder={initYear.mixed ? 'Разные' : '2025'}
              onChange={(e) => {
                markDirty('year')
                setYear(e.target.value)
              }}
            />
          </label>
          <label className={s.field}>
            <span className={s.label}>Номер #</span>
            <input
              className={s.input}
              inputMode="numeric"
              value={trackNumber}
              placeholder={initTrackNum.mixed ? 'Разные' : '1'}
              onChange={(e) => {
                markDirty('trackNumber')
                setTrackNumber(e.target.value)
              }}
            />
          </label>
        </div>
      </div>

      <label className={s.field}>
        <span className={s.label}>
          Текст песни (встроенный тег){!lyricsLoaded && single ? ' · загрузка…' : ''}
        </span>
        <textarea
          className={s.textarea}
          value={lyrics}
          placeholder={isBatch ? 'Оставьте пустым, чтобы не менять тексты выбранных треков' : 'Текст или LRC-таймкоды'}
          onChange={(e) => {
            markDirty('lyrics')
            setLyrics(e.target.value)
          }}
        />
      </label>

      {error && <p className={s.error}>{error}</p>}

      <div className={s.actions}>
        <Button onClick={close} disabled={busy}>
          Отмена
        </Button>
        <Button variant="primary" type="submit" disabled={busy}>
          {busy ? <Spinner size={15} /> : 'Сохранить теги'}
        </Button>
      </div>
    </form>
  )
}
