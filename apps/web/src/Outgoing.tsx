import { useI18n } from './i18n'
import { useLayoutEffect, useRef, useState } from 'react'
import { RotateCw } from 'lucide-react'

export function Bubble({ text }: { text: string }) {
  const { t } = useI18n()
  const ref = useRef<HTMLParagraphElement>(null)
  const [long, setLong] = useState(text.split('\n').length > 6)
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    const p = ref.current!
    const check = () => setLong(p.scrollHeight > 144 || text.split('\n').length > 6)
    check()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(check)
    observer.observe(p)
    return () => observer.disconnect()
  }, [text])
  return <div className="bubble">
    <p ref={ref} className={open ? '' : 'clamped'}>{text}</p>
    {long && <button aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t('collapse') : t('expand')}</button>}
  </div>
}

export function Outgoing({ prompt, error, retry }: { prompt: string; error?: Error; retry: () => void }) {
  const { t, errorText } = useI18n()
  return <div role="status" className={'outgoing' + (error ? ' failed' : '')}>
    <Bubble text={prompt}/>
    {error ? <div>{errorText(error)} <button onClick={retry}><RotateCw size={12}/>{t('resend')}</button></div> : t('sending')}
  </div>
}
