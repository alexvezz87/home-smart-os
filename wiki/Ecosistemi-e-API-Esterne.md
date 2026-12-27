# 🔌 Ecosistemi e API Esterne

Questa pagina documenta i protocolli di comunicazione utilizzati da **Home Smart OS** per dialogare con i dispositivi fisici e i servizi cloud.

---

## 1. Caldaia Bosch EasyControl CT200 (`src/ev-climate-hub.js`)
- **Protocollo Principale (Firmware 05.04+ / HW10)**: **Bosch PointT Cloud API** (`https://pointt-api.bosch-thermotechnology.com/pointt-api/api/v1/gateways/{deviceId}/resource/...`).
- **Autenticazione**: OAuth2 PKCE tramite **SingleKey ID** (`https://singlekey-id.com/auth/connect/authorize` e `/token`) con scope `offline_access` (rinnovo automatico duraturo tramite Refresh Token).
- **Funzionalità supportate**:
  - Lettura e impostazione setpoint temperatura generale e per singola zona (`/zones/zn1..zn4/temperatureActual`, `/manualTempHeating`).
  - Cambio modalità (`clock` programma orario vs `manual`).
  - Lettura e modifica dei programmi settimanali (`/programs/list`, `/programs/{id}`).
  - Estrazione storico orario e giornaliero dei consumi di gas divisi tra **Riscaldamento (`gCh`)** e **Acqua Calda Sanitaria (`gHw`)** tramite `/energy/historyHourly` e `/energy/history`.
  - **Ottimizzatore Termico Adattivo (`src/climate-optimizer.js`)**: Regolazione dinamica in itinere delle 9 zone con dati meteo Open-Meteo (gratuiti senza API key), presenza LAN Iliadbox (`eventBus`), temperatura centrale corridoio Hue (`#40`), Guardrail deterministici (`15.0°C–23.5°C`) e *Thermal Forecaster* Gemini (`06:00` / `13:00`). Endpoint: `/api/climate/optimizer/status`, `/api/climate/optimizer/toggle`, `/api/climate/optimizer/evaluate-now`.

---

## 2. Wallbox ABB Terra AC (`src/ev-climate-hub.js`)
- **Protocollo**: REST API Cloud **ChargerSync / ChargeDot** (`https://abb-user.chargedot.com`) + **WebSocket Binario Cifrato** (`abb.api.chargedot.com:18971`).
- **Crittografia Frame**: Handshake di identità (`0xFE`) cifrato in `DES-ECB-PKCS5` e comandi binari per avvio ricarica (`0xB4`), arresto (`0xB6`), lettura stato (`0xB5`) e modulazione potenza/amperaggio (`0xC0`).
- **Bilanciamento Carichi & Polling Adattivo (`#337`)**: Calcolo in tempo reale della potenza residua del contatore domestico per prevenire distacchi tramite modulazione proattiva (`set_current` / `stop` / `start`). In `EvClimateHub` (`startPolling()` / `stopPolling()`), un timer dedicato `_wallboxFastTimer` (`.unref()`, pulito da `stopPolling()` per conformità `#244`) esegue `syncAbbChargerSync()` ogni **`20s`** solo quando `wallboxState.connected && wallboxState.isCharging` (con single-flight lock `abbSync`) e `abb-wallbox.provider.js` aggiorna `currentLimitA` dal campo live `adjustCurrent`.

---

## 3. Volvo EX30 (`src/ev-climate-hub.js`)
- **Protocollo**: **Volvo Cars Energy API v2** (`/energy/v2/vehicles/{vin}/state`) + **Connected Vehicle API v2** (`/connected-vehicle/v2/vehicles/{vin}/...`) + **Location API v1**.
- **Autenticazione**: OAuth2 PKCE su `https://auth.volvocars.com/realms/volvocars/protocol/openid-connect/token` + header `vcc-api-key`.
- **Gestione Scadenza Breve & Quota 10k/giorno (`#76`, `#228`)**: I token Volvo hanno durata breve (~5 minuti) e senza `offline_access` sul Developer Portal il `refresh_token` di sessione ha durata massima 1 ora. Il polling automatico usa cadenza adattiva (**3 minuti** a riposo / **2 minuti** in carica **o in viaggio**) con cache di 6 ore sugli endpoint statici (`capabilities`, `vehicleDetails`) restando intorno a ~4.320 req/giorno (< 10.000/giorno).
- **Endpoint `/engine-status`, Rilevamento Multi-Segnale & Presenza Domestica `isAtHome` (`#228`)**:
  - Interroga in parallelo `GET /connected-vehicle/v2/vehicles/{vin}/engine-status` (scope `conve:diagnostics_engine_status`).
  - `_computeVolvoDerivedState()` (`src/providers/volvo-ex30.provider.js`, sul prototype di `EvClimateHub`) determina in modo deterministico `isCharging`, `cableConnected`, `isDriving`, `isAtHome` e `vehicleState` (`'charging' | 'plugged' | 'driving' | 'parked'`):
    - **`driving`**: attivo solo se non collegata/in carica, combinando `engineStatus === 'RUNNING'`, incremento odometro (`odoKm > prevOdoKm`), spostamento GPS `>= 100 m` (`haversineMeters`) e isteresi di movimento recente (`5 min` se motore non `STOPPED` e auto non bloccata).
    - **`isAtHome`**: `true` se Wallbox ABB connessa/in carica; altrimenti confronta la posizione GPS con `HOME_LAT` / `HOME_LON` (solo variabili d'ambiente, **nessuna coordinata hardcoded**) entro `150 m`; altrimenti `null`.
  - Propaga `engineStatus`, `isDriving`, `vehicleState` e `isAtHome` su SSE `volvo:state_changed` e sul Pin `#57` (`src/spatial-engine.js`, con fallback `true` su SSE/Pin per retrocompatibilità e `null` su REST `/api/ev-climate/status`).

---

## 4. Meross Cloud (`src/meross-energy.js`)
- **Protocollo**: Broker MQTT Cloud Meross tramite libreria `meross-cloud`.
- **Funzionalità**: Lettura potenza istantanea (`W`), tensione (`V`), corrente (`A`) e storico kWh giornaliero di tutte le prese smart domestiche.

---

## 5. Philips Hue & Parco Telecamere (`src/hue-local.js`, `src/security-system.js`)
- **Philips Hue Bridge (LAN CLIP v2 & v1)**:
  - **Protocollo**: REST HTTPS su porta 443 tramite endpoint CLIP v2 (`https://<bridge-ip>/clip/v2/resource/...`) con header `hue-application-key` e fallback resiliente su REST v1 HTTP (`http://<bridge-ip>/api/<key>/...`).
  - **Zero Latenza & Funzionamento Offline**: Tutte le operazioni viaggiano direttamente via rete locale Ethernet/Wi-Fi su `192.168.1.18` con tempo di risposta < 15ms e totale indipendenza da internet e dal cloud esterno.
  - **Scene Native, Palette Colori & Capability `color` (`#147`)**: Sincronizzazione automatica delle 43+ scene native memorizzate nel Bridge per ciascuna Stanza (Salone, Studio, Camera da letto, Cucina, Corridoio) e Zona (Giunone, Eglo), rilevamento dinamico delle lampade Multicolor (`HueLocalManager.isColorCapableLight` / `capabilities.color` v1+v2) rispetto a White / White Ambiance, conversione CIE 1931 ($xy$)/Kelvin ↔ HEX CSS (`colorHex`) e selettore RGB a swatch + spettro continuo con throttling locale in `public/js/device-sheet.js` verso `POST /api/hue/color`.
  - **Modalità Dinamica (Dynamic Palette)**: Recall scene con azione `dynamic_palette` per far variare morbidamente e continuamente i colori tra le lampade nel tempo.
  - **Effetti Dinamici Firmware**: Supporto nativo ai 10 effetti speciali calcolati dal microcontrollore delle lampade: `candle` (candela oscillante), `fire` (caminetto caldo), `prism` (arcobaleno), `sparkle` (luccichio stellare), `opal`, `glisten`, `underwater`, `cosmos`, `sunbeam`, `enchant` e disattivazione con `no_effect` (con meccanismo di throttling anti-rate-limit 429 a 60ms).
  - **Stream Push SSE `/eventstream/clip/v2` & Sensore Corridoio (Pin #8)**: Connessione persistente HTTPS Server-Sent Events verso il Bridge Hue per ricevere a latenza zero (`< 50ms`) gli aggiornamenti di movimento (`/sensors/8`), luminosità ambientale Lux (`/sensors/9`) e temperatura (`/sensors/10`), pubblicando `sensor:motion`, `sensor:lux` e `sensor:temperature` su `eventBus`. Alimenta la **Scia Luminosa Notturna Antiriflesso** (2000K al 5-10% in fascia 23:00-06:30 solo al buio), il trigger Sentinella Fuori Casa (`src/security-system.js`) e il push real-time verso la UI (`GET /api/events/stream`, `GET /api/hue/sensor`, `POST /api/hue/sensor/config`).
  - **Controllo Vocale Bilingue**: Dizionario semantico in `src/assistant.js` che associa indifferentemente comandi in italiano (*"metti scena tramonto nella savana in salone"*, *"effetto candela"*, *"fioritura primaverile"*, *"scena lettura"*) e titoli in inglese registrati nell'app Hue (*"Savanna sunset"*, *"Spring blossom"*, *"Read"*).
- **TP-Link Tapo C200 / C210**: Controllo PTZ e notifiche movimento tramite protocollo **ONVIF** (porta 2020) + API nativa Tapo; flusso video **RTSP** (`:554/stream1` e `stream2`) convertito in WebRTC/MSE tramite motore integrato `go2rtc` (porta 1984, < 0.3s latenza); visualizzazione immersiva via Modal Teatro / Maxi-Player a schermo intero ([`public/js/camera-theater.js`](../public/js/camera-theater.js)) con D-Pad ONVIF, memorizzazione preset e snapshot ad alta risoluzione.
- **GHB BABY6T 2K (CloudEdge / Meari)**: Baby monitor su rete locale (`192.168.1.75`), controllo brandeggio ed eventi tramite **ONVIF** su porta **8000**, flusso video **RTSP** su porta **8554** con canale 2K nativo (`/Streaming/Channels/101`), integrato in `go2rtc` con stream key `baby_francesco` e mappato sul pin spaziale `#42` (Camera da letto / Culla Francesco).

---

## 6. Google AI Gateway & Gemini Multimodal API (`src/ai-gateway.js`, `src/gemini-vision.js`)
- **Catalogo Modelli Centralizzato**: `gemini-3.8-flash` (`fast`, default globale), `gemini-3.8-flash-lite-preview` (`lite`, fallback), `gemini-4-argon` (`reasoning`), `gemini-robotics-er-2-preview` (`spatial`), `gemini-3.8-flash-tts` (`tts`) e `gemini-embedding-001` (`embedding`).
- **Rate-Limiter & Quote Free Tier**: Tracciamento per modello delle chiamate al minuto (**RPM**) e giornaliere (**RPD**, reset a mezzanotte `Europe/Rome`) persistito su TiDB `kv_store` (`ai-gateway-usage-YYYY-MM-DD`), con downgrade automatico a `lite` o errore HTTP `429` a esaurimento quota.
- **Guardrail Deterministici Hardware (`validateHardwareAction`)**: Clamp temperatura clima `[15.0°C, 23.5°C]`, clamp amperaggio EV `[6A, maxAmps]`, blocco azioni critiche (`volvo:unlock`, `door:unlock`, `alarm:disarm`, `power:override`) senza `humanConfirmed: true` e anti-spam cooldown su TTS/Vision con pubblicazione eventi `ai:guardrail_blocked` su `eventBus`.
- **Autenticazione & Vision On-Demand**: Chiave `GEMINI_API_KEY` da `.env` o TiDB `kv_store` (`gemini-api-key`). `gemini-vision.js` delega a `aiGateway.generateText` per analizzare i frame JPEG catturati da `go2rtc`.
- **Endpoint**: `GET /api/ai/status`, `POST /api/ai/tts/test`, `GET /api/events/recent`.

---

## 7. Stampante Laser Wi-Fi Pantum P2500W (`src/pantum-printer.js`)
- **Protocollo**: **IPP 2.0 (Internet Printing Protocol, RFC 8010/8011)** su porta TCP `631` (`/ipp/print` con fallback `/` e `/ipp`) + fallback HTTP Embedded Web Server (EWS).
- **Client Nativo**: Implementazione binaria pura in Node.js (`Get-Printer-Attributes` op `0x000B`) senza dipendenze esterne, con estrazione di `printer-state`, `printer-state-reasons`, `marker-levels`, `marker-names`, `printer-make-and-model` e `printer-up-time`.
- **Auto-Discovery & Persistenza**: Scansione rapida sulla subnet locale (`:631`) e salvataggio configurazione su TiDB Cloud `kv_store` (`pantum-printer-config`) con fallback locale `pantum-config.json` (escluso da git).
- **Endpoint & UI**: `/api/printer/status`, `/api/printer/config`, `/api/printer/discover`, `/api/printer/refresh`; Pin `#43` in `Camera da letto` (`microZone: studio_focus`), drawer dedicato (`public/js/device-sheet.js`), card in Amministrazione (`public/js/admin.js`) e query vocali in `src/assistant.js`.

---

## 8. Elettrodomestici LG ThinQ Connect (`src/lg-thinq.js`)
- **API Ufficiale**: `https://api-eic.lgthinq.com` (regione `IT`) autenticata con **Personal Access Token (PAT)** (`LG_THINQ_PAT` in `.env` e cifrato AES-256-GCM su TiDB `kv_store` `lg-thinq-config`) + `x-api-key` ufficiale ThinQ Connect.
- **Dispositivi Censiti**:
  - **Lavastoviglie (`DEVICE_DISH_WASHER`, modello `D0211`, Pin `#31`)**: programma attivo, tempo residuo, stato porta (`OPEN`/`CLOSE`), avviso brillantante (`rinseRefill`).
  - **Asciugatrice (`DEVICE_DRYER`, modello `RC90U2_WW`, Pin `#44`)**: stato ciclo, tempo residuo e comandi operativi remoti (`START`, `STOP`, `POWER_OFF`, `WAKE_UP`) quando `remoteControlEnabled` è attivo.
- **Resilienza**: gestione nativa HTTP `416` (`code: "1222"`, *Not connected device*) come stato `Spenta / Standby` senza generare falsi errori.
- **Endpoint & UI**: `/api/thinq/status`, `/api/thinq/refresh`, `/api/thinq/config`, `/api/thinq/control`, `snapshot.thinq` in `/api/home`, drawer (`public/js/device-sheet.js`), card in Amministrazione (`public/js/admin.js`) e comandi vocali in `src/assistant.js`.

---

## 9. Purificatore Dyson HP11 (`src/dyson-purifier.js`)
- **Autenticazione & Provisioning**: Flusso OTP MyDyson Cloud (`appapi.cp.dyson.com/v3/userregistration/email/auth` + `verify`) e lettura `/v2/provisioningservice/manifest` con decifratura AES-256-CBC di `localCredentials`. Token e password MQTT locale sono persistiti cifrati su TiDB `kv_store` (`dyson-config`) e `dyson-config.json` (gitignored).
- **Controllo & Telemetria MQTT Locale**: Connessione diretta al broker MQTT del purificatore sulla porta `1883` (`<productType>/<serial>/status/current` e `/command`, `keepalive: 15s`, `reconnectPeriod: 10s`), con auto-discovery LAN, **auto-reconnect on-demand (`ensureConnected()`)** e **retry automatico** su errore di pubblicazione (`sendControl()`). Espone PM2.5, PM10, VOC, NO2, temperatura (°C), umidità (%), durata residua filtri e protocollo `527E` completo: `fpwr`, `hmod`/`hmax` (riscaldamento + target °C, accensione implicita da spento), `fdir` (flusso `front`/`diffused`), `osal`/`osau` (angolo `45°/90°/180°/350°`), `sltm` (timer `OFF`/`15..120m`), `auto`, `nmod`, `oson`, `fnsp` con **aggiornamento ottimistico immediato** dello stato locale (`#337`, `#339`).
- **Endpoint & UI**: `/api/dyson/status`, `/api/dyson/refresh`, `/api/dyson/control`, `/api/dyson/auth/start`, `/api/dyson/auth/verify`, `snapshot.dyson` in `/api/home`, Pin `#13` arricchito (`src/spatial-engine.js`, `public/js/floorplan.js`), drawer (`public/js/device-sheet.js`), card OTP in Amministrazione (`public/js/admin.js`) e assistente vocale (`src/assistant.js`).

---

## 10. Router Iliadbox / FreeboxOS API v16 (`src/iliadbox-client.js`)
- **Protocollo & Autenticazione**: API locale FreeboxOS `v16` su `ILIADBOX_HOST` (`http://192.168.1.254` di default) con flusso challenge-response `HMAC-SHA1(ILIADBOX_APP_TOKEN, challenge)` (`GET /api/v16/login/` + `POST /api/v16/login/session/`), invio header `X-Fbx-App-Auth` e rinnovo automatico sessione su HTTP `403` / `auth_required`.
- **Sensore Presenza LAN**: Polling periodico (default `20s`) su `GET /api/v16/lan/browser/pub/` con mappatura dei MAC address residenti salvata esclusivamente su TiDB (`iliadbox-presence-config`, mai nel codice) e isteresi anti-flap `awayGraceSeconds` (default `120s`) prima di emettere `presence:changed` su `eventBus`.
- **Endpoint**: `GET /api/presence`, `GET /api/admin/iliadbox/devices`, `POST /api/admin/iliadbox/config`.

---

## 📲 Telegram Bot API & Web Push (VAPID)
- **Telegram Bot API (`src/telegram-bot.js`)**: polling HTTPS REST su `api.telegram.org/bot<TOKEN>/getUpdates`, `sendMessage`, `sendPhoto` (multipart nativo) e `answerCallbackQuery`. Token da `TELEGRAM_BOT_TOKEN` o TiDB `telegram-config`; accesso consentito esclusivamente ai `chat_id` in whitelist (`TELEGRAM_ALLOWED_USERS` o abbinati via `/start auth_<token>`).
- **Web Push PWA (`src/web-push-manager.js`, `public/sw.js`)**: protocollo Web Push RFC 8030 / VAPID tramite libreria `web-push`, chiavi VAPID auto-generate e persistite in TiDB (`web-push-vapid-keys`), endpoint `GET /api/push/vapid-public-key`, `POST /api/push/subscribe`, `POST /api/push/unsubscribe`, `GET/POST /api/notifications/config`, `POST /api/notifications/test`, `POST /api/telegram/pairing-link` e `GET/POST/DELETE /api/security/pet-refs`.

---

## 📬 Gmail REST API v1 Multi-Account (`src/gmail-hub.js`, `src/delivery-billing-parser.js`)
- **OAuth2 Condiviso**: riuso credenziali Google (`GOOGLE_AUTH_CLIENT_ID`, `GOOGLE_AUTH_CLIENT_SECRET`, `/api/auth/google/callback`) con `state` dedicato `gmail_sync:alex` e `gmail_sync:cinzia`, scope `https://www.googleapis.com/auth/gmail.modify` + `userinfo.email` (e `calendar.events` solo su `alex`). Lo scope `gmail.modify` abilita sia la lettura sia lo spostamento nel Cestino (`POST /gmail/v1/users/me/messages/{id}/trash`, recuperabile per 30 giorni) controllato da `gmailSync.trashOnRead` e verificato tramite `hasMailModifyAccess()`.
- **Query Privacy, Finestra 45 Giorni & No-Persistence**: filtraggio lato Gmail API (`(${GMAIL_PRIVACY_QUERY}) newer_than:45d`) su mittenti/oggetti di spedizioni e utenze extra-Dolomiti; i corpi email vengono elaborati solo in RAM tramite `aiGateway` (`mail_parsing` / `mail_pdf_parsing`) e mai salvati su DB.
- **Endpoint**: `GET /api/mail/oauth/start`, `POST /api/mail/oauth/disconnect`, `GET /api/mail/status`, `GET /api/mail/deliveries`, `GET /api/mail/bills`, `POST /api/mail/bills/:id/status`, `POST /api/mail/sync`.

---

## 🎬 Gemini Temporal Vision Multi-Frame (`src/gemini-vision.js`, `src/go2rtc-manager.js`)
- **Gateway AI (`src/ai-gateway.js`)**: chiamate strutturate `generateJSON({ role: 'fast', taskName: 'temporal_vision:<camId>' })` con sequenza multi-frame (`T=0.0s..+4.8s`) e guardrail hardware `camera:vision` per i trigger automatici ONVIF/SSE.
- **Endpoint**: `POST /api/camera/:id/analyze` (con `{ temporal: true, frameCount, intervalMs }`), `POST /api/camera/:id/analyze-sequence` e alias `POST /api/camera/:id/analyze-temporal`.

### Assistente Vocale & Audio Multimodale (`#4`)
- **Endpoint**: `POST /api/assistant` e alias `POST /api/assistant/command` (payload `{ command | message | text, humanConfirmed }`), più `POST /api/assistant/audio` (`{ audioBase64, mimeType, prompt, humanConfirmed }`) orchestrato tramite `aiGateway` (`role: 'fast'`).

### Controllo Vocale Scene & Luci Philips Hue (`#39`)
- **Endpoint**: `GET /api/hue/voice-catalog` (stanze, scene, luci, effetti live), `POST /api/hue/color` (colore `colorName`/`hex`, temperatura `kelvin` e `brightness`) e `POST /api/google/fulfillment` (Google Home Smart Home `SYNC` per `action.devices.types.SCENE` e `EXECUTE` `ActivateScene`).

### Philips Hue Play HDMI Sync Box 4K (`src/hue-sync-box.js`, `#196`, `#204`)
- **Protocollo Locale HTTPS (`/api/v1`)**: connessione diretta su porta `443` (`rejectUnauthorized: false` per certificato locale Signify, Bearer Token e timeout `4000ms`), configurata tramite variabili d'ambiente `HUE_SYNC_BOX_IP` e `HUE_SYNC_BOX_TOKEN` (nessun segreto nel repo; stato graceful `configured: false` se assenti).
- **Topologia Elettrica Presa TV `#22` & Soglie Reali (`#204`)**: alimentata dalla ciabatta controllata da `Presa televisione (#22)` insieme a `TV 1 (#23)`, `Google TV Streamer (#24)`, `TV 2 (#25)` e `Samsung Soundbar (#50)`. Se `#22` è `OFF`, `getEnrichedMapState()` propaga `isOn: false`, `online: false` e `poweredOffByPlug: true` (`syncTvActive: false` su `Area Cinema`) e `Modalità Cinema` blocca l'esecuzione prima di spegnere Giunone. Le soglie di prossimità su `#22` sono `>= 50W` (TV ON) e `< 28W` / `isOn === false` (TV OFF / auto-stop Sync Box).
- **Polling & Push SSE**: `HueSyncBoxManager` esegue polling ogni `30s` su `GET /api/v1` emettendo `hue_sync:state_changed` su `EventBus` (inoltrato su `/api/events`) a ogni cambio stato (`syncActive`, `mode`, `hdmiSource`, `brightness`, `intensity`, `online`).
- **Endpoint API**: `GET /api/hue-sync/state` (`?refresh=1` per refresh live) e `POST /api/hue-sync/control` (`syncActive`, `mode` `video|music|game|powersave|passthrough`, `intensity` `subtle|moderate|high|intense`, `brightness` `0..200`, `hdmiSource` `input1..input4`) con validazione `400` / offline `503` e sanitizzazione token negli errori.

### Samsung Smart TV Locale (`src/samsung-tv-local.js`, `#237`)
- **Integrazione 100% Locale (Tizen `:8001/:8002` + Wake-on-LAN)**: nessuna dipendenza cloud e nessun token in scadenza, pensata per gestire la TV come display principale di **Google TV Streamer (`HDMI1`)**. Configurata via `SAMSUNG_TV_IP`, `SAMSUNG_TV_MAC` e `SAMSUNG_TV_TOKEN` in `.env` (token WebSocket one-time salvato cifrato AES-256 su TiDB `kv_store`: `samsung-tv-local-config`).
- **Telemetria & Controlli Sicuri**:
  - Polling `20s` su `http://<ip>:8001/api/v2/` (in standby profondo la porta `:8001` è chiusa → stato normalizzato `standbyMode: true`, `isOn: false`, `lastError: null`).
  - `setPower(true)` invia magic packet **Wake-on-LAN** UDP porta `9`; `setPower(false)` invia `KEY_POWER` su `wss://<ip>:8002` **solo se la TV è accesa** (`isOn === true`).
  - `switchToGoogleTv()` invia `KEY_HDMI1` (o WoL se spenta).
- **Endpoint API & SSE**: `GET /api/samsung-tv/state` (`?refresh=1`), `POST /api/samsung-tv/control` (`power`, `key`, `switchToGoogleTv`, `pair`), evento SSE `samsung_tv:state_changed`.

### Samsung Soundbar HW-QS750F & Samsung TV (`src/samsung-soundbar.js`, `src/smartthings.js`, `#202`, `#225`)
- **Architettura Ibrida Locale + SmartThings Cloud**:
  - **Locale (Tizen + Chromecast)**: configurata via `SAMSUNG_SOUNDBAR_IP` in `.env`; polling `30s` su Tizen HTTP `:8001/api/v2/`, Eureka `:8008/setup/eureka_info` e `castv2-client` `:8009` (`volumePct`, `muted`, `castingApp`, `soundbar:state_changed`).
  - **SmartThings API (`api.smartthings.com`, `#225`)**: autenticazione **OAuth2 Authorization Code** con **single-flight rolling refresh mutex** e token cifrati AES-256 su TiDB (`kv_store`: `smartthings-config`), più fallback **PAT (`SMARTTHINGS_TOKEN`, scadenza 24h)**. Configurata via `SMARTTHINGS_CLIENT_ID`, `SMARTTHINGS_CLIENT_SECRET`, `SMARTTHINGS_REDIRECT_URI`, `SMARTTHINGS_TOKEN`, `SMARTTHINGS_TV_DEVICE_ID`, `SMARTTHINGS_SOUNDBAR_DEVICE_ID` (zero segreti nel repo).
- **Auto-Discovery Capability & Profili Cinema/Notte**:
  - `discoverDevices()` (`GET /v1/devices`) mappa dinamicamente le capability reali esposte da **Samsung TV (`Pin #52`)** (`switch`, `custom.picturemode` / `samsungvd.pictureMode`, `samsungvd.mediaInputSource`, `audioVolume`, `audioMute`) e **Samsung Soundbar (`Pin #50`)** (`switch`, `audioVolume`, `audioMute`, `custom.soundmode` / `samsungce.soundMode`, `samsungvd.audioInputSource`, `execute` OCF per Night Mode, Voice Enhancement e Woofer Level).
  - **Sinergia Cinema & Fascia Serale (`>= 22:30`)**: `onCinemaEnter()` applica Sound Mode immersivo (`Surround`) e `Filmmaker Mode` (con fallback `Movie`) sulla TV; dopo le `22:30` (`Europe/Rome`) attiva automaticamente **Night Mode + Voice Enhancement**; `onCinemaExit()` ripristina lo stato precedente.
  - **Spegnimento Coordinato**: `coordinatedEntertainmentShutdown()` spegne via software TV + Soundbar + Hue Sync Box su *Buonanotte*, *Fuori Casa* (`away`) o UI.
- **Endpoint API**:
  - `GET /api/soundbar/state`, `POST /api/soundbar/control` (locale + DSP SmartThings).
  - `GET /api/smartthings/status`, `GET /api/smartthings/discover`, `GET /api/smartthings/oauth/url`, `GET /api/smartthings/oauth/callback`, `POST /api/smartthings/config`, `POST /api/smartthings/tv/control`, `POST /api/smartthings/shutdown`.
  - Eventi SSE su `/api/events/stream`: `soundbar:state_changed`, `smartthings:tv_state_changed`, `smartthings:soundbar_state_changed`.

### Twinkly Local REST API (`/xled/v1/*`, `src/twinkly-local.js`, `#233`)
- **Integrazione 100% Locale HTTP (`porta 80`)**: nessuna dipendenza cloud; configurata tramite `TWINKLY_TREE_IP` e `TWINKLY_ENABLED` in `.env` (stato graceful `configured: false` se assenti; nessun IP, MAC, UUID o token esposto nel codice o negli errori).
- **Autenticazione Challenge-Response & Single-Flight Mutex**: flusso `POST /xled/v1/login` (`challenge` random 32 byte Base64) → `POST /xled/v1/verify` (`X-Auth-Token` + `challenge-response`), con rinnovo preventivo prima della scadenza (`~14400s`) e retry automatico su HTTP `401`.
- **Controllo RGBW & Effetti**: lettura stato (`/xled/v1/gestalt` filtrato senza `mac`/`uuid`/`hw_id`, `/xled/v1/fw/version`, `/xled/v1/led/mode`, `/xled/v1/led/out/brightness`, `/xled/v1/led/color`, `/xled/v1/movies`), controllo `ON/OFF`, luminosità `0–100%`, selezione movie (`/xled/v1/movies/current`) e colore statico **RGBW** (incluso canale Bianco Caldo `W` `0–255`), con polling `30s`, timeout `2500ms` e pubblicazione SSE `twinkly:state_changed`.
- **Endpoint API**: `GET /api/twinkly/state` (`?refresh=1`) e `POST /api/twinkly/control` (`on`, `isOn`, `mode`, `brightness`, `color`, `movieId`, `cinemaPolicy`, `seasonalEnabled`, `cinemaIncluded`).
- **Coinvolgimento opzionale in Modalità Cinema (`#240`)**: flag `cinemaIncluded` (default `true`, persistito su TiDB `twinkly_cinema_included`, esposto in `snapshot.twinkly` di `GET /api/home`). Se `false`, `onCinemaEnter()`/`onCinemaExit()` non eseguono alcuna azione (`reason: 'excluded'`, nessuna chiamata al dispositivo e nessuno snapshot), quindi l'albero viene ignorato da `activateMicroZone('cinema_tv')`, `deactivateCinemaMode()`, `checkProximityReflexTick()` e `shutdownEntertainmentArea()`. Si imposta da **Amministrazione → Sistema & DB → Albero di Natale (Pin #51) & Modalità Cinema**.

### Google Smart Home Actions & Nest Caster (`#14`)
- **OAuth2 & Webhook**: `GET /api/google/oauth/authorize`, `POST /api/google/oauth/token` (Account Linking TiDB `google-home-oauth`) e `POST /api/google/fulfillment` (`SYNC`, `QUERY`, `EXECUTE`, `DISCONNECT` per Bosch, Volvo EX30, Wallbox ABB, Telecamere e Scene Hue).
- **Nest Caster**: `GET/POST /api/nest/config` (IP statici, preset jingle, Follow-Me, protezione sonno) e `POST /api/nest/speak` (Pre-Roll + TTS).

### Centro Notifiche Intelligente (`#78`)
- **Endpoint**: `GET /api/notifications/feed` (`filter=unread|attention|mail|automation|archive|all`), `POST /api/notifications/read-all`, `POST /api/notifications/:id/read`, `DELETE /api/notifications/:id`, `POST /api/notifications/:id/package-received` e `POST /api/mail/deliveries/:id/received`.

### Annunci Rientro Google Nest (`#80`)
- **Chime HTTPS & Config**: `POST /api/nest/speak` supporta `chimePreset`; `GET/POST /api/nest/config` gestisce `welcomeAnnouncementsEnabled`, `welcomeRoom` e `welcomeChimePreset`. In produzione dietro Caddy, `APP_URL` viene usato per servire `/sounds/*.wav` in HTTPS al Nest LAN.

### Voce Gemini TTS per Google Nest (`#82`)
- **Synthesize & Cast**: `POST /api/nest/speak` e `GET/POST /api/nest/config` supportano `ttsEngine` (`gemini` | `google_classic`), `voiceName` (`Aoede`, `Kore`, `Leda`, `Zephyr`) e `styleInstruction`/`voiceStyle`, con cache `.wav` in `public/audio/tts/` servita su `APP_URL/audio/tts/...`.

### Google Calendar API v3 — Account Alex (`#110`)
- **OAuth2 & Endpoint**: riusa il client `google-drive-oauth` di `GmailHub` con scope `https://www.googleapis.com/auth/calendar.events` solo su `alex`. Endpoint protetti in `src/routes/mail-notifications.routes.js`: `GET /api/calendar/status`, `GET /api/calendar/events`, `POST /api/calendar/sync`, `POST /api/calendar/config` e `POST /api/calendar/from-mail`.

### Canale Email SMTP & `PowerOutageWatchdog` (`#115`, fix `#236`)
- **Configurazione `.env` & Endpoint**: `EmailSender` (`src/email-sender.js`) legge `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` e `ALERT_EMAIL_TO` (fallback `ALLOWED_GOOGLE_EMAILS`) senza mai esporre la password via API. Endpoint protetti: `GET /api/power-watchdog/status`, `POST /api/power-watchdog/config`, `POST /api/power-watchdog/test-email`.
- **Probe TCP Attivi LAN (`30s`, `#236`)**: `_collectProbeSnapshot()` esegue esclusivamente probe TCP diretti ogni `30s` (3 check = ~90s con isteresi default) su Iliadbox (`host:port`, senza fallback temporale stale da 150s), Hue Bridge (`:80`/`:443`, mai bypassato da `sseConnected` half-open) e telecamere LAN (`Map`, `Array` o plain `Object`, porta `rtspPort || 554`, deduplica `ip:port`; esclusa `:56800` Haier). La connessione Cloud MQTT Meross (`isConnected`) è esclusa dal conteggio nodi 230V e il carico casa legge `totalWatts ?? totalPowerW`. Gli avvisi blackout/ripristino usano `force: true` su `Notifier` con fallback diretto su `emailSender.sendAlertEmail()`.

### Diario Giornaliero Volvo EX30 — Geocoding, Google Maps & Routing (`src/trips-geo-service.js`, `#227`, `#256`)
- **Dual-Engine Mappa & Geocoding**:
  - **Google Maps JS + Google Geocoding API (`#256`)**: se configurata `GOOGLE_MAPS_API_KEY` (in `.env` o da *Amministrazione → Mobilità EV*, salvata cifrata AES-256-GCM su TiDB `kv_store`: `volvo-maps-config`), usa Google Geocoding come resolver primario e Google Maps JS (`Scura`, `Chiara`, `Satellite`) con fallback automatico su Leaflet/OSM in caso di errore chiave. `server.js` imposta `Referrer-Policy: strict-origin-when-cross-origin` per supportare le restrizioni HTTP Referrer.
  - **Fallback OpenStreetMap Nominatim / Photon & Tile OSM**: provider gratuito senza API key (Nominatim rate-limited `1050ms`, Photon fallback, retry senza civico) e tile `tile.openstreetmap.org` con filtro CSS dark (`.leaflet-tile-pane`).
  - **Cache TiDB Cloud (`kv_store`: `volvo-trips-geocode-cache`)**: ogni indirizzo è geocodificato una sola volta e persistito cifrato AES-256-GCM su TiDB (negative cache 7 giorni), senza mai scrivere indirizzi o coordinate sul filesystem locale.
  - **OSRM (`router.project-osrm.org`)**: calcolo percorso stradale GeoJSON (`overview=simplified`) con cache LRU in RAM (500 tratte) e fallback automatico a linea diretta in caso di timeout/offline.
- **Endpoint API**: `GET /api/ev-climate/volvo/trips/calendar`, `GET /api/ev-climate/volvo/trips/daily`, `GET /api/ev-climate/volvo/trips/daily/route`, `GET/POST /api/ev-climate/volvo/trips/maps-config`.

### Comfort Boost Vocale & Routine Google Home (`#138`)
- **Endpoint Protetto `POST /api/assistant/comfort-boost`**: accetta `{ intent: 'cold'|'hot', room?, deltaC?, text?, humanConfirmed? }` e delega a `handleComfortBoost()` (`src/assistant.js`) con risoluzione stanza a cascata, rispetto dei guardrail `ai-gateway`, estensione override `45–60 min` su `ClimateOptimizer` ed evento `climate:manual_override` su `EventBus`.

### Google Smart Home Cloud-to-Cloud (`#154`)
- **OAuth 2.0 Account Linking & Webhook (`src/google-smarthome.js`, `src/routes/google-smarthome.routes.js`)**:
  - `GET /oauth/google-smarthome/authorize`: valida `client_id`, `response_type=code` e `redirect_uri` ufficiali Google (`oauth-redirect*.googleusercontent.com/r/<GOOGLE_SMARTHOME_PROJECT_ID>`), verifica la sessione `home-smart-os` (con ripresa automatica post-login via cookie `smarthome_return_to` in `public-auth.routes.js`) ed emette `authorization_code` monouso (TTL 5 min).
  - `POST /oauth/google-smarthome/token`: scambia `authorization_code` / `refresh_token` e persiste i token cifrati AES-256-GCM su TiDB (`google-smarthome-tokens`).
  - `POST /api/google-smarthome/fulfillment`: montato prima di `auth.middleware()` e protetto da Bearer Token dedicato, gestisce `SYNC`, `QUERY`, `EXECUTE` (`ActivateScene` -> `handleComfortBoost` per Routine Google Home *"Ho freddo"* / *"Ho caldo"*, `ThermostatTemperatureSetpoint` -> Bosch CT200 con guardrail `19.0–21.0°C`, `Cameretta >= 19.5°C` ed esclusione `Bagno Alex zn6`) e `DISCONNECT`.
  - **Bridge Google HomeGraph & Script Editor (`#391` — `src/google-homegraph.js`, `src/nessino-bridge.js`)**:
    - Client REST v1 nativo con JWT RS256 firmato via `crypto` (zero nuove dipendenze npm) e cache in-memory dell'access token OAuth2 (`scope: https://www.googleapis.com/auth/homegraph`, refresh automatico a `<120s` dalla scadenza), configurato tramite `GOOGLE_SERVICE_ACCOUNT_PATH` con fallback graceful su file mancante o HTTP `403`.
    - Espone **5 dispositivi virtuali** nella stanza `Bridge Home OS` con `willReportState: true`: `nessino-bulb-1..4` (`OnOff`) e `nessino-master` (`OnOff`, `Brightness`, `ColorSetting` RGB + `2200K–6500K`).
    - Sincronia bidirezionale verso i 4 bulbi reali IKEA KAJPLATS Matter-over-Thread tramite **3 script YAML** generati da `generateGoogleHomeScripts()` (`powerSync` 16 regole, `colorsAndWhites` 16 regole, `brightness` 10 regole), copiabili con 1 click dalla card Admin `nessino-bridge`.
    - Guardia anti-loop `4000ms` su `handleGoogleExecute` per ignorare gli echi dei `reportState` outbound e API REST protette `/api/nessino/{status,scripts,color,sync}`.
  - **Interruttori Virtuali Google Home (`#156`)**: `SYNC` espone `switch-comfort-cold` (*"Interruttore Comfort Freddo"*) e `switch-comfort-hot` (*"Interruttore Comfort Caldo"*) come `action.devices.types.SWITCH` (`action.devices.traits.OnOff`, `commandOnlyOnOff: true`), selezionabili direttamente sotto *Azioni → Dispositivo* in qualsiasi Routine Google Home; `QUERY` risponde `{ online: true, status: 'SUCCESS', on: false }` e `EXECUTE` `OnOff` (`on: true`) attiva `handleComfortBoost({ allLivedRooms: true })` con annuncio vocale asincrono su Nest (`_announceComfortAsync`).
  - **Spegnimento Switch (`on: false`) & Ripristino Immediato (`#158`)**: in `EXECUTE` `OnOff` con `on: false` su `switch-comfort-cold` / `switch-comfort-hot`, il bridge invoca `climateOptimizer.resetComfortAndRebalance({ reason: 'comfort_reset', source: 'google_smarthome' })` (azzeramento override manuali + `evaluateNow()`), logga su `eventLogger` (`source: 'Google Nest'`) e avvia l'annuncio vocale Nest `_announceComfortAsync(resetRes)`.
  - **Volvo EX30 & Wallbox ABB Terra AC (`#164`)**:
    - `volvo-ex30` (`action.devices.types.AC_UNIT`, `OnOff` + `EnergyStorage` con `queryOnlyEnergyStorage: true` e `energyStorageDistanceUnitForUX: 'KILOMETERS'`): espone batteria % (`SoC`), autonomia in km, stato cavo/ricarica e tempo residuo (`SECONDS`) in `QUERY`, e controlla la pre-climatizzazione (`climatization_start` / `climatization_stop`) via `evClimateHub.controlVolvo()` con annuncio vocale Nest (`_announceComfortAsync`). **Mai** esposto il trait `LockUnlock` / comando `unlock` per sicurezza.
    - `wallbox-abb` (`action.devices.types.CHARGER`, `OnOff` + `EnergyStorage` con `queryOnlyEnergyStorage: false`): supporta sia `OnOff` sia `action.devices.commands.Charge` delegati a `_executeWallboxCharge(shouldCharge)`. Prima di `controlWallbox('start')` applica il **guardrail anti-distacco contatore** verificando `loadBalance.overloadRisk` e `availableWattsForEv = maxBreakerWatts - houseWatts - 300 >= 1380W` (altrimenti blocca con `deviceNotReady` e annuncio Nest) e riducendo eventualmente la corrente con `controlWallbox('set_current', safeMaxAmps)`.
    - `switch-volvo-status` (*"Stato Volvo EX30"*, `action.devices.types.SWITCH`, `OnOff` con `commandOnlyOnOff: true`, senza `roomHint`, `#168`): attivato da Routine Google Home (*"Come sta la Volvo"*, *"Diagnostica Volvo"*), legge i sensori live `evClimateHub.getUnifiedStatus().volvo`, genera tramite `_buildVolvoDiagnosticBriefing()` un briefing sintetico italiano (`<= 195` caratteri per il limite TTS Nest) su SoC, autonomia, ricarica, serratura, porte/finestrini, gomme, tagliando/liquidi e avvisi diagnostici attivi, e lo pronuncia con Leda + `welcome_chime` (`bypassQuietHours: true`).

### GitHub Issues Assistant & Scudo Repository Pubblico (`src/github-assistant.js`, `#213`)
- **Configurazione `.env`**: `GITHUB_TOKEN` (PAT con permesso `Issues: Read and write` sul repo) e `GITHUB_REPO` (`alexvezz87/home-smart-os`).
- **Scudo `sanitizePublicGitHubText(text)`**: redige deterministicamente prima di qualsiasi invio a GitHub IPv4 privati (`[LAN_IP]`), MAC address (`[MAC]`), token (`github_pat_...`, `ghp_...`, `AIza...`, `Bearer ...` → `[REDACTED_TOKEN]`), email (`[EMAIL]`) e codici POD/PDR/VIN (`[REDACTED_ID]`).
- **Operazioni**: `listOpenIssues()`, `createIssue({ title, body, category })` (con mapping automatico alle 6 label ufficiali `type: *` e fallback senza label su `403`/`422`) e `commentOnIssue({ issueNumber, comment })`, invocabili dal tool `githubIssues` di `AIOrchestrator`.
