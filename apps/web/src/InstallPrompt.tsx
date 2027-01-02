import { useI18n } from './i18n'
import { Download, Share } from 'lucide-react'
import { useEffect, useState } from 'react'

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
}

const dismissedKey = 'relaydock.install-dismissed'

function wasDismissed() {
  try { return window.localStorage.getItem(dismissedKey) === '1' }
  catch { return false }
}

function isStandalone() {
  const safariStandalone = (navigator as Navigator & { standalone?: boolean }).standalone
  return safariStandalone === true || window.matchMedia?.('(display-mode: standalone)').matches === true
}

function isIosSafari() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) && !('MSStream' in window)
}

export function InstallPrompt() {
  const { t } = useI18n()
  const [deferred, setDeferred] = useState<InstallPromptEvent>()
  const [ios, setIos] = useState(false)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    if (isStandalone() || wasDismissed()) return
    setIos(isIosSafari())
    const onBeforeInstall = (event: Event) => {
      event.preventDefault()
      setDeferred(event as InstallPromptEvent)
      setVisible(true)
    }
    window.addEventListener('beforeinstallprompt', onBeforeInstall)
    if (isIosSafari()) setVisible(true)
    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall)
  }, [])

  if (!visible) return null
  function dismiss() {
    try { window.localStorage.setItem(dismissedKey, '1') } catch { /* private browsing */ }
    setVisible(false)
  }
  async function install() {
    if (!deferred) return
    await deferred.prompt()
    await deferred.userChoice
    setDeferred(undefined)
    setVisible(false)
  }
  return <aside className="install-prompt panel" role="status">
    <div className="install-icon" aria-hidden="true">{ios ? <Share size={17}/> : <Download size={17}/>}</div>
    <div className="grow">
      <strong>{t('homeScreen')}</strong>
      {ios ? <p>{t('safariHint')}</p> : <p>{t('installHint')}</p>}
    </div>
    {deferred && <button className="primary" onClick={() => void install()}>{t('install')}</button>}
    <button className="install-dismiss" aria-label={t('dismissInstall')} onClick={dismiss}>{t('later')}</button>
  </aside>
}
