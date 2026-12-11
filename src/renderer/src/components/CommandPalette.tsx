/**
 * Command palette — Ctrl+K.
 *
 * One field that reaches everything the app can do: pages, the tunnel, the
 * saved profiles, the appearance, the language and the window. Two rules keep
 * it honest:
 *
 * 1. **It never duplicates a page's work.** An action that needs a page's own
 *    progress UI (a group latency test, the capture dialog, an update check)
 *    navigates there and dispatches an event the page already listens for, so
 *    there is exactly one implementation of each behaviour.
 * 2. **It is not a place for destructive acts.** Wiping the vault, clearing
 *    stats, logs or servers is deliberately absent — the palette runs on a
 *    keystroke and a typo must not be able to delete anything. Those actions
 *    stay behind their own confirmations, on the pages that own them.
 *
 * Matching lives in `lib/palette.ts` (pure, unit-tested); every command carries
 * all three of its spellings, so an English query finds a Persian label and the
 * other way round.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { THEMES } from '@shared/bridge'
import type { Lang } from '@shared/i18n'
import { Icon, type IconName } from './Icon'
import { PAGES, type PageId } from './Sidebar'
import { useStore } from '../lib/store'
import { MESSAGES, useI18n, type MsgKey } from '../lib/i18n'
import { TR } from '../lib/i18n-tr'
import {
  PALETTE_LIMIT,
  RECENT_STORAGE_KEY,
  fillTemplate,
  pushRecent,
  rankItems,
  readRecents
} from '../lib/palette'
import { ACCENT_LABEL } from '../lib/profileView'
import { RELEASES_URL } from '../lib/labels'
import { fa } from '../lib/format'


import {
  EVENT_CHECK_UPDATE,
  EVENT_OPEN_PROFILE_CAPTURE,
  EVENT_TEST_ALL_SERVERS,
  requestPageAction
} from '../lib/appEvents'

/** Page shortcuts as App.tsx binds them (tools joined the set later, at 8). */
const PAGE_SHORTCUT: Partial<Record<PageId, string>> = {
  home: 'Ctrl+1',
  servers: 'Ctrl+2',
  subscription: 'Ctrl+3',
  stats: 'Ctrl+4',
  settings: 'Ctrl+5',
  logs: 'Ctrl+6',
  about: 'Ctrl+7',
  tools: 'Ctrl+8'
}

const LANGUAGES: Array<{ id: Lang; key: MsgKey }> = [
  { id: 'fa', key: 'languageNameFa' },
  { id: 'en', key: 'languageNameEn' },
  { id: 'tr', key: 'languageNameTr' }
]

export type CommandGroup = 'pages' | 'actions' | 'profiles' | 'appearance' | 'language' | 'window'

const GROUP_LABEL: Record<CommandGroup, MsgKey> = {
  pages: 'paletteGroupPages',
  actions: 'paletteGroupActions',
  profiles: 'paletteGroupProfiles',
  appearance: 'paletteGroupAppearance',
  language: 'paletteGroupLanguage',
  window: 'paletteGroupWindow'
}

interface Command {
  id: string
  group: CommandGroup
  label: MsgKey
  /** Substituted into the label with the same `{name}` syntax as `t()`. */
  vars?: Record<string, string>
  icon: IconName
  /** Shortcut hint, language-neutral by nature. */
  hint?: string
  /** Extra search terms: ids, slugs and the label's other-language spellings. */
  keywords?: string[]
  run: () => void
}

interface Props {
  open: boolean
  onOpen: () => void
  onClose: () => void
  onNavigate: (page: PageId) => void
}

export function CommandPalette({ open, onClose, onOpen, onNavigate }: Props): React.ReactElement {
  const { state, settings, profiles, saveSettings, applyProfile, run, pushToast, reloadServers } = useStore()
  const { t, pick } = useI18n()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [recents, setRecents] = useState<string[]>([])
  const inputRef = useRef<HTMLInputElement | null>(null)
  const listRef = useRef<HTMLUListElement | null>(null)
  const restoreFocus = useRef<HTMLElement | null>(null)
  const reduce = settings.reduceMotion

  /** Every spelling of a catalogue key: fa, en and the Turkish overlay. */
  const spellings = useCallback(
    (key: MsgKey): string[] => {
      // `MESSAGES` is an untyped literal, so the union of its values has to be
      // widened before the optional third column can be read.
      const entry = MESSAGES[key] as { fa: string; en: string; tr?: string }
      return [entry.fa, entry.en, entry.tr ?? '', TR[key] ?? ''].filter((text): text is string => Boolean(text))
    },
    []
  )

  /**
   * Ask a page to run one of its own actions. The page is usually not mounted
   * yet — the palette navigates in the same tick — so the request is parked as
   * well as broadcast; see `lib/appEvents.ts`.
   */
  const signal = useCallback((name: string): void => {
    requestPageAction(name)
  }, [])

  /* ---------------------------------------------------------- the registry */

  const commands = useMemo<Command[]>(() => {
    const out: Command[] = []
    const connected = state.connection === 'connected'
    const busy = state.connection === 'preparing' || state.connection === 'starting' || state.connection === 'stopping'

    for (const page of PAGES) {
      out.push({
        id: `page:${page.id}`,
        group: 'pages',
        label: page.label,
        icon: page.icon,
        hint: PAGE_SHORTCUT[page.id],
        keywords: [page.id, ...spellings(page.label)],
        run: () => onNavigate(page.id)
      })
    }

    if (!connected && !busy) {
      out.push({
        id: 'action:connect',
        group: 'actions',
        label: 'cmdConnect',
        icon: 'power',
        keywords: ['connect', 'اتصال', 'bağlan'],
        run: () => void run(() => window.naxlo.connection.connect(), t('errorTitle'))
      })
    }
    if (connected) {
      out.push({
        id: 'action:disconnect',
        group: 'actions',
        label: 'cmdDisconnect',
        icon: 'disconnect',
        keywords: ['disconnect', 'قطع', 'kes'],
        run: () => void run(() => window.naxlo.connection.disconnect(), t('errorTitle'))
      })
      out.push({
        id: 'action:panic',
        group: 'actions',
        label: 'cmdPanic',
        icon: 'alert',
        keywords: ['panic', 'اضطراری', 'acil'],
        run: () => void run(() => window.naxlo.connection.panic(), t('errorTitle'))
      })
    }

    out.push({
      id: 'action:refresh-subscriptions',
      group: 'actions',
      label: 'cmdRefreshSubs',
      icon: 'refresh',
      keywords: ['subscription', 'refresh', 'اشتراک', 'abonelik'],
      run: () => {
        // Mirrors the Home button: with nothing stored there is no fetch to do,
        // so the command takes the user where a URL can be pasted.
        if (state.subscriptions.length === 0) {
          onNavigate('subscription')
          return
        }
        void run(async () => {
          const report = await window.naxlo.subscription.refresh()
          const first = Array.isArray(report) ? report[0] : report
          if (first) {
            pushToast({
              kind: 'success',
              title: t('refreshedToast'),
              message: t('fetchedBody', { total: fa(first.total), supported: fa(first.supported) })
            })
          }
          return report
        }, t('errorTitle'))
      }
    })

    out.push({
      id: 'action:import-file',
      group: 'actions',
      label: 'cmdImportFile',
      icon: 'folder',
      keywords: ['import', 'file', 'zip', 'فایل', 'dosya'],
      run: () => {
        void run(async () => {
          const report = await window.naxlo.subscription.importFile()
          await reloadServers()
          return report
        }, t('errorTitle'))
      }
    })

    out.push({
      id: 'action:test-all',
      group: 'actions',
      label: 'cmdTestAll',
      icon: 'gauge',
      keywords: ['latency', 'ping', 'test', 'تأخیر', 'gecikme'],
      // The page owns the progress bar and the poll interval, so hand it over.
      run: () => {
        onNavigate('servers')
        signal(EVENT_TEST_ALL_SERVERS)
      }
    })

    out.push({
      id: 'action:capture-profile',
      group: 'actions',
      label: 'cmdCaptureProfile',
      icon: 'pin',
      keywords: ['profile', 'save', 'capture', 'پروفایل', 'profil'],
      run: () => {
        onNavigate('settings')
        signal(EVENT_OPEN_PROFILE_CAPTURE)
      }
    })

    out.push({
      id: 'action:check-update',
      group: 'actions',
      label: 'cmdCheckUpdate',
      icon: 'download',
      keywords: ['update', 'version', 'به‌روزرسانی', 'güncelleme'],
      run: () => {
        onNavigate('about')
        signal(EVENT_CHECK_UPDATE)
      }
    })

    out.push({
      id: 'action:releases',
      group: 'actions',
      label: 'cmdOpenReleases',
      icon: 'external',
      keywords: ['github', 'release', 'انتشار', 'sürüm'],
      run: () => void run(() => window.naxlo.shell.open(RELEASES_URL), t('errorTitle'))
    })

    for (const [index, profile] of profiles.profiles.entries()) {
      out.push({
        id: `profile:${profile.id}`,
        group: 'profiles',
        label: 'cmdApplyProfile',
        vars: { name: pick(profile.name) },
        icon: 'pin',
        hint: index < 9 ? `Ctrl+Shift+${index + 1}` : undefined,
        keywords: [profile.name.fa, profile.name.en, profile.name.tr ?? '', 'profile', 'پروفایل', 'profil'],
        run: () => void applyProfile(profile.id)
      })
    }

    for (const theme of THEMES) {
      out.push({
        id: `theme:${theme.id}`,
        group: 'appearance',
        label: 'cmdTheme',
        vars: { name: pick(theme.label) },
        icon: 'palette',
        keywords: [theme.id, theme.kind, theme.label.fa, theme.label.en, theme.label.tr ?? '', 'theme', 'پوسته', 'tema'],
        run: () => void saveSettings({ theme: theme.id })
      })
    }

    for (const [accentId, accentKey] of Object.entries(ACCENT_LABEL)) {
      out.push({
        id: `accent:${accentId}`,
        group: 'appearance',
        label: 'cmdAccent',
        vars: { name: t(accentKey) },
        icon: 'palette',
        keywords: [accentId, ...spellings(accentKey), 'accent', 'رنگ', 'renk'],
        run: () => void saveSettings({ accent: accentId as typeof settings.accent })
      })
    }

    out.push({
      id: 'appearance:reduce-motion',
      group: 'appearance',
      label: 'cmdReduceMotion',
      vars: { state: t(settings.reduceMotion ? 'valueOn' : 'valueOff') },
      icon: 'activity',
      keywords: ['motion', 'animation', 'حرکت', 'hareket', 'reduce'],
      run: () => void saveSettings({ reduceMotion: !settings.reduceMotion })
    })

    for (const language of LANGUAGES) {
      out.push({
        id: `language:${language.id}`,
        group: 'language',
        label: 'cmdLanguage',
        vars: { name: t(language.key) },
        icon: 'globe',
        keywords: [language.id, ...spellings(language.key), 'language', 'زبان', 'dil'],
        run: () => void saveSettings({ language: language.id })
      })
    }

    out.push({
      id: 'window:minimize',
      group: 'window',
      label: 'cmdMinimize',
      icon: 'minimize',
      keywords: ['minimize', 'کمینه', 'küçült'],
      run: () => void run(() => window.naxlo.window.minimize(), t('errorTitle'))
    })
    out.push({
      id: 'window:maximize',
      group: 'window',
      label: 'cmdMaximize',
      icon: 'maximize',
      keywords: ['maximize', 'بزرگ', 'büyüt'],
      run: () => void run(() => window.naxlo.window.toggleMaximize(), t('errorTitle'))
    })

    return out
  }, [
    state.connection,
    state.subscriptions.length,
    profiles.profiles,
    settings.accent,
    settings.reduceMotion,
    saveSettings,
    applyProfile,
    run,
    pushToast,
    reloadServers,
    onNavigate,
    signal,
    spellings,
    pick,
    t
  ])

  /* ------------------------------------------------------------- matching */

  const haystacksOf = useCallback(
    (command: Command): string[] => {
      const base = spellings(command.label).map((text) =>
        command.vars ? fillTemplate(text, command.vars) : text
      )
      return [...base, ...(command.keywords ?? []), command.id]
    },
    [spellings]
  )

  const results = useMemo(
    () => rankItems(commands, query, haystacksOf, recents, PALETTE_LIMIT),
    [commands, query, haystacksOf, recents]
  )

  /** With no query the recents lead, and they get their own heading. */
  const recentBlock = useMemo(() => {
    if (query.trim()) return 0
    let count = 0
    for (const item of results) {
      if (!recents.includes(item.id)) break
      count += 1
    }
    return count
  }, [query, results, recents])

  /* --------------------------------------------------------------- wiring */

  // Ctrl+K anywhere, including from inside a field — that is the whole point.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const isPaletteKey =
        (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k'
      if (!isPaletteKey) return
      event.preventDefault()
      onOpen()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onOpen])

  // Opening: remember what had focus, clear the last query, read the recents.
  useEffect(() => {
    if (!open) return
    restoreFocus.current = (document.activeElement as HTMLElement | null) ?? null
    setQuery('')
    setActive(0)
    setRecents(readRecents(readStored(), commands.map((command) => command.id)))
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus())
    return () => window.cancelAnimationFrame(frame)
    // `commands` is intentionally left out: the palette must not re-read storage
    // (and lose the entry it just recorded) when the app state ticks over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // Closing: put the focus back where it was.
  useEffect(() => {
    if (open) return
    restoreFocus.current?.focus?.()
    restoreFocus.current = null
  }, [open])

  useEffect(() => setActive(0), [query])

  useEffect(() => {
    if (active >= results.length) setActive(0)
  }, [active, results.length])

  // Keep the highlighted row visible without scrolling the whole list.
  useEffect(() => {
    if (!open) return
    const node = listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)
    node?.scrollIntoView({ block: 'nearest' })
  }, [active, open])

  const commit = useCallback((command: Command): void => {
    setRecents((prev) => {
      const next = pushRecent(prev, command.id)
      try {
        window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next))
      } catch {
        /* private mode: the ranking simply stays session-local */
      }
      return next
    })
    onClose()
    command.run()
  }, [onClose])

  const move = useCallback(
    (delta: number): void => {
      setActive((current) => {
        if (results.length === 0) return 0
        return (current + delta + results.length) % results.length
      })
    },
    [results.length]
  )

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent): void => {
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        move(1)
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        move(-1)
      } else if (event.key === 'Home') {
        event.preventDefault()
        setActive(0)
      } else if (event.key === 'End') {
        event.preventDefault()
        setActive(Math.max(0, results.length - 1))
      } else if (event.key === 'Enter') {
        event.preventDefault()
        const command = results[active]
        if (command) commit(command)
      } else if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      } else if (event.key === 'Tab') {
        // The input is the only focusable control (rows are driven by
        // aria-activedescendant), so Tab would leave a modal dialog: hold it.
        event.preventDefault()
        inputRef.current?.focus()
      }
    },
    [move, results, active, commit, onClose]
  )

  const heading = (index: number): string | null => {
    if (index < recentBlock) return index === 0 ? t('paletteRecent') : null
    const group = GROUP_LABEL[results[index].group]
    const previous = index > 0 ? results[index - 1].group : null
    return previous === results[index].group && index !== recentBlock ? null : t(group)
  }

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className="palette__backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduce ? 0.06 : 0.16 }}
          onClick={onClose}
        >
          <motion.div
            className="palette"
            role="dialog"
            aria-modal="true"
            aria-label={t('paletteTitle')}
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: -14, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.99 }}
            transition={{ duration: reduce ? 0.08 : 0.22, ease: [0.22, 1, 0.36, 1] }}
            onClick={(event) => event.stopPropagation()}
            /* One handler, on the dialog: the field's keys bubble up to it, so
               attaching it to both would run every action twice. */
            onKeyDown={onKeyDown}
          >
            <div className="palette__field">
              <span className="palette__field-icon" aria-hidden="true">
                <Icon name="search" size={16} />
              </span>
              <input
                ref={inputRef}
                className="palette__input"
                value={query}
                placeholder={t('palettePlaceholder')}
                aria-label={t('paletteTitle')}
                role="combobox"
                aria-expanded={results.length > 0}
                aria-controls="palette-listbox"
                aria-autocomplete="list"
                aria-activedescendant={results.length > 0 ? `palette-option-${active}` : undefined}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => setQuery(event.target.value)}
              />
              <kbd className="palette__esc">Esc</kbd>
            </div>

            {results.length > 0 ? (
              <ul className="palette__list" id="palette-listbox" role="listbox" ref={listRef}>
                {results.map((command, index) => {
                  const label = heading(index)
                  return (
                    <React.Fragment key={command.id}>
                      {label ? (
                        // A heading inside a listbox is not an option: the role
                        // keeps the list semantics, the text stays readable.
                        <li className="palette__heading" role="presentation">
                          {label}
                        </li>
                      ) : null}
                      <li
                        className={`palette__row${index === active ? ' palette__row--active' : ''}`}
                        role="option"
                        id={`palette-option-${index}`}
                        aria-selected={index === active}
                        data-index={index}
                        tabIndex={-1}
                        onMouseEnter={() => setActive(index)}
                        onClick={() => commit(command)}
                      >
                        <span className="palette__icon" aria-hidden="true">
                          <Icon name={command.icon} size={15} />
                        </span>
                        <span className="palette__label">{t(command.label, command.vars)}</span>
                        {query.trim() ? (
                          <span className="palette__meta">{t(GROUP_LABEL[command.group])}</span>
                        ) : null}
                        {command.hint ? <kbd className="palette__kbd">{command.hint}</kbd> : null}
                      </li>
                    </React.Fragment>
                  )
                })}
              </ul>
            ) : (
              <div className="palette__empty">
                <strong>{t('paletteEmpty')}</strong>
                <span>{t('paletteEmptyHint')}</span>
              </div>
            )}

            <div className="palette__foot">
              <span>
                <kbd>↑</kbd>
                <kbd>↓</kbd> {t('paletteHintMove')}
              </span>
              <span>
                <kbd>Enter</kbd> {t('paletteHintRun')}
              </span>
              <span>
                <kbd>Esc</kbd> {t('paletteHintClose')}
              </span>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  )
}

function readStored(): string | null {
  try {
    return window.localStorage.getItem(RECENT_STORAGE_KEY)
  } catch {
    return null
  }
}
