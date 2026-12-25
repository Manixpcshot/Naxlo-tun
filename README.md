<div align="center">

<img src="docs/images/banner.png" alt="Naxlo" width="720" />

# naxlo

**کلاینت فارسی‌زبان VLESS برای ویندوز، لینوکس و مک — سبک، تاریک، با نسخهٔ Rust و حالت TUN اختیاری**

*A Persian-first VLESS client for Windows, Linux, macOS and Android — lean, near-black, with a Rust edition and an optional TUN mode.*

**فارسی** · [English](#-english)

Electron + React (ویندوز) • **Rust + Tauri (ویندوز/لینوکس/مک)** • Xray-core در حالت پروکسی محلی

[![release](https://img.shields.io/github/v/release/Manixpcshot/Naxlo-tun?style=flat-square&label=release&color=22d3ee)](https://github.com/Manixpcshot/Naxlo-tun/releases)
[![license](https://img.shields.io/github/license/Manixpcshot/Naxlo-tun?style=flat-square&color=6c7686)](LICENSE)
[![platform](https://img.shields.io/badge/platform-Windows%20%E2%80%A2%20Linux%20%E2%80%A2%20macOS-0a7ea4?style=flat-square)](https://github.com/Manixpcshot/Naxlo-tun/releases)
[![ci](https://img.shields.io/github/actions/workflow/status/Manixpcshot/Naxlo-tun/ci.yml?style=flat-square&label=CI)](https://github.com/Manixpcshot/Naxlo-tun/actions)

</div>

---

ناکسلو یک کارگیر (کلاینت) دسکتاپ است: لینک اشتراک را می‌گیرید، فایل TXT را دریافت و Base64 آن را
بازگشایی می‌کند، کانفیگ‌های VLESS را در یک فهرست زیبا نشان می‌دهد و با یک کلیک، هستهٔ Xray را در **حالت پروکسی
محلی** (SOCKS5 + HTTP روی `127.0.0.1`) اجرا می‌کند — بدون درایور و بدون دسترسی مدیر. از v1.6.0 یک **حالت TUN
اختیاری** هم وجود دارد: تونل کل‌سیستمی با اینباند TUN داخلی خود Xray و درایور رسمی Wintun (یک‌بار تأیید UAC)، برای
برنامه‌هایی که پروکسی ویندوز را نادیده می‌گیرند. از **v1.7.0** دو نسخهٔ دسکتاپ منتشر می‌شود: نسخهٔ **Electron**
(ویندوز، با تمام امکانات) و نسخهٔ **Rust/Tauri** (ویندوز + **لینوکس** + **مک**) با همان رابط کاربری React.

## ✨ ویژگی‌ها

| بخش | توضیح |
| --- | --- |
| 🔑 اشتراک | دریافت فایل TXT، بازگشایی Base64، تجزیهٔ `vless://` و `trojan://` و `vmess://` |
| 📁 فایل | وارد کردن کانفیگ از فایل‌های `txt/json/conf/sub` و **زیپ رمزدار** (پشتیبانی ZipCrypto با دریافت رمز از کاربر؛ در اندروید ZipCrypto و AES) |
| 🖥️ سرورها | فهرست زنده با جست‌وجو، فیلتر (REALITY/WS/gRPC)، تست تأخیر گروهی و مرتب‌سازی بر اساس سرعت |
| ⚡ اتصال | اجرای Xray با اینباندهای لوکال، تست واقعی عبور ترافیک، نمایش وضعیت، آی‌پی خروجی و مدت اتصال |
| 🧷 پروفایل‌ها | ذخیرهٔ مجموعهٔ تنظیمات اتصال (پورت‌های محلی، حالت اتصال، مسیریابی، Mux، آدرس تست و سوییچ خودکار) به‌همراه سرورها — و در صورت انتخاب، پوسته و رنگ تأکیدی — با نام دلخواه؛ اعمال یک‌کلیک از تنظیمات، صفحهٔ اتصال، زیرمنوی tray یا `Ctrl+Shift+1..9`. ترتیب فهرست دست شماست (با دکمه‌های بالا/پایین) و همان ترتیب در tray و میان‌برها هم هست؛ هر ردیف **پیش از** اعمال می‌گوید دقیقاً چه چیزی عوض می‌شود و آیا تونل از نو برقرار می‌شود یا نه، و نمای جزئیات همهٔ مقادیر ذخیره‌شده، سرورها و آخرین زمان اعمال را نشان می‌دهد. اگر اعمال پروفایل تونلِ برقرار را از نو بسازد، پیش از آن پرسیده می‌شود |
| ⌨️ پالت فرمان | `Ctrl+K` (یا دکمهٔ جست‌وجو در نوار کناری): پرش به هر صفحه، اتصال/قطع/قطع اضطراری، اعمال پروفایل، عوض‌کردن پوسته و رنگ تأکیدی و زبان، به‌روزرسانی اشتراک‌ها، تست تأخیر گروهی و ساخت پروفایل — با جست‌وجوی فازی که **هر سه زبان را هم‌زمان** می‌گردد (تایپ `settings` در رابط فارسی «تنظیمات» را پیدا می‌کند) و فرمان‌های اخیراً استفاده‌شده را اول می‌آورد. کارهای مخرب (پاک‌کردن خزانه، آمار یا سرورها) عمداً در پالت نیستند |
| 🧩 پروکسی سیستم | تنظیم خودکار پروکسی ویندوز (WinINET) و بازگردانی دقیق تنظیمات قبلی هنگام قطع |
| 🌐 حالت TUN | تونل اختیاری کل‌سیستمی با اینباند TUN داخلی Xray و درایور رسمی Wintun (پین SHA-256 + یک‌بار تأیید UAC) — حتی برنامه‌هایی که پروکسی را نادیده می‌گیرند |
| 🚪 خروج ایمن | هشدار سه‌گزینه‌ای هنگام بستن برنامه در حالت اتصال: «خاموش کن و ببند»، «متصل بمان و ببند» یا «لغو» (دسکتاپ و اندروید) |
| 🧠 هسته | دانلود خودکار Xray-core از مخزن رسمی + اعتبارسنجی SHA-512 + امکان انتخاب فایل دلخواه |
| 🔒 حریم خصوصی | خزانهٔ رمزنگاری‌شده (DPAPI)، نمایش پوشیدهٔ همهٔ مقادیر حساس، و **عدم ثبت هرگز** آن‌ها در لاگ |
| 📊 آمار | صفحهٔ آمار مصرف: کارت **امروز** (دقیقه‌ها، نشست‌ها، **حجم امروز**، بهترین/میانگین سرعت و تغییر نسبت به دیروز)، نمودار ۱۴ روزهٔ مدت اتصال، **حجم هر نشست** (آپلود/دانلود) و **مجموع حجم**، سرورهای پراستفاده با پرچم کشورها و تاریخچهٔ تست سرعت — داخل همان خزانهٔ رمزنگاری‌شده |
| 📈 حجم نشست | کارت **حجم این نشست** در صفحهٔ اتصال: مجموع بایت‌های ردوبدل‌شده از لحظهٔ وصل‌شدن، به‌همراه سرعت لحظه‌ای (↓/↑ در ثانیه) و تفکیک آپلود/دانلود. عدد از **شمارشگرهای خودِ هستهٔ Xray** خوانده می‌شود (API داخلی gRPC روی یک پورت loopback)؛ اگر هسته پاسخ ندهد، از شمارندهٔ کارت شبکه تخمین زده می‌شود و رابط صراحتاً می‌نویسد «تخمین». هر نشست با حجمش در خزانه ثبت می‌شود، حتی اگر برنامه بسته یا کرش کند |
| 🔌 پورت اشغال | اگر پورت SOCKS یا HTTP جای دیگری بسته شده باشد، ناکسلو به‌جای یک جملهٔ خطا **می‌پرسد چه کار کند**: «بستن برنامه و اتصال دوباره» (اول فهرست دقیق برنامه‌ها و PIDها را نشان می‌دهد و یک بار دیگر تأیید می‌گیرد؛ هرگز PID خودِ ناکسلو یا هستهٔ در حال اجرا را نمی‌بندد)، «انتخاب پورت آزاد» (نزدیک‌ترین پورت قابل‌اتصال، ذخیره در تنظیمات)، «بررسی دوبارهٔ پورت» (وقتی خودتان برنامه را بستید) و «خودم انجامش می‌دهم». پس از هر اقدام، اتصال خودش دوباره برقرار می‌شود. پرسش **بی‌درنگ** و بدون اجرای هیچ ابزار کنسولی بالا می‌آید (پیدا کردن نام برنامه‌ها به همان دکمهٔ «بستن» موکول است)، هیچ کلیکی که هنوز در راه است پنجره را نمی‌بندد، و اگر برنامه در tray پنهان باشد پنجره خودش جلو می‌آید تا سؤال دیده شود |
| 🧰 ابزارها | صفحهٔ ابزارها: اعتبارسنج کانفیگ کاملاً local (vless/vmess/trojan/ss با فیلدهای پوشیده) و ساخت **QR** از لینک یا از یکی از سرورهای خودتان — بدون آپلود هیچ چیز |
| 🗣️ زبان | سه زبان کامل — **فارسی** (پیش‌فرض)، **انگلیسی** و **ترکی** — در اپ، نسخهٔ Rust، اندروید و وب‌سایت. از v1.16.0 نخستین اجرا زبان خود سیستم‌عامل را دنبال می‌کند، دیالوگ‌های بومی انتخاب فایل هم به زبان انتخابی شما هستند؛ فارسی فالبک دیگر زبان‌هاست |
| 🎨 طراحی | **شانزده تم در دو بخش** — ده پالت رنگی (هفت پالت شب، از همان ظاهر تقریباً مشکیِ پیش‌فرض تا نیمه‌شب، گرافیت، مشکی مطلق OLED، جنگل، اخگر و ارغوانی، و سه پالت روز: روز، کاغذ، یخبندان) به‌همراه **شش تم تصویری** (خط آسمان، شفق قطبی، دماوند، کویر، خزر، هیرکانی) که پس‌زمینهٔ پنجره در آن‌ها یک **عکس واقعی** است و سطح‌های شیشه‌ای رویش می‌مانند؛ در اندروید تم‌های تصویری با پالت و عکسِ انتخابگرشان می‌آیند. جدا از **پنج رنگ تأکیدی** (هشتاد ترکیب ممکن)، انتخابگر تم با نمونه‌رنگ زنده و پیش‌نمایش عکس، رابط کاملاً راست‌چین با قلم وزیرمتن، انیمیشن‌های نرم و حالت کاهش حرکت |

## 🧭 ناکسلو چگونه کار می‌کند؟

```
لینک اشتراک ──► دریافت TXT ──► بازگشایی Base64 ──► تجزیهٔ لینک‌ها (VLESS/…)
        │                                                     │
        ▼                                                     ▼
 خزانهٔ رمزنگاری‌شده ◄────────────────────────────── فهرست سرورها (نمایش پوشیده)
        │
        ▼
 انتخاب سرور ──► ساخت کانفیگ Xray ──► اجرای xray.exe (فرایند فرزند)
                                          │
                اینباند SOCKS5 :10808 ◄───┤
                اینباند HTTP   :10809 ◄───┘
                                          │
        (اختیاری) پروکسی سیستم ویندوز ◄───┘  ──► تست عبور ترافیک ──► وضعیت «متصل»
```

- **حالت پیش‌فرض (پروکسی):** ترافیک از دو اینباند لوکال عبور می‌کند؛ یا با پروکسی خودکار ویندوز، یا با تنظیم دستی
  هر برنامه روی آدرسهای بالا — بدون درایور و بدون دسترسی مدیر.
- **حالت TUN (اختیاری):** اینباند TUN داخلی Xray با درایور رسمی Wintun کل ترافیک سیستم را از تونل عبور می‌دهد —
  حتی برنامه‌هایی که پروکسی را نادیده می‌گیرند. یک‌بار تأیید UAC لازم است؛ پس از باز شدن مجدد، اتصال خودکار برقرار
  می‌شود و هنگام قطع، آداپتور و روت‌ها پاک می‌شوند.
- **کانفیگ Xray** در فایلی با دسترسی `0600` در پوشهٔ کاربر نوشته می‌شود و بلافاصله پس از خروج فرایند حذف می‌گردد.
- **پیش از اجرا** هر دو پورت با یک `bind` واقعی آزمایش می‌شوند (نه فقط تلاش برای اتصال). اگر گرفته شده باشند،
  پنجرهٔ «پورت اشغال» **فوری و بدون اجرای هیچ برنامهٔ کنسولی** باز می‌شود تا خودتان تصمیم بگیرید؛ نام و PID
  برنامهٔ اشغال‌کننده فقط وقتی پرسیده می‌شود که «بستن برنامه» را زده باشید — نه در لحظهٔ خطا. همهٔ فراخوانی‌های
  سیستمی ناکسلو (`netstat`، `tasklist`، `taskkill`، `net`) بدون پنجرهٔ کنسول و بدون رفتن به `cmd.exe` اجرا می‌شوند.
- **حجم نشست** از `StatsService` خود هسته خوانده می‌شود (تگ اینباندهای `naxlo-socks`/`naxlo-http`/`naxlo-tun`)؛
  این API فقط روی `127.0.0.1` و روی یک پورت موقت باز می‌شود و نخستین قاعدهٔ مسیریابی است، پس هرگز وارد تونل نمی‌شود.
- **مسیریابی:** سه حالت «همه از پروکسی»، «سایت‌های ایران مستقیم» و «شبکهٔ داخلی مستقیم» + مسدودسازی تبلیغات.

## 🔐 امنیت و حریم خصوصی

- لینک اشتراک، UUID/رمزها، کلید REALITY و آدرس سرورها داخل **خزانهٔ رمزنگاری‌شده** با `safeStorage` الکترون
  (روی ویندوز = DPAPI، متصل به حساب کاربری) ذخیره می‌شوند.
- همهٔ مقادیر حساس در رابط کاربری **پوشیده** نمایش داده می‌شوند و فقط با اقدام صریح کاربر («نمایش») آشکار می‌شوند.
- هر رشته‌ای که به لاگ می‌رود از یک **پالایگر (redactor)** عبور می‌کند: لینک‌ها، UUIDها، کلیدها و آدرس‌های شناخته‌شده
  با `[redacted]` جایگزین می‌شوند. لاگ دسترسی (access log) هسته هم خاموش است.
- پروکسی سیستم پیش از تغییر، پشتیبان‌گیری می‌شود و هنگام قطع اتصال یا خروج برنامه بازگردانی می‌گردد.
- هستهٔ Xray از ریلیز رسمی دانلود و با digest منتشرشده (SHA-512) اعتبارسنجی می‌شود.
- برنامه به دسترسی مدیر نیاز ندارد؛ فقط کلیدهای `HKCU` را برای پروکسی ویندوز می‌نویسد.

## 🌐 وب‌سایت رسمی / Official website

- نشانی: **https://vpn.naxlo.ir** — سایت cPanel هم‌طراح با اپ (تاریکِ تقریباً مشکی، تأکید فیروزه‌ای، وزیرمتن، راست‌به‌چپ، کلید فا/EN)، شامل کارت‌های دانلود خودکار، تست سرعت در مرورگر با فایل‌های اندازه‌گیری `/speedtest.bin` + `speedtest.php`، اعتبارسنج کانفیگ و جعبه‌ابزار QR سمت کلاینت، و تغییرات زنده با چیپ‌های بیلد.
- **منبع وب‌سایت دیگر در این مخزن نیست** (از ۱٫۲۰٫۲ به درخواست مالک پروژه، همراه پاک‌سازی کامل از گیت‌هاب). استقرار و نگه‌داری روی خود هاست انجام می‌شود؛ پوشهٔ `file/theme/` (کاتالوگ تم‌های عمومی که بخش «تم‌های عمومی» اپ دانلود می‌کند) و پنل ادمین PHP همان‌جا زندگی می‌کنند.
- آنچه در مخزن می‌ماند: قرارداد سمت کلاینت (`src/renderer/src/lib/publicThemes.ts` — نشانی کاتالوگ، اعتبارسنجی، پالت مشتق‌شده، بودجهٔ ۵ مگابایت) و `scripts/make-public-themes.mjs` که یک seed تازه در `out/public-theme/` (نادیده‌گرفته‌شده توسط گیت) می‌سازد تا در صورت نیاز روی هاست بارگذاری شود.
- **https://vpn.naxlo.ir** — the cPanel site in the app's design language: auto-updating download cards, an in-browser speed test on the `/speedtest.bin` + `speedtest.php` measurement files, the client-side config validator and QR toolbox, and a live changelog with build chips. **The website source no longer lives in this repository** (removed in 1.20.2 at the owner's request, together with a full purge from GitHub); deployment and maintenance happen on the host itself, where `file/theme/` (the public-theme catalogue the app's «تم‌های عمومی» section downloads) and the PHP admin panel live. What stays here is the client-side contract (`src/renderer/src/lib/publicThemes.ts` — catalogue url, validation, derived palette, the 5 MB budget) and `scripts/make-public-themes.mjs`, which renders a fresh seed into the git-ignored `out/public-theme/` for uploading to the host if ever needed.

## 📦 نصب

از [صفحهٔ ریلیزها](https://github.com/Manixpcshot/Naxlo-tun/releases) یکی از دو خروجی را دریافت کنید:

- `Naxlo-Setup-x.x.x.exe` — نصب‌کنندهٔ NSIS (پیشنهادی)
- `Naxlo-Portable-x.x.x.exe` — نسخهٔ پرتابل، بدون نصب

هر دو خروجی همراه با هستهٔ Xray بسته‌بندی می‌شوند؛ اگر به هر دلیلی هسته همراه نبود، ناکسلو در نخستین اجرا آن را
به‌صورت خودکار دانلود و اعتبارسنجی می‌کند. فایل `SHA256SUMS.txt` در هر ریلیز برای کنترل یکپارچگی منتشر می‌شود.

> حداقل نیازمندی: ویندوز ۱۰/۱۱ (x64). هیچ درایور یا سرویسی نصب نمی‌شود.

### نسخهٔ Rust / Tauri (ویندوز، لینوکس، مک)

- `Naxlo-Rust-Setup-x.x.x.exe` — نصب‌کنندهٔ ویندوز (NSIS، نصب بدون مدیر)
- `Naxlo-Rust-vx.x.x-linux-amd64.AppImage` — لینوکس، قابل‌اجرا بدون نصب
- `Naxlo-Rust-vx.x.x-linux-amd64.deb` — دبیان/اوبونتو (`sudo apt install ./Naxlo-Rust-….deb`)
- `Naxlo-Rust-vx.x.x-macos-arm64.dmg` — مک (Apple Silicon، **بدون امضا**)

> **مک (Gatekeeper):** چون DMG امضای Apple ندارد، بار اول برنامه را با **کلیک راست → Open** اجرا کنید یا پس از
> کپی در Applications این دستور را بزنید: `xattr -cr /Applications/naxlo.app`

## 🦀 نسخهٔ Rust (Tauri)

از v1.7.0 همان رابط React روی یک بک‌اند **Rust** هم سوار است (Tauri v2 — WebView بومی، بدون Chromium):

- اشتراک‌های URL (دریافت، بازگشایی Base64، تجزیهٔ vless/trojan/vmess، نام و سهمیه از هدرهای پنل)
- اتصال/قطع در حالت پروکسی محلی با هستهٔ رسمی Xray (پین `v26.10.31`، اعتبارسنجی digest، دانلود خودکار)
- پروکسی سیستم روی هر سه سیستم‌عامل (ویندوز: WinINET با پشتیبان‌گیری دقیق؛ مک: `networksetup`؛ لینوکس: `gsettings`)
- خزانهٔ رمزنگاری‌شدهٔ AES-256-GCM (کلید تصادفی با دسترسی `0600`)، ماسک کامل مقادیر حساس، بدون ثبت در لاگ
- تست تأخیر تکی/گروهی، تست سرعت، انتخاب خودکار بهترین سرور، هشدار خروج هنگام اتصال
- tray سیستم (وضعیت زنده، اتصال/قطع سریع، خروج با guard)، شروع خودکار با OS، failover خودکار پس از سه بار شکست پروب سلامت
- پیام‌های خطا، toastها، منوی tray و هشدار خروج **سه‌زبانه** (فارسی/انگلیسی/ترکی) — مانند رندرر
- وارد کردن فایل کانفیگ (`txt/json/conf/sub` خام یا Base64 و ZIP رمزدار ZipCrypto/AES) و انتخاب دستی فایل اجرایی هسته
- از v1٫17٫0 صفحه‌های «درباره» و «تنظیمات» **نسخه‌آگاه** هستند: سطر **Rust · Tauri** به‌جای Electron/Node/Chromium، با اعلان صریح دربارهٔ امکاناتِ فقط‌Electron و دکمهٔ صفحهٔ انتشارها
- از v1٫20٫5 بررسی نسخهٔ جدید در نسخهٔ Rust هم **واقعی** است: همان سیاستِ کانال/رد‌کردن/یادداشت‌ها در `tauri/src/update.rs` پیاده شده، هنگام شروع برنامه اجرا می‌شود و نسخهٔ تازه را با یادداشت‌هایش به همان زبان گزارش می‌دهد — فقط نصب، همچنان از راه صفحهٔ انتشارها انجام می‌شود
- پنجره بدون قاب از همان نخستین فریم رنگ پوستهٔ ذخیره‌شده را نشان می‌دهد (بدون فلش سفید)، نوار عنوان در همهٔ نواحی کشیدنی است و دوبارکلیک بزرگ‌نما/بازگرداندن می‌دهد

**فعلاً فقط در نسخهٔ Electron:** حالت TUN و دانلود/نصب خاموشِ به‌روزرسانی (نسخهٔ Rust بررسی می‌کند و به صفحهٔ انتشارها می‌فرستد).

## 🛠️ ساخت از سورس

```bash
git clone https://github.com/Manixpcshot/Naxlo-tun.git
cd Naxlo-tun
npm install

# دریافت هستهٔ Xray برای محیط توسعه (اختیاری؛ در غیر این صورت در نخستین اجرا دانلود می‌شود)
npm run xray:fetch

# اجرای حالت توسعه با هات‌ریلود
npm run dev

# تست‌ها و نوع‌بری
npm test
npm run typecheck

# بازسازی همهٔ آیکون‌ها (نصب/tray/favicon/بنر) از master SVG — نیازمند sharp و ImageMagick
npm i --no-save sharp
node scripts/make-icons.mjs
npx tauri icon build/icon-source.png -o tauri/icons   # مجموعهٔ آیکون نسخهٔ Rust

# بسته‌بندی نصب‌کنندهٔ ویندوز
npm run dist:win

# نسخهٔ Rust/Tauri (نیاز به ابزار Rust؛ لینوکس: webkit2gtk-4.1 و…)
npm run build:tauri-ui        # ساخت رابط مشترک در dist-tauri/
cd tauri && npx tauri build   # خروجی‌ها در tauri/target/release/bundle/
```

خروجی‌ها در پوشهٔ `release/` ساخته می‌شوند. ریلیزهای رسمی با برچسب `v*` توسط workflow داخلی
(`.github/workflows/release.yml`) روی رانر ویندوز ساخته و به‌همراه checksum منتشر می‌شوند.

## 🧪 تست‌ها

ماژول‌های حساس (تجزیهٔ لینک، سازندهٔ کانفیگ Xray و پالایگر لاگ) بدون نیاز به الکترون تست می‌شوند:

```bash
npm test
```

این دستور **۹۰ تست smoke** را اجرا می‌کند که با Vite باندل و با Node دویده می‌شوند: تجزیهٔ
لینک‌های واقعی VLESS با TLS/WS/REALITY/Flow و موارد مرزی مثل رمز trojan دارای `@`، `@` داخل query، لینک
ناشناخته، REALITY بدون کلید و Base64 خراب، دلیل بومی‌شدهٔ کانفیگ پشتیبانی‌نشده، اعتبارسنج مشترک `linkcheck`،
شمارش جلسهٔ باز تا «حالا» و **تقسیم حجم یک نشست میان روزها** در `aggregateStats`، خلاصهٔ آمار روزانهٔ
`summarizeToday` و نگاشت `languageFromLocale` برای تشخیص زبان سیستم در نخستین اجرا، **کدک protobuf/gRPC
شمارشگرهای هسته و پالایگرهای شمارندهٔ کارت شبکه در هر سه سیستم‌عامل**، **پالایگرهای `netstat`/`tasklist`/`lsof`/
`/proc` برای یافتن اشغال‌کنندهٔ پورت، پیشنهاد پورت جایگزین و نگهبان «هرگز PID خودمان یا هسته را نبند»**،
اینکه **پورت اشغال به یک پرسش تبدیل شود نه فقط یک جملهٔ خطا**، فهرست شانزده تم و سه‌زبانه‌بودن برچسب‌هایشان،
قابل‌حمل‌بودن CSS در وب‌ویوهای WebKit و توافق هر چهار کلاینت با همان فهرست. در CI هم **۱۳ تست واحد اندروید**
(`ParseTest` + `ConfigBuilderTest`) و **۲۹ تست Rust** (نسخهٔ Tauri: `mask`، `net`، `parse`، `settings`،
`submeta`، `xray_config`) اجرا می‌شود. وب‌سایت در v1.20.2 از مخزن بیرون رفت، پس ۳۳ تست DOM آن هم با خود وب‌سایت رفتند.

## 🗂️ ساختار پروژه

```
src/
├─ main/            # فرایند اصلی الکترون
│  ├─ index.ts      # بوت‌استرپ، چرخهٔ حیات و پاک‌سازی هنگام خروج
│  ├─ state.ts      # منبع واحد وضعیت + پخش رویدادها
│  └─ lib/
│     ├─ secretStore.ts   # خزانهٔ رمزنگاری‌شده (DPAPI / AES-GCM)
│     ├─ redact.ts        # پالایگر لاگ
│     ├─ parseConfig.ts   # تجزیهٔ vless/trojan/vmess
│     ├─ subscription.ts  # دریافت و بازگشایی اشتراک
│     ├─ fileImport.ts    # وارد کردن از فایل + زیپ رمزدار (ZipCrypto)
│     ├─ systemProxy.ts   # پروکسی WinINET + بازگردانی
│     ├─ elevate.ts       # تشخیص دسترسی مدیر + باز شدن مجدد با UAC (حالت TUN)
│     ├─ traffic.ts       # شمارشگر حجم نشست (هر ۲ ثانیه) + باز-مبنای پس از پاک‌کردن آمار
│     ├─ xrayStats.ts     # خواندن StatsService هسته روی gRPC/h2c — بدون وابستگی اضافه
│     ├─ ports.ts         # bind واقعی پورت، یافتن اشغال‌کننده (netstat/lsof/proc)، پورت آزاد و بستن تأییدشده
│     └─ xray/            # core (دانلود/اعتبارسنجی)، config، runner، manager، wintun (درایور رسمی، پین SHA-256)
├─ preload/         # پل contextBridge با تایپ‌های مشترک
├─ renderer/        # رابط کاربری React (RTL، شانزده تم شامل تم‌های تصویری، پالت فرمان Ctrl+K، انیمیشن با motion)
└─ shared/          # قراردادها، فهرست پوسته‌ها (themes.ts)، پروفایل‌های اتصال (profiles.ts)، ماسک‌کننده‌ها، آمار (summarizeToday)، اعتبارسنج لینک (linkcheck)، کدک ترافیک (traffic.ts) و منطق پورت‌ها (ports.ts)

tauri/              # نسخهٔ Rust — همان UI با بک‌اند Rust
├─ src/             # parse/vault/runner/sysproxy/net/manager/commands…
├─ ui/              # ورودی وب (shim.ts پل window.naxlo روی Tauri invoke)
└─ tauri.conf.json

```

> وب‌سایت (`website/`) در v1.20.2 از این مخزن بیرون رفت و جداگانه روی میزبان `vpn.naxlo.ir` نگه‌داری می‌شود.

## 🤝 مشارکت

Issue‌ها و Pull Request‌ها خوش‌آمدند. پیش از ارسال، `npm run typecheck` و `npm test` را اجرا کنید و
[CONTRIBUTING.md](CONTRIBUTING.md) و [SECURITY.md](SECURITY.md) را بخوانید.

## 📜 پروانه‌ها

- **ناکسلو:** [MIT](LICENSE)
- **Xray-core:** MPL-2.0 (باینری رسمی، بدون تغییر)
- **قلم وزیرمتن:** SIL OFL 1.1
- **Electron / React:** MIT
- **Tauri:** MIT یا Apache-2.0

---

<div align="center">

**English summary** — Naxlo is a Persian (RTL) desktop client for VLESS subscriptions, near-black by
default and themeable with ten palettes. Two editions ship from v1.7.0: the full **Electron + React** app (Windows: local proxy, optional system-wide TUN mode with the
checksum-pinned Wintun driver, tray, auto-update) and a **Rust + Tauri** edition (Windows / Linux / macOS: same
React UI on a Rust backend — URL and local-file subscriptions including password-protected ZIPs, local-proxy
connect/disconnect with the official Xray core, system-proxy integration on all three OSes, AES-256-GCM encrypted
vault, system tray, OS auto-start, auto-failover and trilingual (fa/en/tr) native messages; TUN mode stays
Electron-only, and so does downloading/installing an update — the Rust edition checks for one with the same
channel/skip policy and reports it). Both editions got a **usage statistics page** (daily connection-time chart, session
counts, most-used servers, speed-test history) and Android gained a **Quick Settings tile** for one-tap connect.
It fetches a subscription TXT, decodes
Base64, lists parsed configs and runs Xray as a **local proxy** (SOCKS5 + HTTP on loopback). Closing while connected
always asks first. Secrets live in an encrypted vault, are masked in the UI and never logged. Installers (EXE,
AppImage, DEB, unsigned DMG, APKs) are published on every tag via GitHub Actions with SHA-256 checksums.

</div>


---

## 🇬🇧 English

**Naxlo** is a desktop (and Android) client for VLESS/Trojan/VMess subscriptions. You paste a
subscription link; Naxlo fetches the TXT payload, Base64-decodes it, parses the configs into a
searchable server list and runs **Xray-core** with one click. Everything is stored encrypted on
the device, and nothing about your servers ever reaches a log file.

Three languages ship in every client: **Persian (default, RTL)**, **English** and **Turkish**.
Since 1.16.0 the *first* launch follows the operating-system language, so an English desktop
opens in English while Persian stays the fallback for every other locale.

### Features

| Area | What you get |
| --- | --- |
| 🔗 Subscriptions | Multiple subscriptions at once, Base64/TXT/ZIP import (including password-protected archives), quota and expiry from the userinfo header, auto-refresh |
| 🖥️ Servers | Live list with search, filters (REALITY/WS/gRPC), country flags, single and batch latency tests, speed-based sorting, pins, per-server notes |
| ⚡ Connection | Xray with local SOCKS5 + HTTP inbounds, a real traffic probe, connection state, exit IP and uptime, auto-pick of the best server and automatic failover |
| 🧷 Profiles | Save a named snapshot of the connection settings (local ports, mode, routing, mux, test URL, auto-failover) together with its servers — and, if you ask for it, the theme and accent — then apply it in one click from Settings, the connect screen, the tray submenu or `Ctrl+Shift+1..9`. You set the order (up/down), and the tray and the shortcuts follow it; every row says **before** you commit what applying it would change and whether the tunnel has to be rebuilt, and a detail view lists the stored values, the servers and when it was last applied. Rebuilding a live tunnel always asks first |
| ⌨️ Command palette | `Ctrl+K` (or the search button in the rail): jump to any page, connect/disconnect/panic, apply a profile, switch theme, accent or language, refresh subscriptions, run the group latency test, capture a profile — with fuzzy search across **all three languages at once** (typing `settings` in the Persian UI finds «تنظیمات») and recently used commands first. Destructive acts (wiping the vault, stats or servers) are deliberately not reachable from it |
| 🌐 TUN mode | Optional system-wide tunnel through Xray's own TUN inbound and the official Wintun driver (one UAC prompt), with TUN-aware DNS |
| 📊 Stats | Daily usage card (minutes, sessions, **today's data**, best/average speed, day-over-day delta), a 14-day chart, **per-session upload/download volume** and the **all-time total**, most-used servers and the speed-test history — all inside the encrypted vault |
| 📈 Session volume | A **session data** tile on the connect screen: everything exchanged since the tunnel came up, with the live rate (↓/↑ per second) and the up/down split. The number comes from **Xray's own counters** (its internal gRPC API on a loopback port); when the core cannot be reached it is estimated from the network adapter and the UI says so. Each session is stored with its volume, even if the app is closed or crashes |
| 🔌 Taken port | When the SOCKS or HTTP port is already bound elsewhere, Naxlo does not stop at an error message — it **asks what to do**: «Close it and reconnect» (it first lists the exact processes and pids and asks once more; it never closes Naxlo itself or the core it started), «Pick a free port» (the nearest bindable one, saved to settings), «Check the port again» (for when you closed it yourself) and «I'll handle it myself». Every action reconnects on its own afterwards. The question appears **instantly and without running a single console tool** (looking the processes up is deferred to the «Close it» button), no click that is still in flight can dismiss it, and if the window is hidden in the tray it comes forward so the question is actually seen |
| 🛠️ Tools | Fully client-side config validator and QR generator (nothing is uploaded) |
| 🎨 UI | **A Themes page of its own with three families** — ten colour palettes (seven night, three day) with the near-black look still the default, six photo themes (Skyline, Aurora, Damavand, Dune, Caspian, Hyrcanian) whose window background is a real photograph with the glass surfaces on top of it, and **«تم‌های عمومی» public themes downloaded at runtime from vpn.naxlo.ir/file/theme** (validated catalogue, palette derived from four numbers, cached offline, device-local so `settings.json` never sees an unknown id); on Android the photo family ships as its palette with the photo as its picker tile — five accent colours, a picker that previews every palette, photo and download, animated surfaces, reduced-motion mode, panic hotkey, tray icon, exit warnings while connected |
| 📱 Android | Native Kotlin client on Android's own VpnService (no root), a Quick Settings tile, the same sixteen themes (the photo family as palettes, with their photographs as picker tiles; system bars included) and fa/en/tr |
| 🔄 Updates | **A self-update you can argue with.** GitHub is asked on launch and every six hours while the app runs; a **stable/beta channel** decides what may be offered, **«skip this version»** silences exactly that release (and anything newer is offered again), and the offer arrives with **its own release notes in your language**, the installer's size and publication date. Downloading and installing are separate switches, so you can have it fetched in the background but press install yourself — or take both from the tray menu in one click. Downloads are verified against the published sha512, use the blockmap to fetch only what changed, and never open a browser; the progress row reports bytes and speed. The Rust/Tauri edition runs the same policy in `tauri/src/update.rs` and reports the offer, with the install left to GitHub Releases. Plus a live changelog page fed by the GitHub API |

### Install

Download from the **[latest release](https://github.com/Manixpcshot/Naxlo-tun/releases/latest)** — or from
**[vpn.naxlo.ir](https://vpn.naxlo.ir)**, which shows the right asset for your operating system:

| Platform | File | Notes |
| --- | --- | --- |
| Windows | `Naxlo-Setup-<version>.exe`, `Naxlo-Portable-<version>.exe` | Electron edition, full feature set; TUN mode asks for UAC once |
| Windows | `Naxlo-Rust-Setup-<version>.exe` | Rust/Tauri edition (lean, proxy mode) |
| Linux | `Naxlo-Rust-<version>-linux-amd64.AppImage`, `.deb` | Rust/Tauri edition |
| macOS | `Naxlo-Rust-<version>-macos-arm64.dmg` | Unsigned — see the Gatekeeper note in the release body |
| Android | `Naxlo-android-<version>-debug.apk` | Native Kotlin client, no root |

`SHA256SUMS.txt` in every release covers all binaries.

### How a connection is made

```
subscription link ──► fetch TXT ──► Base64 decode ──► parse vless/trojan/vmess
                                                          │
                              pick a server ──► build the Xray config ──► start the core
                                                          │
                            SOCKS5 127.0.0.1:10808 + HTTP 127.0.0.1:10809
                                                          │
             (optional) Windows system proxy ──► traffic probe ──► "connected"
```

Before the core starts, both local ports are tested with a real `bind` (not a connect probe). A port that is
taken becomes a question in the UI — close the holder, move Naxlo to a free port, re-check, or leave it to you.
That failure path starts no other process: naming a holder needs a console utility (`netstat`/`tasklist`/`lsof`),
so it only runs once you ask to close something, and every OS helper the app does run is spawned with no console
window and never through `cmd.exe`. The session volume is read from the core's own `StatsService`, exposed on a
loopback port of its own and routed first so that call never enters the tunnel.

### Privacy

- The subscription URL, server addresses, UUIDs, keys and short IDs live **only** in an
  AES/DPAPI-encrypted store; the UI shows masked values until you explicitly reveal them.
- A redaction layer strips secrets from every log line, and the core's access log stays off.
- The validator and the QR generator run entirely client-side — no upload, no third party.

### Build from source

```bash
npm ci
npm run typecheck        # main + preload + renderer
npm test                 # 90 local smoke tests (the website left the repository in 1.20.2)
npm run dev              # Electron with hot reload
npm run build            # production bundles
npm run dist:win         # Windows installers (electron-builder)

# Rust/Tauri edition (Windows, Linux, macOS) — 29 unit tests
npm run build:tauri-ui
cd tauri && cargo check --all-targets && cargo test

# Android (native Kotlin client) — 13 unit tests
cd android && ./gradlew testDebugUnitTest assembleDebug
```

On first launch the desktop app downloads a pinned, checksum-verified Xray core; for offline
development run `npm run xray:fetch` (or `node scripts/fetch-xray.mjs --platform win32 --arch x64`).

### Project layout

```
src/main        Electron main process: vault, Xray manager, IPC, updater, TUN
src/renderer    React UI (shared with the Tauri edition), fa/en/tr
src/shared      Contracts + pure logic: types, i18n, stats, speed, linkcheck, masking,
                the traffic codec (gRPC/protobuf + interface counters) and the port-conflict logic
src/preload     Typed bridge exposed to the renderer
tauri/          Rust edition (commands mirror src/main/ipc.ts) + its UI shim
android/        Native Kotlin client (VpnService + libv2ray, no root)
scripts/        Tests, icon generation, core fetching
.github/        Release, CI, tauri and Android workflows
```

### Contributing

Issues and pull requests are welcome. Please run `npm run typecheck` and `npm test` before
sending a patch, keep new user-facing strings in all three languages, and never write a
subscription URL or a credential to a log.

### License

MIT — see [LICENSE](LICENSE). Xray-core is a separate project with its own license, and the
Wintun driver is used under its own terms.
