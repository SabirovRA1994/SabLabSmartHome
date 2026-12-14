import { useEffect } from 'react'

type WakeLockSentinelLike = {
  released: boolean
  release: () => Promise<void>
  addEventListener: (type: 'release', listener: () => void) => void
}

type WakeLockNavigator = Navigator & {
  wakeLock?: {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>
  }
}

export function useScreenWakeLock(enabled: boolean) {
  useEffect(() => {
    if (!enabled) {
      return
    }

    const wakeLock = (navigator as WakeLockNavigator).wakeLock
    if (!wakeLock) {
      return
    }

    let cancelled = false
    let sentinel: WakeLockSentinelLike | null = null

    async function acquire() {
      if (cancelled || document.visibilityState !== 'visible') {
        return
      }
      if (sentinel && !sentinel.released) {
        return
      }
      try {
        sentinel = await wakeLock.request('screen')
        sentinel.addEventListener('release', () => {
          if (!cancelled && document.visibilityState === 'visible') {
            void acquire()
          }
        })
      } catch {
        // Safari sometimes needs a tap after install; next pointerdown retries.
      }
    }

    void acquire()

    function onVisible() {
      if (document.visibilityState === 'visible') {
        void acquire()
      }
    }

    function onPointer() {
      void acquire()
    }

    document.addEventListener('visibilitychange', onVisible)
    document.addEventListener('pointerdown', onPointer)

    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisible)
      document.removeEventListener('pointerdown', onPointer)
      if (sentinel && !sentinel.released) {
        void sentinel.release()
      }
    }
  }, [enabled])
}
