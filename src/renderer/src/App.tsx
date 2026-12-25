/**
 * App shell: animated background, titlebar, navigation rail, animated pages,
 * status bar and toasts.
 */
import React, { useEffect, useState } from 'react'
import { AnimatePresence, MotionConfig, motion } from 'motion/react'
import { Titlebar } from './components/Titlebar'
import { Sidebar, PAGES, type PageId } from './components/Sidebar'
import { CommandPalette } from './components/CommandPalette'
import { Button, Modal } from './components/ui'
import { PortIssueDialog } from './components/PortIssueDialog'
import { PROFILE_CHANGE_LABEL } from './lib/labels'
import { StatusBar } from './components/StatusBar'
import { Toasts } from './components/Toasts'
import { Home } from './pages/Home'
import { Servers } from './pages/Servers'
import { Subscription } from './pages/Subscription'
import { Fpn } from './pages/Fpn'
import { Stats } from './pages/Stats'
import { Tools } from './pages/Tools'
import { Settings } from './pages/Settings'
import { Themes } from './pages/Themes'
import { Logs } from './pages/Logs'
import { About } from './pages/About'
import { useStore } from './lib/store'
import { useI18n } from './lib/i18n'
import { wallpaperFor } from './lib/wallpapers'
import { applyPublicTheme, fetchPublicThemes, readStoredPublicTheme, storePublicTheme } from './lib/publicThemes'
import { themeMeta } from '@shared/bridge'
import { Logo } from './components/Logo'

export default function App(): React.ReactElement {
  const { ready, settings, profiles, pendingProfile, applyProfile, setPendingProfile } = useStore()
  const { t, pick, lang } = useI18n()
  const [page, setPage] = useState<PageId>('home')
  /* The palette owns its own content; the shell only owns whether it is open. */
  const [paletteOpen, setPaletteOpen] = useState(false)

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return
      // Never steal Ctrl+<digit> while the user is typing in a field.
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return
      const key = event.key.toLowerCase()
      if (key === '1') setPage('home')
      else if (key === '2') setPage('servers')
      else if (key === '3') setPage('subscription')
      else if (key === '4') setPage('stats')
      else if (key === '5') setPage('settings')
      else if (key === '6') setPage('logs')
      else if (key === '7') setPage('about')
      // Tools joined the rail later; it gets the next free digit rather than
      // renumbering the seven shortcuts people already have in their hands.
      else if (key === '8') setPage('tools')
      // Themes joined the rail with the photo family; it gets the next digit.
      else if (key === '9') setPage('themes')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    const handler = (): void => setPage('subscription')
    window.addEventListener('naxlo:goto-subscription', handler)
    return () => window.removeEventListener('naxlo:goto-subscription', handler)
  }, [])

  useEffect(() => {
    const handler = (): void => setPage('themes')
    window.addEventListener('naxlo:goto-themes', handler)
    return () => window.removeEventListener('naxlo:goto-themes', handler)
  }, [])

  /* A public theme is this device's own choice, stored outside settings.json.
     Paint the cached copy synchronously so an offline boot keeps its colours,
     then let the fresh catalogue win when (and if) it arrives. */
  useEffect(() => {
    const stored = readStoredPublicTheme()
    if (!stored) return
    if (stored.def) applyPublicTheme(stored.def)
    void fetchPublicThemes().then((themes) => {
      const fresh = themes.find((theme) => theme.id === stored.id)
      if (fresh) {
        applyPublicTheme(fresh)
        storePublicTheme(fresh) // keep the offline copy current
      } else if (themes.length > 0) {
        // The catalogue arrived and no longer carries this id: an admin
        // unpublished it, so the window gives the photograph back. An EMPTY
        // catalogue is indistinguishable from a failed fetch, and there the
        // cached colours are exactly what an offline boot should keep.
        applyPublicTheme(null)
        storePublicTheme(null)
      }
    })
  }, [])

  /* Ctrl+Shift+1..9 applies the nth saved profile, in list order — the same
     order the tray submenu shows. */
  const savedProfiles = profiles.profiles
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey) return
      const target = event.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)
      ) {
        return
      }
      const index = Number(event.key)
      if (!Number.isInteger(index) || index < 1 || index > 9) return
      const profile = savedProfiles[index - 1]
      if (!profile) return
      event.preventDefault()
      void applyProfile(profile.id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [savedProfiles, applyProfile])

  /* Applying a profile that would rebuild a live tunnel asks first — the same
     modal answers the Settings page, Home, a shortcut and the tray. */
  const pending = pendingProfile ? (profiles.profiles.find((entry) => entry.id === pendingProfile.id) ?? null) : null
  const pendingChanges = pendingProfile
    ? [...new Set(pendingProfile.changes.map((key) => t(PROFILE_CHANGE_LABEL[key])))].join(lang === 'fa' ? '، ' : ', ')
    : ''
  const answerPending = (force: boolean): void => {
    const id = pendingProfile?.id ?? null
    setPendingProfile(null)
    if (id && force) void applyProfile(id, true)
  }

  /* Keep the OS window/taskbar title in sync with the active page. */
  useEffect(() => {
    const label = page === 'home' ? null : t(PAGES.find((entry) => entry.id === page)?.label ?? 'navHome')
    document.title = label ? `Naxlo — ${label}` : 'Naxlo'
  }, [page, t])

  const reduce = settings.reduceMotion
  const mainRef = React.useRef<HTMLElement | null>(null)

  /* Fresh page, fresh scroll position. */
  React.useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 })
  }, [page])

  return (
    <MotionConfig reducedMotion={reduce ? 'always' : 'user'}>
    <div className="app">
      <Wallpaper themeId={themeMeta(settings.theme).id} />
      <Aurora disabled={reduce} />
      <Titlebar />

      <div className="app__body">
        <Sidebar page={page} onNavigate={setPage} onOpenPalette={() => setPaletteOpen(true)} />

        <main className="app__main" ref={mainRef}>
          {!ready ? (
            <div className="boot">
              <span className="boot__mark">
                <Logo size={68} animated />
              </span>
              <span className="boot__word">naxlo</span>
              <span className="boot__bar" aria-hidden="true">
                <span />
              </span>
              <span className="boot__hint">{t('boot')}</span>
            </div>
          ) : (
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={page}
                initial={reduce ? { opacity: 0 } : { opacity: 0, y: 16, scale: 0.994 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={reduce ? { opacity: 0 } : { opacity: 0, y: -12, scale: 0.996 }}
                transition={{ duration: reduce ? 0.08 : 0.3, ease: [0.22, 1, 0.36, 1] }}
              >
                {page === 'home' ? <Home onNavigate={setPage} /> : null}
                {page === 'servers' ? <Servers /> : null}
                {page === 'subscription' ? <Subscription onNavigate={setPage} /> : null}
                {page === 'fpn' ? <Fpn /> : null}
                {page === 'stats' ? <Stats /> : null}
                {page === 'tools' ? <Tools /> : null}
                {page === 'settings' ? <Settings /> : null}
              {page === 'themes' ? <Themes /> : null}
                {page === 'logs' ? <Logs /> : null}
                {page === 'about' ? <About /> : null}
              </motion.div>
            </AnimatePresence>
          )}
        </main>
      </div>

      <StatusBar />
      <Toasts />

      <CommandPalette
        open={paletteOpen}
        onOpen={() => setPaletteOpen(true)}
        onClose={() => setPaletteOpen(false)}
        onNavigate={setPage}
      />

      <Modal
        open={pending !== null}
        title={t('profileConfirmTitle')}
        onClose={() => answerPending(false)}
        actions={
          <>
            <Button variant="primary" icon="refresh" onClick={() => answerPending(true)}>
              {t('profileConfirmApply')}
            </Button>
            <Button variant="ghost" onClick={() => answerPending(false)}>
              {t('cancel')}
            </Button>
          </>
        }
      >
        {t('profileConfirmBody', { name: pending ? pick(pending.name) : '', changes: pendingChanges })}
      </Modal>

      {/* A taken local port is an actionable failure: ask, then act. */}
      <PortIssueDialog />
    </div>
    </MotionConfig>
  )
}

/**
 * Photo themes paint a real photograph behind the glass. The layer sits under
 * the aurora (both are z-index 0, DOM order decides), carries the theme's own
 * scrim so surfaces stay legible, and renders nothing at all for the flat
 * palettes — they keep the plain window background.
 */
function Wallpaper({ themeId }: { themeId: string }): React.ReactElement | null {
  const url = wallpaperFor(themeId)
  if (!url) return null
  return (
    <div
      className="wallpaper"
      aria-hidden="true"
      style={{ backgroundImage: `var(--wallpaper-scrim), url(${url})` }}
    />
  )
}

function Aurora({ disabled }: { disabled: boolean }): React.ReactElement {
  return (
    <div className="aurora" aria-hidden="true">
      <div className="aurora__blob aurora__blob--a" style={disabled ? { animation: 'none' } : undefined} />
      <div className="aurora__blob aurora__blob--b" style={disabled ? { animation: 'none' } : undefined} />
      <div className="aurora__grid" />
      {!disabled ? <div className="aurora__scan" /> : null}
      <div className="aurora__noise" />
      <div className="aurora__vignette" />
    </div>
  )
}
