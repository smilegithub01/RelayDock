import { createContext, useContext, useEffect, useLayoutEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { RequestError, UiError } from './errors'
import { serverLabels } from './serverLabels'
import { Languages } from 'lucide-react'
import { messages, type MessageKey } from './messages'

export type Language = 'en' | 'zh'
type Preference = Language | 'auto'
type Values = Record<string, string | number>
export type Translate = (key: MessageKey, values?: Values) => string
const storageKey = 'relaydock.language'

export function browserLanguage(language: string): Language {
  return language.toLowerCase().startsWith('zh') ? 'zh' : 'en'
}

function readPreference(): Preference {
  try {
    const saved = window.localStorage.getItem(storageKey)
    if (saved === 'en' || saved === 'zh') return saved
  } catch { /* Storage may be blocked. */ }
  return 'auto'
}

export function lookup(language: Language, key: string): string {
  const entry: Partial<Record<Language, string>> | undefined = Object.hasOwn(messages, key) ? messages[key as MessageKey] : undefined
  return entry?.[language] || entry?.en || entry?.zh || '—'
}

function createLocale(language: Language) {
  const locale = language === 'zh' ? 'zh-CN' : 'en-US'
  const number = new Intl.NumberFormat(locale).format
  const compact = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format
  const compactTokens = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 2 }).format
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format
  const cost = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format
  const date = (options: Intl.DateTimeFormatOptions) => {
    const formatter = new Intl.DateTimeFormat(locale, options)
    return (value: string) => {
      const parsed = new Date(value)
      return Number.isNaN(parsed.getTime()) ? value : formatter.format(parsed)
    }
  }
  const t: Translate = (key, values) => {
    const text = lookup(language, key)
    if (!text.includes('{')) return text
    return text.replace(/\{(\w+)\}/g, (_, name: string) => {
      const value = values?.[name]
      return typeof value === 'number' ? number(value) : value ?? '—'
    })
  }
  const tokens = (value: number) => value >= 100_000 ? compactTokens(value) : number(value)
  const fmt = {
    number, compact, percent, cost, tokens,
    duration: (ms: number) => ms < 1000 ? number(ms) + ' ms' : number(Math.round(ms / 10) / 100) + 's',
    optional: (value?: number) => value === undefined ? t('unreported') : tokens(value),
    time: date({ timeStyle: 'medium' }),
    shortTime: date({ timeStyle: 'short' }),
    dateTime: date({ dateStyle: 'short', timeStyle: 'medium' }),
    shortDateTime: date({ dateStyle: 'short', timeStyle: 'short' }),
    monthTime: date({ month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }),
    day: date({ month: 'numeric', day: 'numeric' }),
    turns: (count: number) => count === 1 ? t('oneTurn') : t('turns', { count }),
    files: (count: number) => count === 1 ? t('oneFile') : t('files', { count }),
  }
  function errorText(error: Error) {
    if (error instanceof UiError) return t(error.key)
    if (error instanceof RequestError && language === 'en') return error.english
    return error.message
  }
  return { language, locale, t, fmt, errorText, ...serverLabels(language === 'en') }
}

export const locales = { en: createLocale('en'), zh: createLocale('zh') }
const LanguageContext = createContext<{
  current: typeof locales.en
  preference: Preference
  select: (value: Preference) => void
}>({ current: locales.zh, preference: 'auto', select: () => {} })

export function useI18n() {
  return useContext(LanguageContext).current
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [preference, setPreference] = useState(readPreference)
  const [browser, setBrowser] = useState(() => browserLanguage(navigator.language))
  const current = locales[preference === 'auto' ? browser : preference]
  useLayoutEffect(() => {
    document.documentElement.lang = current.locale
    document.title = 'RelayDock · ' + current.t('workspaceTitle')
  }, [current])
  useEffect(() => {
    const update = () => setBrowser(browserLanguage(navigator.language))
    window.addEventListener('languagechange', update)
    return () => window.removeEventListener('languagechange', update)
  }, [])
  function select(value: Preference) {
    if (value !== 'auto' && value !== 'zh' && value !== 'en') return
    setPreference(value)
    try {
      if (value === 'auto') window.localStorage.removeItem(storageKey)
      else window.localStorage.setItem(storageKey, value)
    } catch { /* Keep the selection in memory for this tab. */ }
  }
  return <LanguageContext value={{ current, preference, select }}>{children}</LanguageContext>
}

export function LanguageSelect({ compact = false }: { compact?: boolean }) {
  const { current: { t, language }, preference, select } = useContext(LanguageContext)
  return <label className={'language-select row gap-2' + (compact ? ' compact' : '')} title={t('language')}>
    <Languages size={16} aria-hidden="true"/>
    {compact && <span aria-hidden="true">{language.toUpperCase()}</span>}
    <select aria-label={t('language')} value={preference} onChange={event => select(event.target.value as Preference)}>
      <option value="auto">{t('followBrowser')}</option>
      <option value="en">{t('english')} (EN)</option>
      <option value="zh">{t('chinese')} (ZH)</option>
    </select>
  </label>
}
