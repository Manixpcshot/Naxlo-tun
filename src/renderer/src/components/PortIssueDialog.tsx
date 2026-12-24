/**
 * PortIssueDialog — what to do when a local port is already taken.
 *
 * The core cannot bind its SOCKS or HTTP port, so the connection failed with
 * `state.portIssue` set. Instead of leaving the user with a sentence, the
 * dialog asks what to do:
 *
 *   1. «Close it and reconnect» — destructive, so it always goes through a
 *      second modal that lists the exact processes and pids first, and only
 *      then does main terminate anything (and only pids that were confirmed).
 *   2. «Pick a free port» — moves Naxlo to the nearest bindable port and
 *      remembers it in settings.
 *   3. «Check the port again» — for the user who closed the other program
 *      themselves: probe, then reconnect only if it is genuinely free.
 *   4. «I'll handle it myself» — clears the issue; nothing is touched.
 *
 * Naming the processes costs an OS call (`netstat`/`tasklist` on Windows,
 * `lsof` elsewhere), which on Windows means starting a console utility — so
 * the list is fetched **here, when the user asks to close something**, never
 * during the failed connect: the question has to appear instantly and with
 * nothing flashing past it. Both acting paths reconnect afterwards, and a
 * still-taken port simply publishes a new issue, which reopens the dialog.
 */
import React, { useEffect, useState } from 'react'
import { Icon } from './Icon'
import { Button, Modal } from './ui'
import { describeHolders } from '@shared/bridge'
import type { PortHolder } from '@shared/bridge'
import { useStore } from '../lib/store'
import { useI18n } from '../lib/i18n'
import { fa } from '../lib/format'

export function PortIssueDialog(): React.ReactElement | null {
  const { state, run, pushToast, reloadSettings } = useStore()
  const { t } = useI18n()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  /** null = not looked up yet, [] = looked up and the OS named nobody. */
  const [holders, setHolders] = useState<PortHolder[] | null>(null)
  const [finding, setFinding] = useState(false)
  const issue = state.portIssue ?? null
  const issueAt = issue?.at ?? 0

  // Every new issue starts from scratch: a different port can be blocked, and
  // the previous holder list belongs to the previous question.
  useEffect(() => {
    setConfirming(false)
    setBusy(false)
    setFinding(false)
    setHolders(null)
  }, [issueAt])

  if (!issue) return null

  const known = holders ?? (issue.holders.length > 0 ? issue.holders : null)
  const kindLabel = t(issue.kind === 'http' ? 'portKindHttp' : 'portKindSocks')
  const portLabel = fa(issue.port)
  const names = known ? describeHolders(known, 6) : ''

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

  /** Open the confirmation, fetching the holder list first if we lack it. */
  const onAskToKill = async (): Promise<void> => {
    setConfirming(true)
    if (known) return
    setFinding(true)
    const probe = await run(() => window.naxlo.ports.probe(issue.port, true), t('errorTitle'))
    setFinding(false)
    setHolders(probe ? probe.holders : [])
  }

  const onKill = async (): Promise<void> => {
    if (!known || known.length === 0) return
    setBusy(true)
    const report = await run(
      () => window.naxlo.ports.free(issue.port, known.map((holder) => holder.pid)),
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
   * «I closed it myself» needs a way back in: probe again (bind test only, no
   * console utility), and reconnect only when the port is genuinely free.
   */
  const onRecheck = async (): Promise<void> => {
    setBusy(true)
    const probe = await run(() => window.naxlo.ports.probe(issue.port), t('errorTitle'))
    if (probe) {
      if (probe.state === 'free') {
        await run(() => window.naxlo.ports.dismiss(), t('errorTitle'))
        await reconnect()
      } else {
        pushToast({ kind: 'warning', title: t('portStillBusy') })
      }
    }
    setBusy(false)
  }

  const onDismiss = (): void => {
    void run(() => window.naxlo.ports.dismiss(), t('errorTitle'))
  }

  const holderList = known && known.length > 0 && (
    <ul className="portissue__list">
      {known.map((holder) => (
        <li key={holder.pid} className="portissue__item">
          <span className="portissue__name">{holder.name || '—'}</span>
          <span className="portissue__pid">PID {fa(holder.pid)}</span>
          {holder.command ? <code className="portissue__cmd" title={holder.command}>{holder.command}</code> : null}
        </li>
      ))}
    </ul>
  )

  const killDisabled = finding || (known !== null && known.length === 0)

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
              onClick={() => void onAskToKill()}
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
        {holderList ? (
          <>
            <div className="card__subtitle">{t('portIssueHolders')}</div>
            {holderList}
          </>
        ) : (
          <p className="portissue__note">{t('portIssueLookupNote')}</p>
        )}
      </Modal>

      <Modal
        open={confirming}
        title={t('portKillConfirmTitle', { port: portLabel })}
        onClose={() => setConfirming(false)}
        actions={
          <>
            <Button
              variant="danger"
              icon="close"
              loading={busy || finding}
              disabled={killDisabled}
              onClick={() => void onKill()}
            >
              {t('portKillConfirmOk')}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>
              {t('cancel')}
            </Button>
          </>
        }
      >
        {finding ? (
          <p className="portissue__note">
            <Icon name="spinner" size={13} /> {t('portFindingHolders')}
          </p>
        ) : known && known.length > 0 ? (
          <>
            <p>{t('portKillConfirmBody', { list: names })}</p>
            {holderList}
          </>
        ) : (
          <p className="portissue__note">{t('portIssueNoHolders')}</p>
        )}
      </Modal>
    </>
  )
}
