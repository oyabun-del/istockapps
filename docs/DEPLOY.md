# Деплой на production

Всё работает в Docker на одном сервере:

```
Интернет ─► Caddy :80/:443 (HTTPS, Let's Encrypt) ─► app :3000 (API + бот + Mini App) ─► Postgres
```

- **caddy** — единственный сервис с открытыми портами. Сертификат получает и продлевает сам.
- **app** — сервер, бот (long polling) и собранный Mini App в одном контейнере.
- **migrate** — запускается перед `app`, применяет миграции Prisma и завершается. Если миграция упала, `app` не стартует.
- **db** — Postgres 17, данные в томе `pgdata`.

Файлы: [`compose.yaml`](../compose.yaml), [`Dockerfile`](../Dockerfile), [`deploy/Caddyfile`](../deploy/Caddyfile), [`deploy/backup.sh`](../deploy/backup.sh), [`.env.production.example`](../.env.production.example).

## 1. Что нужно

- VPS с Ubuntu 24.04: от 1 vCPU и 2 ГБ RAM. На 1 ГБ сборка образа может не уместиться в память, тогда добавьте swap (шаг 2).
- Домен (или поддомен), A-запись которого вы можете менять.
- Токен бота, ключи Platega и Install-IOS.

> Пока домена нет, можно пройти шаги 2 и 4. Запускать (шаг 5) — после того как DNS начнёт указывать на сервер: Telegram открывает Mini App только по HTTPS, а сертификат без домена не выпустить.

## 2. Подготовка сервера

Под root:

```bash
# Пользователь для деплоя
adduser deploy
usermod -aG sudo deploy
# Скопируйте свой SSH-ключ: на локальной машине `ssh-copy-id deploy@<IP>`

# Файрвол: SSH, HTTP, HTTPS (443/udp — HTTP/3)
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw enable

# Docker (официальный скрипт) и доступ к нему для deploy
curl -fsSL https://get.docker.com | sh
usermod -aG docker deploy
```

Если RAM меньше 2 ГБ, добавьте swap:

```bash
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
```

Дальше всё под пользователем `deploy` (перезайдите, чтобы применилась группа `docker`; проверка — `docker ps`).

Если у провайдера есть свой файрвол (Security Groups и т.п.), откройте в нём те же порты 80 и 443.

## 3. DNS

Создайте A-запись: `shop.example.com → <IP сервера>`. Если для домена есть AAAA-запись (IPv6), она тоже должна вести на этот сервер — или удалите её, иначе Let's Encrypt может не выдать сертификат.

Проверка (должен вернуться IP сервера):

```bash
dig +short shop.example.com
```

## 4. Код и настройки

Репозиторий приватный, поэтому серверу нужен deploy key (только чтение):

```bash
ssh-keygen -t ed25519 -f ~/.ssh/istock_deploy -N ""
cat ~/.ssh/istock_deploy.pub
```

Добавьте ключ в GitHub: репозиторий → Settings → Deploy keys → Add deploy key (без «Allow write access»). Затем:

```bash
cat >> ~/.ssh/config <<'EOF'
Host github.com
  IdentityFile ~/.ssh/istock_deploy
EOF

git clone git@github.com:oyabun-del/istockapps.git ~/istockapps
cd ~/istockapps
cp .env.production.example .env
chmod 600 .env
openssl rand -hex 24   # → POSTGRES_PASSWORD
nano .env
```

Что заполнить в `.env`:

| Переменная | Значение |
|---|---|
| `DOMAIN` | домен без `https://`, например `shop.example.com` |
| `ACME_EMAIL` | ваша почта: Let's Encrypt пишет о проблемах с сертификатом |
| `POSTGRES_PASSWORD` | результат `openssl rand -hex 24` (только буквы и цифры: пароль входит в URL подключения) |
| `BOT_TOKEN`, `BOT_USERNAME` | из @BotFather. **Отдельный бот для прода**: один токен не может работать в двух местах |
| `REQUIRED_CHANNEL`, `ADMIN_IDS`, `SUPPORT_USERNAME` | как в разработке |
| `REQUIRE_CHANNEL_SUBSCRIPTION` | необязательно: `false` отключает обязательную подписку на канал |
| `SELLER_NAME`, `SELLER_EMAIL` | название магазина и почта для соглашения и политики конфиденциальности, без них сервер не стартует. Значение `SELLER_NAME` видно покупателям как есть |
| `PLATEGA_MERCHANT_ID`, `PLATEGA_SECRET` | кабинет Platega → «Настройки» |
| `CISPAY_SHOP_ID`, `CISPAY_API_KEY` | СБП в «Пополнениях». Оба значения берутся в кабинете CisPay, в настройках магазина |
| `INSTALLIOS_API_KEY`, `INSTALLIOS_DEFAULT_PRICE_RUB`, `INSTALLIOS_PRICES` | ключ партнёра и цены |

`NODE_ENV`, `PORT`, `TRUST_PROXY_HOPS`, `WEBAPP_URL`, `PUBLIC_URL` и `DATABASE_URL` задаёт `compose.yaml` — в `.env` их не нужно (и они бы не применились). Адреса Mini App и callback получаются из `DOMAIN`.

При старте сервер проверяет все настройки: в production запрещены mock-оплата, mock-каталог, `DEV_USER_ID` и HTTP-адреса, а название магазина и почта обязательны. Ошибка в `.env` видна в `docker compose logs app` строкой `Invalid environment configuration`.

## 5. Первый запуск

```bash
cd ~/istockapps
docker compose up -d --build
```

Первая сборка занимает несколько минут. Проверка:

```bash
docker compose ps                    # db, app, caddy — Up (healthy); migrate — Exited (0)
docker compose logs app | tail -20   # «Bot started», «Install-IOS catalog synced»
docker compose logs caddy | grep -i certificate
curl --fail https://shop.example.com/ready # готовность polling для Docker healthcheck
curl https://shop.example.com/health # {"success":true,"data":{"status":"ok"},...}
```

## 6. Telegram

1. Кнопку меню с Mini App бот настраивает сам при старте (адрес берётся из `DOMAIN`). Ничего вручную в @BotFather указывать не нужно.
2. Добавьте бота **администратором** канала из `REQUIRED_CHANNEL` (при `REQUIRE_CHANNEL_SUBSCRIPTION=false` не обязательно).
3. Каждый админ из `ADMIN_IDS` и аккаунт поддержки нажимают `/start` в боте, иначе бот не сможет им писать.
4. Откройте бота, нажмите кнопку магазина — Mini App должен открыться.

## 7. Platega

1. В кабинете Platega → «Настройки» → Callback URLs укажите `https://shop.example.com/webhooks/platega`.
2. Уточните у менеджера, что СБП подключён, и нужен ли для вашего магазина `metadata.userId` (сервер его передаёт).
3. Проверьте настоящим платежом на небольшую сумму: заказ должен стать оплаченным, а админам должно прийти уведомление. Сверьте таймер счёта в Mini App со сроком в платёжной форме: для СБП магазин рассчитан на 15 минут (`invoiceTtlMs` в `domain/order-transitions.ts`).

Поступление callback видно в логе: `docker compose logs app | grep "Payment callback"` (в записи есть `provider`). Platega делает всего несколько попыток доставки; если callback не дошёл, статус всё равно подтянется опросом, только медленнее, а отправить его повторно можно из кабинета.

## WATA Stars

1. Примените миграции штатным сервисом `migrate`. Таблица `WataStarsOrder` хранит гостевые заказы отдельной браузерной витрины. Прежние заказы Mini App живут в таблице `Order`. Сохраните действующие ключи CisPay и FazerCards для их оплаты, выдачи и возвратов.
2. Задайте серверный `WATA_ACCESS_TOKEN` терминала Digital Goods. При необходимости задайте `WATA_STARS_MARKUP_BPS` от 0 до 5000. По умолчанию витрина продаёт по минимальной цене WATA с округлением вверх до копейки. Лимит магазина — 10 000 ₽ за заказ. Витрина использует режим приёма платежей магазина, новые гостевые покупки доступны в режиме «открыт для всех».
3. Перезапустите `app`. Откройте `${PUBLIC_URL}/stars` в обычном браузере. Страница работает отдельно от Telegram Mini App. Покупатель возвращается к заказу в том же браузере, доступ хранится в cookie на 90 дней.
4. В терминале включите постоплатные уведомления и уведомления о возвратах на `${PUBLIC_URL}/webhooks/wata`. Сервер проверяет подпись и ставит заказ на сверку. Итог выдачи он запрашивает у Digital Goods. При потере уведомления фоновая сверка продолжает работать.
5. Заказы в состоянии `Review` видны администраторам через `/wata` в личном чате с ботом. После проверки администратора `/wata confirm <UUID>` разрешает выдачу, `/wata reject <UUID>` отклоняет её с возвратом. Дождитесь результата сверки. При обрыве связи во время создания используйте исходный UUID для сверки с кабинетом и обращений в поддержку WATA. Кабинет WATA и таблица `WataStarsOrder` содержат продажи браузерной витрины. Отчёт `/stats` считает покупки Mini App.

Контракт цены, подтверждения и исполнения описан в документации провайдера. [Telegram Stars + эквайринг](https://dg-api.wata.pro/stars) · [Ограничения API](https://dg-api.wata.pro/) · [Подпись вебхуков](https://api.wata.pro/webhooks)

## 7a. СБП через CisPay в «Пополнениях»

1. В кабинете CisPay → «Настройки магазина» возьмите Shop ID и API-ключ, впишите их в `.env` (`CISPAY_SHOP_ID`, `CISPAY_API_KEY`) и перезапустите `app`.
2. Там же включите метод СБП и укажите URL вебхука `https://shop.example.com/webhooks/cispay`.
3. Проверьте обработчик платежом из Песочницы кабинета: в логе появится `Payment callback received` с `provider: "cispay"` и `sandbox: true`, а заказ останется неоплаченным (так и должно быть: тестовые платежи не засчитываются).
4. Если СБП через CisPay не отображается после расчёта цены пополнения, проверьте статус магазина и метода СБП в кабинете. Ошибки запроса доступности записываются как `Payment methods unavailable`.

Возврат оформляется в кабинете CisPay. При частичном возврате статус заказа проверяется вручную.

### Проверка магазина платёжным сервисом

На время проверки оплату открывают только по промокоду:

1. В боте: `/promo add` создаст случайный код на 5 приложений (или `/promo add IOS-REVIEW 5`).
2. `/payments` → «🟡 Только по промокоду». Остальные покупатели видят в корзине поле промокода, без него оплатить нельзя.
3. Передайте код проверяющему. Если подписка включена, ему тоже нужно подписаться на `REQUIRED_CHANNEL`, иначе Mini App не откроется.
4. После проверки: `/payments` → «🟢 Открыть для всех», `/promo off КОД`.

### Бесплатная выдача по промокоду

Чтобы отдать приложения без оплаты (проверяющему App Store, партнёру, в розыгрыш), Platega отключать не нужно:

1. В боте: `/promo free` создаст случайный бесплатный код на 5 приложений (или `/promo free GIFT-2026 3`).
2. Передайте код. Покупатель в корзине нажимает «Есть промокод?», вводит код и жмёт «Получить бесплатно»: счёт не создаётся, заказ сразу оплачен.
3. О каждой выдаче админам приходит уведомление. Когда код больше не нужен: `/promo off КОД`.

Выдача идёт с реального баланса Install-IOS, поэтому делайте коды на столько приложений, сколько нужно, и не публикуйте их. Миграцию `free_promo_codes` при обновлении применит сервис `migrate`; уже созданные коды остаются кодами-пропусками.

**Без ключей Platega.** `PAYMENT_PROVIDER=mock` и `ALLOW_MOCK_PAYMENTS=true` в `.env`: вместо Platega открывается тестовая страница оплаты, а приложения (настоящие, из Install-IOS) выдаются только по промокоду — режим «открыт для всех» в `/payments` недоступен. `DEV_USER_ID` в production запрещён.

`/payments` → «🔴 Закрыть» останавливает приём оплат для всех, например на время работ у поставщика.

## 8. Install-IOS

От имени админа в боте: `/balance` — долг и аванс, `/sync` — обновить каталог. Каталог также обновляется сам каждые 5 минут.

**Сроки выдачи.** Install-IOS даёт 12 часов на скачивание и вход, а первый запрос кода сокращает весь заказ, включая ссылки, до 6 часов с этого момента (настройки партнёра `initial_ttl_seconds` и `code_window_ttl_seconds`, сверено 23.11.2026). Корзина называет эти сроки до оплаты из `DELIVERY_INSTALL_TTL_MIN` и `DELIVERY_ACTIVATION_TTL_MIN`, а таймер в заказе всегда идёт по сроку из API. Если в Install-IOS сроки поменяли, в логе появится `Delivery limits differ` — обновите обе переменные.

Статистика продаж — `/stats`, итоги дня приходят админам сами в 23:55 по Москве (`DAILY_REPORT_TIME`, `STATS_TIME_ZONE`).

## Повседневная работа

### Веб-админка

Админы из `ADMIN_IDS` открывают `/admin` командой `/admin` в личном чате с ботом. Ссылка действует пять минут и погашается после входа. Для админки используется HTTPS-адрес `PUBLIC_URL`. Сборка приложения включена в основной Docker-образ.

При запуске обновлённого сервера примените миграции штатным этапом развёртывания. Первая версия правил цены заполняется из настроек окружения. Последующие публикации сохраняются в PostgreSQL вместе с аудитом. Если нужно отключить веб-доступ, установите `ADMIN_WEB_ENABLED=false`. При откате на сборку, читающую цены из окружения, перенесите в неё значения действующей версии цен.

### Изменить настройки

```bash
nano .env
docker compose up -d     # пересоздаст контейнеры, у которых изменилось окружение
```

`docker compose restart` новые значения из `.env` **не** подхватывает — только `up -d`.

### Обновить версию

```bash
cd ~/istockapps
git pull
docker compose up -d --build
docker image prune -f    # удалить старые образы
```

Миграции применятся автоматически (сервис `migrate`). Простой — несколько секунд, пока перезапускается `app`.

Перед обновлением с новыми миграциями сделайте бэкап: `./deploy/backup.sh`.

### Откатить версию

```bash
git log --oneline -10
git checkout <коммит>
docker compose up -d --build
```

Миграции сами не откатываются. Если в откатываемой версии была миграция, удаляющая или переименовывающая колонки, старый код с новой схемой работать не будет — восстановите бэкап, сделанный до обновления (ниже). Поэтому миграции лучше делать «добавляющими»: новые поля и таблицы, а удаление — отдельным обновлением позже.

Вернуться на актуальную версию: `git checkout main && git pull && docker compose up -d --build`.

### Логи и состояние

```bash
docker compose ps
docker compose logs -f app                 # Ctrl+C — выйти
docker compose logs --since 1h app
docker compose exec db psql -U istock istock   # консоль базы
```

Логи каждого контейнера ограничены 5 файлами по 10 МБ.

## Бэкапы

`deploy/backup.sh` делает дамп базы в `backups/istock-<дата>.sql.gz` и удаляет дампы старше 14 дней (`KEEP_DAYS`).

Папку для дампов создайте заранее (она не хранится в Git, а cron пишет в неё лог ещё до запуска скрипта):

```bash
mkdir -p ~/istockapps/backups && chmod 700 ~/istockapps/backups
```

Ежедневно в 03:30 — `crontab -e` и строка:

```cron
30 3 * * * /home/deploy/istockapps/deploy/backup.sh >> /home/deploy/istockapps/backups/backup.log 2>&1
```

Храните копии и вне сервера — например, забирайте раз в день на свою машину:

```bash
scp 'deploy@<IP>:istockapps/backups/*.sql.gz' ./istock-backups/
```

### Восстановление

```bash
cd ~/istockapps
docker compose stop app
gunzip -c backups/istock-20261028-033000.sql.gz \
  | docker compose exec -T db psql -v ON_ERROR_STOP=1 --single-transaction -U istock -d istock
docker compose start app
```

Дамп сначала удаляет таблицы, затем создаёт их заново, поэтому восстанавливать можно поверх существующей базы. Восстановление идёт одной транзакцией: при любой ошибке база остаётся как была.

## Если что-то не работает

| Симптом | Где смотреть и что делать |
|---|---|
| `docker compose up` пишет `Set DOMAIN in .env` (или другую переменную) | Не заполнена переменная в `.env` |
| `dependency failed to start: migrate` | `docker compose logs migrate`: ошибка миграции или подключения к базе |
| `app` перезапускается | `docker compose logs app`: почти всегда `Invalid environment configuration` со списком полей |
| Сайт вообще не открывается, `caddy` в статусе `Created` | Caddy ждёт, пока `app` станет healthy. Смотрите `docker compose logs app` (строкой выше) |
| Сертификат не выпускается, браузер ругается на HTTPS | `docker compose logs caddy`. Проверьте `dig +short <домен>`, AAAA-запись, открыты ли 80/443 у провайдера. После нескольких неудач Let's Encrypt временно блокирует выпуск — исправьте причину и подождите час |
| Mini App не открывается в Telegram | Откройте `https://<домен>` в браузере. Если домен меняли — `docker compose up -d`, затем перезапустите Telegram |
| Бот молчит, в логе `409 Conflict` | Этот же токен запущен где-то ещё (локально или вторая копия). Для разработки нужен отдельный бот |
| Платёж прошёл, заказ не оплачен | `docker compose logs app \| grep -i "payment callback"`. Для заказа приложения проверьте Callback URLs в кабинете Platega. Для пополнения проверьте URL вебхука в кабинете CisPay и соответствие `CISPAY_API_KEY` ключу магазина |
| Сборка падает с `Killed` / `exit code 137` | Не хватило памяти — добавьте swap (шаг 2) |

Сервис `app` нельзя масштабировать (`--scale app=2`): бот работает через long polling, и две копии с одним токеном мешают друг другу.
