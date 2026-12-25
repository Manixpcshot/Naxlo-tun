/**
 * Renderer internationalisation (fa / en).
 *
 * `t('key')` resolves against the active language from settings; `pick()`
 * renders bilingual payloads produced by the main process.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo } from 'react'
import type { LString, Lang } from '@shared/i18n'
import { LANG_STORAGE_KEY, pickL } from '@shared/i18n'
import { setFormatLocale } from './format'
import { TR } from './i18n-tr'
import { useStore } from './store'

export type MsgKey = keyof typeof MESSAGES

export const MESSAGES = {
  /* ---------------- shell ---------------- */
  appTagline: { fa: 'پروکسی محلی VLESS', en: 'Local VLESS proxy' },
  menu: { fa: 'منو', en: 'Menu' },
  navHome: { fa: 'اتصال', en: 'Connect' },
  navServers: { fa: 'سرورها', en: 'Servers' },
  navSubscription: { fa: 'اشتراک', en: 'Subscription' },
  navFpn: { fa: 'وی‌پی‌ان فایرفاکس', en: 'Firefox VPN' },
  fpnCardReady: {
    fa: 'خروج از شبکهٔ موزیلا — در صفحهٔ وی‌پی‌ان فایرفاکس مدیریت می‌شود',
    en: 'Exit through Mozilla’s network — managed on the Firefox VPN page'
  },
  fpnCardNeed: {
    fa: 'برای استفاده، ابتدا در صفحهٔ وی‌پی‌ان فایرفاکس وارد حساب شوید',
    en: 'Sign in on the Firefox VPN page to use this exit'
  },
  navStats: { fa: 'آمار', en: 'Stats' },

  /* ---------------- stats ---------------- */
  statsTitle: { fa: 'آمار مصرف', en: 'Usage statistics' },
  statsDesc: {
    fa: 'مدت اتصال، تعداد نشست‌ها و سرورهای پراستفاده — همه روی همین دستگاه و رمزنگاری‌شده.',
    en: 'Connection time, session counts and your most-used servers — all stored encrypted on this device.'
  },
  dismissToast: {
    fa: 'بستن اعلان',
    en: 'Dismiss notification',
    tr: 'Bildirimi kapat'
  },
  statsTotalTime: { fa: 'مجموع اتصال', en: 'Total time connected' },
  statsSessions: { fa: 'نشست‌ها', en: 'Sessions' },
  statsAvgSession: { fa: 'میانگین هر نشست', en: 'Average session' },
  statsBestSpeed: { fa: 'بهترین سرعت', en: 'Best speed' },
  statsTodayBytes: { fa: 'حجم امروز', en: "Today's data" },
  statsTotalBytes: { fa: 'مجموع حجم', en: 'Total data' },
  statsBytesEmpty: { fa: 'هنوز حجمی ثبت نشده', en: 'No volume recorded yet' },
  statsBytesNote: {
    fa: 'حجم هر نشست از شمارشگرهای خود هسته خوانده می‌شود؛ اگر هسته پاسخ ندهد، از کارت شبکهٔ دستگاه تخمین زده می‌شود و در رابط هم «تخمین» نوشته می‌شود.',
    en: "Each session's volume comes from the core's own counters; when the core cannot be reached it is estimated from the network adapter, and the UI says so."
  },
  statsDailyTitle: { fa: '۱۴ روز گذشته', en: 'Last 14 days' },
  statsTopServers: { fa: 'سرورهای پراستفاده', en: 'Most-used servers' },
  statsSpeedTitle: { fa: 'تاریخچهٔ تست سرعت', en: 'Speed test history' },
  statsSpeedLast: { fa: 'آخرین تست', en: 'Last test' },
  statsEmpty: {
    fa: 'هنوز نشستی ثبت نشده؛ بعد از اولین اتصال این صفحه زنده می‌شود.',
    en: 'No sessions recorded yet — connect once and this page comes alive.'
  },
  statsClear: { fa: 'پاک‌کردن آمار', en: 'Clear stats' },
  statsCleared: { fa: 'آمار پاک شد', en: 'Statistics cleared' },
  statsNoSpeed: { fa: 'تست سرعتی ثبت نشده است.', en: 'No speed tests recorded yet.' },
  navSettings: { fa: 'تنظیمات', en: 'Settings' },
  navLogs: { fa: 'گزارش‌ها', en: 'Logs' },
  navAbout: { fa: 'درباره', en: 'About' },
  windowMinimize: { fa: 'کمینه کردن', en: 'Minimize' },
  windowMaximize: { fa: 'بزرگ‌نمایی', en: 'Maximize' },
  windowClose: { fa: 'بستن (برنامه در پس‌زمینه می‌ماند)', en: 'Close (app keeps running)' },
  languageSwitch: { fa: 'English', en: 'فارسی' },
  languageSwitchTitle: { fa: 'تغییر زبان به انگلیسی', en: 'Switch language to Persian' },

  /* ---------------- connection states ---------------- */
  stateIdle: { fa: 'متصل نیستید', en: 'Not connected' },
  stateIdleHint: { fa: 'برای شروع، یک سرور را انتخاب و دکمهٔ اتصال را بزنید.', en: 'Pick a server and press connect to get started.' },
  statePreparing: { fa: 'در حال آماده‌سازی…', en: 'Preparing…' },
  statePreparingHint: { fa: 'هستهٔ Xray و کانفیگ در حال بررسی هستند.', en: 'Checking the Xray core and config.' },
  stateStarting: { fa: 'در حال راه‌اندازی پروکسی…', en: 'Starting proxy…' },
  stateStartingHint: { fa: 'پروکسی محلی در حال ساختن تونل است.', en: 'The local proxy is building the tunnel.' },
  stateConnected: { fa: 'متصل هستید', en: 'Connected' },
  stateConnectedHint: { fa: 'ترافیک از پروکسی محلی ناکسلو عبور می‌کند.', en: 'Traffic flows through the Naxlo local proxy.' },
  stateStopping: { fa: 'در حال قطع اتصال…', en: 'Disconnecting…' },
  stateStoppingHint: { fa: 'پروکسی در حال بسته‌شدن و بازگردانی تنظیمات است.', en: 'Closing the proxy and restoring settings.' },
  stateError: { fa: 'خطا در اتصال', en: 'Connection error' },
  stateErrorHint: { fa: 'جزئیات خطا در پایین نمایش داده شده است.', en: 'Error details are shown below.' },
  stateCoreMissing: { fa: 'هستهٔ Xray آماده نیست', en: 'Xray core not ready' },
  stateCoreMissingHint: { fa: 'هسته را دانلود کنید یا فایل اجرایی را انتخاب نمایید.', en: 'Download the core or choose an executable.' },

  /* ---------------- home ---------------- */
  homeTrafficVia: { fa: 'ترافیک شما از طریق «{name}» عبور می‌کند.', en: 'Your traffic flows through “{name}”.' },
  connect: { fa: 'اتصال', en: 'Connect' },
  disconnect: { fa: 'قطع اتصال', en: 'Disconnect' },
  refreshSubscription: { fa: 'به‌روزرسانی اشتراک', en: 'Refresh subscription' },
  chooseServer: { fa: 'انتخاب سرور', en: 'Choose server' },
  downloadingCore: { fa: 'در حال دریافت هستهٔ Xray از مخزن رسمی…', en: 'Downloading the official Xray core…' },
  errorTitle: { fa: 'خطا', en: 'Error' },
  coreMissingTitle: { fa: 'هستهٔ Xray آماده نیست', en: 'Xray core not ready' },
  coreMissingBody: {
    fa: 'ناکسلو برای ساخت پروکسی محلی به هستهٔ رسمی Xray نیاز دارد. می‌توانید آن را همین‌جا دانلود کنید یا فایل اجرایی را از تنظیمات انتخاب نمایید.',
    en: 'Naxlo needs the official Xray core to build the local proxy. Download it here or pick an executable from Settings.'
  },
  downloadCore: { fa: 'دانلود هسته', en: 'Download core' },
  pickCoreFile: { fa: 'انتخاب فایل xray.exe', en: 'Choose xray.exe' },
  statIp: { fa: 'آی‌پی شما', en: 'Your IP' },
  statIpFootConnected: { fa: 'در حال بررسی…', en: 'Checking…' },
  statIpFootIdle: { fa: 'پس از اتصال مشخص می‌شود', en: 'Shown after connecting' },
  statLatency: { fa: 'تأخیر', en: 'Latency' },
  statLatencyFoot: { fa: 'زمان پاسخ از طریق پروکسی', en: 'Round-trip through the proxy' },
  statUptime: { fa: 'مدت اتصال', en: 'Session' },
  statProxyMode: { fa: 'حالت پروکسی', en: 'Proxy mode' },
  statSessionVolume: { fa: 'حجم این نشست', en: 'Session data' },
  statSessionVolumeIdle: { fa: 'هنوز اندازه‌گیری نشده', en: 'Not measured yet' },
  statSessionVolumeSplit: { fa: '↓ {down} · ↑ {up}', en: '↓ {down} · ↑ {up}' },
  statSessionVolumeRate: { fa: '↓ {down} · ↑ {up} در ثانیه', en: '↓ {down} · ↑ {up} per second' },
  statSessionVolumeCore: { fa: 'شمارشگر خودِ هسته', en: 'Counted by the core itself' },
  statSessionVolumeEstimate: { fa: 'تخمین از کارت شبکهٔ دستگاه', en: 'Estimated from the network adapter' },
  proxyModeSystem: { fa: 'سیستمی', en: 'System-wide' },
  proxyModeManual: { fa: 'دستی', en: 'Manual' },
  proxyModeApplied: { fa: 'ویندوز روی پروکسی ناکسلو تنظیم شد', en: 'Windows is pointed at Naxlo' },
  proxyModePending: { fa: 'در انتظار اعمال', en: 'Pending' },
  proxyModeOff: { fa: 'فقط پروکسی محلی فعال است', en: 'Local proxy only' },
  endpointsTitle: { fa: 'آدرس پروکسی محلی', en: 'Local proxy endpoints' },
  endpointsSubtitle: {
    fa: 'بدون TUN و بدون درایور شبکه — هر برنامه‌ای را می‌توانید دستی روی این آدرس‌ها تنظیم کنید.',
    en: 'No TUN, no network driver — point any app at these endpoints manually.'
  },
  copySocks: { fa: 'کپی SOCKS5', en: 'Copy SOCKS5' },
  socksHint: { fa: 'مناسب برای مرورگرها، ترمینال و بیشتر کلاینت‌ها (پشتیبانی از UDP)', en: 'For browsers, terminals and most clients (UDP supported)' },
  httpHint: { fa: 'برای تنظیم پروکسی سیستم ویندوز و برنامه‌هایی که فقط HTTP پروکسی دارند', en: 'For the Windows system proxy and HTTP-only apps' },
  copiedSocks: { fa: 'آدرس SOCKS5 کپی شد', en: 'SOCKS5 address copied' },
  copyFailed: { fa: 'کپی ناموفق بود', en: 'Copy failed' },
  showIp: { fa: 'نمایش آی‌پی', en: 'Reveal IP' },
  hideIp: { fa: 'پنهان کردن آی‌پی', en: 'Hide IP' },

  /* ---------------- servers ---------------- */
  serversTitle: { fa: 'سرورها', en: 'Servers' },
  serversDesc: { fa: '{total} کانفیگ در خزانهٔ رمزنگاری‌شده • {supported} مورد قابل استفاده', en: '{total} configs in the encrypted vault • {supported} usable' },
  testAll: { fa: 'تست تأخیر همه', en: 'Test all latency' },
  clearList: { fa: 'پاک کردن فهرست', en: 'Clear list' },
  searchPlaceholder: { fa: 'جست‌وجوی نام سرور، پروتکل یا لایهٔ امنیتی…', en: 'Search name, protocol or security…' },
  filterResults: { fa: '{n} نتیجه از {total}', en: '{n} of {total} shown' },
  filterAll: { fa: 'همه', en: 'All' },
  filterFast: { fa: 'سریع‌ترین‌ها', en: 'Fastest' },
  sortBySpeed: { fa: 'مرتب‌سازی بر اساس سرعت', en: 'Sort by speed' },
  emptyServersTitle: { fa: 'هنوز سروری اضافه نشده است', en: 'No servers yet' },
  emptyServersDesc: {
    fa: 'لینک اشتراک خود را در بخش «اشتراک» وارد کنید تا کانفیگ‌های VLESS دریافت و به این فهرست اضافه شوند.',
    en: 'Add your subscription link in the Subscription tab to fetch VLESS configs into this list.'
  },
  emptySearchTitle: { fa: 'نتیجه‌ای برای این جست‌وجو پیدا نشد', en: 'No results for this search' },
  emptySearchDesc: { fa: 'عبارت جست‌وجو یا فیلتر انتخابی را تغییر دهید.', en: 'Try a different query or filter.' },
  gotoSubscription: { fa: 'رفتن به بخش اشتراک', en: 'Go to subscription' },
  hiddenMore: { fa: '{n} مورد دیگر برای روان‌ماندن فهرست پنهان شده‌اند — از جست‌وجو استفاده کنید.', en: '{n} more entries hidden to keep the list smooth — use search.' },
  clearConfirmTitle: { fa: 'پاک کردن فهرست سرورها؟', en: 'Clear the server list?' },
  clearConfirmBody: {
    fa: 'همهٔ کانفیگ‌های دریافت‌شده از اشتراک حذف می‌شوند. لینک اشتراک شما دست‌نخورده باقی می‌ماند و می‌توانید دوباره آن را به‌روزرسانی کنید.',
    en: 'All configs fetched from the subscription are removed. Your subscription link is kept and can be refreshed again.'
  },
  clearAction: { fa: 'پاک کن', en: 'Clear' },
  cancel: { fa: 'انصراف', en: 'Cancel' },
  clearedToast: { fa: 'فهرست سرورها پاک شد', en: 'Server list cleared' },
  removedToast: { fa: 'سرور حذف شد', en: 'Server removed' },
  copiedLinkTitle: { fa: 'لینک کانفیگ کپی شد', en: 'Config link copied' },
  copiedLinkBody: { fa: 'این لینک حاوی کلید است؛ آن را در جای امن نگه دارید.', en: 'This link contains a credential — keep it safe.' },
  untested: { fa: 'تست نشده', en: 'untested' },
  testLatency: { fa: 'تست تأخیر', en: 'Test latency' },
  copyLink: { fa: 'کپی لینک', en: 'Copy link' },
  remove: { fa: 'حذف', en: 'Remove' },
  inUse: { fa: 'در حال استفاده', en: 'in use' },
  insecure: { fa: 'ناامن', en: 'Insecure' },

  /* ---------------- subscription ---------------- */
  subscriptionTitle: { fa: 'اشتراک', en: 'Subscription' },
  subscriptionDesc: {
    fa: 'لینک اشتراک خود را وارد کنید؛ ناکسلو فایل TXT را دریافت، Base64 را بازگشایی و کانفیگ‌ها را تجزیه می‌کند.',
    en: 'Paste your subscription link; Naxlo fetches the TXT file, decodes Base64 and parses the configs.'
  },
  refresh: { fa: 'به‌روزرسانی', en: 'Refresh' },
  importFile: { fa: 'وارد کردن از فایل', en: 'Import from file' },
  urlLabel: { fa: 'لینک اشتراک', en: 'Subscription URL' },
  urlHint: {
    fa: 'لینک شما به‌صورت رمزنگاری‌شده روی همین دستگاه ذخیره می‌شود و هرگز در گزارش‌ها نوشته نمی‌شود.',
    en: 'Stored encrypted on this device and never written to logs.'
  },
  urlPlaceholder: { fa: 'https://example.com/sub/xxxxxxxx', en: 'https://example.com/sub/xxxxxxxx' },
  saveAndFetch: { fa: 'ذخیره و دریافت کانفیگ‌ها', en: 'Save & fetch configs' },
  revealStored: { fa: 'نمایش لینک ذخیره‌شده', en: 'Reveal stored link' },
  deleteSubscription: { fa: 'حذف اشتراک', en: 'Delete subscription' },
  activeSubscription: { fa: 'اشتراک فعال', en: 'Active subscription' },
  lastUpdate: { fa: 'آخرین به‌روزرسانی:', en: 'Last update:' },
  subErrorTitle: { fa: 'خطای دریافت اشتراک', en: 'Subscription error' },
  subStatus: { fa: 'وضعیت اشتراک', en: 'Subscription status' },
  totalConfigs: { fa: 'کل کانفیگ‌ها', en: 'Total configs' },
  supportedConfigs: { fa: 'پشتیبانی‌شده', en: 'Supported' },
  lastFetch: { fa: 'آخرین دریافت', en: 'Last fetch' },
  autoRefreshLabel: { fa: 'به‌روزرسانی خودکار', en: 'Auto refresh' },
  autoRefreshField: { fa: 'به‌روزرسانی خودکار اشتراک', en: 'Automatic subscription refresh' },
  autoRefreshHint: { fa: 'در پس‌زمینه و بدون قطع اتصال فعلی انجام می‌شود.', en: 'Runs in the background without dropping the current connection.' },
  refreshOff: { fa: 'خاموش', en: 'Off' },
  refreshHourly: { fa: 'هر ساعت', en: 'Hourly' },
  refresh6h: { fa: 'هر ۶ ساعت', en: 'Every 6h' },
  refresh12h: { fa: 'هر ۱۲ ساعت', en: 'Every 12h' },
  refreshDaily: { fa: 'هر روز', en: 'Daily' },
  privacyTitle: { fa: 'حریم خصوصی', en: 'Privacy' },
  privacyBody: {
    fa: 'لینک اشتراک، کلیدها و آدرس سرورها داخل یک خزانهٔ رمزنگاری‌شده (DPAPI ویندوز) نگه‌داری می‌شوند، در رابط کاربری به‌صورت پوشیده نمایش داده می‌شوند و هیچ‌گاه در فایل گزارش نوشته نمی‌شوند.',
    en: 'The subscription link, keys and server addresses live in an encrypted vault (Windows DPAPI), appear masked in the UI and are never written to the log file.'
  },
  fetchedToast: { fa: 'اشتراک دریافت شد', en: 'Subscription fetched' },
  refreshedToast: { fa: 'اشتراک به‌روزرسانی شد', en: 'Subscription refreshed' },
  fetchedBody: { fa: '{total} کانفیگ • {supported} مورد پشتیبانی‌شده', en: '{total} configs • {supported} supported' },
  importedToast: { fa: 'کانفیگ‌ها اضافه شدند', en: 'Configs imported' },
  fileBadge: { fa: 'فایل', en: 'File' },
  filePasswordTitle: { fa: 'فایل رمز دارد', en: 'Password-protected file' },
  filePasswordBody: {
    fa: 'رمز فایل را وارد کنید تا کانفیگ‌ها خوانده شوند. رمز به‌صورت رمزنگاری‌شده ذخیره می‌شود و دیگر پرسیده نمی‌شود.',
    en: 'Enter the file password so the configs can be read. It is stored encrypted and never asked again.'
  },
  filePasswordWrong: { fa: 'رمز اشتباه بود؛ دوباره تلاش کنید.', en: 'Wrong password — please try again.' },
  filePasswordPlaceholder: { fa: 'رمز فایل', en: 'File password' },
  filePasswordSubmit: { fa: 'خواندن فایل', en: 'Read file' },
  importedBody: { fa: '{total} مورد در فهرست', en: '{total} in the list' },
  emptyUrlToast: { fa: 'لینک اشتراک خالی است', en: 'Subscription URL is empty' },
  clearSubConfirmTitle: { fa: 'حذف اشتراک و همهٔ سرورها؟', en: 'Delete subscription and all servers?' },
  clearSubConfirmBody: {
    fa: 'اگر متصل هستید، ابتدا اتصال قطع می‌شود. سپس لینک اشتراک و تمام کانفیگ‌ها از خزانهٔ رمزنگاری‌شده پاک می‌شوند. این عمل قابل بازگشت نیست.',
    en: 'If connected, the session ends first. Then the link and all configs are wiped from the encrypted vault. This cannot be undone.'
  },
  deleteAction: { fa: 'حذف کن', en: 'Delete' },
  clearedSubToast: { fa: 'اشتراک و سرورها حذف شدند', en: 'Subscription and servers removed' },
  never: { fa: 'هرگز', en: 'never' },

  /* --------- smart connect, pins, panic (v1.3) --------- */
  autoServerName: { fa: 'خودکار — بهترین سرور', en: 'Auto — best server' },
  autoServerDesc: {
    fa: 'ناکسلو خودش سریع‌ترین سرور سالم را انتخاب می‌کند و در صورت قطعی، خودکار عوض می‌کند.',
    en: 'Naxlo picks the fastest healthy server itself and switches automatically if it fails.'
  },
  autoFailover: { fa: 'سوییچ خودکار در قطعی', en: 'Auto-switch on failure' },
  autoFailoverHint: {
    fa: 'اگر سرور فعال چند بار پیاپی پاسخ نداد، به بهترین سرور بعدی می‌رود.',
    en: 'If the active server fails several times in a row, Naxlo moves to the next best one.'
  },
  autoSwitchedToast: {
    fa: 'سرور قبلی پاسخ نداد؛ به «{name}» سوییچ شد',
    en: 'Previous server stopped answering — switched to “{name}”'
  },
  autoNoCandidates: {
    fa: 'سرور پشتیبانی‌شده‌ای برای انتخاب خودکار وجود ندارد',
    en: 'No supported server is available for auto selection'
  },
  autoPicked: { fa: 'انتخاب خودکار: {name}', en: 'Auto-picked: {name}' },

  pinServer: { fa: 'پین کردن سرور', en: 'Pin server' },
  unpinServer: { fa: 'برداشتن پین', en: 'Unpin server' },
  filterPinned: { fa: 'پین‌شده‌ها', en: 'Pinned' },
  filterCountryTitle: { fa: 'فیلتر بر اساس کشور', en: 'Filter by country' },

  panicTitle: { fa: 'قطع اضطراری', en: 'Panic disconnect' },
  panicHint: {
    fa: 'قطع فوری، بستن پروکسی سیستم و پاک‌کردن ردپا — بدون پرسش.',
    en: 'Instant disconnect, system proxy restored and traces cleared — no questions.'
  },
  panicDone: { fa: 'قطع اضطراری انجام شد', en: 'Panic disconnect completed' },
  panicHotkey: { fa: 'کلید اضطراری سراسری: Ctrl+Alt+Q', en: 'Global panic hotkey: Ctrl+Alt+Q' },

  logsHint: {
    fa: 'متن گزارش‌ها فنی و به زبان انگلیسی است؛ قالب و برچسب‌ها ترجمه شده‌اند.',
    en: 'Log payloads stay technical English; chrome and labels are translated.'
  },
  switchToLang: { fa: 'تغییر زبان به {name}', en: 'Switch language to {name}' },

  /* --------- multi-subscription, quota & speed --------- */
  subsList: { fa: 'اشتراک‌های شما', en: 'Your subscriptions' },
  subsListDesc: {
    fa: 'هر اشتراک جدا نگه داشته می‌شود؛ نام، حجم و تاریخ انقضا از خود سرویس خوانده می‌شود.',
    en: 'Each subscription is kept separately; its name, quota and expiry come from the service itself.'
  },
  subsAdd: { fa: 'افزودن اشتراک', en: 'Add subscription' },
  subsAddHint: {
    fa: 'لینک اشتراک را بچسبانید؛ اگر قبلاً ذخیره شده باشد فقط به‌روزرسانی می‌شود.',
    en: 'Paste a subscription link; if it is already stored it will only be refreshed.'
  },
  subsEmpty: { fa: 'هنوز اشتراکی اضافه نکرده‌اید', en: 'No subscriptions yet' },
  subsEmptyHint: {
    fa: 'لینک اشتراک را بالا بچسبانید یا یک فایل کانفیگ وارد کنید.',
    en: 'Paste a subscription link above or import a config file.'
  },
  subsCount: { fa: '{n} اشتراک', en: '{n} subscriptions' },
  subUnnamed: { fa: 'اشتراک بدون نام', en: 'Unnamed subscription' },
  subFromPanel: { fa: 'نام از سرور اشتراک', en: 'Name from the subscription panel' },
  subRefreshOne: { fa: 'به‌روزرسانی این اشتراک', en: 'Refresh this subscription' },
  subRemoveOne: { fa: 'حذف این اشتراک', en: 'Remove this subscription' },
  subRemoveTitle: { fa: 'حذف اشتراک؟', en: 'Remove subscription?' },
  subRemoveConfirm: {
    fa: 'همهٔ سرورهای این اشتراک حذف می‌شوند. اشتراک‌های دیگر دست‌نخورده می‌مانند.',
    en: 'All servers of this subscription are removed. Other subscriptions stay untouched.'
  },
  subRevealUrl: { fa: 'نمایش لینک کامل', en: 'Reveal full link' },
  subConfigs: { fa: '{total} کانفیگ · {supported} قابل اتصال', en: '{total} configs · {supported} connectable' },
  subUpdated: { fa: 'به‌روزرسانی: {when}', en: 'Updated {when}' },
  subNeverUpdated: { fa: 'هنوز دریافت نشده', en: 'Not fetched yet' },
  subFetching: { fa: 'در حال دریافت…', en: 'Fetching…' },
  subImportFile: { fa: 'وارد کردن فایل', en: 'Import file' },

  usageTitle: { fa: 'حجم اشتراک', en: 'Subscription quota' },
  usageUsed: { fa: 'مصرف‌شده', en: 'Used' },
  usageRemaining: { fa: 'باقی‌مانده', en: 'Remaining' },
  usageTotal: { fa: 'کل حجم', en: 'Total' },
  usageUnlimited: { fa: 'نامحدود', en: 'Unlimited' },
  usagePercent: { fa: '{p}٪ مصرف‌شده', en: '{p}% used' },
  usageExpire: { fa: 'انقضا', en: 'Expires' },
  usageNoExpiry: { fa: 'بدون انقضا', en: 'No expiry' },
  usageExpired: { fa: 'منقضی شده', en: 'Expired' },
  usageDaysLeft: { fa: '{n} روز مانده', en: '{n} days left' },
  usageNoQuota: {
    fa: 'سرور اشتراک اطلاعات حجم را گزارش نکرد',
    en: 'The panel did not report quota information'
  },

  speedTitle: { fa: 'سرعت', en: 'Speed' },
  speedRun: { fa: 'تست سرعت', en: 'Run speed test' },
  speedRunning: { fa: 'در حال اندازه‌گیری…', en: 'Measuring…' },
  speedHint: {
    fa: 'دانلود واقعی از طریق پروکسی فعال اندازه‌گیری می‌شود.',
    en: 'A real download is measured through the active proxy.'
  },
  speedNeedConnect: { fa: 'برای تست سرعت ابتدا متصل شوید', en: 'Connect first to run a speed test' },
  speedValue: { fa: '{n} مگابیت بر ثانیه', en: '{n} Mbps' },
  speedLatency: { fa: 'تأخیر', en: 'Latency' },

  groupManual: { fa: 'کانفیگ‌های دستی / وارد شده', en: 'Manual / imported configs' },
  groupOfSub: { fa: 'سرورهای این اشتراک', en: 'Servers of this subscription' },

  /* ---------------- settings ---------------- */
  settingsTitle: { fa: 'تنظیمات', en: 'Settings' },
  settingsDesc: { fa: 'پورت‌های پروکسی محلی، مسیریابی ترافیک، هستهٔ Xray و رفتار برنامه.', en: 'Local proxy ports, routing, the Xray core and app behaviour.' },
  localProxySection: { fa: 'پروکسی محلی', en: 'Local proxy' },
  localProxyDesc: { fa: 'ناکسلو فقط اینباند لوکال می‌سازد؛ هیچ درایور شبکه یا TUN نصب نمی‌شود.', en: 'Naxlo only creates loopback inbounds — no network driver or TUN is installed.' },
  socksPort: { fa: 'پورت SOCKS5', en: 'SOCKS5 port' },
  socksPortHint: { fa: 'برای مرورگرها و کلاینت‌های پشتیبان UDP', en: 'For browsers and UDP-capable clients' },
  portRangeNote: {
    fa: 'پورت باید عددی کامل بین ۱۰۲۴ و ۶۵۵۳۵ باشد',
    en: 'The port must be a whole number between 1024 and 65535',
    tr: 'Port 1024 ile 65535 arasında bir tam sayı olmalı'
  },
  /* ---- a local port is taken: ask, then act ---- */
  portIssueTitle: { fa: 'پورت {port} آزاد نیست', en: 'Port {port} is not free' },
  portIssueBody: {
    fa: 'هستهٔ Xray نتوانست پورت {kind} را بگیرد، چون جای دیگری بسته شده. چه کار کنم؟',
    en: 'The Xray core could not take the {kind} port — something else is holding it. What should I do?'
  },
  portKindSocks: { fa: 'SOCKS', en: 'SOCKS' },
  portKindHttp: { fa: 'HTTP', en: 'HTTP' },
  portIssueHolders: { fa: 'برنامه‌های روی این پورت', en: 'Processes on this port' },
  portIssueNoHolders: {
    fa: 'سیستم‌عامل نام برنامه را نگفت — بدون دسترسی مدیر دیده نمی‌شود. می‌توانید پورت آزاد دیگری انتخاب کنید.',
    en: 'The operating system did not name the process — it is invisible without elevation. You can pick a free port instead.'
  },
  portFindingHolders: { fa: 'در حال پیدا کردن برنامه‌ها…', en: 'Looking up the programs…' },
  portIssueLookupNote: {
    fa: 'اگر «بستن برنامه» را بزنید، اول فهرست برنامه‌هایی را نشان می‌دهم که این پورت را گرفته‌اند و یک بار دیگر تأیید می‌گیرم.',
    en: 'Choose «Close it» and I will first list the programs holding this port, then ask you to confirm once more.'
  },
  portKillAction: { fa: 'بستن برنامه و اتصال دوباره', en: 'Close it and reconnect' },
  portAutoPickAction: { fa: 'انتخاب پورت آزاد', en: 'Pick a free port' },
  portDismissAction: { fa: 'خودم انجامش می‌دهم', en: "I'll handle it myself" },
  portRecheckAction: { fa: 'بررسی دوبارهٔ پورت', en: 'Check the port again' },
  portKillConfirmTitle: { fa: 'برنامهٔ روی پورت {port} بسته شود؟', en: 'Close the process on port {port}?' },
  portKillConfirmBody: {
    fa: 'این برنامه‌ها بسته می‌شوند: {list}. کار ذخیره‌نشدهٔ داخلشان از بین می‌رود و ناکسلو بعدش خودش دوباره وصل می‌شود.',
    en: 'These programs will be terminated: {list}. Any unsaved work inside them is lost, and Naxlo reconnects afterwards.'
  },
  portKillConfirmOk: { fa: 'ببند و وصل شو', en: 'Close and reconnect' },
  portKilledToast: { fa: 'برنامه بسته شد؛ دوباره وصل می‌شوم', en: 'The process was closed — reconnecting' },
  portKillFailedToast: { fa: 'بستن برنامه ناموفق بود', en: 'Closing the process failed' },
  portAutoPickedToast: { fa: 'پورت {kind} به {port} تغییر کرد', en: 'The {kind} port moved to {port}' },
  portStillBusy: {
    fa: 'پورت هنوز آزاد نشده — دوباره امتحان کنید یا پورت دیگری انتخاب کنید',
    en: 'The port is still taken — try again or pick another one'
  },
  portConflictNote: {
    fa: 'پورت SOCKS و HTTP نمی‌توانند یکی باشند؛ هسته نمی‌تواند دو ورودی را روی یک پورت بگیرد',
    en: 'The SOCKS and HTTP ports must differ — the core cannot bind two inbounds to one port',
    tr: 'SOCKS ve HTTP portları farklı olmalı — çekirdek iki girişi tek porta bağlayamaz'
  },
  httpPort: { fa: 'پورت HTTP', en: 'HTTP port' },
  httpPortHint: { fa: 'برای پروکسی سیستم ویندوز', en: 'For the Windows system proxy' },
  applySystemProxy: { fa: 'تنظیم خودکار پروکسی ویندوز', en: 'Set Windows proxy automatically' },
  applySystemProxyDesc: {
    fa: 'هنگام اتصال، پروکسی سیستم روی پورت HTTP تنظیم و هنگام قطع، تنظیمات قبلی بازگردانی می‌شود.',
    en: 'On connect the system proxy points at the HTTP port; previous settings are restored on disconnect.'
  },
  autoConnectLast: { fa: 'اتصال خودکار در شروع به کار ویندوز', en: 'Auto-connect when Windows starts' },
  autoConnectLastDesc: { fa: 'اگر برنامه با ورود به ویندوز اجرا شود، به آخرین سرور متصل می‌شود.', en: 'If launched at login, reconnect to the last server.' },
  routingSection: { fa: 'مسیریابی ترافیک', en: 'Traffic routing' },
  routeModeLabel: { fa: 'حالت مسیریابی', en: 'Routing mode' },
  routeAllProxy: { fa: 'همه از پروکسی', en: 'All through proxy' },
  routeAllProxyHint: { fa: 'تمام ترافیک (به‌جز لوکال‌هاست و شبکهٔ داخلی) از سرور عبور می‌کند.', en: 'All traffic (except loopback/LAN) goes through the server.' },
  routeIranDirect: { fa: 'سایت‌های ایران مستقیم', en: 'Iran direct' },
  routeIranDirectHint: { fa: 'دامنه‌ها و آی‌پی‌های ایرانی مستقیم و بقیه از پروکسی عبور می‌کنند.', en: 'Iranian domains/IPs go direct, everything else via proxy.' },
  routeLanDirect: { fa: 'شبکهٔ داخلی مستقیم', en: 'LAN direct' },
  routeLanDirectHint: { fa: 'فقط آدرس‌های خصوصی و لوکال مستقیم می‌شوند.', en: 'Only private and loopback addresses go direct.' },
  blockAds: { fa: 'مسدودسازی تبلیغات', en: 'Block ads' },
  blockAdsDesc: { fa: 'دامنه‌های دستهٔ تبلیغات (geosite) پیش از رسیدن به پروکسی مسدود می‌شوند.', en: 'Ad categories (geosite) are blocked before reaching the proxy.' },
  mux: { fa: 'مالتی‌پلکسینگ (Mux)', en: 'Multiplexing (Mux)' },
  muxDesc: { fa: 'چند جریان روی یک اتصال؛ می‌تواند تأخیر را کم کند اما گاهی پایداری را کاهش می‌دهد.', en: 'Multiple streams over one connection; may cut latency but can hurt stability.' },
  muxConcurrency: { fa: 'تعداد جریان هم‌زمان: {n}', en: 'Concurrent streams: {n}' },
  /** Plain label, for the profile detail list (the field above carries a value). */
  muxConcurrencyLabel: { fa: 'تعداد جریان هم‌زمان', en: 'Concurrent streams' },
  allowInsecure: { fa: 'اجازه به گواهی نامعتبر (allowInsecure)', en: 'Allow insecure certificates' },
  allowInsecureDesc: { fa: 'فقط اگر سرور شما گواهی خودامضا دارد. امنیت اتصال را کاهش می‌دهد.', en: 'Only for self-signed servers. Weakens connection security.' },
  testSection: { fa: 'تست اتصال', en: 'Connection test' },
  testSectionDesc: { fa: 'آدرسی که پس از برقراری پروکسی برای سنجش واقعی اتصال استفاده می‌شود.', en: 'URL used to verify real traffic after the proxy starts.' },
  testUrlLabel: { fa: 'آدرس تست', en: 'Test URL' },
  testUrlHint: { fa: 'پاسخ سریع و بدون محتوا بهترین گزینه است (مانند generate_204).', en: 'A fast empty response works best (e.g. generate_204).' },
  coreSection: { fa: 'هستهٔ Xray', en: 'Xray core' },
  coreStatus: { fa: 'وضعیت', en: 'Status' },
  coreReady: { fa: 'آماده', en: 'Ready' },
  coreMissing: { fa: 'نصب نشده', en: 'Not installed' },
  coreVersion: { fa: 'نسخه', en: 'Version' },
  coreSource: { fa: 'منبع', en: 'Source' },
  coreSourceBundled: { fa: 'همراه برنامه', en: 'Bundled' },
  coreSourceDownloaded: { fa: 'دانلود شده', en: 'Downloaded' },
  coreSourceCustom: { fa: 'فایل انتخابی شما', en: 'Your custom file' },
  coreSourceDev: { fa: 'محیط توسعه', en: 'Development' },
  corePath: { fa: 'مسیر', en: 'Path' },
  coreInstall: { fa: 'بازبینی و نصب هسته', en: 'Re-check & install core' },
  coreDownload: { fa: 'دانلود و نصب هسته', en: 'Download & install core' },
  corePickFile: { fa: 'انتخاب فایل اجرایی', en: 'Choose executable' },
  coreCheckUpdate: { fa: 'بررسی نسخهٔ جدید', en: 'Check for new version' },
  coreUpdateAvailable: { fa: 'نسخهٔ جدیدتر موجود است', en: 'A newer version is available' },
  coreUpToDate: { fa: 'هستهٔ شما به‌روز است', en: 'Your core is up to date' },
  coreUpdateBody: { fa: 'نسخهٔ فعلی {current} و آخرین نسخهٔ منتشرشده {latest} است.', en: 'Current {current}, latest published {latest}.' },
  coreErrorTitle: { fa: 'خطای هسته', en: 'Core error' },
  behaviourSection: { fa: 'رفتار و ظاهر', en: 'Behaviour & appearance' },
  autoStart: { fa: 'اجرا هنگام ورود به ویندوز', en: 'Launch at Windows login' },
  minimizeToTray: { fa: 'باقی ماندن در ناحیهٔ اعلان‌ها هنگام بستن پنجره', en: 'Keep running in the tray when the window closes' },
  minimizeToTrayDesc: { fa: 'اتصال شما با بستن پنجره قطع نمی‌شود.', en: 'Closing the window will not disconnect you.' },
  reduceMotion: { fa: 'کاهش انیمیشن‌ها', en: 'Reduce motion' },
  reduceMotionDesc: { fa: 'برای سیستم‌های ضعیف‌تر یا حساسیت به حرکت.', en: 'For weaker machines or motion sensitivity.' },
  languageField: { fa: 'زبان برنامه', en: 'App language' },
  languageFa: { fa: 'فارسی', en: 'Persian' },
  languageEn: { fa: 'انگلیسی', en: 'English' },
  languageTr: { fa: 'ترکی', en: 'Turkish' },
  accentField: { fa: 'رنگ تأکیدی', en: 'Accent colour' },
  statsTodayTitle: { fa: 'امروز', en: 'Today' },
  statsTodayMinutes: { fa: 'زمان اتصال امروز', en: 'Connected today' },
  statsTodaySessions: { fa: 'نشست‌های امروز', en: "Today's sessions" },
  statsTodayBest: { fa: 'بهترین سرعت امروز', en: 'Best speed today' },
  statsTodayAvg: { fa: 'میانگین سرعت امروز', en: 'Average speed today' },
  statsTodayDelta: { fa: '{p}٪ نسبت به دیروز', en: '{p}% vs yesterday' },
  statsTodayEmpty: { fa: 'امروز هنوز اتصالی ثبت نشده است.', en: 'No connection recorded today yet.' },
  navTools: { fa: 'ابزارها', en: 'Tools' },
  toolsTitle: { fa: 'ابزارهای کانفیگ', en: 'Config tools' },
  toolsDesc: {
    fa: 'لینک کانفیگ را بررسی کنید یا از آن QR بسازید تا با گوشی اسکن شود — همه‌چیز روی همین دستگاه انجام می‌شود و هیچ لینکی جایی فرستاده نمی‌شود.',
    en: 'Validate a config link or turn it into a QR code to scan with your phone — everything runs on this device and no link is ever sent anywhere.'
  },
  toolsValidator: { fa: 'اعتبارسنج لینک', en: 'Link validator' },
  toolsPasteHint: { fa: 'یک لینک vless://، vmess://، trojan:// یا ss:// بچسبانید.', en: 'Paste a vless://, vmess://, trojan:// or ss:// link.' },
  toolsValidate: { fa: 'بررسی کن', en: 'Validate' },
  toolsValid: { fa: 'کانفیگ معتبر است — مشکلی پیدا نشد.', en: 'The config is valid — no issues found.' },
  toolsQrTitle: { fa: 'QR برای انتقال به گوشی', en: 'QR for your phone' },
  toolsQrHint: { fa: 'لینک انتخاب‌شده را اسکن کنید؛ همان کانفیگ در اپ اندروید اضافه می‌شود.', en: 'Scan it with your phone — the same config lands in the Android app.' },
  toolsQrMake: { fa: 'ساخت QR', en: 'Make QR' },
  toolsQrEmpty: { fa: 'ابتدا یک لینک وارد کنید.', en: 'Enter a link first.' },
  toolsUseServer: { fa: 'از سرورهای من', en: 'Use one of my servers' },
  toolsCopied: { fa: 'لینک کپی شد', en: 'Link copied' },
  themeField: { fa: 'پوستهٔ ظاهری', en: 'Appearance theme' },
  themeHint: {
    fa: 'شانزده پوسته در دو بخش: ده پالت رنگی و شش تم تصویری که پس‌زمینه‌شان یک عکس واقعی است. «شب» همان ظاهر اصلی و تقریباً مشکی برنامه و پیش‌فرض است؛ هر پوسته با هر پنج رنگ تأکیدی کار می‌کند.',
    en: 'Sixteen themes in two sections: ten colour palettes and six photo themes whose background is a real photograph. "Night" is the signature near-black look and stays the default; every theme works with all five accent colours.'
  },
  themePhotoField: { fa: 'تم‌های تصویری', en: 'Photo themes' },
  navThemes: { fa: 'پوسته‌ها', en: 'Themes', tr: 'Temalar' },
  themesIntro: {
    fa: 'سه خانواده در یک صفحه: پالت‌های رنگی، تم‌های تصویریِ داخل برنامه، و تم‌های عمومی‌ای که روی سرور پروژه منتشر می‌شوند و بدون انتشار نسخهٔ تازه به اینجا می‌رسند.',
    en: 'Three families on one page: the colour palettes, the built-in photo themes, and the public themes published on the project server — those arrive here without a new release.',
    tr: 'Tek sayfada üç aile: renk paletleri, yerleşik fotoğraf temaları ve proje sunucusunda yayımlanan herkese açık temalar — bunlar buraya yeni sürüm olmadan gelir.'
  },
  themeSectionColour: { fa: 'پالت‌های رنگی', en: 'Colour palettes', tr: 'Renk paletleri' },
  themeSectionPublic: { fa: 'تم‌های عمومی', en: 'Public themes', tr: 'Herkese açık temalar' },
  themePublicHint: {
    fa: 'این تم‌ها در vpn.naxlo.ir/file/theme زندگی می‌کنند و پنل ادمین همان‌جا منتشرشان می‌کند؛ انتخاب شما فقط روی همین دستگاه ذخیره می‌شود و یک نسخهٔ کش‌شده رنگ‌ها را بدون اینترنت هم نگه می‌دارد.',
    en: 'These live at vpn.naxlo.ir/file/theme and the admin panel publishes them there; your choice is stored on this device only, and a cached copy keeps the colours working offline.',
    tr: 'Bunlar vpn.naxlo.ir/file/theme adresinde yaşar ve yönetici paneli orada yayımlar; seçiminiz yalnızca bu cihazda saklanır ve önbelleğe alınmış kopya renkleri çevrimdışı da korur.'
  },
  themePublicLoading: {
    fa: 'در حال دریافت فهرست تم‌های عمومی…',
    en: 'Fetching the public theme catalogue…',
    tr: 'Herkese açık tema listesi alınıyor…'
  },
  themePublicEmpty: { fa: 'هنوز تمی نیست.', en: 'No themes yet.', tr: 'Henüz tema yok.' },
  themePublicClear: { fa: 'بدون تم عمومی', en: 'No public theme', tr: 'Herkese açık tema yok' },
  themeSettingsMoved: {
    fa: 'پوسته‌ها حالا صفحهٔ خودشان را دارند؛ پالت‌ها، تم‌های تصویری و تم‌های عمومی همه آنجا هستند.',
    en: 'Themes have their own page now — palettes, photo themes and the public catalogue all live there.',
    tr: 'Temalar artık kendi sayfasında — paletler, fotoğraf temaları ve herkese açık katalog hep orada.'
  },
  themeOpenPage: { fa: 'رفتن به صفحهٔ پوسته‌ها', en: 'Open the themes page', tr: 'Tema sayfasını aç' },
  themePhotoHint: {
    fa: 'پس‌زمینهٔ پنجره خودِ عکس می‌شود و سطح‌های شیشه‌ای روی آن می‌مانند؛ کارت هر تم همان عکسی را نشان می‌دهد که انتخاب می‌کنید.',
    en: 'The window background becomes the photograph itself, with the glass surfaces on top of it — each card shows the very photo you are about to pick.'
  },
  logLevelField: { fa: 'سطح گزارش‌ها', en: 'Log level' },
  logError: { fa: 'فقط خطا', en: 'Errors' },
  logWarn: { fa: 'خطا و هشدار', en: 'Errors & warnings' },
  logInfo: { fa: 'معمولی', en: 'Normal' },
  logDebug: { fa: 'پرجزئیات', en: 'Verbose' },
  dangerSection: { fa: 'منطقهٔ خطر', en: 'Danger zone' },
  dangerDesc: { fa: 'حذف اشتراک، سرورها و تنظیمات از روی این دستگاه. اگر متصل هستید ابتدا اتصال قطع می‌شود.', en: 'Remove subscription, servers and settings from this device. Disconnects first if connected.' },
  wipeAction: { fa: 'پاک‌سازی کامل داده‌ها', en: 'Wipe all data' },
  wipeConfirmTitle: { fa: 'پاک‌سازی کامل داده‌ها؟', en: 'Wipe all data?' },
  wipeConfirmBody: {
    fa: 'لینک اشتراک، کانفیگ‌ها، سرور انتخاب‌شده و هستهٔ دانلودشده حذف می‌شوند. برای استفادهٔ دوباره باید اشتراک را وارد کنید.',
    en: 'The subscription link, configs, selected server and downloaded core are removed. You will need to add the subscription again.'
  },
  wipedToast: { fa: 'همهٔ داده‌ها پاک شد', en: 'All data wiped' },
  saveSettingsFailed: { fa: 'ذخیرهٔ تنظیمات ناموفق بود', en: 'Saving settings failed' },
  downloadingLabel: { fa: '{n}٪ دریافت شد', en: '{n}% downloaded' },
  connectingLabel: { fa: 'در حال اتصال به مخزن رسمی…', en: 'Contacting the official repository…' },

  /* ---------------- updates ---------------- */
  updateSection: { fa: 'به‌روزرسانی خودکار', en: 'Automatic updates' },
  updateSectionDesc: {
    fa: 'هنگام اجرای برنامه، گیت‌هاب بررسی می‌شود؛ نسخهٔ جدید به‌صورت بی‌صدا دانلود و با یک راه‌اندازی دوباره نصب می‌شود.',
    en: 'On launch Naxlo checks GitHub, downloads new releases silently and installs them with a single restart.'
  },
  autoUpdateToggle: { fa: 'بررسی خودکار نسخهٔ جدید', en: 'Check for new versions automatically' },
  autoUpdateHint: {
    fa: 'هنگام شروع برنامه و هر ۶ ساعت یک‌بار گیت‌هاب بررسی می‌شود.',
    en: 'GitHub is checked on launch and then every six hours.'
  },
  updateChannelField: { fa: 'کانال به‌روزرسانی', en: 'Update channel' },
  updateChannelStable: { fa: 'پایدار', en: 'Stable' },
  updateChannelBeta: { fa: 'آزمایشی', en: 'Beta' },
  updateChannelHint: {
    fa: 'کانال پایدار فقط نسخه‌های نهایی را پیشنهاد می‌دهد؛ کانال آزمایشی نسخه‌های بتا را هم شامل می‌شود.',
    en: 'Stable offers final releases only; beta includes pre-releases too.'
  },
  updateAutoDownload: { fa: 'دانلود خودکار نسخهٔ جدید', en: 'Download new versions automatically' },
  updateAutoDownloadHint: {
    fa: 'به‌محض پیدا شدن نسخهٔ جدید، دانلود بی‌صدا در پس‌زمینه آغاز می‌شود.',
    en: 'A new release starts downloading silently in the background.'
  },
  updateAutoInstall: { fa: 'نصب خودکار پس از دانلود', en: 'Install automatically once downloaded' },
  updateAutoInstallHint: {
    fa: 'برنامه یک‌بار بسته و با نسخهٔ جدید باز می‌شود؛ اگر خاموش باشد، خودتان دکمهٔ نصب را می‌زنید.',
    en: 'The app closes once and relaunches on the new version; otherwise you press install yourself.'
  },
  updateChecking: { fa: 'در حال بررسی به‌روزرسانی…', en: 'Checking for updates…' },
  updateDownloading: { fa: 'در حال دانلود نسخهٔ {v}…', en: 'Downloading {v}…' },
  updateReady: { fa: 'نسخهٔ {v} آمادهٔ نصب است', en: 'Version {v} is ready to install' },
  updateReadyBody: {
    fa: 'برنامه یک‌بار بسته شده و با نسخهٔ جدید اجرا می‌شود.',
    en: 'The app will close once and relaunch on the new version.'
  },
  installNow: { fa: 'هم‌اکنون نصب کن', en: 'Install now' },
  updateOfferedTitle: { fa: 'نسخهٔ {v} در دسترس است', en: 'Version {v} is available' },
  updatePreRelease: { fa: 'آزمایشی', en: 'Pre-release' },
  updateMeta: { fa: 'حجم {size} • منتشرشده {date}', en: '{size} • published {date}' },
  updateNotesTitle: { fa: 'تغییرات این نسخه', en: "What's new" },
  updateDownloadNow: { fa: 'دانلود', en: 'Download' },
  updateDownloadStarted: { fa: 'دانلود به‌روزرسانی شروع شد', en: 'The update download started' },
  updateDownloadFailed: { fa: 'دانلود به‌روزرسانی ناموفق بود', en: 'The update download failed' },
  updateSkipVersion: { fa: 'رد کردن این نسخه', en: 'Skip this version' },
  updateSkippedTitle: { fa: 'نسخهٔ {v} را رد کرده‌اید', en: 'You skipped version {v}' },
  updateSkippedBody: {
    fa: 'این نسخه دوباره پیشنهاد نمی‌شود؛ هر نسخهٔ جدیدتر از آن اعلام خواهد شد.',
    en: 'That release will not be offered again; anything newer than it still will be.'
  },
  updateUnskip: { fa: 'پشیمان شدم؛ پیشنهاد بده', en: 'Offer it again' },
  updateLastChecked: { fa: 'آخرین بررسی: {when}', en: 'Last checked: {when}' },
  updateProgressDetail: { fa: '{done} از {total} • {rate}/ثانیه', en: '{done} of {total} • {rate}/s' },
  checkAppUpdate: { fa: 'بررسی نسخهٔ جدید برنامه', en: 'Check for app updates' },
  appUpdateAvailable: { fa: 'نسخهٔ جدید ناکسلو منتشر شد', en: 'A new Naxlo release is out' },
  appUpdateAvailableBody: { fa: 'نسخهٔ {v} در دسترس است', en: 'Version {v} is available' },
  appUpdateAutoBody: {
    fa: 'نسخهٔ {v} به‌صورت خودکار دانلود می‌شود؛ پس از آماده‌شدن، برنامه یک‌بار بسته و با نسخهٔ جدید اجرا می‌شود.',
    en: 'Version {v} is downloading automatically; Naxlo will restart once to install it.'
  },
  connectionModeLabel: { fa: 'حالت اتصال', en: 'Connection mode' },
  connectionModeProxy: { fa: 'پروکسی', en: 'Proxy' },
  connectionModeTun: { fa: 'TUN کل‌سیستمی', en: 'System-wide TUN' },
  connectionModeProxyHint: {
    fa: 'پروکسی محلی + پروکسی سیستم ویندوز؛ سبک و بدون درایور.',
    en: 'Local proxy + Windows system proxy; light and driver-free.'
  },
  connectionModeTunHint: {
    fa: 'کل ترافیک سیستم از تونل عبور می‌کند — حتی برنامه‌هایی که پروکسی را نادیده می‌گیرند. یک‌بار تأیید مدیر (UAC) و درایور رسمی Wintun لازم دارد که خودکار و اعتبارسنجی‌شده دانلود می‌شود.',
    en: 'All system traffic goes through the tunnel — even apps that ignore the proxy. Needs a one-time admin approval (UAC) and the official Wintun driver, downloaded automatically with checksum verification.'
  },
  tunElevateTitle: { fa: 'دسترسی مدیر لازم است', en: 'Administrator rights required' },
  tunElevateBody: {
    fa: 'برای حالت TUN، ناکسلو یک‌بار با دسترسی مدیر باز می‌شود (پنجرهٔ UAC ویندوز). پس از تأیید، برنامه دوباره باز شده و اتصال به‌صورت خودکار در حالت TUN برقرار می‌شود.',
    en: 'For TUN mode, Naxlo relaunches once with administrator rights (the Windows UAC prompt). After approval it reopens and connects automatically in TUN mode.'
  },
  tunElevateConfirm: { fa: 'باز کردن به‌عنوان مدیر', en: 'Relaunch as administrator' },
  appUpToDate: { fa: 'ناکسلو به‌روز است', en: 'Naxlo is up to date' },
  appUpToDateBody: { fa: 'نسخهٔ نصب‌شده: {v}', en: 'Installed version: {v}' },
  updateCheckFailed: { fa: 'بررسی به‌روزرسانی ناموفق بود', en: 'Update check failed' },
  releasePage: { fa: 'صفحهٔ ریلیز', en: 'Release page' },
  devBuildNote: { fa: 'به‌روزرسانی خودکار فقط در نسخهٔ نصب‌شده فعال است.', en: 'Auto-update only runs in packaged builds.' },

  /* ---------------- logs ---------------- */
  logsTitle: { fa: 'گزارش‌ها', en: 'Logs' },
  logsDesc: { fa: 'رویدادهای برنامه و خروجی هستهٔ Xray — همهٔ مقادیر حساس پیش از ذخیره پوشانده شده‌اند.', en: 'App events and Xray core output — sensitive values are masked before storage.' },
  copyAll: { fa: 'کپی همه', en: 'Copy all' },
  clearLogs: { fa: 'پاک کردن', en: 'Clear' },
  logsCopied: { fa: 'گزارش‌ها کپی شد', en: 'Logs copied' },
  levelAll: { fa: 'همه', en: 'All' },
  levelCore: { fa: 'خروجی هسته', en: 'Core output' },
  levelInfo: { fa: 'اطلاع', en: 'Info' },
  levelWarn: { fa: 'هشدار', en: 'Warning' },
  levelError: { fa: 'خطا', en: 'Error' },
  autoScroll: { fa: 'پیمایش خودکار', en: 'Auto scroll' },
  logsNotice: {
    fa: 'هیچ لینک اشتراک، کلید، شناسهٔ کاربری یا آدرس سروری در این گزارش‌ها نوشته نمی‌شود؛ مقادیر حساس با [redacted] جایگزین می‌شوند.',
    en: 'No subscription link, key, user id or server address is ever written here — sensitive values become [redacted].'
  },
  noLogs: { fa: 'گزارشی برای نمایش نیست', en: 'Nothing to show yet' },

  /* ---------------- about ---------------- */
  aboutTitle: { fa: 'دربارهٔ ناکسلو', en: 'About Naxlo' },
  aboutDesc: { fa: 'کلاینت سبک و فارسی‌زبان VLESS برای ویندوز، بدون TUN و بدون درایور.', en: 'A light Persian client for VLESS on Windows — no TUN, no drivers.' },
  aboutEdition: { fa: 'نسخهٔ برنامه', en: 'Edition' },
  aboutElectron: { fa: 'Electron', en: 'Electron' },
  aboutPlatform: { fa: 'سکوی اجرا', en: 'Platform' },
  aboutProtection: { fa: 'محافظت از خزانه', en: 'Vault protection' },
  protectionSafe: { fa: 'DPAPI ویندوز (کلید سیستمی)', en: 'Windows DPAPI (system key)' },
  protectionAes: { fa: 'AES-256-GCM با کلید مشتق از دستگاه', en: 'AES-256-GCM with a device-derived key' },
  protectionNone: { fa: 'در دسترس نیست — داده‌ها ذخیره نمی‌شوند', en: 'Unavailable — nothing is stored' },
  aboutDataDir: { fa: 'پوشهٔ داده', en: 'Data folder' },
  copyDataDir: { fa: 'کپی مسیر داده‌ها', en: 'Copy data path' },
  dataDirCopied: { fa: 'مسیر پوشهٔ داده کپی شد', en: 'Data folder path copied' },
  securityTitle: { fa: 'امنیت و حریم خصوصی', en: 'Security & privacy' },
  security1: { fa: 'لینک اشتراک و کلیدها فقط در خزانهٔ رمزنگاری‌شدهٔ کاربر (DPAPI) ذخیره می‌شوند.', en: 'Subscription links and keys live only in the user’s encrypted vault (DPAPI).' },
  security2: { fa: 'هیچ مقدار حساسی در کنسول، فایل گزارش یا رابط کاربری نوشته نمی‌شود؛ همه‌جا پوشیده است.', en: 'No sensitive value reaches the console, log file or UI — everything is masked.' },
  security3: { fa: 'کانفیگ Xray در فایلی با دسترسی ۰۶۰۰ نوشته و پس از خاموش‌شدن هسته حذف می‌شود.', en: 'The Xray config is written 0600 and deleted once the core exits.' },
  security4: { fa: 'پروکسی سیستم ویندوز پیش از تغییر پشتیبان‌گیری و هنگام قطع بازگردانی می‌شود.', en: 'Windows proxy settings are backed up before change and restored on disconnect.' },
  security5: { fa: 'بدون TUN، بدون Wintun، بدون سرویس سیستمی و بدون دسترسی مدیریتی.', en: 'No TUN, no Wintun, no system service, no admin rights.' },
  security6: { fa: 'هستهٔ Xray از مخزن رسمی دانلود و با SHA-512 منتشرشده اعتبارسنجی می‌شود.', en: 'The Xray core is downloaded from the official repo and verified with SHA-512.' },
  linksTitle: { fa: 'پیوندها', en: 'Links' },
  linkRepo: { fa: 'مخزن پروژه در گیت‌هاب', en: 'Project repository on GitHub' },
  linkXray: { fa: 'هستهٔ Xray-core', en: 'Xray-core' },
  linkFont: { fa: 'قلم وزیرمتن', en: 'Vazirmatn font' },
  linkElectron: { fa: 'مستندات Electron', en: 'Electron docs' },
  linkTauri: { fa: 'مستندات Tauri', en: 'Tauri docs' },
  rustEditionNote: {
    fa: 'به‌روزرسانی خاموش در نسخهٔ Rust نیست؛ تازه‌ترین نسخه را از صفحهٔ انتشارهای GitHub بگیرید.',
    en: 'The Rust edition has no silent self-update — grab the newest build from the GitHub releases page.'
  },
  openReleases: { fa: 'صفحهٔ انتشارها', en: 'Open releases page' },
  rustEditionTitle: { fa: 'نسخهٔ Rust / Tauri', en: 'Rust / Tauri edition' },
  rustEditionDesc: {
    fa: 'این نسخه روی بک‌اند Rust و WebView بومی اجرا می‌شود — سبک‌تر، و روی ویندوز، لینوکس و مک. حالت TUN و به‌روزرسانی خاموش خودکار فقط در نسخهٔ Electron هستند؛ بقیهٔ امکانات — از جمله هر ده پوسته و هر سه زبان — اینجا هم کار می‌کنند.',
    en: 'This build runs on a Rust backend and the native webview — lighter, and available for Windows, Linux and macOS. TUN mode and silent self-update are Electron-only; everything else, including all ten themes and all three languages, works here too.'
  },
  licenseTitle: { fa: 'پروانه', en: 'License' },
  licenseBody: {
    fa: 'ناکسلو با پروانهٔ MIT منتشر می‌شود. هستهٔ Xray با پروانهٔ MPL-2.0 و قلم وزیرمتن با پروانهٔ OFL عرضه می‌شوند. این برنامه هیچ وابستگی به سرویس یا شرکت خاصی ندارد.',
    en: 'Naxlo is MIT licensed. Xray core is MPL-2.0 and the Vazirmatn font is OFL. The app has no dependency on any service or company.'
  },

  /* ---------------- status bar ---------------- */
  statusProxyOn: { fa: 'پروکسی سیستم فعال است', en: 'System proxy active' },
  statusProxyOff: { fa: 'پروکسی سیستم اعمال نشده', en: 'System proxy not applied' },
  statusCore: { fa: 'هسته:', en: 'Core:' },
  statusCoreMissing: { fa: 'نصب نشده', en: 'not installed' },

  /* ---------------- profiles ---------------- */
  profilesSection: { fa: 'پروفایل‌های اتصال', en: 'Connection profiles' },
  profilesSectionDesc: {
    fa: 'مجموعهٔ تنظیمات و سرورهایت را با یک نام ذخیره کن و با یک کلیک برگردان.',
    en: 'Save a named set of settings and servers, then bring it back in one click.'
  },
  profileCapture: { fa: 'ذخیرهٔ وضعیت فعلی', en: 'Save the current setup' },
  profileSave: { fa: 'ذخیرهٔ پروفایل', en: 'Save profile' },
  profileCaptureHint: {
    fa: 'پورت‌ها، مسیریابی، ماکس، آدرس تست و سوییچ خودکار — به‌همراه سرورهای انتخاب‌شده.',
    en: 'Ports, routing, mux, the test URL and auto-failover — plus the servers you pick.'
  },
  profileName: { fa: 'نام پروفایل', en: 'Profile name' },
  profileNamePlaceholder: { fa: 'مثلاً «کار» یا «مهمان»', en: 'e.g. “Work” or “Guest”' },
  profileAppearance: { fa: 'ظاهر هم با پروفایل عوض شود', en: 'Switch the appearance too' },
  profileAppearanceDesc: {
    fa: 'تم و رنگ تأکیدی همراه این پروفایل اعمال می‌شوند.',
    en: 'The theme and accent are applied with this profile.'
  },
  profileServers: { fa: 'سرورهای پروفایل', en: 'Profile servers' },
  profileScopeAll: { fa: 'همهٔ سرورها', en: 'All servers' },
  profileScopePinned: { fa: 'فقط ستاره‌دارها', en: 'Starred only' },
  profileScopeSelected: { fa: 'فقط سرور جاری', en: 'Current server only' },
  profileApply: { fa: 'اعمال', en: 'Apply' },
  profileApplied: { fa: 'پروفایل اعمال شد', en: 'Profile applied' },
  profileCaptured: { fa: 'پروفایل ذخیره شد', en: 'Profile saved' },
  profileRenamed: { fa: 'نام پروفایل عوض شد', en: 'Profile renamed' },
  profileDeleted: { fa: 'پروفایل حذف شد', en: 'Profile deleted' },
  profileActive: { fa: 'فعال', en: 'Active' },
  profileRename: { fa: 'تغییر نام', en: 'Rename' },
  profileDelete: { fa: 'حذف', en: 'Delete' },
  profileDeleteTitle: { fa: 'این پروفایل حذف شود؟', en: 'Delete this profile?' },
  profileDeleteBody: {
    fa: '«{name}» از فهرست پروفایل‌ها پاک می‌شود. تنظیمات جاری دست‌نخورده می‌ماند.',
    en: '“{name}” is removed from the profile list. Your current settings stay as they are.'
  },
  profileEmpty: {
    fa: 'هنوز پروفایلی نداری؛ وضعیت فعلی را ذخیره کن تا بعداً یک‌کلیک برگردد.',
    en: 'No profiles yet — save the current setup to bring it back in one click.'
  },
  profileCount: { fa: '{count} پروفایل', en: '{count} profiles' },
  profileServerCount: { fa: '{count} سرور', en: '{count} servers' },
  profileConfirmTitle: { fa: 'اتصال دوباره لازم است', en: 'This needs a reconnect' },
  profileConfirmBody: {
    fa: '«{name}» این موارد را عوض می‌کند و تونلِ برقرار از نو ساخته می‌شود: {changes}',
    en: '“{name}” changes {changes}, so the live tunnel has to be rebuilt.'
  },
  profileConfirmApply: { fa: 'اعمال و اتصال دوباره', en: 'Apply and reconnect' },
  profileLimit: { fa: 'حداکثر {max} پروفایل می‌شود ساخت.', en: 'At most {max} profiles can be saved.' },
  profileShortcutHint: { fa: 'میان‌بر: Ctrl+Shift+۱ تا ۹', en: 'Shortcut: Ctrl+Shift+1 to 9' },
  profileQuickLabel: { fa: 'پروفایل', en: 'Profile' },

  /* what applying a profile would actually do, before it is applied */
  profileIdentical: { fa: 'همسان با اکنون', en: 'Same as now' },
  profileChangeCount: { fa: '{count} تغییر', en: '{count} changes' },
  profileRebuildHint: {
    fa: 'اعمال این پروفایل، تونلِ برقرار را از نو می‌سازد.',
    en: 'Applying this profile rebuilds the live tunnel.'
  },
  profileMoveUp: { fa: 'انتقال به بالا', en: 'Move up' },
  profileMoveDown: { fa: 'انتقال به پایین', en: 'Move down' },
  profileMoved: { fa: 'ترتیب پروفایل‌ها به‌روز شد', en: 'Profile order updated' },
  profileOrderHint: {
    fa: 'ترتیب دست شماست: زیرمنوی tray و میان‌برهای Ctrl+Shift+۱ تا ۹ هم همان را دنبال می‌کنند.',
    en: 'You set the order: the tray submenu and the Ctrl+Shift+1 to 9 shortcuts follow it.'
  },
  profileDetail: { fa: 'جزئیات', en: 'Details' },
  profileDetailTitle: { fa: 'پروفایل «{name}»', en: 'Profile “{name}”' },
  profileDetailSame: {
    fa: 'این پروفایل با تنظیمات فعلی همسان است؛ اعمالش چیزی را عوض نمی‌کند.',
    en: 'This profile matches the current settings — applying it changes nothing.'
  },
  profileDetailDiff: { fa: 'تفاوت با تنظیمات فعلی', en: 'Difference from the current settings' },
  profileDetailNow: { fa: 'اکنون', en: 'Now' },
  profileDetailStored: { fa: 'پروفایل', en: 'Profile' },
  profileDetailValues: { fa: 'مقادیر ذخیره‌شده', en: 'Stored values' },
  profileDetailServers: { fa: 'سرورهای این پروفایل', en: 'Servers in this profile' },
  profileDetailNoServers: {
    fa: 'سروری ضبط نشده؛ اتصال با همان سروری می‌ماند که اکنون انتخاب است.',
    en: 'No servers were captured — the connection keeps whatever is selected now.'
  },
  profileDetailMissing: {
    fa: '{count} سرور حذف‌شده؛ هنگام اعمال نادیده گرفته می‌شوند.',
    en: '{count} removed server(s), skipped when the profile is applied.'
  },
  profileDetailAppearanceOn: { fa: 'پوسته و رنگ تأکیدی هم اعمال می‌شود.', en: 'The theme and accent are applied too.' },
  profileDetailAppearanceOff: {
    fa: 'ظاهر اعمال نمی‌شود؛ پوستهٔ شما دست‌نخورده می‌ماند.',
    en: 'The appearance is left alone.'
  },
  profileServerMissing: { fa: 'سرور حذف‌شده', en: 'Removed server' },
  profileDetailCreated: { fa: 'ضبط‌شده', en: 'Captured' },
  profileDetailUpdated: { fa: 'آخرین ویرایش', en: 'Last edited' },
  profileDetailApplied: { fa: 'آخرین اعمال', en: 'Last applied' },
  profileNever: { fa: 'هرگز', en: 'Never' },

  /* values, named — a diff has to say the colour, not show a swatch */
  valueOn: { fa: 'روشن', en: 'On' },
  valueOff: { fa: 'خاموش', en: 'Off' },
  valueUnset: { fa: 'تنظیم‌نشده', en: 'Not set' },
  accentCyan: { fa: 'فیروزه‌ای', en: 'Cyan' },
  accentViolet: { fa: 'بنفش', en: 'Violet' },
  accentEmerald: { fa: 'زمردی', en: 'Emerald' },
  accentAmber: { fa: 'کهربایی', en: 'Amber' },
  accentRose: { fa: 'صورتی', en: 'Rose' },

  /* ---------------- command palette ---------------- */
  paletteTitle: { fa: 'پالت فرمان', en: 'Command palette' },
  palettePlaceholder: {
    fa: 'جست‌وجوی فرمان، صفحه، پروفایل یا پوسته…',
    en: 'Search commands, pages, profiles or themes…'
  },
  paletteOpen: { fa: 'جست‌وجوی فرمان‌ها', en: 'Search commands' },
  paletteOpenTitle: { fa: 'باز کردن پالت فرمان', en: 'Open the command palette' },
  paletteEmpty: { fa: 'فرمانی با این نام پیدا نشد.', en: 'Nothing matches that.' },
  paletteEmptyHint: {
    fa: 'نام صفحه، پروفایل یا پوسته را بنویسید — عبارت انگلیسی هم در رابط فارسی پیدا می‌شود.',
    en: 'Type a page, profile or theme name — Persian works in the English UI too.'
  },
  paletteRecent: { fa: 'اخیر', en: 'Recent' },
  paletteGroupPages: { fa: 'صفحه‌ها', en: 'Pages' },
  paletteGroupActions: { fa: 'کارها', en: 'Actions' },
  paletteGroupProfiles: { fa: 'پروفایل‌ها', en: 'Profiles' },
  paletteGroupAppearance: { fa: 'پوسته و رنگ', en: 'Theme and accent' },
  paletteGroupLanguage: { fa: 'زبان', en: 'Language' },
  paletteGroupWindow: { fa: 'پنجره', en: 'Window' },
  paletteHintMove: { fa: 'حرکت', en: 'Move' },
  paletteHintRun: { fa: 'اجرا', en: 'Run' },
  paletteHintClose: { fa: 'بستن', en: 'Close' },
  cmdConnect: { fa: 'اتصال به بهترین سرور', en: 'Connect to the best server' },
  cmdDisconnect: { fa: 'قطع اتصال', en: 'Disconnect' },
  cmdPanic: { fa: 'قطع اضطراری و بازگردانی پروکسی', en: 'Panic: disconnect and restore the proxy' },
  cmdRefreshSubs: { fa: 'به‌روزرسانی اشتراک‌ها', en: 'Refresh subscriptions' },
  cmdImportFile: { fa: 'وارد کردن کانفیگ از فایل', en: 'Import configs from a file' },
  cmdTestAll: { fa: 'تست تأخیر همهٔ سرورها', en: 'Test the latency of every server' },
  cmdCaptureProfile: { fa: 'ذخیرهٔ تنظیمات فعلی به‌عنوان پروفایل', en: 'Save the current settings as a profile' },
  cmdApplyProfile: { fa: 'اعمال پروفایل: {name}', en: 'Apply profile: {name}' },
  cmdCheckUpdate: { fa: 'بررسی به‌روزرسانی برنامه', en: 'Check for an app update' },
  cmdOpenReleases: { fa: 'باز کردن صفحهٔ انتشارها', en: 'Open the releases page' },
  cmdReduceMotion: { fa: 'حالت کاهش حرکت: {state}', en: 'Reduced motion: {state}' },
  cmdTheme: { fa: 'پوسته: {name}', en: 'Theme: {name}' },
  cmdAccent: { fa: 'رنگ تأکیدی: {name}', en: 'Accent colour: {name}' },
  cmdLanguage: { fa: 'زبان: {name}', en: 'Language: {name}' },
  cmdMinimize: { fa: 'کمینه کردن پنجره', en: 'Minimize the window' },
  cmdMaximize: { fa: 'بزرگ‌نمایی پنجره', en: 'Toggle the window size' },
  languageNameFa: { fa: 'فارسی', en: 'Persian' },
  languageNameEn: { fa: 'انگلیسی', en: 'English' },
  languageNameTr: { fa: 'ترکی', en: 'Turkish' },
  filterProfile: { fa: 'سرورهای پروفایل', en: 'Profile servers' },
  listenAddressField: { fa: 'آدرس شنود', en: 'Listen address' },

  /* ---------------- misc ---------------- */
  boot: { fa: 'در حال آماده‌سازی ناکسلو…', en: 'Preparing Naxlo…' },
  reveal: { fa: 'نمایش مقدار واقعی', en: 'Reveal real value', tr: 'Gerçek değeri göster' },
  hide: { fa: 'پنهان کردن', en: 'Hide', tr: 'Gizle' }
} as const

interface I18nShape {
  lang: Lang
  dir: 'rtl' | 'ltr'
  t: (key: MsgKey, vars?: Record<string, string | number>) => string
  pick: (value: string | LString | null | undefined) => string
  setLang: (lang: Lang) => void
}

const I18nContext = createContext<I18nShape | null>(null)

export function I18nProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const { settings, saveSettings } = useStore()
  const lang: Lang = settings.language === 'en' || settings.language === 'tr' ? settings.language : 'fa'

  useEffect(() => {
    setFormatLocale(lang)
    document.documentElement.lang = lang
    document.documentElement.dir = lang === 'fa' ? 'rtl' : 'ltr'
    // Mirror the choice for the next launch: `main.tsx` and the Tauri pre-paint
    // script read this key before React exists, so the first painted frame is
    // already in the right direction instead of flipping sideways.
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, lang)
    } catch {
      /* private mode or a blocked storage API: the pre-paint falls back */
    }
  }, [lang])

  const t = useCallback(
    (key: MsgKey, vars?: Record<string, string | number>): string => {
      let text: string = lang === 'tr' ? (TR[key] ?? MESSAGES[key].en) : MESSAGES[key][lang]
      if (vars) {
        for (const [name, value] of Object.entries(vars)) {
          text = text.split(`{${name}}`).join(String(value))
        }
      }
      return text
    },
    [lang]
  )

  const pick = useCallback(
    (value: string | LString | null | undefined): string => pickL(value, lang),
    [lang]
  )

  const setLang = useCallback(
    (next: Lang) => {
      void saveSettings({ language: next })
    },
    [saveSettings]
  )

  const value = useMemo<I18nShape>(() => ({ lang, dir: lang === 'fa' ? 'rtl' : 'ltr', t, pick, setLang }), [lang, t, pick, setLang])
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n(): I18nShape {
  const ctx = useContext(I18nContext)
  if (!ctx) throw new Error('useI18n must be used inside <I18nProvider>')
  return ctx
}
