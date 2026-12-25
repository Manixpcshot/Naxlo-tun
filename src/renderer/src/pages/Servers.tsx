/**
 * Servers — searchable list with flags, filters and latency testing.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Icon } from '../components/Icon'
import { Flag } from '../components/Flag'
import { ServerCard } from '../components/ServerCard'
import { Button, Modal, PageHeader, SkeletonRow } from '../components/ui'
import { useStore } from '../lib/store'
import { useI18n, type MsgKey } from '../lib/i18n'
import { extractFlagCodes, fa, formatBytes, normaliseForSearch, subUsed } from '../lib/format'
import { AUTO_SERVER_ID, FPN_SERVER_ID } from '@shared/bridge'
import { EVENT_TEST_ALL_SERVERS } from '../lib/appEvents'
import { usePageAction } from '../lib/usePageAction'
import type { ServerView } from '@shared/bridge'

type Filter = 'all' | 'vless' | 'reality' | 'ws' | 'grpc' | 'fast' | 'pinned' | 'profile'

const FILTERS: Array<{ id: Filter; key?: MsgKey; text?: string }> = [
  { id: 'all', key: 'filterAll' },
  { id: 'vless', text: 'VLESS' },
  { id: 'reality', text: 'REALITY' },
  { id: 'ws', text: 'WebSocket' },
  { id: 'grpc', text: 'gRPC' },
  { id: 'fast', key: 'filterFast' },
  { id: 'pinned', key: 'filterPinned' },
  // Only rendered while an applied profile actually claims servers.
  { id: 'profile', key: 'filterProfile' }
]

export function Servers(): React.ReactElement {
  const { servers, state, ready, run, pushToast, reloadServers, profiles } = useStore()
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [sortFast, setSortFast] = useState(false)
  const [testingId, setTestingId] = useState<string | null>(null)
  const [testingAll, setTestingAll] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [country, setCountry] = useState<string | null>(null)

  /** The servers the applied profile was captured with (empty when none is). */
  const profileIds = useMemo(() => {
    const active = profiles.profiles.find((profile) => profile.id === profiles.activeId)
    return new Set(active?.serverIds ?? [])
  }, [profiles])

  // Deleting the applied profile (or applying one that claims no servers) leaves
  // the filter chip hidden, so drop back to "all" instead of showing an empty list.
  useEffect(() => {
    if (filter === 'profile' && profileIds.size === 0) setFilter('all')
  }, [filter, profileIds])

  const filtered = useMemo(() => {
    const q = normaliseForSearch(query)
    let list = servers.filter((server) => {
      if (country && extractFlagCodes(server.name)[0] !== country) return false
      if (q) {
        const haystack = normaliseForSearch(
          `${server.name} ${server.addressMasked} ${server.protocol} ${server.network} ${server.security}`
        )
        if (!haystack.includes(q)) return false
      }
      switch (filter) {
        case 'vless':
          return server.protocol === 'vless'
        case 'reality':
          return server.security === 'reality'
        case 'ws':
          return server.network === 'ws'
        case 'grpc':
          return server.network === 'grpc'
        case 'fast':
          return server.supported && server.latencyMs !== null && server.latencyMs < 400
        case 'pinned':
          return server.pinned
        case 'profile':
          return profileIds.has(server.id)
        default:
          return true
      }
    })
    if (sortFast || filter === 'fast') {
      list = [...list].sort((a, b) => (a.latencyMs ?? 1e9) - (b.latencyMs ?? 1e9))
    }
    return list
  }, [servers, query, filter, sortFast, country, profileIds])

  const testOne = async (server: ServerView): Promise<void> => {
    setTestingId(server.id)
    await run(() => window.naxlo.servers.test(server.id), t('errorTitle'))
    await reloadServers()
    setTestingId(null)
  }

  /* Navigating away during a group test used to leave this 1.5 s poll running
     for the rest of the session, re-reading the whole vault on every tick. */
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  useEffect(
    () => () => {
      if (pollRef.current) clearInterval(pollRef.current)
      pollRef.current = null
    },
    []
  )

  const testAll = async (): Promise<void> => {
    setTestingAll(true)
    if (pollRef.current) clearInterval(pollRef.current)
    pollRef.current = setInterval(() => void reloadServers(), 1500)
    try {
      await run(() => window.naxlo.servers.testAll(), t('errorTitle'))
      await reloadServers()
    } finally {
      if (pollRef.current) clearInterval(pollRef.current)
      pollRef.current = null
      setTestingAll(false)
    }
  }

  /* The command palette hands the group test to this page: the progress state
     and the 1.5 s poll live here, and duplicating them would desynchronise. */
  usePageAction(EVENT_TEST_ALL_SERVERS, () => {
    void testAll()
  })

  const connect = async (server: ServerView): Promise<void> => {
    if (state.connection === 'connected') await run(() => window.naxlo.connection.disconnect(), t('errorTitle'))
    await run(() => window.naxlo.servers.select(server.id), t('errorTitle'))
    await run(() => window.naxlo.connection.connect(server.id), t('errorTitle'))
  }

  const copyLink = async (server: ServerView): Promise<void> => {
    const done = await run(() => window.naxlo.servers.copyLink(server.id), t('errorTitle'))
    if (done) pushToast({ kind: 'warning', title: t('copiedLinkTitle'), message: t('copiedLinkBody') })
  }

  const remove = async (server: ServerView): Promise<void> => {
    await run(() => window.naxlo.servers.remove(server.id), t('errorTitle'))
    pushToast({ kind: 'info', title: t('removedToast'), message: server.name })
  }

  const countries = useMemo(() => {
    const counts = new Map<string, number>()
    for (const server of servers) {
      const code = extractFlagCodes(server.name)[0]
      if (code) counts.set(code, (counts.get(code) ?? 0) + 1)
    }
    return [...counts.entries()]
      .map(([code, count]) => ({ code, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 12)
  }, [servers])

  const hasSupported = servers.some((server) => server.supported)
  const autoResolvedId = state.selectedServerId === AUTO_SERVER_ID ? state.activeServerId : null

  const groups = useMemo(() => {
    const bySub = new Map<string, ServerView[]>()
    const manual: ServerView[] = []
    for (const server of filtered) {
      if (server.subscriptionId) {
        const list = bySub.get(server.subscriptionId)
        if (list) list.push(server)
        else bySub.set(server.subscriptionId, [server])
      } else {
        manual.push(server)
      }
    }
    const order = (list: ServerView[]): ServerView[] =>
      [...list].sort((a, b) => Number(b.pinned) - Number(a.pinned))
    const subs = state.subscriptions
      .map((sub) => ({ sub, servers: order(bySub.get(sub.id) ?? []).slice(0, 300) }))
      .filter((group) => group.servers.length > 0)
    return { subs, manual: order(manual) }
  }, [filtered, state.subscriptions])

  /* One motion layer per row: the card itself is the AnimatePresence child, so
     its exit animation finally runs (the wrapper around it never had one) and
     a row is no longer animated twice on every list update. */
  const renderCard = (server: ServerView, index: number): React.ReactElement => (
    <ServerCard
      key={server.id}
      index={index}
      server={server}
      selected={state.selectedServerId === server.id}
      active={state.connection === 'connected' && state.activeServerId === server.id}
      testing={testingId === server.id}
      onSelect={() => void run(() => window.naxlo.servers.select(server.id), t('errorTitle'))}
      onConnect={() => void connect(server)}
      onTest={() => void testOne(server)}
      onCopy={() => void copyLink(server)}
      onRemove={() => void remove(server)}
      onReveal={() => run(() => window.naxlo.servers.reveal(server.id), t('errorTitle'))}
      onPin={() =>
        void run(() => window.naxlo.servers.pin(server.id), t('errorTitle')).then(() => reloadServers())
      }
    />
  )

  return (
    <div>
      <PageHeader
        title={t('serversTitle')}
        description={t('serversDesc', {
          total: fa(servers.length),
          supported: fa(servers.filter((server) => server.supported).length)
        })}
        actions={
          <>
            <Button icon="gauge" onClick={() => void testAll()} loading={testingAll} disabled={!servers.length}>
              {t('testAll')}
            </Button>
            <Button
              icon="refresh"
              onClick={() => void run(() => window.naxlo.subscription.refresh(), t('errorTitle'))}
              loading={state.subscriptions.some((sub) => sub.fetching)}
            >
              {t('refreshSubscription')}
            </Button>
            <Button variant="danger" icon="trash" onClick={() => setConfirmClear(true)} disabled={!servers.length}>
              {t('clearList')}
            </Button>
          </>
        }
      />

      <div className="serverbar">
        <div className="search" style={{ flex: '1 1 260px' }}>
          <span className="search__icon">
            <Icon name="search" size={15} />
          </span>
          <input className="input" placeholder={t('searchPlaceholder')} value={query} onChange={(event) => setQuery(event.target.value)} />
        </div>

        <div className="chips">
          {FILTERS.filter((item) => item.id !== 'profile' || profileIds.size > 0).map((item) => (
            <button
              key={item.id}
              type="button"
              className={`chip ${filter === item.id ? 'chip--active' : ''}`}
              onClick={() => setFilter(item.id)}
            >
              {item.key ? t(item.key) : item.text}
            </button>
          ))}
        </div>

        <Button size="sm" variant={sortFast ? 'primary' : 'ghost'} icon="filter" onClick={() => setSortFast((v) => !v)} title={t('sortBySpeed')}>
          {t('sortBySpeed')}
        </Button>

        {filtered.length !== servers.length ? (
          <span className="badge badge--muted" title={t('filterResults', { n: fa(filtered.length), total: fa(servers.length) })}>
            {t('filterResults', { n: fa(filtered.length), total: fa(servers.length) })}
          </span>
        ) : null}
      </div>

      {countries.length > 1 ? (
        <div className="chips chips--countries" title={t('filterCountryTitle')}>
          <button type="button" className={`chip ${country === null ? 'chip--active' : ''}`} onClick={() => setCountry(null)}>
            {t('filterAll')}
          </button>
          {countries.map((entry) => (
            <button
              key={entry.code}
              type="button"
              className={`chip ${country === entry.code ? 'chip--active' : ''}`}
              onClick={() => setCountry(country === entry.code ? null : entry.code)}
            >
              <Flag code={entry.code} /> {entry.code.toUpperCase()} · {fa(entry.count)}
            </button>
          ))}
        </div>
      ) : null}

      {hasSupported ? (
        <div
          className={`server autocard ${state.selectedServerId === AUTO_SERVER_ID ? 'server--selected' : ''} ${
            state.connection === 'connected' && state.activeServerId === autoResolvedId ? 'server--active' : ''
          }`}
          role="option"
          aria-selected={state.selectedServerId === AUTO_SERVER_ID}
        >
          <span className="autocard__icon" aria-hidden="true">
            <Icon name="bolt" size={18} />
          </span>
          <span className="server__body">
            <span className="server__title">{t('autoServerName')}</span>
            <span className="field__hint">{t('autoServerDesc')}</span>
          </span>
          <span className="server__actions">
            <Button
              size="sm"
              variant="primary"
              icon="bolt"
              onClick={() =>
                void run(() => window.naxlo.servers.select(AUTO_SERVER_ID), t('errorTitle')).then(() =>
                  run(() => window.naxlo.connection.connect(AUTO_SERVER_ID), t('errorTitle'))
                )
              }
            >
              {t('connect')}
            </Button>
          </span>
        </div>
      ) : null}

      <div
        className={`server autocard ${state.selectedServerId === FPN_SERVER_ID ? 'server--selected' : ''} ${
          state.connection === 'connected' && state.activeServerId === FPN_SERVER_ID ? 'server--active' : ''
        }`}
        role="option"
        aria-selected={state.selectedServerId === FPN_SERVER_ID}
      >
        <span className="autocard__icon" aria-hidden="true">
          <Icon name="globe" size={18} />
        </span>
        <span className="server__body">
          <span className="server__title">Firefox VPN (Mozilla)</span>
          <span className="field__hint">
            {state.fpn.accounts.length > 0 ? t('fpnCardReady') : t('fpnCardNeed')}
          </span>
        </span>
        <span className="server__actions">
          <Button
            size="sm"
            variant={state.fpn.accounts.length > 0 ? 'primary' : 'default'}
            icon="globe"
            disabled={state.fpn.accounts.length === 0}
            onClick={() => void run(() => window.naxlo.connection.connect(FPN_SERVER_ID), t('errorTitle'))}
          >
            {t('connect')}
          </Button>
        </span>
      </div>

      {!ready ? (
        <div className="serverlist">
          {Array.from({ length: 6 }).map((_, index) => (
            <div className="server" key={index} style={{ cursor: 'default' }}>
              <SkeletonRow width={18} height={18} />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <SkeletonRow width="42%" height={13} />
                <SkeletonRow width="26%" height={11} />
              </div>
              <SkeletonRow width={120} height={26} />
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <motion.div className="empty" initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.3 }}>
          <span className="empty__icon">
            <Icon name="servers" size={24} />
          </span>
          <span className="empty__title">{servers.length === 0 ? t('emptyServersTitle') : t('emptySearchTitle')}</span>
          <span className="empty__desc">{servers.length === 0 ? t('emptyServersDesc') : t('emptySearchDesc')}</span>
          {servers.length === 0 ? (
            <Button variant="primary" icon="subscription" onClick={() => window.dispatchEvent(new CustomEvent('naxlo:goto-subscription'))}>
              {t('gotoSubscription')}
            </Button>
          ) : null}
        </motion.div>
      ) : (
        <div className="serverlist" role="listbox" aria-label="servers">
          {groups.subs.map((group) => (
            <section className="group" key={group.sub.id}>
              <header className="group__head">
                <span className="group__dot" aria-hidden="true" />
                <span className="group__name" title={group.sub.name ?? group.sub.maskedUrl}>
                  {group.sub.name ?? group.sub.maskedUrl.replace(/^https?:\/\//, '').split('/')[0]}
                </span>
                <span className="group__meta">
                  {t('subConfigs', { total: fa(group.sub.totalConfigs), supported: fa(group.sub.supportedConfigs) })}
                </span>
                {group.sub.userinfo ? (
                  <span className="group__meta mono">
                    {formatBytes(subUsed(group.sub.userinfo))}
                    {group.sub.userinfo.total ? ` / ${formatBytes(group.sub.userinfo.total)}` : ` · ${t('usageUnlimited')}`}
                  </span>
                ) : null}
                <button
                  type="button"
                  className="btn btn--icon btn--sm group__refresh"
                  title={t('subRefreshOne')}
                  disabled={group.sub.fetching}
                  onClick={() =>
                    void run(() => window.naxlo.subscription.refresh(group.sub.id), t('errorTitle')).then(() => reloadServers())
                  }
                >
                  <Icon name="refresh" size={13} />
                </button>
              </header>
              <AnimatePresence initial={false}>{group.servers.map((server, index) => renderCard(server, index))}</AnimatePresence>
            </section>
          ))}
          {groups.manual.length > 0 ? (
            <section className="group">
              <header className="group__head">
                <span className="group__dot group__dot--manual" aria-hidden="true" />
                <span className="group__name">{t('groupManual')}</span>
                <span className="group__meta">{t('subConfigs', { total: fa(groups.manual.length), supported: fa(groups.manual.filter((server) => server.supported).length) })}</span>
              </header>
              <AnimatePresence initial={false}>{groups.manual.map((server, index) => renderCard(server, index))}</AnimatePresence>
            </section>
          ) : null}
        </div>
      )}

      <Modal
        open={confirmClear}
        title={t('clearConfirmTitle')}
        onClose={() => setConfirmClear(false)}
        actions={
          <>
            <Button
              variant="danger"
              icon="trash"
              onClick={() => {
                void run(() => window.naxlo.servers.clear(), t('errorTitle')).then(() => {
                  setConfirmClear(false)
                  pushToast({ kind: 'info', title: t('clearedToast') })
                })
              }}
            >
              {t('clearAction')}
            </Button>
            <Button variant="ghost" onClick={() => setConfirmClear(false)}>
              {t('cancel')}
            </Button>
          </>
        }
      >
        {t('clearConfirmBody')}
      </Modal>
    </div>
  )
}
