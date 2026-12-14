# Naxlo 1.19.0 — six photo themes: the window becomes the photograph / شش تم تصویری: پنجره خودِ عکس می‌شود

The appearance page used to offer ten flat palettes, each previewed by a small
illustration. It now has a **second, separate section** — «تم‌های تصویری / Photo
themes» — with six themes whose window background is not a colour but a real
photograph, and whose picker card shows that very photograph. The preview is no
longer a metaphor: what you pick is what the window becomes. Underneath, the
same photograph feeds the picker preview, the Android tile and the themed
window/tray icons, so every surface of the app agrees about which picture you
chose.

صفحهٔ ظاهر پیش‌تر ده پالت تخت پیشنهاد می‌کرد که هرکدام با یک تصویر کوچک معرفی
می‌شد. حالا یک **بخش دوم و جدا** دارد — «تم‌های تصویری» — با شش تمی که
پس‌زمینهٔ پنجره در آن‌ها نه یک رنگ که یک **عکس واقعی** است و کارت انتخابگرشان
همان عکس را نشان می‌دهد. پیش‌نمایش دیگر استعاره نیست: آنچه انتخاب می‌کنید همان
است که پنجره می‌شود. در لایهٔ زیرین، همان عکس پیش‌نمایش انتخابگر، کاشی اندروید و
آیکون‌های پوسته‌ای پنجره/tray را هم می‌سازد، پس همهٔ سطح‌های برنامه بر سر عکسی
که انتخاب کرده‌اید توافق دارند.

---

## English

### 1. Six photographs, six themes

| Id | The photograph | fa / en / tr |
| --- | --- | --- |
| `skyline` | a rain-wet city at night, warm windows on cold blue | خط آسمان / Skyline / Silüet |
| `aurora` | green-violet aurora over a frozen still lake | شفق قطبی / Aurora / Kutup ışığı |
| `damavand` | a snow summit above a sea of clouds at blue hour | دماوند / Damavand / Demavend |
| `dune` | wind-carved ridges under a deep indigo dusk | کویر / Dune / Kumul |
| `caspian` | moonlight on a calm sea, silver on near-black water | خزر / Caspian / Hazar |
| `hyrcanian` | fog between the trunks of an old-growth forest | هیرکانی / Hyrcanian / Hirkan |

The photographs are **original renders generated for this repository** and cut
by `scripts/make-wallpapers.mjs` — nothing licensed ships in the bundle. Each
background is a 1376×768 webp, every file under a 160 kB budget that a smoke
test enforces; all six together weigh **416 kB**.

### 2. How a photograph becomes a theme

- **One registry, two families.** `themes.ts` gains `family: 'colour' |
  'photo'` plus `PHOTO_THEME_IDS` / `COLOUR_THEME_IDS`. The photo themes are
  appended *after* the ten palettes, so a stored theme, a tray entry, a
  profile or a muscle-memory shortcut never shifts; and all six are
  night-kind, because a photograph of light needs dark glass on top of it.
- **One layer under the aurora.** The shell renders a single `.wallpaper`
  layer when — and only when — the active theme has a photo. The theme's own
  `--wallpaper-scrim` gradient stacks over the image: darker at the titlebar
  and the statusbar, lighter in the middle where the picture is the point.
  The surfaces keep their translucency *and* their contrast. Flat palettes
  render no layer at all.
- **Per-theme glass.** Each photo theme carries its own `[data-theme]` block:
  surface tokens tinted from the photo's own hue, a thinner vignette (the
  picture frames the window now), the scrim, and `color-scheme: dark`. No new
  CSS colour math — the webview portability guards pass unchanged.
- **A separate section in Settings.** The swatch grid keeps the ten palettes;
  the photo themes live in their own `radiogroup` with their own trilingual
  heading and hint, and their cards show the photograph instead of a swatch.

### 3. The same photograph, everywhere

- **Picker previews and Android tiles** are cut from the wallpapers themselves
  by `scripts/make-theme-art.mjs`, which now knows which masters are
  photographs — so on every client the tile you see is the photo.
- **Window and tray icons** follow the photograph: `scripts/make-theme-icons.mjs`
  renders one icon set per photo palette, taking the tile from the photo's
  darkest corner and the beam from its brightest hue.
- **No white flash on launch:** the Tauri shell's pre-paint script and
  Electron's window colour know all sixteen ids, so a stored `hyrcanian`
  boots into its own dark blue rather than the default near-black.

### 4. What this release does *not* change

- **Android ships the photo family as palettes, not wallpapers.** Its picker
  tile shows the photograph and its surfaces take the photo's darkest corner,
  but the wallpaper layer itself is a desktop feature for now — a comment in
  `Theme.kt` says exactly that instead of implying otherwise.
- **The Rust/Tauri edition is still proxy-mode only** — no TUN driver, no
  in-app speed test, no silent self-update; its About page says so itself.
- **The macOS bundle is unsigned**, as before: run
  `xattr -cr /Applications/naxlo.app` once.
- **The website is untouched**; `naxlo-website.zip` is attached for convenience
  and is the same site as before.
- **`dark` stays the shipped default** and the fallback for anything a newer
  build wrote into your settings.

### 5. Tests: 108 local (was 107), 29 Rust

75 smoke plus 33 website DOM, and the Rust suite unchanged in size but
stricter in what it pins.

- the registry test pins the two families, their order and the night-kind rule
- a new test pins the photograph pipeline end to end: the assets and their size
  budget, the renderer map covering exactly the photo family, the shell layer
  with its flat-palette no-op, the two Settings radiogroups, one CSS block and
  one scrim per photo theme, and both pipeline scripts' id lists
- the pre-existing four-client parity tests now iterate sixteen ids
  automatically — icons, previews, tiles, pre-paint entries, Kotlin surfaces
  and labels — so nothing can drift
- on the Rust side the clamp test's expected count moved from 10 to 16; that
  assertion was the only CI failure in the whole batch, caught on the first run

### Downloads

| Platform | File | Notes |
| --- | --- | --- |
| Windows | `Naxlo-Setup-1.19.0.exe` | Electron edition, full feature set, silent self-update |
| Windows | `Naxlo-Portable-1.19.0.exe` | Portable Electron build |
| Windows | `Naxlo-Rust-Setup-1.19.0.exe` | Rust/Tauri edition (lean, proxy mode) |
| Linux | `Naxlo-Rust-v1.19.0-linux-amd64.AppImage` / `.deb` | Rust/Tauri edition |
| macOS | `Naxlo-Rust-v1.19.0-macos-arm64.dmg` | Unsigned — run `xattr -cr /Applications/naxlo.app` once |
| Android | `Naxlo-android-v1.19.0-debug.apk` | Native Kotlin client, no root, Quick Settings tile |
| Android | `Naxlo-android-v1.19.0-unsigned.apk` | Release build — sign it with your own key |
| Website | `naxlo-website.zip` | Unzip into cPanel's `public_html` for vpn.naxlo.ir |

`SHA256SUMS.txt` covers the three **Windows installers** — that is exactly what
the checksum job hashes (`gh release download --pattern '*.exe'`). Every Rust
bundle additionally carries its own `.sha256` beside it — the AppImage, the
`.deb`, the Rust setup `.exe` and the macOS `.dmg` — so each of those is
verifiable on its own. Only the two APKs ship without a published checksum.
Electron's silent updater reads `latest.yml` and verifies the sha512 inside it,
even though the installers are not Authenticode-signed.

### Tests & build

**108 local tests** (75 smoke + 33 website DOM), **13 Android unit tests** and
**29 Rust tests** in CI — all green, together with `npm run typecheck`,
`npm test`, `npm run build`, `npm run build:tauri-ui` and
`cargo check --all-targets` on ubuntu-22.04 and windows-latest.

---

## فارسی

### ۱. شش عکس، شش تم

| شناسه | عکس | fa / en / tr |
| --- | --- | --- |
| `skyline` | شهر باران‌خورده در شب، پنجره‌های گرم روی آبی سرد | خط آسمان / Skyline / Silüet |
| `aurora` | شفق سبز-بنفش روی دریاچهٔ یخ‌زدهٔ آرام | شفق قطبی / Aurora / Kutup ışığı |
| `damavand` | قلهٔ برفی بالای دریایی از ابر در ساعت آبی | دماوند / Damavand / Demavend |
| `dune` | یال‌های باد-تراش زیر گرگ‌ومیش نیلیِ عمیق | کویر / Dune / Kumul |
| `caspian` | مهتاب روی دریای آرام، نقره‌ای روی آب تقریباً مشکی | خزر / Caspian / Hazar |
| `hyrcanian` | مه میان تنه‌های جنگل کهن | هیرکانی / Hyrcanian / Hirkan |

عکس‌ها **رندرهای اصیلی‌اند که برای همین مخزن ساخته شده‌اند** و با
`scripts/make-wallpapers.mjs` بریده شده‌اند — هیچ اثر دارای پروانه‌ای در باندل
نمی‌رود. هر پس‌زمینه یک webp در قطع ۱۳۷۶×۷۶۸ است، هر فایل زیر سقف ۱۶۰ کیلوبایتی
که یک تست smoke آن را اجرا می‌کند؛ هر شش تا روی هم **۴۱۶ کیلوبایت**.

### ۲. چطور یک عکس، تم می‌شود

- **یک رجیستری، دو خانواده.** `themes.ts` فیلد `family: 'colour' | 'photo'` را
  می‌گیرد به‌همراه `PHOTO_THEME_IDS` / `COLOUR_THEME_IDS`. تم‌های تصویری *بعد از*
  ده پالت الحاق می‌شوند تا تمِ ذخیره‌شده، مورد tray، پروفایل یا میان‌برِ حافظهٔ
  عضلانی هیچ‌کس جابه‌جا نشود؛ و هر شش از خانوادهٔ شب‌اند، چون روی عکسی از نور
  باید شیشهٔ تیره نشست.
- **یک لایه زیر شفق.** پوسته فقط وقتی — و فقط وقتی — تمِ فعال عکس دارد یک لایهٔ
  `.wallpaper` می‌کشد. گرادیانِ `--wallpaper-scrim` خودِ تم روی تصویر سوار
  می‌شود: بالا (نوار عنوان) و پایین (نوار وضعیت) تیره‌تر، وسط روشن‌تر چون آنجا
  خودِ عکس موضوع است. سطح‌ها هم شفافیتشان را نگه می‌دارند هم کنتراستشان.
  پالت‌های تخت هیچ لایه‌ای نمی‌سازند.
- **شیشهٔ مخصوص هر تم.** هر تم تصویری بلوک `[data-theme]` خودش را دارد: توکن‌های
  سطح رنگ‌گرفته از فامِ خودِ عکس، vignetteٔ نازک‌تر (قابِ پنجره حالا خودِ عکس
  است)، scrim و `color-scheme: dark`. بدون هیچ حساب رنگ تازه‌ای در CSS — گاردهای
  قابل‌حمل‌بودنِ وب‌ویو دست‌نخورده سبز می‌مانند.
- **بخشی جدا در تنظیمات.** شبکهٔ نمونه‌رنگ ده پالت را نگه می‌دارد؛ تم‌های تصویری
  در `radiogroup` خودشان با عنوان و hint سه‌زبانهٔ خودشان زندگی می‌کنند و
  کارت‌هایشان به‌جای نمونه‌رنگ، عکس را نشان می‌دهند.

### ۳. همان عکس، همه‌جا

- **پیش‌نمایش انتخابگر و کاشی اندروید** را `scripts/make-theme-art.mjs` از خود
  والپیپرها می‌برد — حالا می‌داند کدام masterها عکس‌اند — پس در هر کلاینت کاشی‌ای
  که می‌بینید خودِ عکس است.
- **آیکون پنجره و tray** عکس را دنبال می‌کند: `scripts/make-theme-icons.mjs` برای
  هر پالتِ عکس یک ست آیکون رندر می‌کند، با کاشی از تاریک‌ترین گوشهٔ عکس و پرتو از
  روشن‌ترین فامش.
- **بدون فلش سفید هنگام اجرا:** اسکریپت پیش‌رنگ‌آمیزی پوستهٔ Tauri و رنگ پنجرهٔ
  Electron هر شانزده شناسه را می‌شناسند، پس یک `hyrcanian` ذخیره‌شده با آبی تیرهٔ
  خودش بالا می‌آید نه مشکیِ پیش‌فرض.

### ۴. چیزهایی که این انتشار عوض *نمی‌کند*

- **اندروید خانوادهٔ عکس را به‌صورت پالت می‌برد، نه والپیپر.** کاشی انتخابگرش عکس
  را نشان می‌دهد و سطح‌هایش تاریک‌ترین گوشهٔ عکس را می‌گیرند، اما خودِ لایهٔ
  والپیپر فی‌الحال ویژگی دسکتاپ است — کامنتی در `Theme.kt` دقیقاً همان را می‌گوید
  به‌جای اینکه چیز دیگری القا کند.
- **نسخهٔ Rust/Tauri همچنان فقط حالت پروکسی است** — بدون درایور TUN، بدون تست
  سرعت داخل برنامه، بدون به‌روزرسانی خاموش خودکار؛ صفحهٔ «درباره»اش خودش همین را
  می‌گوید.
- **باندل macOS بدون امضاست**، مثل قبل: یک‌بار `xattr -cr /Applications/naxlo.app`
  بزنید.
- **وب‌سایت دست‌نخورده است**؛ `naxlo-website.zip` برای راحتی ضمیمه شده و همان سایت
  پیشین است.
- **`dark` همان پیش‌فرض منتشرشده می‌ماند** و بازگشتگاهِ هر چیزی که نسخهٔ تازه‌تر
  در تنظیمات شما نوشته باشد.

### ۵. تست‌ها: ۱۰۸ تست محلی (پیش‌تر ۱۰۷) و ۲۹ تست Rust

۷۵ smoke به‌علاوهٔ ۳۳ تست DOM وب‌سایت؛ suite راست هم در اندازه بی‌تغییر اما
سخت‌گیرتر در آنچه پین می‌کند.

- تست رجیستری دو خانواده، ترتیبشان و قاعدهٔ شب‌بودن را پین می‌کند
- یک تست تازه کل خط لولهٔ عکس را سرتاسر پین می‌کند: assetها و سقف حجمشان، نگاشت
  رندرکننده دقیقاً به‌اندازهٔ خانوادهٔ عکس، لایهٔ شل به‌همراه no-op بودنش برای
  پالت‌های تخت، دو radiogroup در Settings، یک بلوک CSS و یک scrim به‌ازای هر تم،
  و فهرست شناسه‌های هر دو اسکریپت pipeline
- تست‌های برابری چهارکلاینتِ از پیش موجود حالا خودکار شانزده شناسه را می‌پیمایند —
  آیکون‌ها، پیش‌نمایش‌ها، کاشی‌ها، مدخل‌های پیش‌رنگ‌آمیزی، سطح‌ها و برچسب‌های
  Kotlin — پس هیچ‌چیز نمی‌تواند واگرا شود
- در سوی Rust شمارِ مورد انتظارِ تست clamp از ۱۰ به ۱۶ رفت؛ همان assertion تنها
  شکست CI در کل دسته بود، در نخستین اجرا گرفته شد

### دانلود

| پلتفرم | فایل | توضیح |
| --- | --- | --- |
| ویندوز | `Naxlo-Setup-1.19.0.exe` | نسخهٔ Electron با همهٔ امکانات و به‌روزرسانی خاموش خودکار |
| ویندوز | `Naxlo-Portable-1.19.0.exe` | ساخت پرتابل Electron |
| ویندوز | `Naxlo-Rust-Setup-1.19.0.exe` | نسخهٔ Rust/Tauri (سبک، حالت پروکسی) |
| لینوکس | `Naxlo-Rust-v1.19.0-linux-amd64.AppImage` / `.deb` | نسخهٔ Rust/Tauri |
| مک | `Naxlo-Rust-v1.19.0-macos-arm64.dmg` | بدون امضا — یک‌بار `xattr -cr /Applications/naxlo.app` |
| اندروید | `Naxlo-android-v1.19.0-debug.apk` | کلاینت بومی Kotlin، بدون روت، با کاشی Quick Settings |
| اندروید | `Naxlo-android-v1.19.0-unsigned.apk` | ساخت release — با کلید خودتان امضا کنید |
| وب‌سایت | `naxlo-website.zip` | بازکردن در `public_html` سی‌پنل برای vpn.naxlo.ir |

`SHA256SUMS.txt` سه **نصاب ویندوزی** را پوشش می‌دهد — دقیقاً همان چیزی که گامِ
چک‌سام hash می‌کند (`gh release download --pattern '*.exe'`). هر باندل Rust هم
`.sha256` خودش را کنارش دارد — AppImage، فایل `.deb`، نصابِ Rust با پسوند `.exe`
و `.dmg` مک — پس هرکدام جداگانه قابل راستی‌آزمایی است. فقط دو APK بدون چک‌سامِ
منتشرشده عرضه می‌شوند. به‌روزرسان خاموش Electron فایل `latest.yml` را می‌خواند و
sha512 داخلش را راستی‌آزمایی می‌کند، هرچند نصاب‌ها امضای Authenticode ندارند.

### تست و ساخت

**۱۰۸ تست محلی** (۷۵ smoke + ۳۳ DOM سایت)، **۱۳ تست واحد اندروید** و **۲۹ تست
Rust** در CI — همه سبز، همراه با `npm run typecheck`، `npm test`،
`npm run build`، `npm run build:tauri-ui` و `cargo check --all-targets` روی
ubuntu-22.04 و windows-latest.
