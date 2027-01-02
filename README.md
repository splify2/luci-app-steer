# SteerUI

SteerUI — веб-интерфейс Steer в LuCI на роутере с OpenWrt. В нём настраиваются правила маршрутизации, подключения VPN, DNS, устройства и плагины Steer. Ядро Steer ставится отдельным пакетом.

[Чат в Telegram](https://t.me/ssplify) · [GitHub Issues](https://github.com/splify2/steer/issues) · [CloudTips](https://pay.cloudtips.ru/p/fb925110) · [Криптовалюта](#поддержать-проект)

<img src="docs/img/rules-light.png" width="860" height="658" alt="Раздел «Правила и VPN» в SteerUI">

## Что умеет

- Правила для всей сети, отдельных устройств и сервисов: что открывать напрямую, что через VPN. Порядок правил виден, первое совпавшее срабатывает.
- Подключения: VLESS, Hysteria2, WireGuard, AmneziaWG (включая ссылки AmneziaVPN `vpn://`), proxy, xsteer (подписка Steer, приглашение или профиль).
- WARP: туннели AmneziaWG как в Zapret Manager — ключи, подбор точек и автопочинка.
- DNS: серверы, связки «имя → адрес».
- AdBlock: блокировка рекламы и трекеров для всей сети по спискам HaGeZi, проверка сайта, свои исключения, запрет чужого защищённого DNS.
- Zapret2: установка, подбор стратегии под сайты, которые не открываются, удаление.
- Диагностика: проверки роутера, запросы DNS, соединения через выходы, журнал ядра.
- Устройства сети и их правила.
- Списки сайтов: поиск по названию и домену, просмотр состава, правка (добавить и убрать домены и адреса — правки переживают обновление), свой источник каталога вместо splify2-lists.
- Плагины Steer: установка и обновление из каталога.
- Кнопки «Применить» нет: переключатель, порядок и удаление действуют сразу, правило или подключение — по «Готово», стрелка назад отменяет правки.

## Требования

- OpenWrt 23.05 или 24.10 (`opkg`), 25.12 (`apk`).
- Ядро Steer 2.7 или новее. На более старых ядрах часть функций скрыта, см. [руководство](docs/guide.md#версии-ядра).
- Пакеты `luci-base`, `rpcd`, `rpcd-mod-ucode`, `ucode`, `firewall4` и остальные зависимости из `ci/package.conf` ставятся из репозиториев OpenWrt автоматически.

## Установка

Одной командой на роутере (от root): скрипт определит архитектуру, скачает последние Steer и SteerUI, сверит SHA-256 и установит их.

```sh
sh -c "$(wget -qO- https://splify2.github.io/steerui.sh)"
```

Вручную:

1. Установите ядро Steer по [инструкции на сайте](https://splify2.github.io/install/).
2. Скачайте пакет SteerUI со страницы [релизов](https://github.com/splify2/releases/releases?q=steerui&expanded=true): `.apk` для OpenWrt 25.12, `.ipk` для 23.05 и 24.10. Пакет общий для всех архитектур. Контрольные суммы — в [version.json](https://github.com/splify2/releases/blob/main/version.json), продукт `steerui`.
3. Скопируйте файл в `/tmp` на роутере и установите:

```sh
# OpenWrt 25.12
apk add --allow-untrusted /tmp/luci-app-steer-0.3.1-r1.apk
```

```sh
# OpenWrt 24.10 или 23.05
opkg install /tmp/luci-app-steer_0.3.1-r1_all.ipk
```

4. Перечитайте rpcd и сбросьте кэш меню LuCI:

```sh
/etc/init.d/rpcd reload
rm -f /tmp/luci-indexcache.*
```

5. Откройте LuCI → «Службы» → «SteerUI».

Обновление — та же установка поверх. `apk` не переустанавливает тот же номер версии, поэтому берите пакет с новым номером. Удаление: `apk del luci-app-steer` или `opkg remove luci-app-steer`.

Если на роутере стоит панель splify2, SteerUI работает только на чтение. Порядок перехода — на [сайте](https://splify2.github.io/transition/).

## Документация

- [Руководство по разделам](docs/guide.md): AmneziaWG и WireGuard, связки DNS, xsteer.
- [Контракт RPC v2](docs/rpc-v2.md): объект `steer-ui` в ubus, права доступа, форматы.
- [Контракт RPC v1](docs/rpc.md) для старых ядер.
- [Стендовые проверки в QEMU](tests/qemu/README.md).
- [Документация Steer](https://splify2.github.io/docs/).

## Как устроено

Фронтенд — приложение Preact в `ui/`, собирается в статические файлы `htdocs/`. Бэкенд — скрипт ucode для rpcd, публикует объект `steer-ui` (`root/usr/share/rpcd/ucode/`). Бэкенд вызывает команды ядра `steer` и не меняет конфигурацию netifd. Для AWG и устройств плагинов пакет держит собственную [зону fw4](docs/rpc-v2.md#зона-fw4).

## Сборка

Linux, Node ≥ 22.12, npm, GNU tar/gzip; при сборке не от root — `fakeroot`. IPK (`all`, OpenWrt 23.05/24.10) собирает штатный OpenWrt `ipkg-build`, APK (`noarch`, 25.12) — `apk mkpkg` из apk-tools v3. Оба формата используют одно дерево файлов. `ipkg-build` один раз загружается в `build/` с проверкой SHA-256. На Linux x86_64 при отсутствии `apk` сборка так же кэширует статическую Alpine-версию; для своей версии задайте `APK=/путь/к/apk`.

```sh
ci/build-package.sh all                 # или ipk / apk; то же: make packages
. ci/package.conf
ci/test-package.sh build/packages/*-r"${STEER_RELEASE}"_all.ipk build/packages/*-r"${STEER_RELEASE}".apk
```

С `STEER_UI_DIST` можно передать абсолютный путь к уже собранному `ui/dist`. Пакеты не подписаны, если для APK не передан `APK_SIGN_KEY`. На роутере Node не требуется; Steer устанавливается отдельно. После установки/удаления перечитайте rpcd (`/etc/init.d/rpcd reload`) и очистите кэш меню (`rm -f /tmp/luci-indexcache.*`).

## Тесты

```sh
npm --prefix ui ci && npm --prefix ui test && npm --prefix ui run build
ci/build-ucode.sh /tmp/steer-ui-ucode
UCODE=/tmp/steer-ui-ucode/prefix/bin/ucode UCODE_CHECK_ENTRY=1 ci/test-ucode.sh
node tests/bridge.mjs                         # имена и порядок аргументов LuCI
```

Для дополнительной проверки импорта на настоящем ядре задайте `AMNEZIA_CLI=/путь/к/steerd` при запуске `ci/test-ucode.sh`. В dev-режиме параметр `dev.html?core=2.7` включает демонстрационные данные нового ядра.

Стендовые проверки: [инструкция QEMU](tests/qemu/README.md), [протокол ubus OpenWrt 24.10.8](docs/qa/rpc-v2-openwrt.json).

## Лицензия

[GPL-3.0-only](LICENSE). Флаги стран в `ui/src/assets/flags` — по их [лицензии](ui/src/assets/flags/LICENSE.md). Значки списков — из Simple Icons (CC0-1.0), Arcticons (CC BY-SA 4.0), Lucide (ISC), Tabler Icons и Fluent Emoji (MIT), Material Design Icons (Apache-2.0), Mana (SIL OFL 1.1) и Wikimedia Commons; источник и лицензия каждого — в [docs/Icons-NOTICE.txt](docs/Icons-NOTICE.txt). Товарные знаки принадлежат владельцам. Логика теста стратегий и автоподбора zapret2 и набор стратегий перенесены из [Zapret Manager](https://github.com/StressOzz/Zapret-Manager) (Apache-2.0), подробности — [docs/ZapretManager-NOTICE.txt](docs/ZapretManager-NOTICE.txt).

## Поддержка

Вопросы задавайте в [Telegram](https://t.me/ssplify). В [issue](https://github.com/splify2/steer/issues) укажите модель роутера, версию OpenWrt, версию SteerUI, вывод `steer version` и `steer diag`. Уберите ключи, адреса серверов и ссылки подписок.

## Поддержать проект

[CloudTips](https://pay.cloudtips.ru/p/fb925110)

<details>
<summary>Донаты в криптовалюте</summary>

**Bitcoin (BTC)**

`bc1q0d2j8zgrfnr33j83y9hza3mk0py8xtpzg5wxxv`

<img src="docs/img/donate-btc.png" width="144" alt="QR для Bitcoin (BTC)">

**TON и USDT в сети TON**

`UQA_zsyjS1uVC4r0aGfCiY6skZvMsqeeUb7K425eq42KYVai`

<img src="docs/img/donate-ton.png" width="144" alt="QR для TON и USDT в сети TON">

В кошельке выберите Toncoin (TON) или USDT. Отправляйте USDT только в сети TON. Ethereum и Tron для этого адреса не подходят.

**Только ETH в сети Ethereum**

`0xD6dc71Eba770A4527a94FBa9D369cf6f2B2CFB15`

<img src="docs/img/donate-eth.png" width="144" alt="QR для ETH в сети Ethereum">

</details>
