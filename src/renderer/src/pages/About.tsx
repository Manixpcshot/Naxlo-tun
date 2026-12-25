/**
 * About — version, protection, links, licences. Bilingual.
 */
import React, { useState } from 'react'
import { motion } from 'motion/react'
import { Icon, type IconName } from '../components/Icon'
import { Logo } from '../components/Logo'
import { Button, Card, Notice, PageHeader } from '../components/ui'
import { useStore } from '../lib/store'
import { useI18n, type MsgKey } from '../lib/i18n'
import { isTauri } from '../lib/platform'
import { RELEASES_URL } from '../lib/labels'
import { EVENT_CHECK_UPDATE } from '../lib/appEvents'
import { usePageAction } from '../lib/usePageAction'

/** The runtime this edition is built on — linking to the wrong one confused
 *  Rust-edition users, whose About page advertised Electron. */
const LINKS: Array<{ key: MsgKey; url: string; icon: IconName }> = [
  { key: 'linkRepo', url: 'https://github.com/Manixpcshot/Naxlo-tun', icon: 'external' },
  { key: 'linkXray', url: 'https://github.com/XTLS/Xray-core', icon: 'cpu' },
  { key: 'linkFont', url: 'https://github.com/rastikerdar/vazirmatn', icon: 'link' },
  isTauri()
    ? { key: 'linkTauri', url: 'https://tauri.app', icon: 'info' }
    : { key: 'linkElectron', url: 'https://electronjs.org', icon: 'info' }
]

export function About(): React.ReactElement {
  const { info, settings, pushToast } = useStore()
  const { t, lang } = useI18n()
  const [checking, setChecking] = useState(false)
  const rust = isTauri()
  /* The link rows nudge forward on hover. "Forward" is physical-left in the
     Persian RTL layout and physical-right in English/Turkish, so the offset
     has to follow the active language — a hard-coded -3 pushed English rows
     backwards, away from the arrow they sit next to. */
  const hoverShift = lang === 'fa' ? -3 : 3

  const checkUpdate = async (): Promise<void> => {
    setChecking(true)
    const result = await window.naxlo.app.checkUpdate().catch(() => null)
    setChecking(false)
    if (result) {
      pushToast({
        kind: result.updateAvailable ? 'info' : 'success',
        title: result.updateAvailable ? t('appUpdateAvailable') : t('appUpToDate'),
        message: result.updateAvailable
          ? // Only the Electron edition downloads by itself; the Rust edition
            // (and a manual-download setting) just reports the release.
            rust || !settings.updateAutoDownload
            ? t('appUpdateAvailableBody', { v: result.latest ?? '—' })
            : t('appUpdateAutoBody', { v: result.latest ?? '—' })
          : t('appUpToDateBody', { v: result.current })
      })
    } else {
      pushToast({ kind: 'error', title: t('updateCheckFailed') })
    }
  }

  /* The command palette asks this page to run its own check, so the result
     toast and the spinner stay the ones the button already produces. */
  usePageAction(EVENT_CHECK_UPDATE, () => {
    void checkUpdate()
  })

  const protection =
    info?.protection === 'safeStorage'
      ? t('protectionSafe')
      : info?.protection === 'aes-256-gcm'
        ? t('protectionAes')
        : t('protectionNone')

  return (
    <div>
      <PageHeader title={t('aboutTitle')} description={t('aboutDesc')} />

      <div className="grid grid--2" style={{ alignItems: 'start' }}>
        <Card>
          <div className="about-hero">
            <Logo size={62} animated />
            <div>
              <div className="about-hero__name">naxlo</div>
              <div className="mono about-hero__version">version {info?.version ?? '—'}</div>
            </div>
          </div>

          <div className="kv" style={{ marginTop: 20 }}>
            <span className="kv__key">{t('aboutEdition')}</span>
            <span className="kv__val mono">{rust ? 'Rust · Tauri' : 'Electron'}</span>
            {/* The Rust edition reports "—" for these three, and a row of
                dashes reads as a broken build rather than as a leaner one. */}
            {rust ? null : (
              <>
                <span className="kv__key">{t('aboutElectron')}</span>
                <span className="kv__val mono">{info?.electron ?? '—'}</span>
                <span className="kv__key">Node</span>
                <span className="kv__val mono">{info?.node ?? '—'}</span>
                <span className="kv__key">Chromium</span>
                <span className="kv__val mono">{info?.chrome ?? '—'}</span>
              </>
            )}
            <span className="kv__key">{t('aboutPlatform')}</span>
            <span className="kv__val mono">
              {info?.platform ?? '—'} / {info?.arch ?? '—'}
            </span>
            <span className="kv__key">{t('aboutProtection')}</span>
            <span className="kv__val">{protection}</span>
            <span className="kv__key">{t('aboutDataDir')}</span>
            <span className="kv__val mono" style={{ fontSize: 11 }}>
              {info?.userData ?? '—'}
            </span>
          </div>

          {rust ? (
            <Notice kind="default" icon="info" title={t('rustEditionNote')}>
              <div style={{ marginTop: 10 }}>
                <Button
                  size="sm"
                  icon="download"
                  onClick={() => void window.naxlo.shell.open(RELEASES_URL).catch(() => undefined)}
                >
                  {t('openReleases')}
                </Button>
              </div>
            </Notice>
          ) : null}

          <div className="btn-row" style={{ marginTop: 18 }}>
            {/* Both editions can ask GitHub; only the Electron one installs. */}
            <Button variant="primary" icon="refresh" onClick={() => void checkUpdate()} loading={checking}>
              {t('checkAppUpdate')}
            </Button>
            <Button
              icon="folder"
              onClick={() => {
                void navigator.clipboard
                  ?.writeText(info?.userData ?? '')
                  .then(() => pushToast({ kind: 'success', title: t('dataDirCopied') }))
                  .catch(() => pushToast({ kind: 'error', title: t('copyFailed') }))
              }}
            >
              {t('copyDataDir')}
            </Button>
          </div>
        </Card>

        <div className="setting-col">
          <Card>
            <div className="card__title">
              <Icon name="shield" size={15} /> {t('securityTitle')}
            </div>
            <ul className="about-list">
              {([1, 2, 3, 4, 5, 6] as const).map((index) => (
                <li key={index}>{t(`security${index}` as MsgKey)}</li>
              ))}
            </ul>
          </Card>

          <Card>
            <div className="card__title">
              <Icon name="external" size={15} /> {t('linksTitle')}
            </div>
            <div className="about-links">
              {LINKS.map((link) => (
                <motion.button
                  key={link.url}
                  type="button"
                  className="about-link"
                  whileHover={{ x: hoverShift }}
                  onClick={() => void window.naxlo.shell.open(link.url).catch(() => undefined)}
                >
                  <Icon name={link.icon} size={15} />
                  {t(link.key)}
                </motion.button>
              ))}
            </div>
          </Card>

          <Notice kind="accent" icon="info" title={t('licenseTitle')}>
            {t('licenseBody')}
          </Notice>
        </div>
      </div>
    </div>
  )
}
