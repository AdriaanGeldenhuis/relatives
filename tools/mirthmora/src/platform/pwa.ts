type OfflineOptions = {
  canUpdate: () => boolean
  onUpdateReady: () => void
  onError?: (error: unknown) => void
}

let registration: ServiceWorkerRegistration | undefined
let options: OfflineOptions | undefined
let requestedActivation = false
let refreshPending = false

export async function registerOfflineSupport(offlineOptions: OfflineOptions): Promise<void> {
  const nativeShell = (window as Window & {
    Capacitor?: { isNativePlatform?: () => boolean }
  }).Capacitor?.isNativePlatform?.()
  if (!import.meta.env.PROD || !('serviceWorker' in navigator) || nativeShell) return
  if (options) return

  options = offlineOptions
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!requestedActivation) return
    requestedActivation = false
    refreshPending = true
    if (!applyReadyUpdate()) offlineOptions.onUpdateReady()
  })

  const base = new URL(import.meta.env.BASE_URL, window.location.href)
  try {
    registration = await navigator.serviceWorker.register(new URL('service-worker.js', base), {
      scope: base.pathname,
      updateViaCache: 'none',
    })
    const readyUpdate = () => {
      if (registration?.waiting && navigator.serviceWorker.controller) offlineOptions.onUpdateReady()
    }
    const watch = (worker: ServiceWorker | null) => {
      if (!worker) return
      const onStateChange = () => {
        if (worker.state === 'installing') return
        worker.removeEventListener('statechange', onStateChange)
        if (worker.state === 'redundant') offlineOptions.onError?.(new Error('Offline resources could not be prepared.'))
        if (worker.state === 'installed') readyUpdate()
      }
      worker.addEventListener('statechange', onStateChange)
    }
    watch(registration.installing)
    registration.addEventListener('updatefound', () => watch(registration?.installing ?? null))
    readyUpdate()
  } catch (error) {
    offlineOptions.onError?.(error)
  }
}

export function applyReadyUpdate(): boolean {
  if (options?.canUpdate() !== true) return false
  if (refreshPending) {
    window.location.reload()
    return true
  }
  const waitingWorker = registration?.waiting
  if (!waitingWorker) return false
  requestedActivation = true
  waitingWorker.postMessage({ type: 'MIRTHMORA_ACTIVATE' })
  return true
}
