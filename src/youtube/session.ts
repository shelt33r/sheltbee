import { create } from 'zustand'
import { queryClient } from '../app/queryClient'
import { invoke, isTauri, listen } from '../lib/tauri'
import type { YtPhase, YtStatus, YtUser } from './types'

interface YtSessionState {
  phase: YtPhase
  user: YtUser | null
  loginOpen: boolean
  error: string | null
  refresh(): Promise<void>
  login(): Promise<void>
  cancelLogin(): Promise<void>
  logout(): Promise<void>
}

export const useYtSession = create<YtSessionState>((set) => ({
  phase: 'checking',
  user: null,
  loginOpen: false,
  error: null,
  async refresh() {
    if (!isTauri()) {
      set({ phase: 'signed-out', user: null })
      return
    }
    try {
      const st = await invoke<YtStatus>('yt_status')
      set({ phase: st.state, user: st.user ?? null })
    } catch {
      set({ phase: 'signed-out', user: null })
    }
  },
  async login() {
    if (!isTauri()) {
      set({ error: 'Вход в YouTube доступен в настольном приложении SheltBee' })
      return
    }
    set({ loginOpen: true, error: null })
    try {
      await invoke('yt_login')
    } catch (e) {
      set({
        loginOpen: false,
        error: e instanceof Error ? e.message : String(e),
      })
    }
  },
  async cancelLogin() {
    if (isTauri()) {
      await invoke('yt_login_cancel').catch(() => {})
    }
    set({ loginOpen: false })
  },
  async logout() {
    if (isTauri()) {
      await invoke('yt_logout').catch(() => {})
    }
    queryClient.removeQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('yt-') })
    set({ phase: 'signed-out', user: null, loginOpen: false, error: null })
  },
}))

let initialized = false

export async function initYtSession(): Promise<void> {
  if (initialized) return
  initialized = true
  if (!isTauri()) {
    useYtSession.setState({ phase: 'signed-out', user: null })
    return
  }
  await listen<YtStatus>('youtube:status', (e) => {
    if (!e.payload) return
    const prevPhase = useYtSession.getState().phase
    useYtSession.setState({
      phase: e.payload.state,
      user: e.payload.user ?? null,
      ...(e.payload.state === 'signed-in' ? { loginOpen: false, error: null } : {}),
    })
    if (e.payload.state === 'signed-in' && prevPhase !== 'signed-in') {
      void queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('yt-') })
    }
  }).catch(() => {})
  await listen<{ open?: boolean }>('youtube:login-state', (e) => {
    if (!e.payload) return
    useYtSession.setState({ loginOpen: Boolean(e.payload.open) })
  }).catch(() => {})
  await useYtSession.getState().refresh()
}
