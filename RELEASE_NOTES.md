# Naxlo 1.20.1 — the Themes page becomes three categories you pick, not one scroll / صفحهٔ تم‌ها سه دستهٔ انتخابی می‌شود، نه یک اسکرول

Two fixes to the Themes page you actually use. First, the page no longer
stacks its three families into one long scroll: a **full-width category
switcher** sits under the header — one button per family, with its icon and
the count of what is inside — and picking a category shows the whole of it
below. Second, when the public catalogue is empty the page now says simply
**«هنوز تمی نیست.» / "No themes yet."**, instead of explaining that nothing
was added from the admin panel.

دو اصلاح روی صفحهٔ تم‌هایی که واقعاً استفاده می‌کنید. نخست، صفحه دیگر سه
خانواده‌اش را روی یک اسکرول بلند روی‌هم نمی‌چیند: یک **انتخاب‌گر دستهٔ
تمام‌عرض** زیر سربرگ می‌نشیند — یک دکمه برای هر خانواده، با آیکون و شمارِ
آنچه داخلش است — و با انتخاب هر دسته، کل همان دسته پایین نمایش داده می‌شود.
دوم، وقتی کاتالوگ عمومی خالی است صفحه حالا فقط می‌گوید **«هنوز تمی نیست.»**،
به‌جای اینکه توضیح دهد پنل ادمین چیزی اضافه نکرده است.

---

## English

### 1. The category switcher

- **Three full-width buttons, one row, no scroll strip.** «Colour palettes»
  (10), «Photo themes» (6) and «Public themes» (the catalogue count, or «…»
  while it loads). The row is a CSS grid of three equal columns, so it always
  fills the window width and never becomes a horizontal scrollbar.
- **Counts make the categories readable at a glance.** Each button carries a
  small pill with the family's size, in the active language's digits
  (`faPlain`), so you know what is behind a category before opening it.
- **One family at a time, in full.** Selecting a tab replaces the panel below
  with that family's complete picker — every card visible, nothing clipped.
  The widgets are a proper `tablist` / `tab` / `tabpanel` set with
  `aria-selected` and `aria-controls`, and each picker keeps its announced
  `radiogroup`.
- **Nothing else about choosing moved.** Palettes and photo themes still save
  through `settings.theme`; a public theme still lives in `localStorage` and
  paints over the built-in look; picking a built-in still peels the public
  layer off.

### 2. The plain empty state

- `themePublicEmpty` is now «هنوز تمی نیست.» / "No themes yet." /
  "Henüz tema yok." — the sentence a theme picker should say when there is no
  theme. The previous wording mentioned the admin panel; a first-run user
  does not need to know who publishes themes to understand that there are
  none yet.
- The loading line and the offline behaviour are unchanged: a failed fetch is
  an empty list and this line, and a cached public theme keeps painting.

### 3. What this release does *not* change

- The sixteen built-in themes, the public-theme contract
  (`vpn.naxlo.ir/file/theme/index.json`, validation, derived palette,
  device-local storage), the website, the admin panel and the 5 MB budget.
- `settings.json`, the connection lifecycle, profiles, TUN, the Xray core pin
  and every default.
- Release mechanics: same asset names and checksums story, same
  draft-then-publish procedure.

### 4. Tests: 109 local (unchanged), 29 Rust

The smoke suite gains pins for the new switcher — a `tablist` on the page, one
button per family, the three-equal-column grid in `components.css` (a scroll
strip would fail the test) — and for the plain empty state in the fa
dictionary. The 33 website DOM tests and the Rust/Android suites are
untouched.

### Downloads

| Platform | Assets |
| --- | --- |
| Windows | `Naxlo-Setup-1.20.1.exe`, `Naxlo-Portable-1.20.1.exe`, `Naxlo-Rust-Setup-1.20.1.exe` (+ `.sha256`) |
| Linux | `Naxlo-Rust-v1.20.1-linux-amd64.AppImage`, `…-amd64.deb` (+ `.sha256` each) |
| macOS | `Naxlo-Rust-v1.20.1-macos-arm64.dmg`, `…-x64.dmg` (+ `.sha256` each) |
| Android | `Naxlo-android-v1.20.1-debug.apk`, `Naxlo-android-v1.20.1-unsigned.apk` |
| Website | `naxlo-website.zip` — unchanged since 1.20.0 |

`SHA256SUMS.txt` covers the three Windows executables; every Rust bundle
additionally carries its own `.sha256` beside it.

### Tests & build

- Local: `npm ci && npm test` → 109 (76 smoke + 33 website DOM);
  `npm run typecheck` clean.
- Tag-triggered packaging (Release / tauri / Android) runs before this release
  is published; the draft stays a draft until all three are green.

---

## فارسی

### ۱. انتخاب‌گر دسته

- **سه دکمهٔ تمام‌عرض، یک ردیف، بدون نوار اسکرول.** «پالت‌های رنگی» (۱۰)،
  «تم‌های تصویری» (۶) و «تم‌های عمومی» (شمار کاتالوگ، یا «…» تا بارگذاری).
  ردیف یک grid سی‌اس‌اس با سه ستون برابر است، پس همیشه عرض پنجره را پر می‌کند
  و هرگز به اسکرول افقی تبدیل نمی‌شود.
- **شمارها دسته‌ها را در یک نگاه خواندنی می‌کنند.** هر دکمه یک قرص کوچک با
  اندازهٔ خانواده‌اش دارد، با ارقام زبان فعال (`faPlain`)، تا پیش از بازکردن
  بدانید پشت هر دسته چیست.
- **هر بار یک خانواده، کامل.** با انتخاب هر تب، پنل پایین با انتخابگر کامل همان
  خانواده جایگزین می‌شود — همهٔ کارت‌ها پیدا، هیچ‌چیز بریده نه. ویجت‌ها یک مجموعهٔ
  درستِ `tablist` / `tab` / `tabpanel` با `aria-selected` و `aria-controls` اند
  و هر انتخابگر `radiogroup` اعلام‌شدهٔ خود را نگه می‌دارد.
- **چیز دیگری در انتخاب جابه‌جا نشده.** پالت‌ها و تم‌های تصویری همچنان با
  `settings.theme` ذخیره می‌شوند؛ تم عمومی همچنان در `localStorage` می‌ماند و
  روی ظاهر درون‌برنامه‌ای می‌نشیند؛ انتخاب تم درون‌برنامه‌ای همچنان لایهٔ عمومی
  را برمی‌دارد.

### ۲. حالت خالیِ ساده

- `themePublicEmpty` حالا «هنوز تمی نیست.» / "No themes yet." /
  "Henüz tema yok." است — جمله‌ای که یک انتخاب‌گر تم باید بگوید وقتی تمی نیست.
  متن پیشین از پنل ادمین نام می‌برد؛ کاربرِ نخستین اجرا برای فهمیدنِ اینکه هنوز
  تمی نیست نیازی ندارد بداند چه کسی تم منتشر می‌کند.
- خط بارگذاری و رفتار آفلاین دست‌نخورده‌اند: fetch ناموفق یعنی فهرست خالی و
  همین خط، و تم عمومیِ کش‌شده به رنگ‌آمیزی ادامه می‌دهد.

### ۳. چیزهایی که این انتشار عوض *نمی‌کند*

- شانزده تم درون‌برنامه‌ای، قرارداد تم‌های عمومی
  (`vpn.naxlo.ir/file/theme/index.json`، اعتبارسنجی، پالت مشتق‌شده، ذخیرهٔ
  محلیِ دستگاه)، وب‌سایت، پنل ادمین و بودجهٔ ۵ مگابایت.
- `settings.json`، چرخهٔ عمر اتصال، پروفایل‌ها، TUN، پین هستهٔ Xray و همهٔ
  پیش‌فرض‌ها.
- مکانیک انتشار: همان نام assetها و همان داستان چک‌سام‌ها، همان رویهٔ
  پیش‌نویس‑سپس‑انتشار.

### ۴. تست‌ها: ۱۰۹ محلی (بدون تغییر) و ۲۹ Rust

سوئیت smoke پین‌های تازه‌ای برای انتخاب‌گر نو می‌گیرد — یک `tablist` روی صفحه،
یک دکمه برای هر خانواده، grid سه‌ستونِ برابر در `components.css` (نوار اسکرول
تست را شکست می‌دهد) — و برای حالت خالیِ ساده در واژه‌نامهٔ فارسی. ۳۳ تست DOM
وب‌سایت و سوئیت‌های Rust/اندروید دست‌نخورده‌اند.

### دانلود

| سکو | فایل‌ها |
| --- | --- |
| ویندوز | `Naxlo-Setup-1.20.1.exe`، `Naxlo-Portable-1.20.1.exe`، `Naxlo-Rust-Setup-1.20.1.exe` (+ `.sha256`) |
| لینوکس | `Naxlo-Rust-v1.20.1-linux-amd64.AppImage`، `…-amd64.deb` (هرکدام + `.sha256`) |
| مک | `Naxlo-Rust-v1.20.1-macos-arm64.dmg`، `…-x64.dmg` (هرکدام + `.sha256`) |
| اندروید | `Naxlo-android-v1.20.1-debug.apk`، `Naxlo-android-v1.20.1-unsigned.apk` |
| وب‌سایت | `naxlo-website.zip` — بدون تغییر نسبت به ۱٫۲۰٫۰ |

`SHA256SUMS.txt` سه فایل اجرایی ویندوز را پوشش می‌دهد؛ هر باندل Rust هم
`.sha256` خودش را کنارش دارد.

### تست و ساخت

- محلی: `npm ci && npm test` → ۱۰۹ (۷۶ smoke + ۳۳ DOM وب‌سایت)؛
  `npm run typecheck` پاک.
- بسته‌بندیِ فعال‌شده با تگ (Release / tauri / Android) پیش از انتشار عمومی اجرا
  می‌شود؛ پیش‌نویس تا سبز شدن هر سه، پیش‌نویس می‌ماند.
