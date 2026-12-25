/**
 * Settings — bilingual, with language, auto-update and danger zone.
 */
import React, { useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Icon } from '../components/Icon'
import { Button, Card, Field, Modal, Notice, PageHeader, Progress, Segmented, Toggle } from '../components/ui'
import { useStore } from '../lib/store'
import { useI18n, type MsgKey } from '../lib/i18n'
import { RELEASES_URL, ROUTE_MODE_KEY } from '../lib/labels'
import { fa, faDate, faRelative, formatBytes } from '../lib/format'
import { isTauri } from '../lib/platform'
import type {
  Lang,
  LString,
  Profile,
  ProfileServerScope,
  RouteMode,
  Settings as SettingsType,
  UpdateChannel
} from '@shared/bridge'
import { PORT_MAX, PORT_MIN, PROFILE_LIMITS, themeMeta } from '@shared/bridge'
import { EVENT_OPEN_PROFILE_CAPTURE } from '../lib/appEvents'
import { usePageAction } from '../lib/usePageAction'
import {
  PROFILE_FIELD_LABEL,
  PROFILE_FIELD_ORDER,
  formatProfileValue,
  profileDiff,
  profileServers,
  profileSummary,
  type ProfileFormat,
  type ProfileSummary
} from '../lib/profileView'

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
    servers,
    profiles,
    captureProfile,
    renameProfile,
    removeProfile,
    applyProfile,
    moveProfile
  } = useStore()
  const { t, pick, lang, setLang } = useI18n()
  const [updateInfo, setUpdateInfo] = useState<{ current: string | null; latest: string | null; updateAvailable: boolean } | null>(null)
  /** Busy flag for the explicit «download» button (the store only tracks progress). */
  const [downloadingUpdate, setDownloadingUpdate] = useState(false)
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
  /** Which profile the detail modal shows; `null` keeps it closed. */
  const [detail, setDetail] = useState<Profile | null>(null)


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

  /** The release being offered right now, or null when there is nothing to offer. */
  const updateOffer = useMemo(() => {
    const update = state.update
    if (!update.availableVersion || update.ready) return null
    return {
      version: update.availableVersion,
      prerelease: update.prerelease,
      sizeBytes: update.sizeBytes,
      publishedAt: update.publishedAt,
      notes: update.notes,
      releaseUrl: update.releaseUrl
    }
  }, [state.update])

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

  /** A server that is gone has no name left; show a short, harmless id. */
  const truncateId = (id: string): string => (id.length > 12 ? `${id.slice(0, 10)}…` : id)

  /** One line describing what a profile carries, for its row. */
  const profileMeta = (profile: Profile): string => {
    const parts = [t('profileServerCount', { count: fa(profile.serverIds.length) })]
    if (profile.appearance && profile.settings.theme) parts.push(pick(themeMeta(profile.settings.theme).label))
    return parts.join(' • ')
  }

  /* The palette can ask for the capture dialog; the page owns it. */
  usePageAction(EVENT_OPEN_PROFILE_CAPTURE, () => {
    setCaptureOpen(true)
    setCaptureName('')
  })

  const format: ProfileFormat = useMemo(() => ({ t, pick }), [t, pick])

  /**
   * What each row would do *right now*: how many settings differ, and whether
   * applying would rebuild a live tunnel. Recomputed whenever the settings or
   * the list change, so a row never claims a change it no longer makes.
   */
  const summaries = useMemo(() => {
    const map = new Map<string, ProfileSummary>()
    for (const profile of profiles.profiles) map.set(profile.id, profileSummary(settings, profile))
    return map
  }, [profiles.profiles, settings])

  /* The modal follows the stored copy, so a rename or an apply updates it
     instead of showing a stale snapshot; a deleted profile closes it. */
  const detailed = detail ? (profiles.profiles.find((profile) => profile.id === detail.id) ?? null) : null
  const detailSummary = detailed ? (summaries.get(detailed.id) ?? profileSummary(settings, detailed)) : null
  const detailRows = detailed ? profileDiff(settings, detailed, format) : []
  const detailServers = detailed ? profileServers(detailed, servers) : []
  const detailMissing = detailServers.filter((row) => row.missing).length
  const changedKeys = useMemo(() => new Set(detailRows.map((row) => row.key)), [detailRows])

  /** Reordering is the user's way to decide which shortcut applies which setup. */
  const submitMove = (id: string, direction: -1 | 1): void => {
    void moveProfile(id, direction)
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
              const summary = summaries.get(profile.id) ?? profileSummary(settings, profile)
              const name = pick(profile.name)
              return (
                <li key={profile.id} className={`profile-row${active ? ' profile-row--active' : ''}`}>
                  <button
                    type="button"
                    className="profile-row__apply"
                    onClick={() => void applyProfile(profile.id)}
                    title={t('profileApply')}
                    aria-current={active || undefined}
                  >
                    <span className="profile-row__name">{name}</span>
                    <span className="profile-row__meta">{profileMeta(profile)}</span>
                  </button>

                  {/* The diff is the interesting part: it says what applying
                      would do before you commit to it, and it is the door to
                      the full list of stored values. */}
                  <button
                    type="button"
                    className={`profile-row__diff${summary.identical ? ' profile-row__diff--same' : ''}`}
                    onClick={() => setDetail(profile)}
                    title={summary.rebuild ? t('profileRebuildHint') : t('profileDetail')}
                    aria-label={`${t('profileDetail')}: ${name}`}
                  >
                    {summary.rebuild ? <Icon name="refresh" size={12} /> : null}
                    <span>
                      {summary.identical
                        ? t('profileIdentical')
                        : t('profileChangeCount', { count: fa(summary.changes) })}
                    </span>
                  </button>

                  {active ? <span className="profile-row__badge">{t('profileActive')}</span> : null}
                  {index < 9 ? <kbd className="profile-row__kbd">Ctrl+Shift+{fa(index + 1)}</kbd> : null}

                  <span className="profile-row__tools">
                    <button
                      type="button"
                      className="iconbtn"
                      onClick={() => submitMove(profile.id, -1)}
                      disabled={index === 0}
                      title={t('profileMoveUp')}
                      aria-label={`${t('profileMoveUp')}: ${name}`}
                    >
                      <Icon name="chevronUp" size={14} />
                    </button>
                    <button
                      type="button"
                      className="iconbtn"
                      onClick={() => submitMove(profile.id, 1)}
                      disabled={index === profiles.profiles.length - 1}
                      title={t('profileMoveDown')}
                      aria-label={`${t('profileMoveDown')}: ${name}`}
                    >
                      <Icon name="chevronDown" size={14} />
                    </button>
                    <button
                      type="button"
                      className="iconbtn"
                      onClick={() => {
                        setRenaming(profile)
                        setRenameValue(name)
                      }}
                      title={t('profileRename')}
                      aria-label={`${t('profileRename')}: ${name}`}
                    >
                      <Icon name="edit" size={14} />
                    </button>
                    <button
                      type="button"
                      className="iconbtn iconbtn--danger"
                      onClick={() => setDeleting(profile)}
                      title={t('profileDelete')}
                      aria-label={`${t('profileDelete')}: ${name}`}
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
        <div className="profile-card__hints">
          <span>
            {atProfileCap ? t('profileLimit', { max: fa(PROFILE_LIMITS.maxProfiles) }) : t('profileShortcutHint')}
          </span>
          {!atProfileCap && profiles.profiles.length > 1 ? <span>{t('profileOrderHint')}</span> : null}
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
                description={info ? t('autoUpdateHint') : t('devBuildNote')}
              />

              {/* The policy only matters while automatic checks are on. */}
              <AnimatePresence initial={false}>
                {settings.autoUpdate ? (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    style={{ overflow: 'hidden' }}
                  >
                    <div className="setting-stack">
                      <Field label={t('updateChannelField')} hint={t('updateChannelHint')}>
                        <Segmented<UpdateChannel>
                          value={settings.updateChannel}
                          options={[
                            { value: 'stable', label: t('updateChannelStable') },
                            { value: 'beta', label: t('updateChannelBeta') }
                          ]}
                          onChange={(value) => patch({ updateChannel: value })}
                        />
                      </Field>
                      <Toggle
                        checked={settings.updateAutoDownload}
                        onChange={(value) => patch({ updateAutoDownload: value })}
                        title={t('updateAutoDownload')}
                        description={t('updateAutoDownloadHint')}
                      />
                      <Toggle
                        checked={settings.updateAutoInstall}
                        onChange={(value) => patch({ updateAutoInstall: value })}
                        title={t('updateAutoInstall')}
                        description={t('updateAutoInstallHint')}
                        disabled={!settings.updateAutoDownload}
                      />
                    </div>
                  </motion.div>
                ) : null}
              </AnimatePresence>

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
                    {state.update.transferredBytes !== null && state.update.totalBytes !== null ? (
                      <span className="field__hint">
                        {t('updateProgressDetail', {
                          done: formatBytes(state.update.transferredBytes),
                          total: formatBytes(state.update.totalBytes),
                          rate: formatBytes(state.update.bytesPerSecond)
                        })}
                      </span>
                    ) : null}
                  </motion.div>
                ) : null}
              </AnimatePresence>

              {/* An offered release: what changed, how big it is, and the three
                  ways to answer — download, skip, or read the release page. */}
              <AnimatePresence>
                {updateOffer && !state.update.ready && !state.update.downloading ? (
                  <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                    <Notice
                      kind="accent"
                      icon="download"
                      title={t('updateOfferedTitle', { v: updateOffer.version })}
                    >
                      <div className="chips" style={{ marginBottom: 8 }}>
                        {updateOffer.prerelease ? (
                          <span className="badge badge--muted">{t('updatePreRelease')}</span>
                        ) : null}
                        {updateOffer.sizeBytes !== null && updateOffer.publishedAt !== null ? (
                          <span className="badge badge--muted">
                            {t('updateMeta', {
                              size: formatBytes(updateOffer.sizeBytes),
                              date: faDate(updateOffer.publishedAt)
                            })}
                          </span>
                        ) : null}
                      </div>
                      {updateOffer.notes ? (
                        <>
                          <div className="field__label" style={{ marginBottom: 4 }}>
                            {t('updateNotesTitle')}
                          </div>
                          <div className="update-notes">{updateOffer.notes}</div>
                        </>
                      ) : null}
                      <div className="btn-row" style={{ marginTop: 10 }}>
                        <Button
                          size="sm"
                          variant="primary"
                          icon="download"
                          loading={downloadingUpdate}
                          onClick={async () => {
                            setDownloadingUpdate(true)
                            const started = await run(
                              () => window.naxlo.app.downloadUpdate(),
                              t('updateDownloadFailed')
                            )
                            setDownloadingUpdate(false)
                            if (started) pushToast({ kind: 'info', title: t('updateDownloadStarted') })
                          }}
                        >
                          {t('updateDownloadNow')}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          icon="close"
                          onClick={() => patch({ updateSkippedVersion: updateOffer.version })}
                        >
                          {t('updateSkipVersion')}
                        </Button>
                        {updateOffer.releaseUrl ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            icon="external"
                            onClick={() => void window.naxlo.shell.open(updateOffer.releaseUrl as string)}
                          >
                            {t('releasePage')}
                          </Button>
                        ) : null}
                      </div>
                    </Notice>
                  </motion.div>
                ) : null}
              </AnimatePresence>

              {/* A skipped release stays visible until a newer one appears, so
                  the choice can always be taken back. */}
              <AnimatePresence>
                {settings.updateSkippedVersion ? (
                  <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                    <Notice
                      kind="warning"
                      icon="info"
                      title={t('updateSkippedTitle', { v: settings.updateSkippedVersion })}
                    >
                      {t('updateSkippedBody')}
                      <div style={{ marginTop: 10 }}>
                        <Button
                          size="sm"
                          variant="ghost"
                          icon="refresh"
                          onClick={() => patch({ updateSkippedVersion: null })}
                        >
                          {t('updateUnskip')}
                        </Button>
                      </div>
                    </Notice>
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
                          ? settings.updateAutoDownload
                            ? t('appUpdateAutoBody', { v: result.latest ?? '—' })
                            : t('appUpdateAvailableBody', { v: result.latest ?? '—' })
                          : t('appUpToDateBody', { v: result.current })
                      })
                    }
                  }}
                  loading={state.update.checking}
                >
                  {t('checkAppUpdate')}
                </Button>
                {state.update.releaseUrl ? (
                  <Button
                    variant="ghost"
                    icon="external"
                    onClick={() => void window.naxlo.shell.open(state.update.releaseUrl as string)}
                  >
                    {t('releasePage')}
                  </Button>
                ) : null}
              </div>

              <span className="field__hint">
                {t('updateLastChecked', { when: faRelative(state.update.lastCheckedAt) })}
              </span>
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

              <Field label={t('themeField')} hint={t('themeSettingsMoved')}>
                <div className="btn-row">
                  <Button
                    size="sm"
                    icon="palette"
                    onClick={() => window.dispatchEvent(new Event('naxlo:goto-themes'))}
                  >
                    {t('themeOpenPage')}
                  </Button>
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

      {/* What one profile actually holds, and what applying it would change:
          the answer to "is this still the setup I meant?". Values are rendered
          the way the Settings page itself renders them, so a stored route mode
          reads as the same sentence the picker shows. */}
      <Modal
        open={detailed !== null}
        title={t('profileDetailTitle', { name: detailed ? pick(detailed.name) : '' })}
        onClose={() => setDetail(null)}
        actions={
          <>
            <Button
              variant="primary"
              icon="check"
              disabled={detailed === null}
              onClick={() => {
                const id = detailed?.id ?? null
                setDetail(null)
                if (id) void applyProfile(id)
              }}
            >
              {t('profileApply')}
            </Button>
            <Button variant="ghost" onClick={() => setDetail(null)}>
              {t('cancel')}
            </Button>
          </>
        }
      >
        {detailed && detailSummary ? (
          <div className="setting-stack">
            {detailSummary.identical ? (
              <Notice kind="default" icon="check" title={t('profileDetailSame')} />
            ) : (
              <>
                <div className="profile-detail__head">
                  <span className="card__subtitle">{t('profileDetailDiff')}</span>
                  {detailSummary.rebuild ? (
                    <span className="profile-detail__warn">
                      <Icon name="refresh" size={12} /> {t('profileRebuildHint')}
                    </span>
                  ) : null}
                </div>
                <ul className="profile-diff">
                  {detailRows.map((row) => (
                    <li key={row.key} className={`profile-diff__row${row.rebuild ? ' profile-diff__row--rebuild' : ''}`}>
                      <span className="profile-diff__label">{t(row.label)}</span>
                      <span className="profile-diff__cell">
                        <span className="profile-diff__cap">{t('profileDetailNow')}</span>
                        <span className="profile-diff__val">{row.from}</span>
                      </span>
                      <span className="profile-diff__cell">
                        <span className="profile-diff__cap">{t('profileDetailStored')}</span>
                        <span className="profile-diff__val profile-diff__val--to">{row.to}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}

            <div className="card__subtitle">{t('profileDetailValues')}</div>
            <div className="kv">
              {PROFILE_FIELD_ORDER.filter((key) => detailed.settings[key] !== undefined).map((key) => (
                <React.Fragment key={key}>
                  <span className={`kv__key${changedKeys.has(key) ? ' kv__key--changed' : ''}`}>
                    {t(PROFILE_FIELD_LABEL[key])}
                  </span>
                  <span className={`kv__val${changedKeys.has(key) ? ' kv__val--changed' : ''} mono`}>
                    {formatProfileValue(key, detailed.settings[key], format)}
                  </span>
                </React.Fragment>
              ))}
            </div>

            <div className="card__subtitle">{t('profileDetailServers')}</div>
            {detailServers.length === 0 ? (
              <div className="profile-detail__note">{t('profileDetailNoServers')}</div>
            ) : (
              <>
                <ul className="profile-servers">
                  {detailServers.map((row) => (
                    <li
                      key={row.id}
                      className={`profile-servers__chip${row.missing ? ' profile-servers__chip--missing' : ''}`}
                      title={row.missing ? t('profileServerMissing') : undefined}
                    >
                      {row.missing ? <Icon name="alert" size={11} /> : null}
                      <span>{row.missing ? truncateId(row.id) : row.name}</span>
                    </li>
                  ))}
                </ul>
                {detailMissing > 0 ? (
                  <Notice
                    kind="warning"
                    icon="alert"
                    title={t('profileDetailMissing', { count: fa(detailMissing) })}
                  />
                ) : null}
              </>
            )}

            <div className="profile-facts">
              <span>{t(detailed.appearance ? 'profileDetailAppearanceOn' : 'profileDetailAppearanceOff')}</span>
              <span>
                {t('profileDetailCreated')}: {faDate(detailed.createdAt)}
              </span>
              <span>
                {t('profileDetailUpdated')}: {faDate(detailed.updatedAt)}
              </span>
              <span>
                {t('profileDetailApplied')}:{' '}
                {detailed.appliedAt ? faRelative(detailed.appliedAt) : t('profileNever')}
              </span>
            </div>
          </div>
        ) : null}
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
