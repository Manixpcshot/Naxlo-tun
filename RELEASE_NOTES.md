# Naxlo 1.20.2 — the website leaves the repository / وب‌سایت از مخزن می‌رود

At the owner's request the website is no longer part of this project's Git
repository, and its deployment zip is no longer a release asset — including
the assets already attached to v1.19.0, v1.20.0 and v1.20.1, which were pulled
from those releases. The site itself keeps running exactly where it runs
today: on the project's own cPanel host, `vpn.naxlo.ir`, with the public-theme
catalogue (`file/theme/`) and the PHP admin panel beside it.

به درخواست مالک، وب‌سایت دیگر بخشی از مخزن گیت این پروژه نیست و زیپ استقرارش
دیگر asset ریلیز نیست — شامل assetهایی که قبلاً به v1.19.0 و v1.20.0 و v1.20.1
پیست شده بودند و از آن ریلیزها پس گرفته شدند. خود سایت دقیقاً همان‌جا که امروز
اجرا می‌شود می‌ماند: روی هاست سی‌پنل خود پروژه، `vpn.naxlo.ir`، به‌همراه کاتالوگ
تم‌های عمومی (`file/theme/`) و پنل ادمین PHP در کنارش.

---

## English

### 1. What was removed from the repository

- The entire `website/` folder: the five pages, `styles.css`, `app.js`, the
  icons, the speed-test measurement files, every `.htaccess`, the
  `file/theme/` catalogue (index + six themes' webp pairs + `list.php`) and
  the `admin/` PHP panel.
- `scripts/tests/website-dom.mjs` (33 jsdom tests) and its hook in
  `scripts/run-tests.mjs`.
- The smoke pins that read website files: the website-stylesheet WebKit
  prefix audit, the on-disk catalogue/administration pins, and the
  validator-alias sync read (the ipv6 test stays, now pinning the app's alias
  tables alone).
- The `website-zip` job in `.github/workflows/release.yml`; releases carry
  fourteen assets from now on.
- `naxlo-website.zip` was deleted from the published v1.19.0, v1.20.0 and
  v1.20.1 releases via the GitHub API.

### 2. What stays, and where the website lives now

- **On the host:** the deployed site, the catalogue folder the app fetches
  (`https://vpn.naxlo.ir/file/theme/index.json`) and the admin panel that
  publishes into it. Nothing about the running service changes.
- **In the repository:** the client-side contract only —
  `src/renderer/src/lib/publicThemes.ts` (catalogue url, entry validation,
  derived palette, the 800 kB / 5 MB ceilings) and the webview CSP allowances;
  plus `scripts/make-public-themes.mjs`, retargeted to the git-ignored
  `out/public-theme/`, as an offline seed renderer should the host ever need
  re-seeding.
- **As a backup:** a full copy of the site (including `admin/hash.php`, which
  release zips never carried) exists as a public link-only Drive file the
  owner uploaded from this conversation.

### 3. History purge (run by the owner, after this release)

Removing the folder from the tree leaves it in Git history. The purge is a
force-push to `main` plus recreated tags, so it is deliberately **not** part
of any branch/PR workflow here; the owner runs it on a full clone:

```bash
git clone --mirror https://github.com/Manixpcshot/Naxlo-tun.git naxlo.git
cd naxlo.git && pip install git-filter-repo
git filter-repo --path website/ --invert-paths --force
# recreate the five release tags on the rewritten commits, then:
git push --force origin main && git push --force origin --tags
```

Releases keep their names and assets (they hang off tag names); PR permalinks
to old SHAs will 404, which is expected. GitHub may keep the old objects
reachable by raw SHA until its garbage collection — for a complete purge,
ask GitHub support afterwards.

### 4. What this release does *not* change

- The sixteen built-in themes, the public-theme runtime behaviour in the app,
  `settings.json`, profiles, TUN, the Xray core pin, every default.
- The Rust and Android clients and their test suites (29 + 13).
- Release mechanics otherwise: same names, same checksums story, same
  draft-then-publish procedure — with fourteen assets instead of fifteen.

### 5. Tests: 75 local (was 109), 29 Rust, 13 Android

The smoke suite alone remains local; the website DOM suite shipped out with
the website. The budget pin now sums only the bundled theme assets (the
published catalogue's ceiling is enforced on the host, by the panel and
`list.php`).

### Downloads

| Platform | Assets |
| --- | --- |
| Windows | `Naxlo-Setup-1.20.2.exe`, `Naxlo-Portable-1.20.2.exe`, `Naxlo-Rust-Setup-1.20.2.exe` (+ `.sha256`) |
| Linux | `Naxlo-Rust-v1.20.2-linux-amd64.AppImage`, `…-amd64.deb` (+ `.sha256` each) |
| macOS | `Naxlo-Rust-v1.20.2-macos-arm64.dmg`, `…-x64.dmg` (+ `.sha256` each) |
| Android | `Naxlo-android-v1.20.2-debug.apk`, `Naxlo-android-v1.20.2-unsigned.apk` |

No website zip attaches any more; deploy from the host's own copy or the
owner's Drive backup. `SHA256SUMS.txt` covers the three Windows executables;
every Rust bundle carries its own `.sha256`.

---

## فارسی

### ۱. آنچه از مخزن حذف شد

- کل پوشهٔ `website/`: پنج صفحه، `styles.css`، `app.js`، آیکون‌ها، فایل‌های
  اندازه‌گیری تست سرعت، همهٔ `.htaccess`ها، کاتالوگ `file/theme/` (index + جفت
  webp شش تم + `list.php`) و پنل PHPِ `admin/`.
- `scripts/tests/website-dom.mjs` (۳۳ تست jsdom) و قلابش در
  `scripts/run-tests.mjs`.
- پین‌های smoke که فایل‌های وب‌سایت را می‌خواندند: ممیزی پیشوند WebKit در
  stylesheet وب‌سایت، پین‌های کاتالوگ/پنل روی دیسک، و همگام‌خوانی جدول‌های alias
  اعتبارسنج (تست ipv6 می‌ماند و حالا فقط جدول‌های خود اپ را پین می‌کند).
- jobِ `website-zip` در `.github/workflows/release.yml`؛ انتشارها از این به بعد
  چهارده asset دارند.
- `naxlo-website.zip` با API گیت‌هاب از ریلیزهای منتشرشدهٔ v1.19.0 و v1.20.0 و
  v1.20.1 حذف شد.

### ۲. چه می‌ماند، و وب‌سایت حالا کجاست

- **روی هاست:** سایت مستقرشده، پوشهٔ کاتالوگی که اپ می‌خواند
  (`https://vpn.naxlo.ir/file/theme/index.json`) و پنل ادمینی که داخلش انتشار
  می‌دهد. هیچ‌چیز در سرویس در حال اجرا عوض نمی‌شود.
- **در مخزن:** فقط قرارداد سمت کلاینت —
  `src/renderer/src/lib/publicThemes.ts` (نشانی کاتالوگ، اعتبارسنجی مدخل، پالت
  مشتق‌شده، سقف‌های ۸۰۰ کیلوبایت / ۵ مگابایت) و مجوزهای CSP وب‌ویو؛ به‌علاوه
  `scripts/make-public-themes.mjs` که به `out/public-theme/` (نادیدهٔ گیت)
  هدف‌گیری شد تا در صورت نیاز هاست را دوباره seed کند.
- **به‌عنوان پشتیبان:** یک کپی کامل سایت (شامل `admin/hash.php` که زیپ‌های
  ریلیز هرگز نداشتند) به‌صورت فایل درایو با لینک عمومی موجود است که مالک از همین
  گفتگو آپلود کرد.

### ۳. پاک‌سازی تاریخچه (بعد از این ریلیز، به دست مالک)

حذف پوشه از درخت، آن را در تاریخچهٔ گیت باقی می‌گذارد. پاک‌سازی یک force-push
به `main` به‌همراه بازسازی تگ‌هاست، پس عمداً بخشی از هیچ جریان branch/PR اینجا
نیست؛ مالک روی یک کلون کامل اجرا می‌کند:

```bash
git clone --mirror https://github.com/Manixpcshot/Naxlo-tun.git naxlo.git
cd naxlo.git && pip install git-filter-repo
git filter-repo --path website/ --invert-paths --force
# پنج تگ ریلیز را روی کامیت‌های بازنویسی‌شده بسازید، سپس:
git push --force origin main && git push --force origin --tags
```

ریلیزها نام و assetهایشان را نگه می‌دارند (به نام تگ آویزان‌اند)؛ پرما‌لینک‌های
PR به SHAهای قدیمی ۴۰۴ می‌شوند که انتظار می‌رود. گیت‌هاب ممکن است آبجکت‌های قدیمی
را تا garbage collection بعدی با SHA خام در دسترس نگه دارد — برای پاک‌سازی کامل،
بعد از آن از پشتیبانی گیت‌هاب بخواهید.

### ۴. چیزهایی که این انتشار عوض *نمی‌کند*

- شانزده تم درون‌برنامه‌ای، رفتار زمان‌اجرای تم‌های عمومی در اپ،
  `settings.json`، پروفایل‌ها، TUN، پین هستهٔ Xray و همهٔ پیش‌فرض‌ها.
- کلاینت‌های Rust و اندروید و سوئیت‌های تستشان (۲۹ + ۱۳).
- بقیهٔ مکانیک انتشار: همان نام‌ها، همان داستان چک‌سام‌ها، همان رویهٔ
  پیش‌نویس‑سپس‑انتشار — با چهارده asset به‌جای پانزده.

### ۵. تست‌ها: ۷۵ محلی (پیش‌تر ۱۰۹)، ۲۹ Rust، ۱۳ اندروید

فقط سوئیت smoke محلی می‌ماند؛ سوئیت DOM وب‌سایت با خود وب‌سایت رفت. پین بودجه
حالا فقط assetهای تمِ باندل‌شده را جمع می‌زند (سقف کاتالوگ منتشرشده روی هاست اجرا
می‌شود، به دست پنل و `list.php`).

### دانلود

| سکو | فایل‌ها |
| --- | --- |
| ویندوز | `Naxlo-Setup-1.20.2.exe`، `Naxlo-Portable-1.20.2.exe`، `Naxlo-Rust-Setup-1.20.2.exe` (+ `.sha256`) |
| لینوکس | `Naxlo-Rust-v1.20.2-linux-amd64.AppImage`، `…-amd64.deb` (هرکدام + `.sha256`) |
| مک | `Naxlo-Rust-v1.20.2-macos-arm64.dmg`، `…-x64.dmg` (هرکدام + `.sha256`) |
| اندروید | `Naxlo-android-v1.20.2-debug.apk`، `Naxlo-android-v1.20.2-unsigned.apk` |

زیپ وب‌سایت دیگر پیست نمی‌شود؛ استقرار از کپی خود هاست یا پشتیبان درایو مالک.
`SHA256SUMS.txt` سه exe ویندوزی را پوشش می‌دهد؛ هر باندل Rust هم `.sha256`
خودش را دارد.
