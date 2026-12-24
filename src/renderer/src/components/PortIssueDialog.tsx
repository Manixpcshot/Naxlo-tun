/**
 * PortIssueDialog — what to do when a local port is already taken.
 *
 * The core cannot bind its SOCKS or HTTP port, so the connection failed with
 * `state.portIssue` set (port, which of the two, and whoever the operating
 * system named as the holder). Instead of leaving the user with a sentence,
 * the dialog asks what to do:
 *
 *   1. «Close it and reconnect» — destructive, so it always goes through a
 *      second modal that lists the exact processes and pids first. Main
 *      re-reads the holder list and only touches pids that were confirmed.
 *   2. «Pick a free port» — moves Naxlo to the nearest bindable port and
 *      remembers it in settings.
 *   3. «Check the port again» — for the user who closed the other program
 *      themselves: probe, then reconnect only if it is genuinely free.
 *   4. «I'll handle it myself» — clears the issue; nothing is touched.
 *
 * Both acting paths reconnect afterwards, and a still-taken port simply
 * publishes a new issue, which reopens the dialog with fresh numbers.
 */
import React, { useEffect, useState } from 'react'
import { Icon } from './Icon'
import { Button, Modal } from './ui'
import { describeHolders } from '@shared/bridge'
import { useStore } from '../lib/store'
import { useI18n } from '../lib/i18n'
import { fa } from '../lib/format'

export function PortIssueDialog(): React.ReactElement | null {
  const { state, run, pushToast, reloadSettings } = useStore()
  const { t } = useI18n()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const issue = state.portIssue ?? null

  useEffect(() => {
    if (!issue) {
      setConfirming(false)
      setBusy(false)
    }
  }, [issue])

  if (!issue) return null

  const holders = issue.holders ?? []
  const kindLabel = t(issue.kind === 'http' ? 'portKindHttp' : 'portKindSocks')
  const portLabel = fa(issue.port)
  const names = describeHolders(holders, 6)

  const reconnect = async (): Promise<void> => {
    await run(() => window.naxlo.connection.connect(), t('errorTitle'))
  }

  const onAutoPick = async (): Promise<void> => {
    setBusy(true)
    const next = await run(() => window.naxlo.ports.autoPick(issue.kind), t('errorTitle'))
    if (next) {
      await reloadSettings()
      const moved = issue.kind === 'http' ? next.httpPort : next.socksPort
      pushToast({ kind: 'success', title: t('portAutoPickedToast', { kind: kindLabel, port: fa(moved) }) })
      await reconnect()
    }
    setBusy(false)
  }

  const onKill = async (): Promise<void> => {
    setBusy(true)
    const report = await run(
      () => window.naxlo.ports.free(issue.port, holders.map((holder) => holder.pid)),
      t('errorTitle')
    )
    setConfirming(false)
    if (report) {
      if (report.killed.length > 0) {
        pushToast({
          kind: 'success',
          title: t('portKilledToast'),
          message: describeHolders(report.killed, 4)
        })
        await reconnect()
      } else {
        pushToast({ kind: 'warning', title: t('portKillFailedToast'), message: names })
      }
    }
    setBusy(false)
  }

  /**
   * «I closed it myself» needs a way back in: probe again, and only reconnect
   * when the port is genuinely free — otherwise say so and keep the list fresh.
   */
  const onRecheck = async (): Promise<void> => {
    setBusy(true)
    const probe = await run(() => window.naxlo.ports.probe(issue.port), t('errorTitle'))
    if (probe) {
      if (probe.state === 'free') {
        await run(() => window.naxlo.ports.dismiss(), t('errorTitle'))
        await reconnect()
      } else {
        pushToast({
          kind: 'warning',
          title: t('portStillBusy'),
          message: describeHolders(probe.holders, 4)
        })
      }
    }
    setBusy(false)
  }

  const onDismiss = (): void => {
    void run(() => window.naxlo.ports.dismiss(), t('errorTitle'))
  }

  const holderList = (
    <ul className="portissue__list">
      {holders.map((holder) => (
        <li key={holder.pid} className="portissue__item">
          <span className="portissue__name">{holder.name || '—'}</span>
          <span className="portissue__pid">PID {fa(holder.pid)}</span>
          {holder.command ? <code className="portissue__cmd" title={holder.command}>{holder.command}</code> : null}
        </li>
      ))}
    </ul>
  )

  return (
    <>
      <Modal
        open={!confirming}
        title={t('portIssueTitle', { port: portLabel })}
        onClose={onDismiss}
        actions={
          <>
            <Button
              variant="danger"
              icon="close"
              loading={busy}
              disabled={holders.length === 0}
              onClick={() => setConfirming(true)}
              title={holders.length === 0 ? t('portIssueNoHolders') : undefined}
            >
              {t('portKillAction')}
            </Button>
            <Button variant="primary" icon="bolt" loading={busy} onClick={() => void onAutoPick()}>
              {t('portAutoPickAction')}
            </Button>
            <Button variant="ghost" icon="search" loading={busy} onClick={() => void onRecheck()}>
              {t('portRecheckAction')}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={onDismiss}>
              {t('portDismissAction')}
            </Button>
          </>
        }
      >
        <p>
          <Icon name="alert" size={14} /> {t('portIssueBody', { kind: kindLabel })}
        </p>
        {holders.length > 0 ? (
          <>
            <div className="card__subtitle">{t('portIssueHolders')}</div>
            {holderList}
          </>
        ) : (
          <p className="portissue__note">{t('portIssueNoHolders')}</p>
        )}
      </Modal>

      <Modal
        open={confirming}
        title={t('portKillConfirmTitle', { port: portLabel })}
        onClose={() => setConfirming(false)}
        actions={
          <>
            <Button variant="danger" icon="close" loading={busy} onClick={() => void onKill()}>
              {t('portKillConfirmOk')}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>
              {t('cancel')}
            </Button>
          </>
        }
      >
        <p>{t('portKillConfirmBody', { list: names })}</p>
        {holderList}
      </Modal>
    </>
  )
}
