/**
 * Settings — bilingual, with language, auto-update and danger zone.
 */
import React, { useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Icon } from '../components/Icon'
import { Button, Card, Field, Modal, Notice, PageHeader, Progress, Segmented, Toggle } from '../components/ui'
import { useStore } from '../lib/store'
import { useI18n, type MsgKey } from '../lib/i18n'
import { RELEASES_URL, ROUTE_MODE_KEY } from '../lib/labels'
import { fa } from '../lib/format'
import { isTauri } from '../lib/platform'
import type { Lang, LString, Profile, ProfileServerScope, RouteMode, Settings as SettingsType } from '@shared/bridge'
import { PORT_MAX, PORT_MIN, PROFILE_LIMITS, THEMES, themeMeta } from '@shared/bridge'
import { THEME_ART } from '../lib/themeArt'

const ACCENTS: Array<{ id: SettingsType['accent']; color: string }> = [
  { id: 'cyan', color: '#22d3ee' },
  { id: 'violet', color: '#9b8cfb' },
  { id: 'emerald', color: '#3fd6a4' },
  { id: 'amber', color: '#e8b268' },
  { id: 'rose', color: '#f08a9b' }
]

const LOG_LEVELS: Array<{ value: SettingsType['logLevel']; key: MsgKey }> = [
  { value: 'error', key: 'logError' },
  { value: 'warn', key: 'logWarn' },
  { value: 'info', key: 'logInfo' },
  { value: 'debug', key: 'logDebug' }
]

export function Settings(): React.ReactElement {
  const {
    settings,
    saveSettings,
    state,
    run,
    pushToast,
    info,
    profiles,
    captureProfile,
    renameProfile,
    removeProfile,
    applyProfile
  } = useStore()
  const { t, pick, lang, setLang } = useI18n()
  const [updateInfo, setUpdateInfo] = useState<{ current: string | null; latest: string | null; updateAvailable: boolean } | null>(null)
  const [confirmWipe, setConfirmWipe] = useState(false)
  const [tunElevate, setTunElevate] = useState(false)
  const [wiping, setWiping] = useState(false)
  /**
   * Port fields keep their own draft while focused. They are controlled by
   * `settings`, so validating on every keystroke used to snap the input back to
   * the stored value the moment a partial number was out of range — which made
   * the field impossible to retype. The draft is committed on blur or Enter.
   */
  const [portDraft, setPortDraft] = useState<{ socksPort: string | null; httpPort: string | null }>({
    socksPort: null,
    httpPort: null
  })
  /* Profile editor state: one capture dialog, plus rename/delete targets. */
  const [captureOpen, setCaptureOpen] = useState(false)
  const [captureName, setCaptureName] = useState('')
  const [captureScope, setCaptureScope] = useState<ProfileServerScope>('all')
  const [captureAppearance, setCaptureAppearance] = useState(true)
  const [renaming, setRenaming] = useState<Profile | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [deleting, setDeleting] = useState<Profile | null>(null)

  const accentColor = ACCENTS.find((accent) => accent.id === settings.accent)?.color ?? ACCENTS[0].color

  /** Why a port draft is being refused, so the page can say it out loud. */
  const portInvalid = ((): 'range' | 'collide' | null => {
    for (const key of ['socksPort', 'httpPort'] as const) {
      const draft = portDraft[key]
      if (draft === null || draft.trim() === '') continue
      const typed = Number(draft)
      const other = key === 'socksPort' ? settings.httpPort : settings.socksPort
      if (!Number.isInteger(typed) || typed < PORT_MIN || typed > PORT_MAX) return 'range'
      if (typed === other) return 'collide'
    }
    return null
  })()

  const patch = (partial: Partial<SettingsType>): void => {
    void saveSettings(partial).catch(() => pushToast({ kind: 'error', title: t('saveSettingsFailed') }))
  }

  const changeConnectionMode = async (mode: 'proxy' | 'tun'): Promise<void> => {
    if (mode === settings.connectionMode) return
    if (mode === 'proxy') {
      patch({ connectionMode: 'proxy' })
      return
    }
    const admin = await window.naxlo.app.isAdmin().catch(() => false)
    if (admin) patch({ connectionMode: 'tun' })
    else setTunElevate(true)
  }

  const relaunchForTun = async (): Promise<void> => {
    setTunElevate(false)
    // Persist first: the elevated instance must come up in TUN mode and
    // auto-connect without another prompt.
    await saveSettings({ connectionMode: 'tun' }).catch(() => undefined)
    const done = await run(() => window.naxlo.app.relaunchElevated(), t('errorTitle'))
    if (done === undefined) {
      // UAC dismissed (or unsupported): roll the mode back so the UI matches
      // the instance that is actually running.
      await saveSettings({ connectionMode: 'proxy' }).catch(() => undefined)
    }
  }

  const numberField = (key: 'socksPort' | 'httpPort', value: number): React.ReactElement => {
    const draft = portDraft[key]
    const other = key === 'socksPort' ? settings.httpPort : settings.socksPort
    const typed = draft === null ? null : Number(draft)
    // Empty, out-of-range, non-integer or the same port as the other inbound:
    // all refused, with the reason on the field itself.
    const invalid =
      draft !== null &&
      (draft.trim() === '' ||
        !Number.isFinite(typed) ||
        !Number.isInteger(typed) ||
        typed! < PORT_MIN ||
        typed! > PORT_MAX ||
        typed! === other)
    const collide = invalid && Number.isFinite(typed) && typed === other

    const commit = (raw: string): void => {
      setPortDraft((prev) => ({ ...prev, [key]: null }))
      const next = Number(raw)
      if (raw.trim() === '' || !Number.isInteger(next)) return
      if (next < PORT_MIN || next > PORT_MAX || next === other) return
      patch({ [key]: next } as Partial<SettingsType>)
    }

    return (
      <input
        className="input input--mono"
        type="number"
        min={PORT_MIN}
        max={PORT_MAX}
        value={draft ?? String(value)}
        aria-invalid={invalid || undefined}
        title={invalid ? (collide ? t('portConflictNote') : t('portRangeNote')) : undefined}
        style={invalid ? { borderColor: 'var(--danger)' } : undefined}
        onChange={(event) => setPortDraft((prev) => ({ ...prev, [key]: event.target.value }))}
        onBlur={(event) => commit(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit((event.target as HTMLInputElement).value)
        }}
      />
    )
  }

  const routeKey = (mode: RouteMode): MsgKey => ROUTE_MODE_KEY[mode]

  /* ---------------------------------------------------------- profiles */

  /** A profile name is user data, not copy: it reads the same in every language. */
  const asName = (value: string): LString => {
    const name = value.replace(/\s+/g, ' ').trim().slice(0, PROFILE_LIMITS.maxNameChars)
    return { fa: name, en: name, tr: name }
  }

  const atProfileCap = profiles.profiles.length >= PROFILE_LIMITS.maxProfiles

  const submitCapture = (): void => {
    const name = captureName.trim()
    if (!name || atProfileCap) return
    void captureProfile({ name: asName(name), appearance: captureAppearance, serverScope: captureScope }).then(
      (created) => {
        if (!created) return
        setCaptureOpen(false)
        setCaptureName('')
        pushToast({ kind: 'success', title: t('profileCaptured'), message: pick(created.name) })
      }
    )
  }

  const submitRename = (): void => {
    const target = renaming
    const name = renameValue.trim()
    if (!target || !name) return
    void renameProfile(target.id, asName(name)).then((renamed) => {
      if (!renamed) return
      setRenaming(null)
      pushToast({ kind: 'success', title: t('profileRenamed'), message: pick(renamed.name) })
    })
  }

  const submitDelete = (): void => {
    const target = deleting
    if (!target) return
    setDeleting(null)
    void removeProfile(target.id).then((removed) => {
      if (removed) pushToast({ kind: 'info', title: t('profileDeleted'), message: pick(target.name) })
    })
  }

  /** One line describing what a profile carries, for its row. */
  const profileMeta = (profile: Profile): string => {
    const parts = [t('profileServerCount', { count: fa(profile.serverIds.length) })]
    if (profile.appearance && profile.settings.theme) parts.push(pick(themeMeta(profile.settings.theme).label))
    return parts.join(' • ')
  }

  return (
    <div>
      <PageHeader title={t('settingsTitle')} description={t('settingsDesc')} />

      {/* Saved setups. Full width on purpose: it is the one control here that
          rewrites several sections at once. */}
      <Card className="profile-card">
        <div className="card__title">
          <Icon name="pin" size={15} /> {t('profilesSection')}
        </div>
        <div className="card__subtitle">{t('profilesSectionDesc')}</div>

        {profiles.profiles.length > 0 ? (
          <ul className="profile-list">
            {profiles.profiles.map((profile, index) => {
              const active = profiles.activeId === profile.id
              return (
                <li key={profile.id} className={`profile-row${active ? ' profile-row--active' : ''}`}>
                  <button
                    type="button"
                    className="profile-row__apply"
                    onClick={() => void applyProfile(profile.id)}
                    title={t('profileApply')}
                    aria-current={active || undefined}
                  >
                    <span className="profile-row__name">{pick(profile.name)}</span>
                    <span className="profile-row__meta">{profileMeta(profile)}</span>
                  </button>

                  {active ? <span className="profile-row__badge">{t('profileActive')}</span> : null}
                  {index < 9 ? <kbd className="profile-row__kbd">Ctrl+Shift+{fa(index + 1)}</kbd> : null}

                  <span className="profile-row__tools">
                    <button
                      type="button"
                      className="iconbtn"
                      onClick={() => {
                        setRenaming(profile)
                        setRenameValue(pick(profile.name))
                      }}
                      title={t('profileRename')}
                      aria-label={`${t('profileRename')}: ${pick(profile.name)}`}
                    >
                      <Icon name="edit" size={14} />
                    </button>
                    <button
                      type="button"
                      className="iconbtn iconbtn--danger"
                      onClick={() => setDeleting(profile)}
                      title={t('profileDelete')}
                      aria-label={`${t('profileDelete')}: ${pick(profile.name)}`}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </span>
                </li>
              )
            })}
          </ul>
        ) : (
          <Notice kind="default" icon="info" title={t('profileEmpty')} />
        )}

        <div className="btn-row" style={{ marginTop: 12 }}>
          <Button icon="plus" onClick={() => setCaptureOpen(true)} disabled={atProfileCap} title={t('profileCaptureHint')}>
            {t('profileCapture')}
          </Button>
        </div>
        <div className="card__subtitle" style={{ marginTop: 8 }}>
          {atProfileCap ? t('profileLimit', { max: fa(PROFILE_LIMITS.maxProfiles) }) : t('profileShortcutHint')}
        </div>
      </Card>

      <div className="settings-grid">
        <div className="setting-col">
          <Card>
            <div className="card__title">
              <Icon name="link" size={15} /> {t('localProxySection')}
            </div>
            <div className="card__subtitle">{t('localProxyDesc')}</div>

            {!isTauri() ? (
            <div style={{ marginTop: 14 }}>
              <Field
                label={t('connectionModeLabel')}
                hint={t(settings.connectionMode === 'tun' ? 'connectionModeTunHint' : 'connectionModeProxyHint')}
              >
                <Segmented<'proxy' | 'tun'>
                  value={settings.connectionMode}
                  options={[
                    { value: 'proxy', label: t('connectionModeProxy') },
                    { value: 'tun', label: t('connectionModeTun') }
                  ]}
                  onChange={(mode) => void changeConnectionMode(mode)}
                />
              </Field>
            </div>
            ) : null}

            <div className="grid grid--2" style={{ marginTop: 16 }}>
              <Field label={t('socksPort')} hint={t('socksPortHint')}>
                {numberField('socksPort', settings.socksPort)}
              </Field>
              <Field label={t('httpPort')} hint={t('httpPortHint')}>
                {numberField('httpPort', settings.httpPort)}
              </Field>
            </div>

            <AnimatePresence>
              {portInvalid ? (
                <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                  <Notice kind="warning" icon="alert" title={portInvalid === 'collide' ? t('portConflictNote') : t('portRangeNote')} />
                </motion.div>
              ) : null}
            </AnimatePresence>

            <div className="toggle-stack">
              <Toggle
                checked={settings.applySystemProxy}
                onChange={(value) => patch({ applySystemProxy: value })}
                title={t('applySystemProxy')}
                description={t('applySystemProxyDesc')}
              />
              <Toggle
                checked={settings.autoConnectLast}
                onChange={(value) => patch({ autoConnectLast: value })}
                title={t('autoConnectLast')}
                description={t('autoConnectLastDesc')}
              />
            </div>
          </Card>

          <Card>
            <div className="card__title">
              <Icon name="filter" size={15} /> {t('routingSection')}
            </div>

            <div className="setting-stack">
              <Field label={t('routeModeLabel')} hint={t(`${routeKey(settings.routeMode)}Hint` as MsgKey)}>
                <Segmented<RouteMode>
                  value={settings.routeMode}
                  options={(Object.keys(ROUTE_MODE_KEY) as RouteMode[]).map((mode) => ({
                    value: mode,
                    label: t(routeKey(mode))
                  }))}
                  onChange={(mode) => patch({ routeMode: mode })}
                />
              </Field>

              <Toggle checked={settings.blockAds} onChange={(value) => patch({ blockAds: value })} title={t('blockAds')} description={t('blockAdsDesc')} />
              <Toggle checked={settings.muxEnabled} onChange={(value) => patch({ muxEnabled: value })} title={t('mux')} description={t('muxDesc')} />
              {settings.muxEnabled ? (
                <Field label={t('muxConcurrency', { n: fa(settings.muxConcurrency) })}>
                  <input
                    type="range"
                    min={1}
                    max={32}
                    value={settings.muxConcurrency}
                    onChange={(event) => patch({ muxConcurrency: Number(event.target.value) })}
                    className="range"
                  />
                </Field>
              ) : null}
              <Toggle
                checked={settings.allowInsecure}
                onChange={(value) => patch({ allowInsecure: value })}
                title={t('allowInsecure')}
                description={t('allowInsecureDesc')}
              />
            </div>
          </Card>

          <Card>
            <div className="card__title">
              <Icon name="globe" size={15} /> {t('testSection')}
            </div>
            <div className="card__subtitle">{t('testSectionDesc')}</div>
            <div style={{ marginTop: 14 }}>
              <Field label={t('testUrlLabel')} hint={t('testUrlHint')}>
                <input className="input input--mono" value={settings.testUrl} spellCheck={false} onChange={(event) => patch({ testUrl: event.target.value })} />
              </Field>
            </div>
          </Card>
        </div>

        <div className="setting-col">
          <Card>
            <div className="card__title">
              <Icon name="cpu" size={15} /> {t('coreSection')}
            </div>
            <div className="kv" style={{ marginTop: 14 }}>
              <span className="kv__key">{t('coreStatus')}</span>
              <span className="kv__val">{state.core.ready ? <span className="badge badge--success">{t('coreReady')}</span> : <span className="badge badge--danger">{t('coreMissing')}</span>}</span>
              <span className="kv__key">{t('coreVersion')}</span>
              <span className="kv__val mono">{state.core.version ?? '—'}</span>
              <span className="kv__key">{t('coreSource')}</span>
              <span className="kv__val">
                {state.core.source === 'bundled'
                  ? t('coreSourceBundled')
                  : state.core.source === 'downloaded'
                    ? t('coreSourceDownloaded')
                    : state.core.source === 'custom'
                      ? t('coreSourceCustom')
                      : state.core.source === 'dev'
                        ? t('coreSourceDev')
                        : '—'}
              </span>
              <span className="kv__key">{t('corePath')}</span>
              <span className="kv__val mono" style={{ fontSize: 11 }}>
                {state.core.path ?? '—'}
              </span>
            </div>

            <div className="btn-row">
              <Button
                icon="download"
                variant="primary"
                onClick={() => void run(() => window.naxlo.core.ensure(), t('errorTitle'))}
                loading={state.core.downloading}
              >
                {state.core.ready ? t('coreInstall') : t('coreDownload')}
              </Button>
              <Button icon="folder" onClick={() => void run(() => window.naxlo.core.pick(), t('errorTitle'))}>
                {t('corePickFile')}
              </Button>
              <Button
                icon="refresh"
                variant="ghost"
                onClick={async () => {
                  const info2 = await run(() => window.naxlo.core.checkUpdate(), t('errorTitle'))
                  if (info2) {
                    setUpdateInfo(info2)
                    pushToast({
                      kind: info2.updateAvailable ? 'info' : 'success',
                      title: info2.updateAvailable ? t('coreUpdateAvailable') : t('coreUpToDate'),
                      message: info2.updateAvailable && info2.latest ? t('coreUpdateBody', { current: info2.current ?? '—', latest: info2.latest }) : undefined
                    })
                  }
                }}
              >
                {t('coreCheckUpdate')}
              </Button>
            </div>

            <AnimatePresence>
              {state.core.downloading ? (
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} style={{ marginTop: 14 }}>
                  <Progress
                    value={state.core.progress}
                    indeterminate={state.core.progress === null}
                    label={state.core.progress === null ? t('connectingLabel') : t('downloadingLabel', { n: fa(Math.round((state.core.progress ?? 0) * 100)) })}
                  />
                </motion.div>
              ) : null}
            </AnimatePresence>

            <AnimatePresence>
              {updateInfo?.updateAvailable ? (
                <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} style={{ marginTop: 14 }}>
                  <Notice kind="warning" icon="alert" title={t('coreUpdateAvailable')}>
                    {t('coreUpdateBody', { current: updateInfo.current ?? '—', latest: updateInfo.latest ?? '—' })}
                  </Notice>
                </motion.div>
              ) : null}
            </AnimatePresence>

            {state.core.error ? (
              <div style={{ marginTop: 14 }}>
                <Notice kind="danger" icon="error" title={t('coreErrorTitle')}>
                  {pick(state.core.error)}
                </Notice>
              </div>
            ) : null}
          </Card>

          {!isTauri() ? (
          <Card>
            <div className="card__title">
              <Icon name="download" size={15} /> {t('updateSection')}
            </div>
            <div className="card__subtitle">{t('updateSectionDesc')}</div>

            <div className="setting-stack">
              <Toggle
                checked={settings.autoUpdate}
                onChange={(value) => patch({ autoUpdate: value })}
                title={t('autoUpdateToggle')}
                description={info ? undefined : t('devBuildNote')}
              />

              <AnimatePresence>
                {state.update.ready && state.update.downloadedVersion ? (
                  <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                    <Notice kind="accent" icon="bolt" title={t('updateReady', { v: state.update.downloadedVersion })}>
                      {t('updateReadyBody')}
                      <div style={{ marginTop: 10 }}>
                        <Button size="sm" variant="primary" icon="play" onClick={() => void window.naxlo.app.installUpdate().catch(() => undefined)}>
                          {t('installNow')}
                        </Button>
                      </div>
                    </Notice>
                  </motion.div>
                ) : null}
              </AnimatePresence>

              <AnimatePresence>
                {state.update.downloading ? (
                  <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                    <Progress
                      value={state.update.progress}
                      indeterminate={state.update.progress === null}
                      label={t('updateDownloading', { v: state.update.availableVersion ?? '…' })}
                    />
                  </motion.div>
                ) : null}
              </AnimatePresence>

              <div className="btn-row">
                <Button
                  icon="refresh"
                  onClick={async () => {
                    const result = await run(() => window.naxlo.app.checkUpdate(), t('errorTitle'))
                    if (result) {
                      pushToast({
                        kind: result.updateAvailable ? 'info' : 'success',
                        title: result.updateAvailable ? t('appUpdateAvailable') : t('appUpToDate'),
                        message: result.updateAvailable
                          ? t('appUpdateAutoBody', { v: result.latest ?? '—' })
                          : t('appUpToDateBody', { v: result.current })
                      })
                    }
                  }}
                  loading={state.update.checking}
                >
                  {t('checkAppUpdate')}
                </Button>
              </div>
            </div>
          </Card>
          ) : null}

          <Card>
            <div className="card__title">
              <Icon name="settings" size={15} /> {t('behaviourSection')}
            </div>
            <div className="setting-stack">
              <Field label={t('languageField')}>
                <Segmented<Lang>
                  value={lang}
                  options={[
                    { value: 'fa', label: t('languageFa') },
                    { value: 'en', label: t('languageEn') },
                    { value: 'tr', label: t('languageTr') }
                  ]}
                  onChange={(value) => setLang(value)}
                />
              </Field>
              <Toggle checked={settings.autoStart} onChange={(value) => patch({ autoStart: value })} title={t('autoStart')} />
              <Toggle
                checked={settings.minimizeToTray}
                onChange={(value) => patch({ minimizeToTray: value })}
                title={t('minimizeToTray')}
                description={t('minimizeToTrayDesc')}
              />
              <Toggle checked={settings.reduceMotion} onChange={(value) => patch({ reduceMotion: value })} title={t('reduceMotion')} description={t('reduceMotionDesc')} />

              <Field label={t('accentField')}>
                <div className="accent-picker">
                  {ACCENTS.map((accent) => (
                    <button
                      key={accent.id}
                      type="button"
                      className={`accent-dot ${settings.accent === accent.id ? 'accent-dot--active' : ''}`}
                      style={{ background: accent.color }}
                      title={accent.id}
                      aria-label={accent.id}
                      onClick={() => patch({ accent: accent.id })}
                    />
                  ))}
                </div>
              </Field>

              <Field label={t('themeField')} hint={t('themeHint')}>
                <div className="theme-picker" role="radiogroup" aria-label={t('themeField')}>
                  {THEMES.map((theme) => {
                    const active = themeMeta(settings.theme).id === theme.id
                    return (
                      <button
                        key={theme.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`theme-card ${active ? 'theme-card--active' : ''}`}
                        title={pick(theme.label)}
                        onClick={() => patch({ theme: theme.id })}
                      >
                        {/* The preview paints the theme's own surfaces, so it
                            looks the same whatever theme is currently active. */}
                        <span className="theme-card__preview" style={{ background: theme.swatch.base }}>
                          {/* Decorative mood art cut from the theme's palette;
                              the swatch below it carries the real surfaces. */}
                          <img className="theme-card__art" src={THEME_ART[theme.id]} alt="" draggable={false} />
                          <span className="theme-card__bar" style={{ background: theme.swatch.raised }} />
                          <span className="theme-card__line" style={{ background: theme.swatch.text }} />
                          <span className="theme-card__dot" style={{ background: accentColor }} />
                        </span>
                        <span className="theme-card__name">
                          {pick(theme.label)}
                          {active ? <Icon name="check" size={12} /> : null}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </Field>

              <Field label={t('logLevelField')}>
                <Segmented
                  value={settings.logLevel}
                  options={LOG_LEVELS.map((level) => ({ value: level.value, label: t(level.key) }))}
                  onChange={(value) => patch({ logLevel: value as SettingsType['logLevel'] })}
                />
              </Field>
            </div>
          </Card>

          {isTauri() ? (
          <Card>
            <div className="card__title">
              <Icon name="info" size={15} /> {t('rustEditionTitle')}
            </div>
            <div className="card__subtitle">{t('rustEditionDesc')}</div>
            <div className="btn-row" style={{ marginTop: 14 }}>
              <Button
                size="sm"
                icon="download"
                onClick={() => void window.naxlo.shell.open(RELEASES_URL).catch(() => undefined)}
              >
                {t('openReleases')}
              </Button>
            </div>
          </Card>
          ) : null}

          <Card className="danger">
            <div className="card__title" style={{ color: 'var(--danger)' }}>
              <Icon name="alert" size={15} /> {t('dangerSection')}
            </div>
            <div className="card__subtitle">{t('dangerDesc')}</div>
            <div className="btn-row">
              <Button variant="danger" icon="trash" onClick={() => setConfirmWipe(true)} loading={wiping}>
                {t('wipeAction')}
              </Button>
            </div>
          </Card>
        </div>
      </div>

      <Modal
        open={confirmWipe}
        title={t('wipeConfirmTitle')}
        onClose={() => setConfirmWipe(false)}
        actions={
          <>
            <Button
              variant="danger"
              icon="trash"
              onClick={() => {
                setWiping(true)
                void run(async () => {
                  await window.naxlo.connection.disconnect()
                  await window.naxlo.subscription.clear()
                  await window.naxlo.settings.set({ corePath: null })
                }, t('errorTitle')).then(() => {
                  setWiping(false)
                  setConfirmWipe(false)
                  pushToast({ kind: 'info', title: t('wipedToast') })
                })
              }}
            >
              {t('clearAction')}
            </Button>
            <Button variant="ghost" onClick={() => setConfirmWipe(false)}>
              {t('cancel')}
            </Button>
          </>
        }
      >
        {t('wipeConfirmBody')}
      </Modal>

      <Modal
        open={captureOpen}
        title={t('profileCapture')}
        onClose={() => setCaptureOpen(false)}
        actions={
          <>
            <Button variant="primary" icon="check" onClick={submitCapture} disabled={captureName.trim() === '' || atProfileCap}>
              {t('profileSave')}
            </Button>
            <Button variant="ghost" onClick={() => setCaptureOpen(false)}>
              {t('cancel')}
            </Button>
          </>
        }
      >
        <div className="setting-stack">
          <Field label={t('profileName')}>
            <input
              className="input"
              value={captureName}
              maxLength={PROFILE_LIMITS.maxNameChars}
              placeholder={t('profileNamePlaceholder')}
              aria-label={t('profileName')}
              onChange={(event) => setCaptureName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') submitCapture()
              }}
            />
          </Field>

          <Field label={t('profileServers')} hint={t('profileCaptureHint')}>
            <Segmented<ProfileServerScope>
              value={captureScope}
              options={[
                { value: 'all', label: t('profileScopeAll') },
                { value: 'pinned', label: t('profileScopePinned') },
                { value: 'selected', label: t('profileScopeSelected') }
              ]}
              onChange={(value) => setCaptureScope(value)}
            />
          </Field>

          <Toggle
            checked={captureAppearance}
            onChange={(value) => setCaptureAppearance(value)}
            title={t('profileAppearance')}
            description={t('profileAppearanceDesc')}
          />
        </div>
      </Modal>

      <Modal
        open={renaming !== null}
        title={t('profileRename')}
        onClose={() => setRenaming(null)}
        actions={
          <>
            <Button variant="primary" icon="check" onClick={submitRename} disabled={renameValue.trim() === ''}>
              {t('profileSave')}
            </Button>
            <Button variant="ghost" onClick={() => setRenaming(null)}>
              {t('cancel')}
            </Button>
          </>
        }
      >
        <Field label={t('profileName')}>
          <input
            className="input"
            value={renameValue}
            maxLength={PROFILE_LIMITS.maxNameChars}
            aria-label={t('profileName')}
            onChange={(event) => setRenameValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') submitRename()
            }}
          />
        </Field>
      </Modal>

      <Modal
        open={deleting !== null}
        title={t('profileDeleteTitle')}
        onClose={() => setDeleting(null)}
        actions={
          <>
            <Button variant="danger" icon="trash" onClick={submitDelete}>
              {t('profileDelete')}
            </Button>
            <Button variant="ghost" onClick={() => setDeleting(null)}>
              {t('cancel')}
            </Button>
          </>
        }
      >
        {t('profileDeleteBody', { name: deleting ? pick(deleting.name) : '' })}
      </Modal>

      <Modal
        open={tunElevate}
        title={t('tunElevateTitle')}
        onClose={() => setTunElevate(false)}
        actions={
          <>
            <Button variant="primary" icon="shield" onClick={() => void relaunchForTun()}>
              {t('tunElevateConfirm')}
            </Button>
            <Button variant="ghost" onClick={() => setTunElevate(false)}>
              {t('cancel')}
            </Button>
          </>
        }
      >
        {t('tunElevateBody')}
      </Modal>
    </div>
  )
}
