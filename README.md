# Steer для LuCI

Срез I и каркас среза II: **Службы → Steer → Правила**. Панель читает правило как «кто → что → куда», показывает порядок, состояние выхода и диагностику применённых правил. Установленный splify2 переключает её в просмотр; если наличие не удалось подтвердить, она также остаётся в просмотре.

Без splify2 можно собрать черновик в текущей вкладке: менять приоритет стрелками или перетаскиванием в полном списке, редактировать правило в порядке «что → куда → для кого», выбирать сервисы и категории, смотреть «Состав» и искать домен/IP в отдельном окне (Ctrl+K). Снимок splify2-lists встроен; индекс состава частичный. «Свой список» и несколько URL остаются в черновике, без записи файлов и загрузки. В «Расширенном» доступны политики DNS, IP-семейства, QUIC и торрентов с подсказками об ограничениях.

«Сохранить и применить» отключена: нет команды записи, а временный `steer spec convert --json` нормализует исходник, поэтому отображение не является точной копией YAML.

## Сборка пакета

Linux, Node ≥ 22.12, npm, GNU tar/gzip; при сборке не от root — `fakeroot`. IPK (`all`, OpenWrt 23.05/24.10) собирает штатный OpenWrt `ipkg-build`, APK (`noarch`, 25.12) — `apk mkpkg` из apk-tools v3. Оба формата используют одно дерево файлов. `ipkg-build` один раз загружается в `build/` с проверкой SHA-256. На Linux x86_64 при отсутствии `apk` сборка так же кэширует статическую Alpine-версию; для своей версии задайте `APK=/путь/к/apk`.

```sh
ci/build-package.sh all                 # или ipk / apk; то же: make packages
ci/test-package.sh build/packages/*.ipk build/packages/*.apk
```

С `STEER_UI_DIST` можно передать абсолютный путь к уже собранному `ui/dist`. Пакеты не подписаны, если для APK не передан `APK_SIGN_KEY`. На роутере Node не требуется; Steer устанавливается отдельно. После установки/удаления перечитайте rpcd (`/etc/init.d/rpcd reload`) и очистите кэш меню (`rm -f /tmp/luci-indexcache.*`).

## Тесты

```sh
npm --prefix ui ci && npm --prefix ui test && npm --prefix ui run build
ci/build-ucode.sh /tmp/steer-ui-ucode
UCODE=/tmp/steer-ui-ucode/prefix/bin/ucode UCODE_CHECK_ENTRY=1 ci/test-ucode.sh
STEER=/path/to/steer ci/test-converter.sh  # контрольный случай поведения convert, не тест записи
```

Контракт — [docs/rpc.md](docs/rpc.md), исходный план — [docs/research/luci-app-steer-plan-v2.md](docs/research/luci-app-steer-plan-v2.md), стенды — [tests/qemu/README.md](tests/qemu/README.md). На следующих шагах: lossless `spec source`, точечная запись YAML и применение с защитой от сосуществования, запись/индексация пользовательских списков, WARP, Telegram и ReCheck.
