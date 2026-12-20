# راه‌اندازی گام اول

یک سرور بدون GPU، پشت nginx که از قبل روی سرور هست، با دامنه `chat.iransolarpv.ir`. سرویس‌های دیگر سرور (مثل `sepad.iransolarpv.ir`) دست نمی‌خورند.

دو حالت دارد که در `.env` انتخاب می‌شود:

| حالت | فایل تنظیمات | مدل | هزینه | کجا |
|---|---|---|---|---|
| **آزمایشی (پیش‌فرض)** | `librechat.local.yaml` | مدل کوچک Qwen روی همین سرور با Ollama | رایگان | سرور ایران |
| **اصلی** | `librechat.yaml` | Claude، Gemini و GPT از طریق OpenRouter | به‌ازای مصرف | سرور خارج از ایران (اروپا) |

```
کاربر ──▶ nginx سرور (HTTPS) ──▶ LibreChat روی 127.0.0.1:3080 ──┬─ MongoDB      (گفتگوها و کاربران)
                                        ├─ Meilisearch  (جستجو در گفتگوها)
                                        └─ rag_api + pgvector (چت با فایل)
                                              │
                                              ▼
          حالت آزمایشی: Ollama روی همین سرور  |  حالت اصلی: OpenRouter
```

## پیش‌نیازها

- سرور لینوکس با حداقل ۴ هسته و ۸ گیگابایت رم، با Docker و Docker Compose
- رکورد A زیردامنه `chat.iransolarpv.ir` روی `185.8.175.222` (در پنل DNS دامنه اضافه کنید)
- nginx روی سرور، و پورت‌های ۸۰ و ۴۴۳ باز از اینترنت (Let's Encrypt برای صدور گواهی به هر دو نیاز دارد)
- پورت ۳۰۸۰ روی سرور آزاد باشد. اگر نبود، `API_PORT` در `.env` و پورت داخل `nginx/librechat.conf` را عوض کنید
- حالت آزمایشی به هیچ کلید یا سرویس خارجی نیاز ندارد. حالت اصلی کلید OpenRouter و یک کلید Embedding (مثلاً OpenAI) می‌خواهد.

## مراحل

۱. ریپو را روی سرور کلون کنید و وارد این پوشه شوید. اگر ریپو خصوصی است، git نام کاربری و یک Personal Access Token گیت‌هاب می‌خواهد:

```bash
git clone -b claude/busy-euler-rtbrq0 https://github.com/Yamilmhr/LibreChat.git
```

```bash
cd LibreChat/deploy/phase1
```

۲. فایل `.env` را با کلیدهای امنیتی تصادفی بسازید:

```bash
./setup.sh
```

۳. مقدارهای `CHANGE_ME` را جایگزین کنید:

- در `.env`: نام برند (`APP_TITLE`). در حالت آزمایشی چیز دیگری لازم نیست.
- فقط برای حالت اصلی: در `.env` بخش «Mode» را به OpenRouter برگردانید، `OPENROUTER_KEY` و بخش RAG را پر کنید. در `librechat.yaml` مدل‌ها از قبل پر شده‌اند (Claude Haiku، Sonnet و Opus 5.5، Gemini 4 Hydrogen و GPT-6.1 Terra). برای عوض‌کردن، شناسه را از openrouter.ai/models بردارید. قیمت هر مدل را LibreChat خودش از OpenRouter می‌گیرد و کسر اعتبار کاربران از روی همان حساب می‌شود.

پیشنهاد: در داشبورد OpenRouter برای همین کلید سقف اعتبار بگذارید تا یک خطا یا حلقه بی‌پایان نتواند کل اعتبار را مصرف کند.

سپس بررسی کنید چیزی جا نمانده باشد:

```bash
./setup.sh --check
```

۴. سرویس‌ها را بالا بیاورید:

```bash
docker compose up -d
```

۵. فقط در حالت آزمایشی: مدل چت و مدل Embedding را یک بار دانلود کنید (حدود ۱٫۳ گیگابایت):

```bash
docker compose exec ollama ollama pull qwen2.5:1.5b
```

```bash
docker compose exec ollama ollama pull nomic-embed-text
```

اگر رم آزاد دارید (حدود ۲٫۵ گیگابایت بیشتر)، `qwen2.5:3b` پاسخ‌های بهتری می‌دهد. در آن صورت نام مدل را در `librechat.local.yaml` هم عوض کنید.

۶. سایت چت را به nginx اضافه کنید:

```bash
cp nginx/librechat.conf /etc/nginx/sites-available/librechat && ln -s /etc/nginx/sites-available/librechat /etc/nginx/sites-enabled/librechat
```

```bash
nginx -t && systemctl reload nginx
```

اگر `nginx -t` خطا داد، reload نکنید و خطا را بفرستید. سایت‌های قبلی تا وقتی reload نشود، دست نمی‌خورند.

گواهی HTTPS را بگیرید. certbot بلوک HTTPS و انتقال از HTTP به HTTPS را خودش به همین فایل اضافه می‌کند:

```bash
apt install -y certbot python3-certbot-nginx
```

```bash
certbot --nginx -d chat.iransolarpv.ir
```

بررسی کنید LibreChat بالا آمده باشد:

```bash
docker compose logs --tail 50 api
```

۷. حساب کاربران بتا را بسازید. ثبت‌نام عمومی بسته است:

```bash
docker compose exec api npm run create-user -- user@example.com "Full Name" username
```

بدون آرگومان هم اجرا می‌شود و اطلاعات را مرحله‌به‌مرحله می‌پرسد.

۸. اعتبار یک کاربر را افزایش دهید. هر ۱٬۰۰۰٬۰۰۰ اعتبار معادل یک دلار هزینه مدل است. در حالت آزمایشی پیام‌ها هزینه‌ای ندارند و اعتبار کم نمی‌شود:

```bash
docker compose exec api npm run add-balance -- user@example.com 1000000
```

## نکته‌ها

- **زبان فارسی:** رابط کاربری زبان مرورگر را دنبال می‌کند. کاربر می‌تواند از تنظیمات، فارسی را انتخاب کند.
- **اگر گواهی صادر نشد:** معمولاً یعنی رکورد DNS هنوز منتشر نشده یا پورت ۸۰ بسته است. خروجی certbot را بررسی کنید.
- **سرور بدون nginx:** اگر روی سروری اجرا می‌کنید که هیچ برنامه‌ای پورت‌های ۸۰ و ۴۴۳ را نگرفته، به‌جای گام ۶ می‌توانید Caddy همین مجموعه را فعال کنید: در `.env` به `COMPOSE_PROFILES` مقدار `,caddy` را اضافه کنید.
- **کیفیت مدل آزمایشی:** این مدل کوچک برای آزمودن خود پلتفرم است (ورود، چت، آپلود فایل، جستجو، پروژه‌ها). پاسخ‌هایش، به‌خصوص به فارسی، ساده و گاهی نادرست است. پیش از دعوت کاربران این را به آن‌ها بگویید.
- **اگر دانلود مدل‌های Ollama خطا داد:** ممکن است مخزن Ollama از سرور شما در دسترس نباشد. در آن صورت فایل مدل باید از منبع دیگری روی سرور منتقل شود.
- **اگر دریافت image ها خطا داد:** در مستندات میزبان سرورتان دنبال mirror برای Docker بگردید، یا LibreChat را از سورس همین ریپو بسازید (بخش `build` در `docker-compose.yml`).
- **پشتیبان‌گیری:** پوشه `data/` و volume های `pgdata` و `librechat-data` داده‌های کاربران را نگه می‌دارند.
- **به‌روزرسانی:**

```bash
docker compose pull && docker compose up -d
```

## قدم‌های بعدی

- سرور MCP پژوهشی (OpenAlex، Crossref، arXiv، Semantic Scholar)
- OCR و آزمایش کیفیت پردازش اسناد
- جستجوی وب
- درگاه پرداخت ریالی که اعتبار حساب کاربر را شارژ کند
