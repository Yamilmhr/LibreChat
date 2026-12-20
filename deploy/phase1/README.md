# راه‌اندازی گام اول

یک سرور بدون GPU، با دامنه `iransolarpv.ir` و HTTPS خودکار.

```
کاربر ──▶ Caddy (HTTPS) ──▶ LibreChat ──┬─ MongoDB      (گفتگوها و کاربران)
                                        ├─ Meilisearch  (جستجو در گفتگوها)
                                        └─ rag_api + pgvector (چت با فایل)
                                              │
                                              ▼
                               OpenRouter (Claude، Gemini، GPT و بقیه)
```

## پیش‌نیازها

- سرور لینوکس با حداقل ۴ هسته و ۸ گیگابایت رم، با Docker و Docker Compose
- رکورد A دامنه `iransolarpv.ir` روی `185.8.175.222`
- پورت‌های ۸۰ و ۴۴۳ از اینترنت باز باشند (Let's Encrypt برای صدور گواهی به هر دو نیاز دارد)
- کلید API از OpenRouter با اعتبار شارژشده، و یک کلید جدا برای Embedding (مثلاً OpenAI)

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

- در `.env`: نام برند (`APP_TITLE`)، کلید OpenRouter (`OPENROUTER_KEY`) و کلید Embedding
- در `librechat.yaml` مدل‌ها از قبل پر شده‌اند (Claude Haiku، Sonnet و Opus 5.5، Gemini 4 Hydrogen و GPT-6.1 Terra). برای عوض‌کردن، شناسه را از openrouter.ai/models بردارید. قیمت هر مدل را LibreChat خودش از OpenRouter می‌گیرد و کسر اعتبار کاربران از روی همان حساب می‌شود.

پیشنهاد: در داشبورد OpenRouter برای همین کلید سقف اعتبار بگذارید تا یک خطا یا حلقه بی‌پایان نتواند کل اعتبار را مصرف کند.

سپس بررسی کنید چیزی جا نمانده باشد:

```bash
./setup.sh --check
```

۴. سرویس‌ها را بالا بیاورید:

```bash
docker compose up -d
```

۵. لاگ‌ها را ببینید تا گواهی HTTPS صادر شود و LibreChat بالا بیاید:

```bash
docker compose logs -f caddy api
```

۶. حساب کاربران بتا را بسازید. ثبت‌نام عمومی بسته است:

```bash
docker compose exec api npm run create-user -- user@example.com "Full Name" username
```

بدون آرگومان هم اجرا می‌شود و اطلاعات را مرحله‌به‌مرحله می‌پرسد.

۷. اعتبار یک کاربر را افزایش دهید. هر ۱٬۰۰۰٬۰۰۰ اعتبار معادل یک دلار هزینه مدل است:

```bash
docker compose exec api npm run add-balance -- user@example.com 1000000
```

## نکته‌ها

- **زبان فارسی:** رابط کاربری زبان مرورگر را دنبال می‌کند. کاربر می‌تواند از تنظیمات، فارسی را انتخاب کند.
- **اگر گواهی صادر نشد:** در `.env` بخش «Fallback» را فعال کنید تا موقتاً روی `http://185.8.175.222` کار کند. این حالت فقط برای آزمایش خودتان است، چون رمزها رمزنگاری‌نشده ارسال می‌شوند.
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
