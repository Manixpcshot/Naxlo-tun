# Naxlo 1.17.0 — ten themes, and the Rust edition behaves / ده پوسته و نسخهٔ Rust سرِ عقل آمد

The app now ships **ten appearance themes** instead of two — the signature near-black look
stays the default, and nine carefully built palettes join it, named and translated in
Persian, English and Turkish. The **Rust/Tauri edition** got the attention it was missing:
it launches straight into your theme instead of flashing white, its frameless window drags
again, and its About and Settings pages finally describe the runtime you are actually
using. Underneath, the stylesheets dropped every `color-mix()` so colours stop disappearing
in older webviews, and a pass over the animations fixed the bugs you could see (rows that
animated twice, ripples that never rendered, a light sweep that never reached the bottom).

برنامه حالا به‌جای دو پوسته، **ده پوستهٔ ظاهر** دارد — همان نگاه تقریباً مشکیِ امضای برنامه
پیش‌فرض می‌ماند و نه پالت ساخته‌شدهٔ دیگر به آن اضافه شده، با نام و توضیح فارسی، انگلیسی و
ترکی. **نسخهٔ Rust/Tauri** هم توجهی را گرفت که کم داشت: مستقیم با پوستهٔ انتخابی شما بالا
می‌آید نه با یک فلش سفید، پنجرهٔ بدون قابش دوباره جابه‌جا می‌شود، و صفحه‌های «درباره» و
«تنظیمات» بالاخره همان زمان اجرایی را توصیف می‌کنند که واقعاً استفاده می‌کنید. در لایهٔ
زیرین، همهٔ `color-mix()`ها از شیوه‌نامه‌ها برداشته شد تا رنگ‌ها در وب‌ویوهای قدیمی‌تر
ناپدید نشوند، و یک دور بازبینی انیمیشن‌ها باگ‌های دیدنی را حل کرد (سطرهایی که دوبار
انیمیت می‌شدند، موج‌هایی که هرگز رندر نمی‌شدند، و جاروی نوری که به پایین پنجره نمی‌رسید).

---

## English

### 1. Ten themes — `dark` stays the signature default

| Id | Character | Kind |
| --- | --- | --- |
| `dark` | near-black with a cold blue cast — **the shipped look, unchanged, and the default** | night |
| `midnight` | near-black with a deeper navy tint | night |
| `graphite` | neutral zinc grey, no hue at all in the surfaces | night |
| `noir` | true black for OLED panels, higher contrast, thinner veils | night |
| `forest` | black with a green cast | night |
| `ember` | black with a warm, low-fire cast | night |
| `plum` | black with a violet cast | night |
| `light` | the existing cool day palette | day |
| `paper` | warm cream, soft sepia text | day |
| `frost` | bluish white, ice-grey surfaces | day |

A theme is a *surface palette* only — background, elevation, borders, text tone and the
atmosphere layers behind the app. The accent colour stays a separate choice, so every theme
works with all five accents (50 combinations), and none of them touches behaviour.

Settings replaces the old two-button day/night switch with a **swatch grid**: each card
paints that theme's own base, raised surface and text colour, plus a dot in the accent you
currently have selected — so you can see the combination before you pick it. The active card
gets a check mark, the group is a real `radiogroup` for screen readers, and the labels are
translated into Persian, English and Turkish.

The registry lives in `src/shared/themes.ts`, which the renderer, the Electron main process,
the Tauri shell and the tests all read — one list of ids, colours and names that cannot
drift apart. An unknown id (a settings file written by a newer build, or a hand edit) falls
back to `dark` in TypeScript **and** in Rust, so nothing can ever render unstyled.

### 2. The Rust/Tauri edition, fixed where it actually hurt

| Problem | Before | Now |
| --- | --- | --- |
| Launch flash | WebKitGTK/WKWebView map the window before the bundle parses → a white flash on every start, then a second flash if your theme was not the default | a critical pre-paint block plus a synchronous script that reads the theme mirrored into `localStorage` and paints that palette's exact background, text colour and `color-scheme` on the first frame; `tauri.conf.json` also sets the window `backgroundColor` |
| Dead titlebar | the custom bar only dragged where a component happened to carry `data-tauri-drag-region` — most of it did nothing | the shell delegates `mousedown` → `startDragging()` and double-click → `toggleMaximize()`, skipping buttons, inputs and anything already draggable |
| Lying About page | showed Electron, Node and Chromium rows that could only render `—`, offered a "check for update" button that always answered "no update available", and linked to electronjs.org | shows a **Rust · Tauri** edition row, links to tauri.app, hides the self-update button, and explains in a notice that TUN mode and silent self-update are Electron-only — with a button straight to the releases page |
| Silent gap in Settings | the update card was simply hidden, with no explanation | the same notice appears where the update card used to be, so the difference between editions is stated, not guessed |
| First launch in a light desktop | pre-paint followed the OS colour scheme only | same rule as before for a fresh profile, but a stored theme now always wins — including `noir`, `paper` and the other eight |

The Rust edition is still proxy-mode only (no TUN driver, no in-app speed test) — that is
unchanged, and now it says so itself instead of implying otherwise.

### 3. Animation bugs, fixed one by one

- **Rows animated twice and never animated out.** Each server card was wrapped in a second
  `motion.div`, so the card's own `exit` never ran and every list update played two
  animations. The wrapper is gone; the card is now the `AnimatePresence` child.
- **`layout` projection on every server row.** Expensive in WebKitGTK and worth nothing
  here — removed.
- **The entrance stagger ran for the whole list.** A 300-server subscription animated for
  several seconds. It is capped at 14 rows now; later rows appear instantly.
- **Ripples that never rendered.** Power-button ripples were keyed by `Date.now()`, so two
  clicks in the same millisecond produced duplicate React keys and the second ripple was
  dropped. They use a monotonic ref counter now, and pending ripple timers are cleared on
  unmount instead of firing into a detached node.
- **A hover nudge that moved the wrong way.** About's row shifted `x: -3`, which is correct
  in Persian and backwards in English/Turkish; it is derived from the text direction now.
- **A light sweep that stopped mid-window.** `@keyframes scan` translated a 120px element by
  `1200%`, so on a tall window it never reached the bottom. It is viewport-relative.
- **Reduced motion covered six selectors.** It is now a blanket rule — spinners deliberately
  exempt — that honours both the OS setting and the in-app toggle.
- **A minimised window kept animating.** The aurora layers are blurred at 90px and were
  repainted forever in the tray. The `html.is-hidden` pause rule is finally driven by a real
  `visibilitychange` listener, so a hidden window costs nothing.

### 4. Colours that quietly disappeared in older webviews

The stylesheets derived borders, badge fills, panel veils and sheens with
`color-mix(in srgb, …)` in **41 declarations**. WebKitGTK 2.38 and WKWebView up to
Safari 16.1 — exactly the engines the Rust/Tauri edition runs in on older Linux and macOS —
cannot parse that value, and an unparseable value drops the *whole declaration*. So those
borders, badges and fills had no colour at all in the Rust edition while Electron looked
fine, and nothing in the console explained it.

Every mix is now an explicit rgba token. Each of the five accents defines its own line and
fill tints plus `-day` counterparts for the light family, and the atmosphere layers (window
washes, aurora, power disc, modal gradient, log core) are tokens too — which is precisely
what lets nine extra themes exist without duplicating a single line of component CSS.
`theme-light.css` moved from `[data-theme='light']` to `[data-kind='light']`, so `paper` and
`frost` inherit every day override (inverted sheens, sunken panels, scrollbar colours,
Firefox's `scrollbar-color`), and `backdrop-filter` gained its `-webkit-` sibling in four
places in the app and three on the website.

### 5. Android gets the same ten palettes

`Theme.kt` ports them to Compose colour schemes from the same hex values, the status and
navigation bars take the chosen palette's own background and elevated colours (they were two
hard-coded values before), and the Settings picker is ten chips, each with a swatch dot and a
short localised name in fa/en/tr. A stored id this build does not know normalises to `dark`.

### 6. Tests: 90 local (was 86), 17 Rust (was 13)

- the **registry** itself: ten unique ids, `dark` first and still the default, every label
  trilingual with no Persian left in the English or Turkish strings, hex pre-paint colours,
  the 7/3 night-day split, and fallbacks for unknown ids
- **webview portability** of the renderer stylesheets: no `color-mix` outside comments, every
  `backdrop-filter` paired with its `-webkit-` sibling, the tint and atmosphere tokens present
  for all five accents, a `[data-theme]` block for every registered id, day overrides keyed off
  `data-kind`, the blanket reduced-motion and hidden-window rules, and no `layout` on rows
- **four-client parity**: `settings.rs` mirrors the id list and clamps unknown themes (four new
  Rust unit tests covering the clamp, `load` and `merge_patch`), the Tauri shell pre-paints
  every palette with the registry's own colours, the store mirrors the choice into
  `localStorage`, Electron pre-paints through `themeBackground()`, and Android's `THEME_IDS`,
  Compose surfaces, picker labels and fa/en/tr string resources all match
- the **website** stylesheet carries the WebKit prefix too

### Downloads

| Platform | File | Notes |
| --- | --- | --- |
| Windows | `Naxlo-Setup-1.17.0.exe` | Electron edition, full feature set, silent self-update |
| Windows | `Naxlo-Portable-1.17.0.exe` | Portable Electron build |
| Windows | `Naxlo-Rust-Setup-1.17.0.exe` | Rust/Tauri edition (lean, proxy mode) |
| Linux | `Naxlo-Rust-1.17.0-linux-amd64.AppImage` / `.deb` | Rust/Tauri edition |
| macOS | `Naxlo-Rust-1.17.0-macos-arm64.dmg` | Unsigned — run `xattr -cr /Applications/naxlo.app` once |
| Android | `Naxlo-android-v1.17.0-debug.apk` | Native Kotlin client, no root, Quick Settings tile |
| Website | `naxlo-website.zip` | Unzip into cPanel's `public_html` for vpn.naxlo.ir |

`SHA256SUMS.txt` covers every binary in this release.

### Tests & build

**90 local tests** (57 smoke + 33 website DOM), **13 Android unit tests** and **17 Rust
tests** in CI — all green, together with `npm run typecheck`, `npm test`, `npm run build`
and `npm run build:tauri-ui`.

---

## فارسی

### ۱. ده پوسته — `dark` همان پیش‌فرض امضای برنامه می‌ماند

| شناسه | ویژگی | خانواده |
| --- | --- | --- |
| `dark` | تقریباً مشکی با ته‌رنگ سرد آبی — **همان ظاهر منتشرشده، بدون تغییر و پیش‌فرض** | شب |
| `midnight` | تقریباً مشکی با ته‌رنگ عمیق‌تر سرمه‌ای | شب |
| `graphite` | خاکستری خنثی، بدون هیچ فامی در سطح‌ها | شب |
| `noir` | مشکی مطلق برای پنل‌های OLED، کنتراست بیشتر و لایه‌های نازک‌تر | شب |
| `forest` | مشکی با ته‌رنگ سبز | شب |
| `ember` | مشکی با ته‌رنگ گرمِ آتش ملایم | شب |
| `plum` | مشکی با ته‌رنگ بنفش | شب |
| `light` | همان پالت روشن و خنک قبلی | روز |
| `paper` | کرم گرم با متن سپیا | روز |
| `frost` | سفیدِ متمایل به آبی با سطح‌های یخی | روز |

پوسته فقط یک *پالت سطح* است — پس‌زمینه، ارتفاع، حاشیه‌ها، لحن متن و لایه‌های اتمسفری پشت
برنامه. رنگ تأکیدی انتخابی جدا باقی می‌ماند، پس هر پوسته با هر پنج رنگ تأکیدی کار می‌کند
(۵۰ ترکیب) و هیچ‌کدام به رفتار برنامه دست نمی‌زنند.

در تنظیمات، کلید دوراههٔ روز/شب جای خودش را به یک **شبکهٔ نمونه‌رنگ** داده است: هر کارت،
سطح پایه، سطح برآمده و رنگ متنِ همان پوسته را به‌علاوهٔ نقطه‌ای به رنگ تأکیدیِ فعلی شما
نقاشی می‌کند تا ترکیب را پیش از انتخاب ببینید. کارت فعال تیک می‌گیرد، گروه برای
صفحه‌خوان‌ها یک `radiogroup` واقعی است و برچسب‌ها به فارسی، انگلیسی و ترکی برگردانده شده‌اند.

این فهرست در `src/shared/themes.ts` است و رندرکننده، پروسهٔ اصلی Electron، پوستهٔ Tauri و
تست‌ها همه از همان می‌خوانند — یک فهرست از شناسه‌ها، رنگ‌ها و نام‌ها که نمی‌تواند از هم
واگرا شود. شناسهٔ ناشناخته (فایل تنظیماتی که نسخهٔ تازه‌تر نوشته، یا ویرایش دستی) هم در
تایپ‌اسکریپت و هم در Rust به `dark` برمی‌گردد، پس هیچ‌وقت بی‌رنگ رندر نمی‌شود.

### ۲. نسخهٔ Rust/Tauri، درست همان‌جا که درد می‌کرد

| مشکل | پیش‌تر | اکنون |
| --- | --- | --- |
| فلش هنگام اجرا | WebKitGTK/WKWebView پنجره را پیش از پارس‌شدن باندل نمایش می‌داد → یک فلش سفید در هر اجرا، و اگر پوستهٔ شما پیش‌فرض نبود یک فلش دوم | یک بلوک پیش‌رنگ‌آمیزی بحرانی به‌همراه اسکریپت همگام که پوستهٔ ذخیره‌شده در `localStorage` را می‌خواند و در نخستین فریم، پس‌زمینه، رنگ متن و `color-scheme` دقیقاً همان پالت را رنگ می‌کند؛ `tauri.conf.json` هم `backgroundColor` پنجره را تنظیم می‌کند |
| نوار عنوان مرده | نوار سفارشی فقط جاهایی کشیده می‌شد که اتفاقی `data-tauri-drag-region` داشت — بیشترش هیچ کاری نمی‌کرد | پوستهٔ وب `mousedown` را به `startDragging()` و دوبارکلیک را به `toggleMaximize()` واگذار می‌کند و دکمه‌ها، ورودی‌ها و هر عنصرِ از قبل کشیدنی را رد می‌کند |
| صفحهٔ «درباره»ٔ ناراست | سه سطر Electron، Node و Chromium داشت که فقط `—` نشان می‌دادند، دکمهٔ «بررسی به‌روزرسانی» همیشه «به‌روزرسانی موجود نیست» می‌گفت و پیوند به electronjs.org بود | یک سطر **Rust · Tauri** دارد، به tauri.app پیوند می‌دهد، دکمهٔ به‌روزرسانی خاموش را پنهان کرده و با یک اعلان توضیح می‌دهد که حالت TUN و به‌روزرسانی خاموش خودکار فقط در نسخهٔ Electron است — همراه دکمه‌ای مستقیم به صفحهٔ انتشارها |
| جای خالیِ بی‌توضیح در تنظیمات | کارت به‌روزرسانی ساده پنهان می‌شد، بدون هیچ توضیحی | همان اعلان جای کارت به‌روزرسانی نشسته تا تفاوت دو نسخه بیان شود، نه اینکه کاربر حدس بزند |
| نخستین اجرا روی دسکتاپ روشن | پیش‌رنگ‌آمیزی فقط طرح رنگی سیستم‌عامل را دنبال می‌کرد | برای پروفایل تازه همان قاعدهٔ قبل، اما پوستهٔ ذخیره‌شده حالا همیشه اولویت دارد — از جمله `noir`، `paper` و هشت تای دیگر |

نسخهٔ Rust همچنان فقط حالت پروکسی است (بدون درایور TUN و بدون تست سرعت داخل برنامه) — این
تغییر نکرده، فقط حالا خودش همین را می‌گوید به‌جای اینکه چیز دیگری را القا کند.

### ۳. باگ‌های انیمیشن، یکی‌یکی

- **سطرها دوبار انیمیت می‌شدند و هرگز انیمیشن خروج نداشتند.** هر کارت سرور داخل یک
  `motion.div` دوم پیچیده شده بود، پس `exit` خودِ کارت اجرا نمی‌شد و هر بارگذاری فهرست دو
  انیمیشن پخش می‌کرد. آن لایه حذف شد و خود کارت فرزند `AnimatePresence` است.
- **پروجکشن `layout` روی همهٔ سطرهای سرور.** در WebKitGTK گران است و اینجا هیچ سودی نداشت —
  برداشته شد.
- **انیمیشن ورود پله‌ای برای کل فهرست.** یک اشتراک ۳۰۰ سروری چند ثانیه تمام انیمیت می‌شد؛
  حالا به ۱۴ سطر محدود است و سطرهای بعدی فوراً ظاهر می‌شوند.
- **موج‌هایی که هرگز رندر نمی‌شدند.** موج‌های دکمهٔ اتصال با `Date.now()` کلید می‌خوردند، پس
  دو کلیک در یک میلی‌ثانیه کلید تکراری React می‌ساخت و موج دوم حذف می‌شد. اکنون یک شمارندهٔ
  صعودی در `useRef` است و تایمرهای باقی‌مانده هنگام unmount پاک می‌شوند تا روی گرهٔ
  جداشده اجرا نشوند.
- **جابه‌جایی هنگام عبور نشانگر در جهت غلط.** سطرهای صفحهٔ «درباره» `x: -3` داشتند که در فارسی درست و
  در انگلیسی/ترکی برعکس است؛ اکنون از جهت متن گرفته می‌شود.
- **جاروی نوری که وسط پنجره می‌ایستاد.** `@keyframes scan` یک عنصر ۱۲۰ پیکسلی را `1200%`
  جابه‌جا می‌کرد، پس در پنجرهٔ بلند هرگز به پایین نمی‌رسید. اکنون نسبت به ویوپورت است.
- **کاهش حرکت فقط شش سلکتور را پوشش می‌داد.** حالا یک قاعدهٔ سراسری است — اسپینرها عمداً
  مستثنا — که هم تنظیم سیستم‌عامل و هم کلید داخل برنامه را رعایت می‌کند.
- **پنجرهٔ کوچک‌شده هنوز انیمیت می‌کرد.** لایه‌های شفق با محوِ ۹۰ پیکسلی برای همیشه در tray
  بازرنگ‌آمیزی می‌شدند. قاعدهٔ توقف `html.is-hidden` بالاخره با یک شنوندهٔ واقعی
  `visibilitychange` هدایت می‌شود، پس پنجرهٔ پنهان هیچ هزینه‌ای ندارد.

### ۴. رنگ‌هایی که بی‌صدا در وب‌ویوهای قدیمی ناپدید می‌شدند

شیوه‌نامه‌ها حاشیه‌ها، پرکردن نشان‌ها، لایه‌های روی پنل و بازتاب‌ها را با
`color-mix(in srgb, …)` در **۴۱ اعلان** می‌ساختند. WebKitGTK 2.38 و WKWebView تا
Safari 16.1 — یعنی دقیقاً همان موتورهای وبی که نسخهٔ Rust/Tauri روی لینوکس و macOS
قدیمی‌تر در آن اجرا می‌شود — این مقدار را پارس نمی‌کنند و یک مقدار پارس‌نشدنی *کل اعلان* را
از بین می‌برد. نتیجه: آن حاشیه‌ها، نشان‌ها و پرکردن‌ها در نسخهٔ Rust اصلاً رنگی نداشتند،
Electron درست دیده می‌شد و هیچ چیزی در کنسول دلیلش را توضیح نمی‌داد.

حالا همهٔ این ترکیب‌ها توکن صریح rgba هستند. هر پنج رنگ تأکیدی ته‌رنگ‌های خط و پرکردن خود
را به‌همراه معادل‌های `-day` برای خانوادهٔ روشن تعریف می‌کند و لایه‌های اتمسفری (شست‌وشوی
پنجره، شفق، دیسک دکمهٔ اتصال، گرادیان مودال، هستهٔ لاگ) هم توکن شده‌اند — دقیقاً همان
چیزی که اجازه می‌دهد نه پوستهٔ تازه بدون کپی‌کردن حتی یک خط CSSِ اجزا وجود داشته باشند.
`theme-light.css` از `[data-theme='light']` به `[data-kind='light']` منتقل شد تا `paper` و
`frost` همهٔ پوشش‌های روز را به ارث ببرند (بازتاب‌های معکوس، پنل‌های فرورفته، رنگ
اسکرول‌بارها و `scrollbar-color` فایرفاکس)، و `backdrop-filter` در چهار جای برنامه و سه جای
وب‌سایت برادر `-webkit-` خود را گرفت.

### ۵. اندروید هم همان ده پالت را گرفت

`Theme.kt` آن‌ها را از همان مقدارهای هگز به طرح‌های رنگی Compose منتقل کرده، نوار وضعیت و
نوار پیمایش رنگ پس‌زمینه و سطح برآمدهٔ خودِ پالت انتخابی را می‌گیرند (پیش‌تر دو مقدار ثابت
بودند)، و انتخابگر تنظیمات ده چیپ است که هرکدام یک نقطهٔ نمونه‌رنگ و یک نام کوتاه
بومی‌شده در fa/en/tr دارد. شناسهٔ ذخیره‌شده‌ای که این نسخه نمی‌شناسد به `dark` تبدیل
می‌شود.

### ۶. تست‌ها: ۹۰ تست محلی (پیش‌تر ۸۶) و ۱۷ تست Rust (پیش‌تر ۱۳)

- خودِ **فهرست پوسته‌ها**: ده شناسهٔ یکتا، `dark` اول و هنوز پیش‌فرض، سه‌زبانه‌بودن هر
  برچسب بدون هیچ فارسیِ باقی‌مانده در رشتهٔ انگلیسی یا ترکی، هگزهای پیش‌رنگ‌آمیزی، تقسیم
  ۷/۳ شب و روز، و بازگشت به پیش‌فرض برای شناسهٔ ناشناخته
- **قابل‌حمل‌بودن در وب‌ویو** برای شیوه‌نامهٔ رندرکننده: نبودِ `color-mix` بیرون از
  توضیحات، جفت‌شدن هر `backdrop-filter` با `-webkit-`، بودن توکن‌های ته‌رنگ و اتمسفر برای هر
  پنج رنگ تأکیدی، وجود بلوک `[data-theme]` برای هر شناسهٔ ثبت‌شده، کلیدخوردن پوشش‌های روز به
  `data-kind`، قاعده‌های سراسری کاهش حرکت و پنجرهٔ پنهان، و نبودِ `layout` روی سطرها
- **توافق هر چهار کلاینت**: `settings.rs` همان فهرست شناسه‌ها را دارد و پوستهٔ ناشناخته را
  محدود می‌کند (چهار تست واحد Rust جدید برای clamp، `load` و `merge_patch`)، پوستهٔ Tauri هر
  پالت را با رنگ‌های خودِ فهرست پیش‌رنگ‌آمیزی می‌کند، store انتخاب را در `localStorage`
  نگه می‌دارد، Electron از راه `themeBackground()` پیش‌رنگ‌آمیزی می‌کند، و `THEME_IDS`،
  سطح‌های Compose، برچسب‌های انتخابگر و منابع رشتهٔ fa/en/tr در اندروید همه مطابقت دارند
- شیوه‌نامهٔ **وب‌سایت** هم پیشوند WebKit را دارد

### دانلود

| پلتفرم | فایل | توضیح |
| --- | --- | --- |
| ویندوز | `Naxlo-Setup-1.17.0.exe` | نسخهٔ Electron با همهٔ امکانات و به‌روزرسانی خاموش خودکار |
| ویندوز | `Naxlo-Portable-1.17.0.exe` | ساخت پرتابل Electron |
| ویندوز | `Naxlo-Rust-Setup-1.17.0.exe` | نسخهٔ Rust/Tauri (سبک، حالت پروکسی) |
| لینوکس | `Naxlo-Rust-1.17.0-linux-amd64.AppImage` / `.deb` | نسخهٔ Rust/Tauri |
| مک | `Naxlo-Rust-1.17.0-macos-arm64.dmg` | بدون امضا — یک‌بار `xattr -cr /Applications/naxlo.app` |
| اندروید | `Naxlo-android-v1.17.0-debug.apk` | کلاینت بومی Kotlin، بدون روت، با کاشی Quick Settings |
| وب‌سایت | `naxlo-website.zip` | بازکردن در `public_html` سی‌پنل برای vpn.naxlo.ir |

`SHA256SUMS.txt` همهٔ باینری‌های این انتشار را پوشش می‌دهد.

### تست و ساخت

**۹۰ تست محلی** (۵۷ smoke + ۳۳ DOM سایت)، **۱۳ تست واحد اندروید** و **۱۷ تست Rust** در CI —
همه سبز، همراه با `npm run typecheck`، `npm test`، `npm run build` و `npm run build:tauri-ui`.
