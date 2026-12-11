import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { StoreProvider } from './lib/store'
import { I18nProvider } from './lib/i18n'
import { LANG_STORAGE_KEY, languageFromLocale } from '@shared/bridge'
import './styles/global.css'

/**
 * Pre-paint direction. Both `index.html` files hardcode `lang="fa" dir="rtl"`
 * (right for the first-launch default), so an English or Turkish user watched
 * the whole layout flip sideways once the bundle loaded and settings arrived.
 * Read the persisted language here — before the first paint — and correct the
 * document. `I18nProvider` reasserts it from live settings afterwards, so a
 * failure here only costs the flash, never a wrong final state.
 */
try {
  const root = document.documentElement
  const stored = window.localStorage.getItem(LANG_STORAGE_KEY) ?? ''
  const lang = stored === 'fa' || stored === 'en' || stored === 'tr' ? stored : languageFromLocale(navigator.language)
  root.lang = lang
  root.dir = lang === 'fa' ? 'rtl' : 'ltr'
} catch {
  /* private mode or a blocked storage API: keep the markup defaults */
}

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <StoreProvider>
      <I18nProvider>
        <App />
      </I18nProvider>
    </StoreProvider>
  </React.StrictMode>
)
