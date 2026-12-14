# Naxlo 1.20.0 — themes leave Settings, and a third family arrives from the website / تم‌ها از تنظیمات جدا می‌شوند و خانوادهٔ سوم از وب‌سایت می‌آید

Themes used to be two radiogroups buried inside the Settings scroll. They now
have **a page of their own** — «تم‌ها / Themes» in the rail — and that page has
a third section nobody could ship before: **«تم‌های عمومی / Public themes»**,
themes the app downloads at runtime from the project's own host
(`vpn.naxlo.ir/file/theme`), so a new photograph reaches every client without
a new installer. The website itself is rebuilt from zero around that folder,
and a small PHP admin panel — cPanel-friendly, no build step — publishes into
it. Everything theme-related, bundled and published together, stays under the
five megabytes you asked for.

تم‌ها پیش‌تر دو radiogroup داخل طومار تنظیمات بودند. حالا **صفحهٔ خودشان** را
دارند — «تم‌ها» در نوار کناری — و آن صفحه بخش سومی دارد که پیش از این ممکن
نبود: **«تم‌های عمومی»**؛ تم‌هایی که برنامه در زمان اجرا از هاست خود پروژه
(`vpn.naxlo.ir/file/theme`) دانلود می‌کند، پس یک عکس تازه بدون نصب‌کنندهٔ تازه
به همهٔ کلاینت‌ها می‌رسد. خود وب‌سایت از صفر حول همان پوشه بازسازی شده و یک
پنل ادمین PHP کوچک — سازگار با سی‌پنل، بدون گام build — داخل همان پوشه انتشار
می‌دهد. همهٔ چیزهای مربوط به تم، باندل‌شده و منتشرشده با هم، زیر پنج مگابایتی
می‌مانند که خواستید.

---

## English

### 1. A Themes page, three families

- **Out of Settings, entirely.** Both radiogroups moved from `Settings.tsx`
  to `src/renderer/src/pages/Themes.tsx`. The Settings appearance card keeps
  its theme summary and gains a hint plus a button that dispatches
  `naxlo:goto-themes`; the rail gains a `palette` entry between Tools and
  Settings, and `Ctrl+9` opens the page directly.
- **Three announced radiogroups.** The ten palettes, the six photograph
  themes, and the public catalogue — each with its own trilingual heading and
  hint, each card showing what it actually is: a swatch, a photograph, or a
  downloaded photograph.
- **Choosing a built-in theme peels the public layer off.** A public theme
  paints over whatever built-in theme is active (inline custom properties on
  `<html>` win over every stylesheet); picking a palette or a photo theme
  removes that layer instead of fighting it.

### 2. Public themes: a catalogue, not a bundle

- **Where they live.** `https://vpn.naxlo.ir/file/theme/index.json` — the same
  folder the website serves. Each entry points at `<id>.webp` (the wallpaper)
  and `<id>-preview.webp` (the picker thumbnail) next to it.
- **Validated like remote input, because it is.** Id shape, plain file names
  (joined onto a base url, so no paths or queries), `#rrggbb` colours,
  `r, g, b` tint/scrim triples, non-empty fa+en names, deduplication. A
  malformed entry is dropped; the rest of the list still applies. A failed
  fetch is an empty list and a readable notice, never a crash.
- **The palette is derived, not downloaded.** Four numbers in the entry
  (`background`, `text`, `tint`, `scrim`) feed the same formulas the
  `[data-theme]` photo blocks use, so a public theme and a built-in one of the
  same colours are indistinguishable — except that this one arrived over the
  network and cost the installer nothing.
- **Device-local by design.** The choice lives in `localStorage`
  (`naxlo-public-theme` plus a cached copy of the entry), never in
  `settings.json`: the Rust and Android clients share that file and must
  never reject an id they cannot know. The cached entry keeps the colours
  painting offline; only the photograph needs the network.
- **Six to start with.** `bazaar`, `persian-tile`, `kavir-night`,
  `tehran-rain`, `alborz-snow`, `garden` — original photographs generated for
  this repository, 827 kB for all twelve webp files plus the catalogue.

### 3. The website, rebuilt from zero — and the admin panel

- **New everything, same promises.** One design system (`styles.css`), one
  script (`app.js`) for five pages: home with a public-theme showcase, the
  client-side validator + QR toolbox, the live changelog with build chips, the
  adaptive speed test with seven-day on-device history, and a 404. Persian
  stays the default and lives in the markup; English is a dictionary in
  `app.js`; direction, titles, digits and decimal separators all follow the
  language.
- **`file/theme/` on the host.** The catalogue folder with `list.php` — a
  read-only JSON view of what is on disk, the entries, and the budget usage —
  plus a `.htaccess` that gives the clients CORS and serves `index.json` for a
  bare folder url.
- **`admin/` — name and upload themes into that same folder.** One PHP file,
  PHP 7.4+, no composer: slug-generated file names (never the uploaded name),
  MIME and size checks, GD re-encode only when the upload is not already a
  webp (an author's webp is stored verbatim), automatic 360-px preview cut
  from the wallpaper, atomic `index.json` rewrite, rename = move, delete =
  unlink both files. Login is a session against `password_hash()` in
  `config.php`, with a CSRF token on every POST and throttling on misses.
- **The budget is code in three places.** The client refuses a wallpaper over
  800 kB and counts the whole theme system against 5 000 000 bytes;
  `scripts/make-public-themes.mjs` steps webp quality down until each render
  fits and merges without touching admin-published entries; the panel rejects
  any upload whose projected folder total crosses the line. A smoke test adds
  the published folder to the bundled assets and fails the build over five
  megabytes.
- **Delivery is GitHub, not Drive.** The site lives in this repository's
  `website/` folder, and every release attaches `naxlo-website.zip` — now
  built with `admin/config.php` and `admin/hash.php` excluded, so a password
  hash can never ride along in a published asset.

### 4. What this release does *not* change

- The sixteen built-in themes, their ids, order and art: palettes and photo
  themes behave exactly as in 1.19.0, and nothing stored shifts.
- `settings.json`'s shape and its four-client contract; public themes never
  enter it.
- The connection lifecycle, profiles, the encrypted vault, TUN behaviour, the
  Xray core pin (`v26.10.31`) and every proxy/port default.
- The Rust and Android clients' theme surfaces: they keep their sixteen
  built-ins and simply do not see the public catalogue, which is a desktop
  renderer feature by design.
- Release mechanics: same fifteen asset names, same checksums story
  (`SHA256SUMS.txt` = the three Windows exes; per-file `.sha256` beside every
  Rust bundle), same draft-then-publish procedure.

### 5. Tests: 109 local (was 108), 29 Rust

76 smoke + 33 website DOM. The Settings pin moved to the Themes page (three
radiogroups; the picker gone from Settings; the hand-over event present). A
new test walks the public-theme contract end to end: rail/route/shortcut
wiring, the catalogue url and the 5 MB budget as code, `parseCatalogue`
dropping five flavours of junk while lowercasing and deduplicating the good
entry, the derived token set including `color-scheme: dark` and the scrim
gradient, the CSP `img-src`/`connect-src` allowances, the bundled-plus-
published byte total, the published catalogue's files existing on disk, and
the admin panel's budget/hash/CSRF guards. The 33 website tests run unchanged
against the rebuilt pages — 33 pinned behaviours, zero regressions.

### Downloads

| Platform | Assets |
| --- | --- |
| Windows | `Naxlo-Setup-1.20.0.exe`, `Naxlo-Portable-1.20.0.exe`, `Naxlo-Rust-Setup-1.20.0.exe` (+ `.sha256`) |
| Linux | `Naxlo-Rust-v1.20.0-linux-amd64.AppImage`, `…-amd64.deb` (+ `.sha256` each) |
| macOS | `Naxlo-Rust-v1.20.0-macos-arm64.dmg`, `…-x64.dmg` (+ `.sha256` each) |
| Android | `Naxlo-android-v1.20.0-debug.apk`, `Naxlo-android-v1.20.0-unsigned.apk` |
| Website | `naxlo-website.zip` — upload its contents to the document root of `vpn.naxlo.ir` |

`SHA256SUMS.txt` covers the three Windows executables; every Rust bundle
additionally carries its own `.sha256` beside it.

### Tests & build

- Local: `npm ci && npm test` → 109 (76 smoke + 33 website DOM);
  `npm run typecheck` clean.
- CI on the branch: Linux/macOS/Windows check + unit, Rust 29, Android 13.
- Tag-triggered packaging (Release / tauri / Android) runs before this release
  is published; the draft stays a draft until all three are green.

---

## فارسی

### ۱. صفحهٔ تم‌ها، سه خانواده

- **کاملاً بیرون از تنظیمات.** هر دو radiogroup از `Settings.tsx` به
  `src/renderer/src/pages/Themes.tsx` رفتند. کارت ظاهر در تنظیمات خلاصهٔ تم
  خود را نگه می‌دارد و یک راهنما به‌همراه دکمه‌ای می‌گیرد که
  `naxlo:goto-themes` می‌فرستد؛ نوار کناری یک مدخل `palette` بین ابزارها و
  تنظیمات می‌گیرد و `Ctrl+9` صفحه را مستقیم باز می‌کند.
- **سه radiogroup اعلام‌شده.** ده پالت، شش تم تصویری، و کاتالوگ عمومی — هرکدام
  با سرنام و راهنمای سه‌زبانهٔ خود، و هر کارت همان چیزی را نشان می‌دهد که
  واقعاً هست: سواچ، عکس، یا عکسِ دانلودشده.
- **انتخاب تم درون‌برنامه‌ای، لایهٔ عمومی را برمی‌دارد.** تم عمومی روی هر تم
  درون‌برنامه‌ایِ فعال می‌نشیند (custom property های inline روی `<html>` بر هر
  stylesheet برتری دارند)؛ انتخاب پالت یا تم تصویری آن لایه را برمی‌دارد به
  جای اینکه با آن بجنگد.

### ۲. تم‌های عمومی: کاتالوگ، نه باندل

- **کجا زندگی می‌کنند.** `https://vpn.naxlo.ir/file/theme/index.json` — همان
  پوشه‌ای که وب‌سایت سرو می‌کند. هر مدخل به `<id>.webp` (والپیپر) و
  `<id>-preview.webp` (بندانگشتی انتخابگر) کنارش اشاره می‌کند.
- **مثل ورودی راه‌دور اعتبارسنجی می‌شود، چون هست.** شکل id، نام فایل ساده
  (به یک نشانی پایه الحاق می‌شود، پس بدون مسیر و بدون query)، رنگ‌های
  `#rrggbb`، سه‌تایی‌های `r, g, b` برای tint/scrim، نام فا+ان غیرخالی،
  یکتاسازی. مدخل خراب حذف می‌شود و بقیهٔ فهرست همچنان اعمال می‌شود؛ fetch
  ناموفق یعنی فهرست خالی و یک پیام خوانا، هرگز crash.
- **پالت مشتق می‌شود، دانلود نمی‌شود.** چهار عدد مدخل (`background`، `text`،
  `tint`، `scrim`) همان فرمول‌هایی را تغذیه می‌کنند که بلوک‌های `[data-theme]`
  عکس‌ها استفاده می‌کنند، پس تم عمومی با تم درون‌برنامه‌ای هم‌رنگش قابل تمیز
  نیست — جز اینکه این یکی از شبکه رسیده و هیچ هزینه‌ای روی نصب‌کننده نداشته.
- **به‌طور طراحی، محلیِ دستگاه.** انتخاب در `localStorage` می‌ماند
  (`naxlo-public-theme` به‌همراه کپی کش‌شدهٔ مدخل)، هرگز در `settings.json`:
  کلاینت‌های Rust و اندروید آن فایل را شریک‌اند و هرگز نباید idای را که
  نمی‌شناسند رد کنند. مدخل کش‌شده رنگ‌ها را آفلاین نگه می‌دارد؛ فقط عکس به
  شبکه نیاز دارد.
- **برای شروع شش تا.** `bazaar`، `persian-tile`، `kavir-night`، `tehran-rain`،
  `alborz-snow`، `garden` — عکس‌های اصلیِ ساخته‌شده برای همین مخزن، ۸۲۷
  کیلوبایت برای هر دوازده فایل webp به‌همراه کاتالوگ.

### ۳. وب‌سایت، از صفر بازسازی‌شده — و پنل ادمین

- **همه‌چیز تازه، همان قول‌ها.** یک سیستم طراحی (`styles.css`) و یک اسکریپت
  (`app.js`) برای پنج صفحه: خانه با ویترین تم‌های عمومی، اعتبارسنج کانفیگ +
  جعبه‌ابزار QR سمت کلاینت، تغییرات زنده با چیپ‌های بیلد، تست سرعت تطبیقی با
  تاریخچهٔ هفت‌روزهٔ روی دستگاه، و یک ۴۰۴. فارسی پیش‌فرض می‌ماند و در خود
  markup زندگی می‌کند؛ انگلیسی یک واژه‌نامه در `app.js` است؛ جهت، عنوان‌ها،
  ارقام و جداکنندهٔ اعشار همگی زبان را دنبال می‌کنند.
- **`file/theme/` روی هاست.** پوشهٔ کاتالوگ با `list.php` — نمای JSON
  فقط‌خواندنی از آنچه روی دیسک است، مدخل‌ها، و مصرف بودجه — به‌همراه یک
  `.htaccess` که به کلاینت‌ها CORS می‌دهد و برای نشانی برهنهٔ پوشه خودِ
  `index.json` را سرو می‌کند.
- **`admin/` — نام‌گذاری و آپلود تم در همان پوشه.** یک فایل PHP، نسخهٔ ۷٫۴ به
  بالا، بدون composer: نام فایل ساخته‌شده از slug (هرگز نام آپلودشده)، بررسی
  MIME و حجم، رمزگذاری GD فقط وقتی آپلود از قبل webp نباشد (webpِ نویسنده
  دست‌نخورده ذخیره می‌شود)، برش خودکار پیش‌نمایش ۳۶۰ پیکسلی از والپیپر،
  بازنویسی اتمی `index.json`، تغییر نام = جابه‌جایی فایل‌ها، حذف = حذف هر دو
  فایل. ورود یک نشست مقابل `password_hash()` در `config.php` است، با توکن
  CSRF روی هر POST و محدودسازی تلاش‌های ناموفق.
- **بودجه در سه جا کد است.** کلاینت والپیپر بالای ۸۰۰ کیلوبایت را رد می‌کند و
  کل سیستم تم را مقابل ۵٬۰۰۰٬۰۰۰ بایت می‌شمارد؛ `scripts/make-public-themes.mjs`
  کیفیت webp را پله‌پله پایین می‌آورد تا هر رندر جا شود و بدون دست‌زدن به
  مدخل‌های منتشرشدهٔ ادمین ادغام می‌کند؛ پنل هر آپلودی را که مجموع پیش‌بینی‌شدهٔ
  پوشه‌اش از خط رد شود رد می‌کند. یک تست smoke پوشهٔ منتشرشده را به assetهای
  باندل‌شده اضافه می‌کند و بیلد را بالای پنج مگابایت شکست می‌دهد.
- **تحویل گیت‌هاب است، نه درایو.** سایت در پوشهٔ `website/` همین مخزن زندگی
  می‌کند و هر انتشار `naxlo-website.zip` را پیوست می‌کند — حالا با بیرون‌گذاشتن
  `admin/config.php` و `admin/hash.php` ساخته می‌شود، پس هش رمز هرگز نمی‌تواند
  سوار یک asset منتشرشده شود.

### ۴. چیزهایی که این انتشار عوض *نمی‌کند*

- شانزده تم درون‌برنامه‌ای، شناسه‌ها، ترتیب و هنرشان: پالت‌ها و تم‌های تصویری
  دقیقاً مثل ۱٫۱۹٫۰ رفتار می‌کنند و هیچ چیز ذخیره‌شده‌ای جابه‌جا نمی‌شود.
- شکل `settings.json` و قرارداد چهارکلاینتش؛ تم‌های عمومی هرگز واردش نمی‌شوند.
- چرخهٔ عمر اتصال، پروفایل‌ها، vault رمزنگاری‌شده، رفتار TUN، پین هستهٔ Xray
  (`v26.10.31`) و همهٔ پیش‌فرض‌های پروکسی/پورت.
- سطح‌های تم کلاینت‌های Rust و اندروید: شانزده تم درون‌برنامه‌ای خود را نگه
  می‌دارند و ساده کاتالوگ عمومی را نمی‌بینند — که به‌طور طراحی یک ویژگی
  رندرکنندهٔ دسکتاپ است.
- مکانیک انتشار: همان پانزده نام asset، همان داستان چک‌سام‌ها
  (`SHA256SUMS.txt` = سه exe ویندوزی؛ `.sha256` هر باندل Rust کنارش)، همان
  رویهٔ پیش‌نویس‑سپس‑انتشار.

### ۵. تست‌ها: ۱۰۹ تست محلی (پیش‌تر ۱۰۸) و ۲۹ تست Rust

۷۶ smoke + ۳۳ تست DOM وب‌سایت. پینِ Settings به صفحهٔ تم‌ها رفت (سه radiogroup؛
رفتنِ انتخابگر از Settings؛ حضور رویداد تحویل). یک تست تازه قرارداد تم عمومی را
سرتاسر می‌پیماید: سیم‌کشی نوار/مسیر/میان‌بر، نشانی کاتالوگ و بودجهٔ ۵ مگابایت
به‌شکل کد، حذف پنج جور مدخل خراب توسط `parseCatalogue` هم‌زمان با کوچک‌نویسی و
یکتاسازی مدخل سالم، مجموعهٔ توکن‌های مشتق‌شده شامل `color-scheme: dark` و
گرادیان scrim، مجوزهای `img-src`/`connect-src` در CSP، مجموع بایت‌های
باندل‌شده به‌علاوهٔ منتشرشده، وجود فایل‌های کاتالوگ منتشرشده روی دیسک، و
محافظ‌های بودجه/هش/CSRF پنل ادمین. ۳۳ تست وب‌سایت بدون تغییر روی صفحه‌های
بازسازی‌شده اجرا می‌شوند — ۳۳ رفتار پین‌شده، صفر پس‌رفت.

### دانلود

| سکو | فایل‌ها |
| --- | --- |
| ویندوز | `Naxlo-Setup-1.20.0.exe`، `Naxlo-Portable-1.20.0.exe`، `Naxlo-Rust-Setup-1.20.0.exe` (+ `.sha256`) |
| لینوکس | `Naxlo-Rust-v1.20.0-linux-amd64.AppImage`، `…-amd64.deb` (هرکدام + `.sha256`) |
| مک | `Naxlo-Rust-v1.20.0-macos-arm64.dmg`، `…-x64.dmg` (هرکدام + `.sha256`) |
| اندروید | `Naxlo-android-v1.20.0-debug.apk`، `Naxlo-android-v1.20.0-unsigned.apk` |
| وب‌سایت | `naxlo-website.zip` — محتوایش را در document root دامنهٔ `vpn.naxlo.ir` آپلود کنید |

`SHA256SUMS.txt` سه فایل اجرایی ویندوز را پوشش می‌دهد؛ هر باندل Rust هم
`.sha256` خودش را کنارش دارد.

### تست و ساخت

- محلی: `npm ci && npm test` → ۱۰۹ (۷۶ smoke + ۳۳ DOM وب‌سایت)؛
  `npm run typecheck` پاک.
- CI روی شاخه: check + unit برای Linux/macOS/Windows، Rust ۲۹، اندروید ۱۳.
- بسته‌بندیِ فعال‌شده با تگ (Release / tauri / Android) پیش از انتشار عمومی اجرا
  می‌شود؛ پیش‌نویس تا سبز شدن هر سه، پیش‌نویس می‌ماند.
