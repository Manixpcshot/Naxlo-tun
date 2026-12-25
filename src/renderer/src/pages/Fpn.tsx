/**
 * Firefox VPN — sign in with a Firefox Account and use Mozilla's own proxy network.
 *
 * The page owns three things the rest of the app does not: the sign-in conversation (which
 * can take several steps, because Mozilla may ask for an emailed code, a TOTP code or an
 * unblock code), the account list with its failover order, and the exit-location choice
 * including a speed test that measures real CONNECT round-trips.
 *
 * Everything secret stays in the main process; this page only ever sees masked emails and
 * quota numbers.
 */
import React, { useEffect, useMemo, useState } from 'react'
import { Icon } from '../components/Icon'
import { Button, Field, Notice, PageHeader, Progress, Segmented, Toggle } from '../components/ui'
import { useStore } from '../lib/store'
import { useI18n } from '../lib/i18n'
import { fa, faRelative, formatBytes } from '../lib/format'
import {
  ALLOWED_TCP_PORTS,
  FPN_FASTEST,
  FPN_SERVER_ID,
  QUOTA_TOTAL_BYTES,
  quotaUsedFraction
} from '@shared/bridge'

export function Fpn(): React.ReactElement {
  const { state, run, settings, saveSettings } = useStore()
  const { lang } = useI18n()
  const fpn = state.fpn

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState<'signin' | 'code' | 'browser' | 'ping' | null>(null)
  const [locations, setLocations] = useState<{ code: string; name: string; recommended: boolean }[]>([])

  const needsCode = fpn.signingIn && fpn.step !== 'signed-in' && fpn.step !== 'failed'
  const signedIn = fpn.accounts.length > 0
  const usedFraction = quotaUsedFraction(fpn.usage)
  const connectedToFpn = state.connection === 'connected' && state.activeServerId === FPN_SERVER_ID

  const tr = useMemo(
    () => ({
      title: lang === 'fa' ? 'وی‌پی‌ان فایرفاکس' : lang === 'tr' ? 'Firefox VPN' : 'Firefox VPN',
      description:
        lang === 'fa'
          ? 'با حساب فایرفاکس وارد شوید و از شبکهٔ پروکسی موزیلا در کل سیستم استفاده کنید.'
          : lang === 'tr'
            ? "Firefox hesabınızla giriş yapın ve Mozilla'nın proxy ağını kullanın."
            : 'Sign in with a Firefox Account and use Mozilla’s proxy network system-wide.',
      signIn: lang === 'fa' ? 'ورود با حساب فایرفاکس' : lang === 'tr' ? 'Firefox hesabıyla giriş' : 'Sign in with Firefox',
      emailLabel: lang === 'fa' ? 'ایمیل' : lang === 'tr' ? 'E-posta' : 'Email',
      passwordLabel: lang === 'fa' ? 'گذرواژه' : lang === 'tr' ? 'Parola' : 'Password',
      submit: lang === 'fa' ? 'ورود' : lang === 'tr' ? 'Giriş' : 'Sign in',
      browser:
        lang === 'fa' ? 'ورود از طریق مرورگر' : lang === 'tr' ? 'Tarayıcı ile giriş' : 'Sign in with a browser',
      browserHint:
        lang === 'fa'
          ? 'اگر حساب شما کد تأیید، کد یکبارمصرف یا بررسی امنیتی می‌خواهد، از این راه وارد شوید.'
          : lang === 'tr'
            ? 'Hesabınız doğrulama kodu veya güvenlik kontrolü istiyorsa bu yöntemi kullanın.'
            : 'Use this when your account needs a verification code, a TOTP code or a browser check.',
      codeLabel: lang === 'fa' ? 'کد تأیید' : lang === 'tr' ? 'Doğrulama kodu' : 'Verification code',
      codeSubmit: lang === 'fa' ? 'ادامه' : lang === 'tr' ? 'Devam' : 'Continue',
      cancel: lang === 'fa' ? 'انصراف' : lang === 'tr' ? 'Vazgeç' : 'Cancel',
      accounts: lang === 'fa' ? 'حساب‌ها' : lang === 'tr' ? 'Hesaplar' : 'Accounts',
      active: lang === 'fa' ? 'فعال' : lang === 'tr' ? 'Etkin' : 'Active',
      remove: lang === 'fa' ? 'حذف' : lang === 'tr' ? 'Kaldır' : 'Remove',
      failover:
        lang === 'fa' ? 'جابه‌جایی خودکار حساب' : lang === 'tr' ? 'Otomatik hesap geçişi' : 'Automatic account failover',
      failoverHint:
        lang === 'fa'
          ? 'وقتی سهمیهٔ یک حساب رو به پایان است، به حساب بعدی در فهرست سوئیچ می‌شود.'
          : lang === 'tr'
            ? 'Bir hesabın kotası dolmak üzereyken sıradaki hesaba geçilir.'
            : 'When an account nears its limit, traffic moves to the next one in the list.',
      threshold:
        lang === 'fa' ? 'آستانهٔ جابه‌جایی' : lang === 'tr' ? 'Geçiş eşiği' : 'Failover threshold',
      location: lang === 'fa' ? 'محل خروج' : lang === 'tr' ? 'Çıkış konumu' : 'Exit location',
      recommended: lang === 'fa' ? 'پیشنهادی (خودکار)' : lang === 'tr' ? 'Önerilen (otomatik)' : 'Recommended (auto)',
      fastest: lang === 'fa' ? 'سریع‌ترین' : lang === 'tr' ? 'En hızlı' : 'Fastest',
      ping: lang === 'fa' ? 'سنجش سرعت' : lang === 'tr' ? 'Hız testi' : 'Speed test',
      transport: lang === 'fa' ? 'پروتکل انتقال' : lang === 'tr' ? 'Aktarım protokolü' : 'Transport',
      transportHint:
        lang === 'fa'
          ? 'HTTP/2 چند تونل را روی یک اتصال جمع می‌کند؛ HTTP/1.1 در شبکه‌هایی که اتصال‌های طولانی را می‌بندند پایدارتر است.'
          : lang === 'tr'
            ? 'HTTP/2 birçok tüneli tek bağlantıda toplar; HTTP/1.1 uzun bağlantıları kapatan ağlarda daha kararlıdır.'
            : 'HTTP/2 multiplexes tunnels over one connection; HTTP/1.1 survives networks that kill long-lived ones.',
      quota: lang === 'fa' ? 'سهمیهٔ ماهانه' : lang === 'tr' ? 'Aylık kota' : 'Monthly allowance',
      connect: lang === 'fa' ? 'اتصال' : lang === 'tr' ? 'Bağlan' : 'Connect',
      disconnect: lang === 'fa' ? 'قطع اتصال' : lang === 'tr' ? 'Bağlantıyı kes' : 'Disconnect',
      backup: lang === 'fa' ? 'پشتیبان‌گیری' : lang === 'tr' ? 'Yedekle' : 'Back up',
      restore: lang === 'fa' ? 'بازیابی' : lang === 'tr' ? 'Geri yükle' : 'Restore',
      refresh: lang === 'fa' ? 'به‌روزرسانی فهرست سرورها' : lang === 'tr' ? 'Sunucu listesini yenile' : 'Refresh servers',
      noAccount:
        lang === 'fa'
          ? 'هنوز حسابی اضافه نشده است. با ایمیل و گذرواژهٔ حساب فایرفاکس وارد شوید.'
          : lang === 'tr'
            ? 'Henüz bir hesap eklenmedi. Firefox hesabınızın e-postası ve parolasıyla giriş yapın.'
            : 'No account yet. Sign in with your Firefox Account email and password.',
      unlimited: lang === 'fa' ? 'نامحدود' : lang === 'tr' ? 'Sınırsız' : 'Unlimited',
      allowedPorts:
        lang === 'fa'
          ? `فقط پورت‌های TCP ${ALLOWED_TCP_PORTS.join('، ')} از تونل رد می‌شوند (محدودیت سمت موزیلا).`
          : lang === 'tr'
            ? `Yalnızca TCP ${ALLOWED_TCP_PORTS.join(', ')} portları tünellenir (Mozilla kısıtı).`
            : `Only TCP ports ${ALLOWED_TCP_PORTS.join(', ')} are tunnelled — a Mozilla-side limit.`,
      bridge: lang === 'fa' ? 'پل محلی' : lang === 'tr' ? 'Yerel köprü' : 'Local bridge',
      listening: lang === 'fa' ? 'در حال گوش دادن' : lang === 'tr' ? 'Dinliyor' : 'Listening',
      stopped: lang === 'fa' ? 'متوقف' : lang === 'tr' ? 'Durduruldu' : 'Stopped',
      exit: lang === 'fa' ? 'خروج از' : lang === 'tr' ? 'Çıkış' : 'Exiting via',
      servers: lang === 'fa' ? 'سرور' : lang === 'tr' ? 'Sunucu' : 'servers',
      passValid:
        lang === 'fa' ? 'اعتبار گذرنامهٔ اتصال' : lang === 'tr' ? 'Proxy pass geçerliliği' : 'Proxy pass valid',
      errorTitle: lang === 'fa' ? 'خطا' : lang === 'tr' ? 'Hata' : 'Error'
    }),
    [lang]
  )

  useEffect(() => {
    if (!signedIn) return
    void run(() => window.naxlo.fpn.locations(), tr.errorTitle).then((list) => {
      if (list) setLocations(list)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn])

  const signIn = async (): Promise<void> => {
    setBusy('signin')
    try {
      await run(() => window.naxlo.fpn.signIn(email, password), tr.errorTitle)
    } finally {
      setBusy(null)
    }
  }

  const submitCode = async (): Promise<void> => {
    setBusy('code')
    try {
      await run(() => window.naxlo.fpn.submitCode(code), tr.errorTitle)
      setCode('')
    } finally {
      setBusy(null)
    }
  }

  const browserSignIn = async (): Promise<void> => {
    setBusy('browser')
    try {
      await run(() => window.naxlo.fpn.browserSignIn(), tr.errorTitle)
    } finally {
      setBusy(null)
    }
  }

  const ping = async (): Promise<void> => {
    setBusy('ping')
    try {
      await run(() => window.naxlo.fpn.ping(), tr.errorTitle)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="page">
      <PageHeader
        title={tr.title}
        description={tr.description}
        actions={
          <>
            <Button size="sm" icon="refresh" onClick={() => void run(() => window.naxlo.fpn.refreshServers(true), tr.errorTitle)}>
              {tr.refresh}
            </Button>
            {connectedToFpn ? (
              <Button size="sm" variant="primary" icon="disconnect" onClick={() => void run(() => window.naxlo.connection.disconnect(), tr.errorTitle)}>
                {tr.disconnect}
              </Button>
            ) : (
              <Button
                size="sm"
                variant="primary"
                icon="power"
                disabled={!signedIn}
                onClick={() => void run(() => window.naxlo.connection.connect(FPN_SERVER_ID), tr.errorTitle)}
              >
                {tr.connect}
              </Button>
            )}
          </>
        }
      />

      {fpn.lastError ? (
        <Notice kind="danger" icon="alert" title={tr.errorTitle}>
          {fpn.lastError}
        </Notice>
      ) : null}

      {fpn.stepMessage && needsCode ? <Notice kind="accent" icon="info">{fpn.stepMessage}</Notice> : null}

      {!signedIn && !needsCode ? (
        <div className="card">
          <div className="card__title">
            <Icon name="lock" size={16} /> {tr.signIn}
          </div>
          <Field label={tr.emailLabel} htmlFor="fpn-email">
            <input
              id="fpn-email"
              className="input"
              type="email"
              autoComplete="username"
              dir="ltr"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </Field>
          <Field label={tr.passwordLabel} htmlFor="fpn-password">
            <input
              id="fpn-password"
              className="input"
              type="password"
              autoComplete="current-password"
              dir="ltr"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void signIn()
              }}
            />
          </Field>
          <div className="row">
            <Button variant="primary" icon="external" loading={busy === 'signin'} disabled={!email.includes('@') || !password} onClick={() => void signIn()}>
              {tr.submit}
            </Button>
            <Button icon="globe" loading={busy === 'browser'} onClick={() => void browserSignIn()}>
              {tr.browser}
            </Button>
          </div>
          <span className="field__hint">{tr.browserHint}</span>
        </div>
      ) : null}

      {needsCode ? (
        <div className="card">
          <div className="card__title">
            <Icon name="shield" size={16} /> {tr.codeLabel}
          </div>
          <Field label={tr.codeLabel} htmlFor="fpn-code">
            <input
              id="fpn-code"
              className="input"
              dir="ltr"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void submitCode()
              }}
            />
          </Field>
          <div className="row">
            <Button variant="primary" loading={busy === 'code'} disabled={code.trim().length < 6} onClick={() => void submitCode()}>
              {tr.codeSubmit}
            </Button>
            <Button icon="close" onClick={() => void run(() => window.naxlo.fpn.cancelSignIn(), tr.errorTitle)}>
              {tr.cancel}
            </Button>
            <Button icon="globe" loading={busy === 'browser'} onClick={() => void browserSignIn()}>
              {tr.browser}
            </Button>
          </div>
        </div>
      ) : null}

      {!signedIn ? <Notice kind="default" icon="info">{tr.noAccount}</Notice> : null}

      {signedIn ? (
        <div className="card">
          <div className="card__title">
            <Icon name="lock" size={16} /> {tr.accounts} · {fa(fpn.accounts.length)}
          </div>
          {fpn.accounts.map((account) => {
            const isActive = account.id === fpn.activeAccountId
            return (
              <div className={`server ${isActive ? 'server--selected' : ''}`} key={account.id}>
                <span className="server__body">
                  <span className="server__title" dir="ltr">
                    {account.emailMasked}
                  </span>
                  <span className="field__hint">
                    {isActive ? `${tr.active} · ` : ''}
                    {account.usage
                      ? account.usage.unlimited
                        ? tr.unlimited
                        : `${formatBytes(account.usage.limitBytes - account.usage.remainingBytes)} / ${formatBytes(account.usage.limitBytes)}`
                      : faRelative(account.createdAtMs)}
                    {account.lastError ? ` · ${account.lastError}` : ''}
                  </span>
                </span>
                <span className="server__actions">
                  {!isActive ? (
                    <Button size="sm" icon="check" onClick={() => void run(() => window.naxlo.fpn.setActive(account.id), tr.errorTitle)}>
                      {tr.active}
                    </Button>
                  ) : null}
                  <Button size="sm" variant="ghost" icon="trash" onClick={() => void run(() => window.naxlo.fpn.remove(account.id), tr.errorTitle)}>
                    {tr.remove}
                  </Button>
                </span>
              </div>
            )
          })}
          <Toggle
            checked={settings.fpnAutoFailover}
            onChange={(value) => void saveSettings({ fpnAutoFailover: value })}
            title={tr.failover}
            description={tr.failoverHint}
          />
          {settings.fpnAutoFailover ? (
            <Field label={`${tr.threshold} · ${fa(settings.fpnSwitchThresholdPercent)}٪`} htmlFor="fpn-threshold">
              <input
                id="fpn-threshold"
                className="input"
                type="range"
                min={50}
                max={99}
                value={settings.fpnSwitchThresholdPercent}
                onChange={(event) => void saveSettings({ fpnSwitchThresholdPercent: Number(event.target.value) })}
              />
            </Field>
          ) : null}
          <div className="row">
            <Button size="sm" icon="download" onClick={() => void run(() => window.naxlo.fpn.exportBackup(), tr.errorTitle)}>
              {tr.backup}
            </Button>
            <Button size="sm" icon="folder" onClick={() => void run(() => window.naxlo.fpn.importBackup(), tr.errorTitle)}>
              {tr.restore}
            </Button>
            <Button size="sm" icon="external" loading={busy === 'browser'} onClick={() => void browserSignIn()}>
              {tr.signIn}
            </Button>
          </div>
        </div>
      ) : null}

      {signedIn ? (
        <div className="card">
          <div className="card__title">
            <Icon name="globe" size={16} /> {tr.location}
          </div>
          <Field label={tr.location} htmlFor="fpn-country">
            <select
              id="fpn-country"
              className="input"
              value={settings.fpnCountry}
              onChange={(event) => void saveSettings({ fpnCountry: event.target.value })}
            >
              <option value="">{tr.recommended}</option>
              <option value={FPN_FASTEST}>{tr.fastest}</option>
              {locations.map((entry) => (
                <option key={entry.code} value={entry.code}>
                  {entry.name} ({entry.code})
                  {entry.recommended ? ' ★' : ''}
                </option>
              ))}
            </select>
          </Field>

          <div className="row">
            <Button size="sm" icon="gauge" loading={busy === 'ping' || fpn.pinging} onClick={() => void ping()}>
              {tr.ping}
            </Button>
            <Segmented
              value={settings.fpnTransport}
              onChange={(value) => void saveSettings({ fpnTransport: value })}
              options={[
                { value: 'h2', label: 'HTTP/2' },
                { value: 'h1', label: 'HTTP/1.1' }
              ]}
            />
          </div>
          <span className="field__hint">{tr.transportHint}</span>

          {fpn.pings.length > 0 ? (
            <div className="serverlist">
              {fpn.pings.map((entry) => (
                <div className="server" key={entry.code}>
                  <span className="server__body">
                    <span className="server__title">
                      {entry.name} <span className="field__hint">({entry.code})</span>
                    </span>
                    <span className="field__hint" dir="ltr">
                      {entry.host}
                    </span>
                  </span>
                  <span className="server__actions">
                    <Button
                      size="sm"
                      variant={settings.fpnCountry === entry.code ? 'primary' : 'ghost'}
                      onClick={() => void saveSettings({ fpnCountry: entry.code })}
                    >
                      {entry.latencyMs === null ? '—' : `${fa(entry.latencyMs)} ms`}
                    </Button>
                  </span>
                </div>
              ))}
            </div>
          ) : null}

          <span className="field__hint">
            {tr.allowedPorts} · {fa(fpn.serverCount)} {tr.servers}
          </span>
        </div>
      ) : null}

      {signedIn ? (
        <div className="card">
          <div className="card__title">
            <Icon name="activity" size={16} /> {tr.quota}
          </div>
          {fpn.usage ? (
            fpn.usage.unlimited ? (
              <Notice kind="accent" icon="check">
                {tr.unlimited}
              </Notice>
            ) : (
              <>
                <Progress
                  value={usedFraction}
                  label={`${formatBytes(fpn.usage.limitBytes - fpn.usage.remainingBytes)} / ${formatBytes(
                    fpn.usage.limitBytes
                  )}`}
                />
                <span className="field__hint">
                  {fpn.usage.resetAtMs ? faRelative(fpn.usage.resetAtMs) : ''}
                </span>
              </>
            )
          ) : (
            <span className="field__hint">{formatBytes(QUOTA_TOTAL_BYTES)}</span>
          )}
          <div className="row">
            <span className="chip">
              {tr.bridge}: {fpn.bridgeListening ? `${tr.listening} · ${fa(fpn.bridgePort ?? 0)}` : tr.stopped}
            </span>
            {fpn.exitHost ? (
              <span className="chip" dir="ltr">
                {tr.exit} {fpn.exitCountryName ?? fpn.exitCountryCode} · {fpn.exitHost}
              </span>
            ) : null}
            {fpn.passExpiresAtMs ? (
              <span className="chip">{`${tr.passValid}: ${faRelative(fpn.passExpiresAtMs)}`}</span>
            ) : null}
          </div>
        </div>
      ) : null}

    </div>
  )
}

export default Fpn
