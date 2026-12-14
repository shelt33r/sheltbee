import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, test, vi } from 'vitest'

const playerMocks = vi.hoisted(() => ({
  playList: vi.fn(),
}))

vi.mock('../player/store', () => ({
  usePlayer: Object.assign(() => null, {
    getState: () => ({
      current: null,
      isPlaying: false,
      playList: playerMocks.playList,
      updateTrack: vi.fn(),
    }),
  }),
}))

import { normalizeTrackForSongLyrics } from '../app/lyrics'
import { ServiceRail } from '../app/ServiceRail'
import { useSession } from '../app/session'
import { useUi } from '../app/ui'
import { SettingsPage } from '../pages/Settings'
import { YtHome, YtSearchPage, YtYouPage } from '../pages/yt/YtPages'
import { playYouTubeTracks } from '../pages/yt/YtVideoCard'
import { useScSession } from '../sc/session'
import { useSpotifySession } from '../spotify/session'
import { DEFAULT_YT_SEARCH_FILTERS, extractVideoId, isDefaultYtSearchFilters, ytSearchFilterArgs } from './api'
import { useYtLocal } from './localStore'
import { cleanYouTubeChannelName, ytCaptionsToLyrics, ytVideoToTrack } from './normalize'
import { useYtSession } from './session'
import { resolveVideoStageKeyAction } from './videoShortcuts'

function setSsrState<T extends object>(
  store: { getInitialState(): T; setState(partial: Partial<T>): void },
  patch: Partial<T>,
) {
  store.setState(patch)
  Object.assign(store.getInitialState(), patch)
}

describe('YouTube normalization, lyrics cleaning, captions, Queue stage launch, and strict auth gate', () => {
  beforeEach(() => {
    setSsrState(useYtLocal, { history: [], watchLater: [], liked: [] })
    setSsrState(useYtSession, { phase: 'signed-out', user: null, loginOpen: false, error: null })
    setSsrState(useUi, { nowPlaying: false, tab: 'lyrics', fullscreen: false })
  })

  test('ytVideoToTrack builds a playable YouTube Track with 16:9 metadata', () => {
    const track = ytVideoToTrack({
      id: 'dQw4w9WgXcQ',
      title: 'Rick Astley - Never Gonna Give You Up (Official Video) [4K]',
      channelName: 'RickAstleyVEVO',
      channelId: 'UCuAXFkgsw1L7xaCfnd5JJOw',
      channelAvatar: 'https://yt3.ggpht.com/avatar.jpg',
      durationSec: 213,
      viewsText: '1,5 млрд просмотров',
      publishedText: '14 лет назад',
      thumbnail: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hq720.jpg',
      isLive: false,
    })

    expect(track.service).toBe('youtube')
    expect(track.youtubeId).toBe('dQw4w9WgXcQ')
    expect(track.key).toBe('yt_dQw4w9WgXcQ')
    expect(track.playable).toBe(true)
    expect(extractVideoId(track)).toBe('dQw4w9WgXcQ')
    expect(track.permalink).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
  })

  test('cleanYouTubeChannelName and normalizeTrackForSongLyrics strip Topic, VEVO, and video tags', () => {
    expect(cleanYouTubeChannelName('Платина - Topic')).toBe('Платина')
    expect(cleanYouTubeChannelName('RickAstleyVEVO')).toBe('Rick Astley')

    const raw = ytVideoToTrack({
      id: 'abc123XYZ89',
      title: 'Платина — Санта Клаус (Официальный клип) [4K]',
      channelName: 'Платина - Topic',
      durationSec: 185,
      thumbnail: '',
      isLive: false,
    })
    const cleaned = normalizeTrackForSongLyrics(raw)
    expect(cleaned.artist).toBe('Платина')
    expect(cleaned.title).toBe('Платина — Санта Клаус')
  })

  test('ytCaptionsToLyrics maps millisecond line and word timings for AnimatedLyrics', () => {
    const lyrics = ytCaptionsToLyrics(
      [
        {
          startMs: 1200,
          endMs: 3600,
          text: 'Привет мир',
          words: [
            { startMs: 1200, endMs: 2100, text: 'Привет' },
            { startMs: 2150, endMs: 3600, text: 'мир' },
          ],
        },
      ],
      'Русский',
    )

    expect(lyrics).not.toBeNull()
    expect(lyrics?.synced).toBe(true)
    expect(lyrics?.source).toBe('youtube')
    expect(lyrics?.credits).toContain('Субтитры YouTube')
    expect(lyrics?.lines[0]).toEqual({
      begin: 1200,
      end: 3600,
      text: 'Привет мир',
      words: [
        { begin: 1200, end: 2100, text: 'Привет' },
        { begin: 2150, end: 3600, text: 'мир' },
      ],
    })
  })

  test('playYouTubeTracks starts mix queue and opens NowPlaying on the Далее (queue) tab', () => {
    playerMocks.playList.mockReset()
    const sample = ytVideoToTrack({
      id: 'abc123XYZ89',
      title: 'Test Clip',
      channelName: 'Test Channel',
      durationSec: 190,
      thumbnail: '',
      isLive: false,
    })

    playYouTubeTracks([sample], 0, 'YouTube · Музыка')

    expect(playerMocks.playList).toHaveBeenCalledWith([sample], 0, {
      shuffle: false,
      source: {
        kind: 'mix',
        service: 'youtube',
        seed: 'abc123XYZ89',
        label: 'YouTube · Музыка',
      },
    })
    expect(useUi.getState().nowPlaying).toBe(true)
    expect(useUi.getState().tab).toBe('queue')
  })

  test('useYtLocal tracks local watch history, Watch Later, and liked videos', () => {
    const sample = ytVideoToTrack({
      id: 'xyz987ABC12',
      title: 'Local Test Video',
      channelName: 'Channel',
      durationSec: 120,
      thumbnail: '',
      isLive: false,
    })

    useYtLocal.getState().recordWatch(sample)
    expect(useYtLocal.getState().history).toHaveLength(1)

    expect(useYtLocal.getState().toggleWatchLaterLocal(sample)).toBe(true)
    expect(useYtLocal.getState().isInWatchLater(sample.key)).toBe(true)
    expect(useYtLocal.getState().toggleWatchLaterLocal(sample)).toBe(false)
    expect(useYtLocal.getState().isInWatchLater(sample.key)).toBe(false)

    useYtLocal.getState().setLikedLocal(sample, true)
    expect(useYtLocal.getState().isLikedLocal(sample.key)).toBe(true)
  })

  test('YouTube home/search work autonomously in guest mode while personal tabs prompt in-app sign-in', () => {
    const qc = new QueryClient()

    setSsrState(useYtSession, { phase: 'signed-out', user: null, loginOpen: false, error: null })
    const homeHtml = renderToStaticMarkup(
      createElement(QueryClientProvider, { client: qc }, createElement(YtHome)),
    )
    expect(homeHtml).toContain('Категории YouTube')
    expect(homeHtml).toContain('Войти в YouTube')
    expect(homeHtml).not.toContain('Установить расширение')

    const searchHtml = renderToStaticMarkup(
      createElement(QueryClientProvider, { client: qc }, createElement(YtSearchPage, { q: 'rock' })),
    )
    expect(searchHtml).toContain('Поиск в YouTube')

    const channelHtml = renderToStaticMarkup(
      createElement(QueryClientProvider, { client: qc }, createElement(YtYouPage, { tab: 'channel' })),
    )
    expect(channelHtml).toContain('data-service="youtube"')
    expect(channelHtml).toContain('Войти в YouTube')
    expect(channelHtml).not.toContain('Установить расширение')

    const historyHtml = renderToStaticMarkup(
      createElement(QueryClientProvider, { client: qc }, createElement(YtYouPage, { tab: 'history' })),
    )
    expect(historyHtml).toContain('История')

    const railHtml = renderToStaticMarkup(createElement(ServiceRail))
    expect(railHtml).toContain('title="YouTube (гостевой режим)"')

    setSsrState(useSession, { phase: 'none', user: null, loggingIn: false, browserPending: false, error: null })
    setSsrState(useScSession, { phase: 'signed-out', user: null, signingIn: false, browserPending: false, error: null })
    setSsrState(useSpotifySession, { phase: 'signed-out', user: null, loginOpen: false, loginPending: false, browserPending: false, error: null })

    const settingsHtml = renderToStaticMarkup(
      createElement(QueryClientProvider, { client: qc }, createElement(SettingsPage)),
    )
    expect(settingsHtml).toContain('Без аккаунта · поиск и воспроизведение доступны')
    expect(settingsHtml).toContain('Войти в YouTube')
    expect(settingsHtml).toContain('Alcyrel Мост')
    expect(settingsHtml).toContain('Установить')
    expect(settingsHtml).toContain('Синхронизировать')
    expect(settingsHtml).not.toContain('Chrome Web Store')
    expect(settingsHtml).not.toContain('127.0.0.1')
  })

  test('ytSearchFilterArgs maps UI filters to backend args and drops defaults', () => {
    expect(ytSearchFilterArgs(DEFAULT_YT_SEARCH_FILTERS)).toEqual({
      sort: null,
      uploadDate: null,
      duration: null,
      itemType: null,
    })
    expect(isDefaultYtSearchFilters(DEFAULT_YT_SEARCH_FILTERS)).toBe(true)
    const custom = { sort: 'views', uploadDate: 'month', duration: 'medium', itemType: 'video' } as const
    expect(ytSearchFilterArgs(custom)).toEqual({
      sort: 'views',
      uploadDate: 'month',
      duration: 'medium',
      itemType: 'video',
    })
    expect(isDefaultYtSearchFilters(custom)).toBe(false)
  })

  test('useYtLocal remembers optimistic channel subscription state', () => {
    useYtLocal.getState().setChannelSubscribedLocal('UCuAXFkgsw1L7xaCfnd5JJOw', true)
    expect(useYtLocal.getState().subscribedChannels['UCuAXFkgsw1L7xaCfnd5JJOw']).toBe(true)
    useYtLocal.getState().setChannelSubscribedLocal('UCuAXFkgsw1L7xaCfnd5JJOw', false)
    expect(useYtLocal.getState().subscribedChannels['UCuAXFkgsw1L7xaCfnd5JJOw']).toBe(false)
  })

  test('useYtLocal toggles audioOnly static preview mode and videoShortcuts maps A/Ф keys', () => {
    useYtLocal.getState().setAudioOnly(false)
    expect(useYtLocal.getState().audioOnly).toBe(false)
    expect(useYtLocal.getState().toggleAudioOnly()).toBe(true)
    expect(useYtLocal.getState().audioOnly).toBe(true)
    expect(useYtLocal.getState().toggleAudioOnly()).toBe(false)
    expect(useYtLocal.getState().audioOnly).toBe(false)

    expect(resolveVideoStageKeyAction({ key: 'a' })).toBe('audio-only')
    expect(resolveVideoStageKeyAction({ key: 'A' })).toBe('audio-only')
    expect(resolveVideoStageKeyAction({ key: 'ф' })).toBe('audio-only')
    expect(resolveVideoStageKeyAction({ key: 'Ф' })).toBe('audio-only')
    expect(resolveVideoStageKeyAction({ key: 'a', target: { tagName: 'INPUT' } })).toBeNull()
  })
})
