# Naxlo 1.18.0 — connection profiles, a Ctrl+K palette, and an English layout that was designed / پروفایل‌های اتصال، پالت Ctrl+K و چیدمان انگلیسی‌ای که طراحی شد

This release is about *not repeating yourself*. **Connection profiles** save how you
connect — ports, routing, mux, ad blocking, which servers, optionally the theme — and put it
one click away in four places: the Settings card, a chip row on Home, the tray submenu and
`Ctrl+Shift+1..9`. A profile now also **explains itself before you apply it**: every row says
how many settings it would change and whether the tunnel has to be rebuilt, and a detail view
shows the whole diff, field by field. On top of that, **`Ctrl+K` opens a command palette**
that searches in whichever of the three languages you think in, and the **English/Turkish
layout was rebuilt as its own layer** instead of being a mirror of the Persian one — with an
illustration and a matching app icon for each of the ten themes. Underneath, a defect pass
made settings validate themselves, made failures speak your language, and fixed a handful of
declarations that were silently doing nothing.

این انتشار دربارهٔ *تکرار نکردن* است. **پروفایل‌های اتصال** چگونگی وصل‌شدنتان را ذخیره
می‌کنند — پورت‌ها، مسیریابی، ماکس، مسدودسازی تبلیغات، کدام سرورها، و در صورت خواستن پوسته —
و آن را در چهار جا یک‌کلیکه می‌کنند: کارت تنظیمات، ردیف چیپ در خانه، منوی tray و
`Ctrl+Shift+1..9`. حالا پروفایل **پیش از اعمال، خودش را توضیح می‌دهد**: هر سطر می‌گوید چند
تنظیم را عوض می‌کند و آیا تونل باید از نو ساخته شود، و یک نمای جزئیات کل این تفاوت را
فیلدبه‌فیلد نشان می‌دهد. روی آن، **`Ctrl+K` یک پالت فرمان باز می‌کند** که به هر سه زبانی
که با آن فکر می‌کنید جست‌وجو می‌کند، و **چیدمان انگلیسی/ترکی به‌عنوان یک لایهٔ مستقل بازسازی
شد** نه به‌عنوان آینهٔ چیدمان فارسی — همراه یک تصویر و یک آیکون برنامهٔ متناسب برای هر ده
پوسته. در لایهٔ زیرین، یک دور رفع نقص باعث شد تنظیمات خودشان را اعتبارسنجی کنند، شکست‌ها
به زبان شما حرف بزنند، و چند اعلانی که بی‌صدا هیچ کاری نمی‌کردند درست شوند.

---

## English

### 1. Connection profiles — save how you connect

A profile is a snapshot of the settings that decide how the tunnel is built, plus the servers
it was captured with:

| Stored | Deliberately *not* stored |
| --- | --- |
| `socksPort`, `httpPort`, `listenAddress`, `applySystemProxy` | `language` — switching setup must not switch your window's language |
| `connectionMode`, `routeMode`, `blockAds`, `autoFailover` | `autoStart`, `autoUpdate`, `minimizeToTray`, `reduceMotion` |
| `muxEnabled`, `muxConcurrency`, `allowInsecure`, `testUrl` | `logLevel`, `xrayLogLevel` |
| server **ids** + the remembered server | `corePath` — the binary you run is not a connection preference |
| `theme` + `accent`, only when you tick "appearance" | server contents — those stay in the encrypted vault |

The whitelist is the contract, and it is enforced on **read** as well as on write: a
hand-edited `profiles.json` (or one written by a newer build) cannot smuggle a key in.
Unknown keys are dropped, names are collapsed and clamped to 40 characters, the list is
capped at 20 profiles and server ids are de-duplicated and capped at 400. Because only ids
are stored, `profiles.json` is not secret — it sits beside `settings.json` and is written
`0600` through tmp+rename, while the encrypted vault stays the only place an address or a
UUID exists.

**Applying is the settings path, not a shortcut.** Both desktop editions now route a profile
apply through the same validated road as typing the values yourself, so an apply gets
validation, the live system-proxy toggle, the port-collision guard and the tray/window
refresh — nothing can bypass it.

**Nothing that needs a rebuild happens silently.** If a profile changes something the
*running core* cannot pick up live (ports, listen address, connection or route mode, ad
blocking, mux, `allowInsecure`) while you are connected, the call returns `needsConfirm`
together with the list of keys that differ, and one modal names them before anything is torn
down. A theme-only change never asks — recolouring the window must not cost you the tunnel.
A tray apply that needs confirmation brings the window forward and emits the same event, so
all four entry points answer with the same modal.

**Old profiles still connect.** Servers deleted since the capture are reconciled at apply
time: dead ids drop out and the remembered server falls back to the first surviving member
instead of selecting nothing.

**Four entry points, one order.** Settings (full card: list, apply, rename, delete, capture
dialog with an `all` / `pinned` / `selected` server scope), Home (a chip row above the
connect button, hidden entirely until a profile exists), the tray (radio items in Electron,
check items in Tauri, the applied one marked) and `Ctrl+Shift+1..9` (ignored while you are
typing). The Servers page also gains a "profile" filter chip that appears only while the
applied profile actually claims servers.

### 2. The order is yours — and a profile explains itself before you apply it

- **Reorder.** Move-up/move-down on the Settings card, through a `profiles.move` channel that
  exists in all four clients. One move renumbers the whole list `1..n`, so the stored order
  *is* the visible order: the tray submenu, the Home chips, the card and `Ctrl+Shift+1..9`
  cannot disagree, and renaming a profile does not reshuffle your muscle memory. A move that
  is not possible says so in three languages instead of doing nothing silently.
- **A new capture lands last.** A fresh profile used to sort *above* the ones you had ordered
  by hand — `order: 0` means "never reordered" and sorts first — so capturing a profile stole
  the shortcut you had just assigned. Both capture paths now append at the end and renumber
  the list when any explicit order exists.
- **A diff badge on every row.** "3 changes · needs reconnect", computed live against your
  current settings, so you know what you are about to do before you do it.
- **A detail view.** A two-column *now* / *profile* table for every stored value, flag keys
  rendered as on/off rather than `true`, server chips that name a deleted server as deleted,
  the appearance flag, and when the profile was last applied. No arrow glyphs — they would
  point the wrong way in RTL.
- **Ports render as ports.** The Persian formatter groups digits, which turned `10808` into
  `۱۰٬۸۰۸`; values you are meant to copy back into a field now use a non-grouping formatter.

### 3. A `Ctrl+K` command palette that speaks all three languages

Every command is indexed by its id *and* by its Persian, English and Turkish spellings, so
«تنظیمات» finds Settings exactly as `settings` does. Ranking is five-tier — exact, prefix,
word start, contains, subsequence — with ties broken by how recently you used the command and
then by registry order. Results are grouped into pages, actions, profiles, appearance,
language and window, capped at twelve, and the commands you actually use are remembered in
`localStorage`.

It is a real combobox: `aria-activedescendant`, `listbox`/`option` roles, arrow keys,
Home/End, Enter, Escape, and group headings that are announced rather than hidden from screen
readers. A launcher button sits in the sidebar, because a shortcut nobody knows about is not
a feature.

**No destructive command is registered.** Clearing stats, logs, servers or subscriptions,
wiping the vault and deleting a profile are deliberately unreachable from the palette: a
fuzzy search plus one Enter is exactly how such a command gets run by accident. They stay
where they always were, behind their own confirmations.

**And a command from another page actually runs now.** The shell animates the old page out
before the new one mounts, so an event dispatched at navigation time had no listener yet and
quietly died — "test all servers" from Home did nothing. Requests are now parked for four
seconds and claimed once by the page that answers them, so "test all servers", "capture a
profile" and "check for update" work from anywhere.

### 4. A real left-to-right layout, built as its own layer

Mirroring the Persian sheets left the Latin UI broken in concrete ways: the toggle knob slid
out of its track in English (`translateX(-18px)` was hardcoded for RTL), the select chevron
stayed on the physical left while its reserved padding moved right, the button shine and the
hover nudge swept backwards, Vazirmatn — a Persian face — set the English and Turkish text,
and labels that run 30–60% longer wrapped inside buttons and overflowed rows fitted to
Persian copy.

`src/renderer/src/styles/ltr.css` is now the entire LTR half of the design as one scoped
layer: Latin-first typography with its own tracking and rhythm plus tabular numerals,
`nowrap` + ellipsis + `min-width: 0` so long copy degrades gracefully, the dialog, statusbar,
kv and logline conventions, and direction-sensitive motion turned into tokens
(`--travel-forward`, `--nudge-forward`, `--shine-*`) so both directions are correct by
construction rather than by patch. Every rule is scoped to `html[dir='ltr']`, so Persian
cannot regress, and a test forbids the layer from touching any property the responsive blocks
own.

Also in this pass: the layout no longer flips sideways on launch. Both entry documents
hardcode `lang="fa" dir="rtl"`, so a non-Persian user watched the whole UI mirror itself once
React booted; the chosen language is now mirrored into `localStorage` and read pre-paint in
both editions.

### 5. An illustration per theme, and app icons that follow it

The appearance picker now shows each palette's mood behind its swatches — ten generated
illustrations, cut to 320×168 WebP previews (**28 kB for all ten**) with 512² masters
committed under `build/themes/art/`, and `scripts/make-theme-art.mjs` to re-cut them.
Android's theme picker shows the same ten images.

`scripts/make-theme-icons.mjs` recolours the brand mark per palette with identical geometry
and renders window and tray rasters into `build/themes/`. Electron applies them through
`win.setIcon()` / `tray.setImage()` at startup and on every theme change (shipped through
`extraResources`); the Rust edition does the same in `tauri/src/chrome.rs` with the folder as
a bundle resource. `dark` reproduces the shipped brand colours exactly, so the default look
never changes, and a missing resource keeps the current icon instead of clearing it — dev runs
are unaffected. Android keeps its swatch-dot launcher icons, which cannot change at runtime.

### 6. Settings that validate themselves, and failures that speak your language

- **Settings were never validated.** `loadSettings()` spread the file over the defaults and
  `updateSettings()` merged whatever the renderer sent, while the Settings page silently
  discarded out-of-range keystrokes. A hand-edited `settings.json` could therefore hand Xray a
  port of `0`, an accent with no CSS behind it, or a language this build does not ship — which
  `pickL()` turned into the literal string `undefined` inside a native dialog. One shared
  normaliser now covers every constrained field in TypeScript, and `tauri/src/settings.rs`
  mirrors the same clamps. Port fields keep a draft while focused, commit on blur or Enter,
  and refuse a collision or an out-of-range value with a visible notice; two inbounds on one
  port are caught **before** the core is spawned instead of surfacing as an opaque bind
  failure.
- **Probe failures were Persian-only.** `ProbeResult.error` held strings such as
  `مهلت تست اتصال تمام شد`, interpolated into a trilingual sentence — an English user read
  `Connection test failed: مهلت تست اتصال تمام شد`. Errors are localized in both editions now,
  `composeL()` builds a sentence around a localized fragment in all three columns, and
  `pickL()` falls back to Persian instead of returning `undefined`.
- **Two toast titles and the exit dialog were single-language.** The dialog that asks whether
  to tear down a connected tunnel was a `faLang ? … : …` ternary, so Turkish users read it in
  English at exactly the wrong moment. Every string in it, buttons included, is localized now,
  and an audit test fails the build if a toast title or a probe error goes back to one
  language.
- **Two declarations were silently doing nothing.** `.usage__bar` used `var(--surface-2)`, a
  token that has never existed — an unresolvable `var()` drops the *whole* declaration, so the
  quota track had no background in any of the ten themes. And the light-theme aurora set only
  the unprefixed `mask-image`, which WebKit drops. Both are fixed, and both are now permanent
  guards: every `var()` must resolve or carry a fallback, and every `mask-image` needs its
  `-webkit-` sibling.
- **A poll outlived its page.** The group latency test in Servers cleared its 1.5 s interval
  only after the awaits, so leaving mid-test kept re-reading the whole vault for the rest of
  the session. It lives in a ref now, with an unmount cleanup and a `finally`.

### 7. Tests: 107 local (was 90), 29 Rust (was 17)

- **the profile contract** — whitelist and appearance gating, change/rebuild detection, patch
  contents, server scoping and pruning, normalising against junk, duplicates and oversized
  lists, the cap, the ordering rule, name clamping
- **a four-way protocol gate** — every profile channel exists in `IPC`, is handled in main, is
  exposed by the preload bridge, is called by the Tauri shim, is implemented and registered in
  Rust; the confirmation event exists on both sides; the Rust key lists are asserted *equal*
  to the TypeScript ones, so reordering either list fails the build; applying goes through the
  validated settings path in both editions; all four entry points exist; every new string has
  a Turkish sibling; and the profile and palette CSS use logical properties only, so the LTR
  layer needs no overrides
- **the palette** — trilingual search, the destructive-action ban, exactly one key handler
  (keys bubble: a handler on both the dialog and its input ran every action twice), and
  logical-properties-only CSS
- **page actions** — parking, claim-once and TTL expiry, with the three answering pages audited
- **the diff and detail view** — summary counts, rebuild detection, flag rendering, deleted
  servers, and the last-applied stamp
- **the LTR layer** — scoping, import order, the responsive-conflict rule, the direction tokens
  and their RTL sign flip, the select chevron
- **theme artwork and icons** — previews and masters per theme, wiring in both editions,
  packaging entries, and the dark-palette identity
- **Rust** — 29 unit tests (`profiles`, `settings`, `parse`, `mask`, `net::speed`,
  `submeta`, `xray_config`) run in CI on ubuntu-22.04, with `cargo check --all-targets` on
  both ubuntu and windows

### What this release does *not* change

- **Android has no profiles and no palette.** Its vault and repository have their own
  structure, so desktop parity came first; the Kotlin pass is next. Android in this release
  gains the theme artwork and nothing else — it is otherwise the 1.17.0 feature set at
  versionCode 2110.
- **The Rust/Tauri edition is still proxy-mode only** — no TUN driver, no in-app speed test,
  no silent self-update. It says so itself on the About page.
- **The macOS bundle is unsigned**, as before: run `xattr -cr /Applications/naxlo.app` once.
- **The website is untouched**; `naxlo-website.zip` is attached for convenience and is the
  same site as 1.17.0.

### Downloads

| Platform | File | Notes |
| --- | --- | --- |
| Windows | `Naxlo-Setup-1.18.0.exe` | Electron edition, full feature set, silent self-update |
| Windows | `Naxlo-Portable-1.18.0.exe` | Portable Electron build |
| Windows | `Naxlo-Rust-Setup-1.18.0.exe` | Rust/Tauri edition (lean, proxy mode) |
| Linux | `Naxlo-Rust-v1.18.0-linux-amd64.AppImage` / `.deb` | Rust/Tauri edition |
| macOS | `Naxlo-Rust-v1.18.0-macos-arm64.dmg` | Unsigned — run `xattr -cr /Applications/naxlo.app` once |
| Android | `Naxlo-android-v1.18.0-debug.apk` | Native Kotlin client, no root, Quick Settings tile |
| Android | `Naxlo-android-v1.18.0-unsigned.apk` | Release build — sign it with your own key |
| Website | `naxlo-website.zip` | Unzip into cPanel's `public_html` for vpn.naxlo.ir |

`SHA256SUMS.txt` covers the three **Windows installers** — that is exactly what the checksum
job hashes (`gh release download --pattern '*.exe'`). Every Rust bundle additionally carries
its own `.sha256` beside it — the AppImage, the `.deb`, the Rust setup `.exe` and the macOS
`.dmg` — so each of those is verifiable on its own. Only the two APKs ship without a
published checksum. Electron's silent updater reads `latest.yml` and verifies the sha512
inside it, even though the installers are not Authenticode-signed.

### Tests & build

**107 local tests** (74 smoke + 33 website DOM), **13 Android unit tests** and **29 Rust
tests** in CI — all green, together with `npm run typecheck`, `npm test`, `npm run build`,
`npm run build:tauri-ui`, `cargo check --all-targets` on ubuntu-22.04 and windows-latest.

---

## فارسی

### ۱. پروفایل‌های اتصال — چگونگی وصل‌شدنتان را ذخیره کنید

پروفایل یک تصویر لحظه‌ای از تنظیماتی است که ساخت تونل را تعیین می‌کنند، به‌همراه سرورهایی که
با آن‌ها ضبط شده:

| ذخیره می‌شود | عمداً ذخیره *نمی‌شود* |
| --- | --- |
| `socksPort`، `httpPort`، `listenAddress`، `applySystemProxy` | `language` — عوض‌کردن چیدمان اتصال نباید زبان پنجره را عوض کند |
| `connectionMode`، `routeMode`، `blockAds`، `autoFailover` | `autoStart`، `autoUpdate`، `minimizeToTray`، `reduceMotion` |
| `muxEnabled`، `muxConcurrency`، `allowInsecure`، `testUrl` | `logLevel`، `xrayLogLevel` |
| **شناسهٔ** سرورها + سرورِ به‌خاطرسپرده‌شده | `corePath` — باینری‌ای که اجرا می‌کنید ترجیحِ اتصال نیست |
| `theme` + `accent`، فقط وقتی تیک «ظاهر» را بزنید | محتوای سرورها — آن‌ها در خزانهٔ رمزنگاری‌شده می‌مانند |

این فهرستِ مجاز قرارداد است و هنگام **خواندن** هم اعمال می‌شود، نه فقط هنگام نوشتن: یک
`profiles.json` دستی‌ویرایش‌شده (یا نوشتهٔ نسخهٔ تازه‌تر) نمی‌تواند کلیدی را قاچاقی وارد
کند. کلیدهای ناشناخته دور ریخته می‌شوند، نام‌ها جمع و به ۴۰ نویسه محدود می‌شوند، فهرست به ۲۰
پروفایل و شناسهٔ سرورها بی‌تکرار و به ۴۰۰ مورد. چون فقط شناسه‌ها ذخیره می‌شوند،
`profiles.json` سری نیست — کنار `settings.json` می‌نشیند و با حالت `0600` از راه tmp+rename
نوشته می‌شود، و خزانهٔ رمزنگاری‌شده تنها جایی می‌ماند که آدرس یا UUID وجود دارد.

**اعمال کردن، مسیر تنظیمات است نه یک میان‌بر.** هر دو نسخهٔ دسکتاپ اکنون اعمال پروفایل را از
همان جادهٔ اعتبارسنجی‌شده‌ای می‌برند که خودتان با تایپ مقدارها می‌روید، پس اعمال هم
اعتبارسنجی را می‌گیرد، هم کلید زندهٔ پروکسی سیستم، هم محافظ تداخل پورت و هم تازه‌سازی
tray/پنجره — هیچ چیز نمی‌تواند دورش بزند.

**هیچ کاری که نیاز به بازسازی دارد بی‌صدا انجام نمی‌شود.** اگر پروفایلی چیزی را عوض کند که
*هستهٔ در حال اجرا* نمی‌تواند زنده بردارد (پورت‌ها، آدرس شنود، حالت اتصال یا مسیریابی،
مسدودسازی تبلیغات، ماکس، `allowInsecure`) و شما متصل باشید، فراخوانی `needsConfirm` را با
فهرست کلیدهای متفاوت برمی‌گرداند و یک مودال پیش از فروپاشی هر چیزی همان‌ها را نام می‌برد.
تغییرِ فقط‌پوسته هرگز نمی‌پرسد — رنگ پنجره نباید به قیمت تونل تمام شود. اعمال از tray که
نیاز به تأیید دارد، پنجره را جلو می‌آورد و همان رویداد را منتشر می‌کند تا هر چهار نقطهٔ
ورود با یک مودال پاسخ بدهند.

**پروفایل‌های قدیمی هنوز وصل می‌شوند.** سرورهایی که از زمان ضبط حذف شده‌اند هنگام اعمال آشتی
داده می‌شوند: شناسه‌های مرده بیرون می‌روند و سرورِ به‌خاطرسپرده‌شده به نخستین عضو بازمانده
برمی‌گردد، به‌جای اینکه هیچ چیز انتخاب نشود.

**چهار نقطهٔ ورود، یک ترتیب.** تنظیمات (کارت کامل: فهرست، اعمال، تغییر نام، حذف، و دیالوگ
ضبط با دامنهٔ سرور `همه` / `پین‌شده` / `انتخاب‌شده`)، خانه (ردیف چیپ بالای دکمهٔ اتصال، که
تا پروفایلی نباشد کاملاً پنهان است)، tray (موردهای رادیویی در Electron و موردهای تیک‌دار در
Tauri، با نشان روی موردِ اعمال‌شده) و `Ctrl+Shift+1..9` (هنگام تایپ نادیده گرفته می‌شود).
صفحهٔ سرورها هم یک چیپ فیلتر «پروفایل» می‌گیرد که فقط وقتی پروفایلِ اعمال‌شده واقعاً سروری
داشته باشد ظاهر می‌شود.

### ۲. ترتیب مال شماست — و پروفایل پیش از اعمال خودش را توضیح می‌دهد

- **جابه‌جایی.** دکمهٔ بالا/پایین روی کارت تنظیمات، از راه یک کانال `profiles.move` که در هر
  چهار کلاینت وجود دارد. یک جابه‌جایی کل فهرست را `1..n` شماره‌گذاری می‌کند، پس ترتیبِ
  ذخیره‌شده همان ترتیبِ دیده‌شده است: منوی tray، چیپ‌های خانه، کارت و `Ctrl+Shift+1..9`
  نمی‌توانند با هم اختلاف داشته باشند و تغییر نام یک پروفایل حافظهٔ عضلانی شما را به هم
  نمی‌ریزد. جابه‌جاییِ ناممکن هم به سه زبان می‌گوید ممکن نیست، به‌جای اینکه بی‌صدا هیچ کاری
  نکند.
- **ضبط تازه آخر می‌نشیند.** پیش‌تر پروفایل تازه *بالای* آن‌هایی مرتب می‌شد که دستی چیده
  بودید — `order: 0` یعنی «هرگز مرتب نشده» و اول می‌آید — پس ضبط یک پروفایل همان میان‌بری را
  می‌دزدید که تازه تعیین کرده بودید. حالا هر دو مسیر ضبط، آخر فهرست اضافه می‌کنند و هر وقت
  ترتیب صریحی وجود داشته باشد کل فهرست را شماره‌گذاری می‌کنند.
- **نشانگر تغییر روی هر سطر.** «۳ تغییر · نیاز به اتصال مجدد»، محاسبه‌شدهٔ زنده نسبت به
  تنظیمات فعلی شما، تا پیش از انجام بدانید چه می‌کنید.
- **نمای جزئیات.** جدول دوستونهٔ *الان* / *پروفایل* برای تک‌تک مقدارهای ذخیره‌شده، کلیدهای
  پرچمی به‌صورت روشن/خاموش نه `true`، چیپ سرورهایی که سرور حذف‌شده را حذف‌شده می‌نامند، پرچم
  ظاهر، و زمان آخرین اعمال. بدون گلیف فلش — در RTL به جهت غلط اشاره می‌کرد.
- **پورت، پورت نشان داده می‌شود.** قالب فارسی رقم‌ها را گروه‌بندی می‌کند و `10808` را به
  `۱۰٬۸۰۸` تبدیل می‌کرد؛ مقدارهایی که قرار است دوباره داخل فیلد کپی کنید حالا با قالبِ
  بدون گروه‌بندی نوشته می‌شوند.

### ۳. پالت فرمان `Ctrl+K` که به هر سه زبان حرف می‌زند

هر فرمان هم با شناسه‌اش ایندکس شده هم با نوشتار فارسی، انگلیسی و ترکی‌اش، پس «تنظیمات»
دقیقاً مثل `settings` صفحهٔ تنظیمات را پیدا می‌کند. رتبه‌بندی پنج پله دارد — مطابقت کامل،
پیشوند، ابتدای کلمه، شامل، زیردنباله — و تساوی‌ها با «اخیراً استفاده‌شده» و بعد با ترتیب ثبت
شکسته می‌شوند. نتیجه‌ها در گروه‌های صفحه‌ها، کارها، پروفایل‌ها، ظاهر، زبان و پنجره دسته‌بندی
می‌شوند، حداکثر دوازده مورد، و فرمان‌هایی که واقعاً استفاده می‌کنید در `localStorage` به
خاطر سپرده می‌شوند.

یک combobox واقعی است: `aria-activedescendant`، نقش‌های `listbox`/`option`، کلیدهای جهت،
Home/End، Enter، Escape، و سرفصل‌های گروهی که برای صفحه‌خوان اعلام می‌شوند نه پنهان. یک دکمهٔ
راه‌انداز هم در سایدبار نشسته، چون میان‌بری که کسی از آن خبر ندارد قابلیت نیست.

**هیچ فرمان مخربی ثبت نشده است.** پاک‌کردن آمار، لاگ‌ها، سرورها یا اشتراک‌ها، تهی‌کردن خزانه
و حذف پروفایل عمداً از پالت قابل دسترسی نیستند: جست‌وجوی فازی به‌همراه یک Enter دقیقاً همان
راهی است که چنین فرمانی تصادفی اجرا می‌شود. همه سرِ جای خودشان و پشت تأییدهای خودشان
مانده‌اند.

**و فرمانی که مال صفحهٔ دیگری است حالا واقعاً اجرا می‌شود.** پوسته، صفحهٔ قدیم را پیش از
سوارشدن صفحهٔ تازه با انیمیشن بیرون می‌برد، پس رویدادی که هنگام جابه‌جایی منتشر می‌شد هنوز
شنونده‌ای نداشت و بی‌صدا می‌مرد — «تست همهٔ سرورها» از صفحهٔ خانه هیچ کاری نمی‌کرد. اکنون
درخواست‌ها چهار ثانیه پارک می‌شوند و صفحه‌ای که پاسخ‌گوی آن‌هاست یک‌بار برمی‌داردشان، پس
«تست همهٔ سرورها»، «ضبط پروفایل» و «بررسی به‌روزرسانی» از هر جای برنامه کار می‌کنند.

### ۴. یک چیدمان راست‌به‌چپِ واقعی، ساخته‌شده به‌عنوان لایهٔ خودش

آینه‌کردن شیت‌های فارسی، رابط لاتین را در موارد مشخصی خراب می‌کرد: زبانهٔ کلید در انگلیسی از
ریلش بیرون می‌رفت (`translateX(-18px)` برای RTL ثابت شده بود)، فلش select روی سمت چپ فیزیکی
می‌ماند درحالی‌که padding رزروشده‌اش به راست رفته بود، بازتاب دکمه و جابه‌جایی hover به جهت
عکس جارو می‌شدند، وزیرمتن — یک فونت فارسی — متن انگلیسی و ترکی را می‌چید، و برچسب‌هایی که ۳۰
تا ۶۰ درصد بلندترند داخل دکمه‌ها می‌شکستند و از سطرهای اندازه‌شده با متن فارسی سرریز
می‌کردند.

`src/renderer/src/styles/ltr.css` اکنون تمام نیمهٔ LTR طراحی است در یک لایهٔ دامنه‌دار:
تایپوگرافی لاتین‌مبنا با فاصله‌گذاری و آهنگ خودش به‌همراه ارقام جدول‌بندی‌شده، `nowrap` +
نقطه‌چین + `min-width: 0` تا متن بلند با وقار کوتاه شود، قراردادهای دیالوگ، نوار وضعیت، kv
و سطر لاگ، و حرکتِ جهت‌حساس به‌شکل توکن (`--travel-forward`، `--nudge-forward`، `--shine-*`)
تا هر دو جهت از راه ساختار درست باشند نه از راه وصله. همهٔ قاعده‌ها به `html[dir='ltr']`
دامنه شده‌اند تا فارسی پسرفت نکند، و یک تست اجازه نمی‌دهد این لایه به ویژگی‌ای که در اختیار
بلوک‌های واکنش‌گراست دست بزند.

در همین دور: چیدمان دیگر هنگام اجرا پهلو‌به‌پهلو نمی‌شود. هر دو سند ورودی `lang="fa" dir="rtl"`
را ثابت کرده بودند، پس کاربر غیرفارسی می‌دید که کل رابط بعد از بالاآمدن React آینه می‌شود؛
زبان انتخابی حالا در `localStorage` آینه می‌شود و در هر دو نسخه پیش از رنگ‌آمیزی خوانده
می‌شود.

### ۵. برای هر پوسته یک تصویر، و آیکونی که همان پوسته را دنبال می‌کند

انتخابگر ظاهر حالا حال‌وهوای هر پالت را پشت نمونه‌رنگ‌هایش نشان می‌دهد — ده تصویر ساخته‌شده،
بریده‌شده به پیش‌نمایش‌های WebP در قطع ۳۲۰×۱۶۸ (**۲۸ کیلوبایت برای هر ده تا**) با اصل‌های
۵۱۲² در `build/themes/art/` و `scripts/make-theme-art.mjs` برای برش دوباره. انتخابگر پوستهٔ
اندروید هم همان ده تصویر را نشان می‌دهد.

`scripts/make-theme-icons.mjs` نشان برند را برای هر پالت با هندسهٔ یکسان رنگ‌آمیزی می‌کند و
رسترهای پنجره و tray را در `build/themes/` می‌سازد. Electron آن‌ها را با `win.setIcon()` /
`tray.setImage()` هم در راه‌اندازی و هم در هر تغییر پوسته اعمال می‌کند (از راه
`extraResources` منتشر می‌شوند) و نسخهٔ Rust همان کار را در `tauri/src/chrome.rs` با همان
پوشه به‌عنوان منبع باندل انجام می‌دهد. پوستهٔ `dark` دقیقاً همان رنگ‌های منتشرشدهٔ برند را
بازتولید می‌کند، پس ظاهر پیش‌فرض هرگز عوض نمی‌شود، و نبودنِ یک منبع به‌جای پاک‌کردن آیکون،
همان آیکون فعلی را نگه می‌دارد — اجرای توسعه آسیب نمی‌بیند. اندروید آیکون لانچر با نقطهٔ
نمونه‌رنگ را حفظ می‌کند، چون در زمان اجرا عوض‌شدنی نیست.

### ۶. تنظیماتی که خودشان را اعتبارسنجی می‌کنند، و شکست‌هایی که به زبان شما حرف می‌زنند

- **تنظیمات هیچ‌وقت اعتبارسنجی نمی‌شدند.** `loadSettings()` فایل را روی مقدارهای پیش‌فرض پهن
  می‌کرد و `updateSettings()` هرچه رندرکننده می‌فرستاد ادغام می‌کرد، درحالی‌که صفحهٔ تنظیمات
  کلیدهای خارج از محدوده را بی‌صدا دور می‌ریخت. پس یک `settings.json` دستی‌ویرایش‌شده
  می‌توانست به Xray پورت `0` بدهد، رنگ تأکیدی‌ای که هیچ CSS پشتش نیست، یا زبانی که این نسخه
  ندارد — که `pickL()` آن را به رشتهٔ `undefined` داخل یک دیالوگ بومی تبدیل می‌کرد. اکنون
  یک نرمال‌ساز مشترک همهٔ فیلدهای مقید را در تایپ‌اسکریپت پوشش می‌دهد و `tauri/src/settings.rs`
  همان محدودسازی‌ها را آینه می‌کند. فیلدهای پورت تا هنگام فوکوس یک پیش‌نویس نگه می‌دارند، با
  blur یا Enter ثبت می‌کنند و تداخل یا مقدار خارج از محدوده را با اعلان دیدنی رد می‌کنند؛ دو
  ورودی روی یک پورت هم **پیش از** زایش هسته گرفته می‌شود، نه به‌شکل یک خطای مبهم bind.
- **خطاهای پروب فقط فارسی بودند.** `ProbeResult.error` رشته‌هایی مثل
  `مهلت تست اتصال تمام شد` داشت که داخل یک جملهٔ سه‌زبانه جای‌گذاری می‌شد — کاربر انگلیسی‌زبان
  می‌خواند `Connection test failed: مهلت تست اتصال تمام شد`. اکنون خطاها در هر دو نسخه بومی‌اند،
  `composeL()` یک جمله را دور یک قطعهٔ بومی در هر سه ستون می‌سازد، و `pickL()` به‌جای
  `undefined` به فارسی برمی‌گردد.
- **دو عنوان toast و دیالوگ خروج تک‌زبانه بودند.** دیالوگی که می‌پرسد آیا تونلِ متصل فرو
  بریزد یک سه‌گانهٔ `faLang ? … : …` بود، پس کاربر ترک دقیقاً در بدترین لحظه آن را انگلیسی
  می‌خواند. حالا هر رشتهٔ آن، دکمه‌ها شامل، بومی است و یک تست ممیزی بیلد را شکست می‌دهد اگر
  عنوان یک toast یا خطای پروب به یک زبان برگردد.
- **دو اعلان بی‌صدا هیچ کاری نمی‌کردند.** `.usage__bar` از `var(--surface-2)` استفاده می‌کرد،
  توکنی که هیچ‌وقت وجود نداشته — یک `var()` حل‌نشدنی *کل* اعلان را می‌اندازد، پس ریل سهمیه در
  هیچ‌کدام از ده پوسته پس‌زمینه نداشت. و شفقِ پوستهٔ روشن فقط `mask-image` بی‌پیشوند را
  تنظیم می‌کرد که WebKit دورش می‌اندازد. هر دو حل شدند و هر دو حالا محافظ دائمی‌اند: هر
  `var()` باید حل شود یا جایگزین داشته باشد، و هر `mask-image` به برادر `-webkit-` خود نیاز
  دارد.
- **یک نظرسنجی بیشتر از صفحهٔ خودش عمر می‌کرد.** تست تأخیر گروهی در سرورها بازهٔ ۱٫۵ ثانیه‌ای
  خود را فقط بعد از awaitها پاک می‌کرد، پس خروج از صفحه وسط تست باعث می‌شد تا پایان نشست کل
  خزانه مدام دوباره خوانده شود. حالا داخل یک ref است با پاک‌سازی هنگام unmount و یک `finally`.

### ۷. تست‌ها: ۱۰۷ تست محلی (پیش‌تر ۹۰) و ۲۹ تست Rust (پیش‌تر ۱۷)

- **قرارداد پروفایل** — فهرست مجاز و پرچم ظاهر، تشخیص تغییر/بازسازی، محتوای وصله، دامنهٔ
  سرورها و هرس، نرمال‌سازی در برابر دادهٔ خراب، تکراری و فهرست‌های بیش‌ازحد بزرگ، سقف، قاعدهٔ
  ترتیب‌دهی، کوتاه‌کردن نام
- **یک درگاه توافق چهارطرفه** — هر کانال پروفایل در `IPC` وجود دارد، در main مدیریت می‌شود،
  توسط پل preload بیرون داده شده، توسط شیم Tauri صدا زده می‌شود، در Rust پیاده و ثبت شده؛
  رویداد تأیید در هر دو طرف هست؛ فهرست کلیدهای Rust با فهرست تایپ‌اسکریپت *برابر* سنجیده
  می‌شود، پس جابه‌جایی هرکدام بیلد را می‌شکند؛ اعمال در هر دو نسخه از مسیر اعتبارسنجی‌شدهٔ
  تنظیمات می‌رود؛ هر چهار نقطهٔ ورود وجود دارند؛ هر رشتهٔ تازه یک خواهر ترکی دارد؛ و CSS
  پروفایل و پالت فقط از ویژگی‌های منطقی استفاده می‌کند تا لایهٔ LTR به بازنویسی نیاز نداشته
  باشد
- **پالت** — جست‌وجوی سه‌زبانه، ممنوعیت کارهای مخرب، دقیقاً یک هندلر کلید (کلیدها bubble
  می‌شوند: هندلر روی هم دیالوگ و هم ورودی‌اش هر کار را دوبار اجرا می‌کرد)، و CSS فقط با
  ویژگی‌های منطقی
- **کارهای صفحه‌ای** — پارک‌کردن، برداشتنِ یک‌باره و انقضای TTL، به‌همراه ممیزی سه صفحهٔ
  پاسخ‌گو
- **دیف و نمای جزئیات** — شمارش خلاصه، تشخیص بازسازی، رندر پرچم‌ها، سرورهای حذف‌شده و مهرِ
  آخرین اعمال
- **لایهٔ LTR** — دامنه، ترتیب import، قاعدهٔ تضاد واکنش‌گرا، توکن‌های جهت و وارونگیِ علامت
  آن‌ها در RTL، فلش select
- **تصاویر و آیکون‌های پوسته‌ای** — پیش‌نمایش و اصل برای هر پوسته، سیم‌کشی در هر دو نسخه،
  مدخل‌های بسته‌بندی، و یکسانیِ پالتِ تیره
- **Rust** — ۲۹ تست واحد (`profiles`، `settings`، `parse`، `mask`، `net::speed`، `submeta`،
  `xray_config`) که در CI روی ubuntu-22.04 اجرا می‌شوند، همراه با `cargo check --all-targets`
  روی هر دو runner ابونتو و ویندوز

### چیزهایی که این انتشار عوض *نمی‌کند*

- **اندروید نه پروفایل دارد نه پالت.** خزانه و مخزن آن ساختار خودش را دارد، پس اول برابری
  دسکتاپ آمد و دورِ Kotlin بعدی است. اندروید در این انتشار تصویرهای پوسته‌ها را می‌گیرد و
  نه چیز دیگری — بقیه‌اش همان امکانات ۱٫۱۷٫۰ با versionCode ۲۱۱۰ است.
- **نسخهٔ Rust/Tauri همچنان فقط حالت پروکسی است** — بدون درایور TUN، بدون تست سرعت داخل
  برنامه، بدون به‌روزرسانی خاموش خودکار. خودش در صفحهٔ «درباره» همین را می‌گوید.
- **باندل macOS بدون امضاست**، مثل قبل: یک‌بار `xattr -cr /Applications/naxlo.app` بزنید.
- **وب‌سایت دست‌نخورده است**؛ `naxlo-website.zip` برای راحتی ضمیمه شده و همان سایت ۱٫۱۷٫۰ است.

### دانلود

| پلتفرم | فایل | توضیح |
| --- | --- | --- |
| ویندوز | `Naxlo-Setup-1.18.0.exe` | نسخهٔ Electron با همهٔ امکانات و به‌روزرسانی خاموش خودکار |
| ویندوز | `Naxlo-Portable-1.18.0.exe` | ساخت پرتابل Electron |
| ویندوز | `Naxlo-Rust-Setup-1.18.0.exe` | نسخهٔ Rust/Tauri (سبک، حالت پروکسی) |
| لینوکس | `Naxlo-Rust-v1.18.0-linux-amd64.AppImage` / `.deb` | نسخهٔ Rust/Tauri |
| مک | `Naxlo-Rust-v1.18.0-macos-arm64.dmg` | بدون امضا — یک‌بار `xattr -cr /Applications/naxlo.app` |
| اندروید | `Naxlo-android-v1.18.0-debug.apk` | کلاینت بومی Kotlin، بدون روت، با کاشی Quick Settings |
| اندروید | `Naxlo-android-v1.18.0-unsigned.apk` | ساخت release — با کلید خودتان امضا کنید |
| وب‌سایت | `naxlo-website.zip` | بازکردن در `public_html` سی‌پنل برای vpn.naxlo.ir |

`SHA256SUMS.txt` سه **نصاب ویندوزی** را پوشش می‌دهد — دقیقاً همان چیزی که گامِ چک‌سام hash
می‌کند (`gh release download --pattern '*.exe'`). هر باندل Rust هم `.sha256` خودش را کنارش
دارد — AppImage، فایل `.deb`، نصابِ Rust با پسوند `.exe` و `.dmg` مک — پس هرکدام جداگانه
قابل راستی‌آزمایی است. فقط دو APK بدون چک‌سامِ منتشرشده عرضه می‌شوند. به‌روزرسان خاموش
Electron فایل `latest.yml` را می‌خواند و sha512 داخلش را راستی‌آزمایی می‌کند، هرچند نصاب‌ها
امضای Authenticode ندارند.

### تست و ساخت

**۱۰۷ تست محلی** (۷۴ smoke + ۳۳ DOM سایت)، **۱۳ تست واحد اندروید** و **۲۹ تست Rust** در CI —
همه سبز، همراه با `npm run typecheck`، `npm test`، `npm run build`، `npm run build:tauri-ui`
و `cargo check --all-targets` روی ubuntu-22.04 و windows-latest.
