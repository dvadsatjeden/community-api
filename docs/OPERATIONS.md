# Prevádzka

## Konfigurácia

Node.js 24; produkcia používa zostavený JavaScript, nie `tsx`. Frontend aj API sa stavajú do samostatných Docker obrazov. `.env` sa nenačítava do frontendu a tajomstvá sa do obrazu nekopírujú.

Základ je `.env.example`. Vyplň silný `IMPORT_SECRET` (napr. `openssl rand -hex 32`), produkčné CORS originy a adresy zdrojov. `PUBLIC_API_BASE_URL` sa používa v API konfigurácii aj ako build argument frontendu; po zmene treba rebuildovať frontend. Pri lokálnom vývoji fungujú predvolené localhost adresy.

`TRUST_PROXY=loopback,linklocal,uniquelocal` je určené pre aktuálne zapojenie: API nemá publikovaný hostiteľský port a prijíma požiadavky cez súkromný Traefik. Pri zmene topológie zúž dôveryhodné rozsahy na konkrétnu proxy. Nedávaj `true`.

Úložisko je `DATABASE_PATH=/app/data/sqlite/community.sqlite`, bind mount `./data:/app/data`. API beží ako používateľ `node` (UID 1000). Pred prvým nasadením priprav `data/sqlite` a `data/backups` s právami na zápis pre UID 1000. Staré JSON súbory ponechaj čitateľné pre jednorazový import.

## Zdroj mapy po vyradení aplikačného pluginu

Pred deaktiváciou pôvodného pluginu na externom webe over hodnotu `COMMUNITIES_SOURCE_URL` v nasadenom API. Posledná úspešná synchronizácia môže pochádzať aj z pôvodného pluginu.

1. Ak API používa `/wp-json/dvadsatjeden/v1/communities`, ponechaj ho aktívne, kým zdrojový web poskytne samostatný export mapy. Exportér `integrations/wordpress/community-source.php` patrí na zdrojový web do `wp-content/mu-plugins/` a číta údaje z obsahového pluginu `community-map`.
2. Pred prepnutím porovnaj odpovede starého a nového zdroja vrátane vstupných ID, názvov, súradníc a odkazov na pripojenie. Nastav overený endpoint `/wp-json/community-map/v1/communities` a znova vytvor kontajner API.
3. Po opätovnom vytvorení kontajnera over, že jeho `COMMUNITIES_SOURCE_URL` smeruje na nový endpoint. Na tomto API spusti `POST /v1/communities/sync` s `Authorization: Bearer <IMPORT_SECRET>` a počkaj na odpoveď `200 OK`. Pri chybe ponechaj pôvodný plugin aktívny. Po úspešnej synchronizácii over rovnaké ID v `/v1/communities` a otvor pôvodný odkaz na pripojenie. Na stránkach so starým vložením nahraď shortcode odkazom na [samostatnú aplikáciu](https://app.dvadsatjeden.org). Potom môže správca webu deaktivovať pôvodný aplikačný plugin. Obsahový plugin `community-map` poskytuje údaje exportéru aj naďalej.

## Prvý prechod z pôvodných JSON dát

Pred migráciou zálohuj zdrojový strom, konfiguráciu, pôvodný adresár `data/` a aktuálne obrazy.

Pri prvom štarte sa staré JSON RSVP, nápady, komentáre, hlasy, push odbery a geocoding importujú v jednej transakcii. Originály sa nemenia. Poškodený JSON zastaví štart; nikdy sa nenahradí tichým prázdnym úložiskom. Úspech sa označí v SQLite a import sa neopakuje. Staré import-status/push-notified súbory sa neprenášajú; prvý import udalostí vytvorí aktuálny stav. Existujúce push odbery môžu dostať súhrn aktuálnych budúcich udalostí. Produkcia zatiaľ nemá používateľov, takže sa zaviedlo nové úložisko lokálneho účtu v2 a opravené odvodzovanie Nostr účtu.

## Nasadenie

### Automatické nasadenie z GitHub Actions

Job `Deploy production` v CI nasadzuje commit z `main` v `dvadsatjeden/community-api` po úspešných testoch API, webu a zostavení obrazov. Aktivuje sa repozitárovou premennou `ENABLE_PRODUCTION_DEPLOY=true`.

1. Na serveri použi koreň existujúceho produkčného Compose projektu s `.env` a `data/`. Checkout aj `.env` spravuje root. Skript používa Bash, Git, Docker Compose, `sudo`, `flock`, `curl`, Python 3 a `sha256sum`.
2. Nainštaluj `scripts/deploy-production.sh` ako spustiteľný súbor vlastnený rootom, napríklad do `/usr/local/bin/deploy-d21`. V `authorized_keys` účtu pre nasadenie pridaj vyhradený verejný kľúč s obmedzením `restrict,command="/usr/local/bin/deploy-d21 /opt/community-api"`. Skript overí formát požiadavky a spustí nasadenie cez `sudo -n`. Účet potrebuje povolenie spustiť tento skript ako root. Pri jeho zmene aktualizuj aj nainštalovanú kópiu.
3. V GitHube vytvor prostredie `production` a povoľ vetvu `main`. V prostredí nastav premennú `PRODUCTION_SSH_TARGET` na `používateľ@host`, voliteľne `PRODUCTION_SSH_PORT`, a tajomstvá `PRODUCTION_SSH_KEY` a `PRODUCTION_SSH_KNOWN_HOSTS`. Záznam hostiteľského kľúča porovnaj s odtlačkom získaným od správcu servera. Produkčný `.env` patrí do existujúceho checkoutu na serveri.
4. Po nastavení repozitárovej premennej `ENABLE_PRODUCTION_DEPLOY=true` spustí nasadenie najbližší push na `main`. V logu skontroluj commit, záložné tagy obrazov a potvrdenie očakávaného PWA buildu. Skript pred výmenou kontajnerov uloží SQLite zálohu a pri neúspešnej kontrole vráti chybu. Obnovu obrazov rieši správca podľa postupu nižšie.

Ak checkout na serveri obsahuje commit mimo histórie aktuálneho `main`, skript sa zastaví pred zostavením obrazov. Pred prvým nasadením začleň požadované zmeny do `main` a over, že produkčný checkout ukazuje na jeho predka.

### Ručné nasadenie

```bash
docker compose build
docker compose up -d --wait
docker compose ps
docker compose logs --tail 50 community-api
```

Over `/health`, `/v1/events`, `/v1/communities`, stav poslednej synchronizácie a načítanie PWA. Starý úspešný snapshot počas výpadku zdroja je zámerné správanie; `lastError` a `lastSuccessAt` ukazujú jeho aktuálnosť. Health endpoint potvrdzuje dostupnosť API/DB, nie aktuálnosť externých zdrojov.

Limity sú v pamäti jednej inštancie. Nastavenie viacerých replík zatiaľ nie je podporované. SQLite súbory patria na lokálny disk, nie na sieťový zdieľaný filesystem.

## Zálohovanie

```bash
./scripts/backup.sh
```

API navyše automaticky vytvára lokálnu zálohu pri štarte a každých 24 hodín (`BACKUP_INTERVAL_HOURS`). Uchová posledných 14 plánovaných kópií (`BACKUP_RETENTION`); manuálne zálohy nemaže. Adresár určuje `BACKUP_DIR`.

Skript použije SQLite online backup API a vytvorí `data/backups/community-<UTC>.sqlite`. Zálohy treba navyše pravidelne kopírovať mimo servera. Súčasťou zálohy konfigurácie musí byť `.env`, predovšetkým stabilný `NOSTR_AUTH_SECRET` a VAPID kľúče. Externý cieľ sa nenastavuje bez konkrétneho úložiska a prístupov. Lokálne zálohy samy nechránia pred stratou celého servera.

Samotné kopírovanie živého `.sqlite` nestačí: aktuálne údaje môžu byť vo WAL. Príkaz na zálohu nikdy neprepíše existujúci cieľ.

Overenie a obnova do nového súboru:

```bash
docker compose exec -T community-api node dist/scripts/restore.js /app/data/backups/NAZOV.sqlite /app/data/sqlite/restored.sqlite
```

Skript overí integritu, verziu schémy a cudzie kľúče. Potom zastav API, zmeň `DATABASE_PATH` na obnovený súbor a kontajner znovu vytvor. Nikdy neprepisuj databázu používanú bežiacim procesom. Pravidelne testuj aj načítanie konkrétnych údajov zo zálohy.

## Operátorské zásahy

`POST /v1/import/run`, `POST /v1/communities/sync`, test push a moderovanie obsahu sú chránené Bearer tajomstvom. Posielaj ho z bezpečného klienta, nie v URL. Mazanie nápadu odstráni súvisiace komentáre aj hlasy. Pred hromadnými zásahmi vytvor zálohu.

## Návrat verzie

Pred deployom označ aktuálne obrazy stabilnými rollback tagmi a uchovaj príslušný Compose/env súbor. Nové obrazy stavaj pred výmenou kontajnerov. Pri chybe nasadenia obnov staré obrazy a konfiguráciu, potom vytvor kontajnery znovu. SQLite migrácia má `user_version`; aplikácia odmietne novšiu neznámu schému. Pri budúcich zmenách schémy treba návrat databázy plánovať osobitne, nie iba prepnúť obraz.

Automatické nasadenie vypíše tagy oboch pôvodných obrazov. Po úspešnom štarte cez Compose uloží revíziu a ID oboch obrazov do metadát lokálneho Gitu. Pri ďalšom nasadení priradí túto revíziu záložným tagom, ak sa zhodujú obe ID. Pri prvom nasadení alebo pri odlišnej dvojici obrazov vypíše `unknown`. Na návrat použi overenú Compose konfiguráciu príslušnej verzie a v dočasnom override nastav `image` pre obe služby na vypísané tagy. Z rovnakého projektu spusti `docker compose -f docker-compose.yml -f rollback.yml up -d --no-build --pull never --wait` a over API aj verejný PWA build.

Pri tejto migrácii pôvodná aplikácia naďalej vie používať nezmenené JSON súbory. Zápisy vykonané po prechode do SQLite by sa pri návrate k starej aplikácii nepreniesli; preto ich treba pred návratom exportovať alebo obnoviť vhodnú zálohu.
