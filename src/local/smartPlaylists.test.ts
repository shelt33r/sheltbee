import { describe, expect, test } from 'vitest'
import type { Track } from '../vk/models'
import { BUILTIN_SMART_PLAYLISTS, evaluateSmartPlaylist, type SmartPlaylist } from './smartPlaylists'

const NOW = 1_750_000_000_000
const DAY_MS = 86_400_000

const SAMPLE_TRACKS: Track[] = [
  {
    service: 'local',
    id: 1,
    ownerId: 0,
    key: 'local_1',
    artist: 'Burial',
    title: 'Archangel',
    duration: 240,
    urlFetchedAt: 0,
    explicit: false,
    artists: [{ name: 'Burial' }],
    playable: true,
    hasLyrics: false,
    liked: false,
    genre: 'Electronic',
    codec: 'FLAC',
    year: 2007,
    rating: 5,
    playCount: 12,
    addedAt: NOW - 5 * DAY_MS,
  },
  {
    service: 'local',
    id: 2,
    ownerId: 0,
    key: 'local_2',
    artist: 'Boards of Canada',
    title: 'Roygbiv',
    duration: 150,
    urlFetchedAt: 0,
    explicit: false,
    artists: [{ name: 'Boards of Canada' }],
    playable: true,
    hasLyrics: false,
    liked: false,
    genre: 'IDM',
    codec: 'MP3',
    year: 1998,
    rating: 4,
    playCount: 4,
    addedAt: NOW - 45 * DAY_MS,
  },
  {
    service: 'local',
    id: 3,
    ownerId: 0,
    key: 'local_3',
    artist: 'Daft Punk',
    title: 'Giorgio by Moroder',
    duration: 544,
    urlFetchedAt: 0,
    explicit: false,
    artists: [{ name: 'Daft Punk' }],
    playable: true,
    hasLyrics: false,
    liked: false,
    genre: 'Electronic',
    codec: 'WAV',
    year: 2013,
    rating: 2,
    playCount: 1,
    addedAt: NOW - 2 * DAY_MS,
  },
]

describe('Smart Playlists rule evaluation', () => {
  test('evaluates built-in presets accurately', () => {
    const fav = BUILTIN_SMART_PLAYLISTS.find((p) => p.id === 'builtin_favorites')!
    expect(evaluateSmartPlaylist(fav, SAMPLE_TRACKS, NOW).map((t) => t.key)).toEqual(['local_1', 'local_2'])

    const recent = BUILTIN_SMART_PLAYLISTS.find((p) => p.id === 'builtin_recent')!
    expect(evaluateSmartPlaylist(recent, SAMPLE_TRACKS, NOW).map((t) => t.key)).toEqual(['local_3', 'local_1'])

    const lossless = BUILTIN_SMART_PLAYLISTS.find((p) => p.id === 'builtin_lossless')!
    expect(evaluateSmartPlaylist(lossless, SAMPLE_TRACKS, NOW).map((t) => t.key)).toEqual(['local_1', 'local_3'])

    const top = BUILTIN_SMART_PLAYLISTS.find((p) => p.id === 'builtin_top')!
    expect(evaluateSmartPlaylist(top, SAMPLE_TRACKS, NOW).map((t) => t.key)).toEqual(['local_1', 'local_2'])
  })

  test('supports all/any match modes, numeric comparisons, text contains, sorting, and limits', () => {
    const customAll: SmartPlaylist = {
      id: 'c1',
      name: 'Modern Electronic',
      matchMode: 'all',
      rules: [
        { id: '1', field: 'genre', op: 'contains', value: 'electr' },
        { id: '2', field: 'year', op: 'gte', value: '2010' },
      ],
    }
    expect(evaluateSmartPlaylist(customAll, SAMPLE_TRACKS, NOW).map((t) => t.key)).toEqual(['local_3'])

    const customAnyLimited: SmartPlaylist = {
      id: 'c2',
      name: 'Short or High Rated',
      matchMode: 'any',
      rules: [
        { id: '1', field: 'duration', op: 'lte', value: '180' },
        { id: '2', field: 'rating', op: 'equals', value: '5' },
      ],
      sortBy: 'duration',
      sortDir: 'asc',
      limit: 1,
    }
    expect(evaluateSmartPlaylist(customAnyLimited, SAMPLE_TRACKS, NOW).map((t) => t.key)).toEqual(['local_2'])
  })
})
