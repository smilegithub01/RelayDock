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
      <strong>添加到主屏幕</strong>
      {ios ? <p>在 Safari 中点分享，然后选择“添加到主屏幕”。</p> : <p>把 RelayDock 放到主屏幕，打开更快。</p>}
    </div>
    {deferred && <button className="primary" onClick={() => void install()}>安装</button>}
    <button className="install-dismiss" aria-label="关闭安装提示" onClick={dismiss}>稍后</button>
  </aside>
}
