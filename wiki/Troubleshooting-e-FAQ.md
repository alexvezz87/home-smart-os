# 🩺 Troubleshooting e FAQ

## 1. Volvo EX30: Disconnessione OAuth2 (`Token is not active` / `UNAUTHORIZED`)
- **Causa**: I server Volvo Cars emettono Access Token con validità di 5 minuti e invalidano il Refresh Token se il server non effettua il rinnovo per oltre 30 minuti (es. quando il PC locale va in sospensione).
- **Soluzione in Locale**: Usare il pulsante **"Connetti con Volvo ID (1-Click Automatico)"** nella scheda Volvo EX30 (supportato dal multiplexer HTTP/HTTPS sulla porta 3000).
- **Soluzione Definitiva in Cloud**: Con il server attivo 24/7 su **Google Cloud** e i token salvati su **TiDB Cloud (`db_home_os`)**, il job di rinnovo automatico ogni 3 minuti non si interrompe mai.

---

## 2. Caldaia Bosch EasyControl CT200: Errore Password XMPP su Firmware 05.04+ / Token Scaduto `invalid_grant`
- **Causa**: Sui termostati CT200 aggiornati al firmware `05.04.00+` (HW10), Bosch ha disabilitato la password personale XMPP AES-256 a favore delle API **PointT Cloud** autenticate con **SingleKey ID**. Se il server rimane inattivo a lungo o la sessione scade, il rinnovo cloud può restituire `invalid_grant`.
- **Soluzione**: Accedere all'area **Amministrazione** e cliccare sul pulsante **"Connetti con SingleKey ID"** nel pannello di controllo Caldaia Bosch. Il wizard guidato apre direttamente la pagina ufficiale SingleKey ID nel browser dell'utente (`window.open`), evitando problemi di finestre invisibili del processo server o blocchi restrittivi captcha; una volta completato il login, basta copiare l'indirizzo finale (`com.bosch.tt.dashtt.pointt://app/login?code=...`) e cliccare su **"Verifica & Connetti Caldaia"**. I token vengono rigenerati e memorizzati in modo persistente. In alternativa è disponibile il pulsante opzionale **"Cattura Automatica"**.

---

## 3. Telecamere Tapo e Bridge Hue da Connessione Esterna
- **Causa**: Le telecamere Tapo (`192.168.1.74` e `192.168.1.161`) e il Bridge Hue (`192.168.1.18`) risiedono sulla rete LAN domestica dietro il router **Iliadbox**.
- **Soluzione**: Configurare il tunnel WireGuard nativo della Iliadbox o l'inoltro porte protetto verso il servizio `home-smart-os` su Google Cloud.

---

## 4. Conflitto Esecuzione Concorrente Locale vs Cloud (Token OAuth2)
- **Avviso Critico**: **NON avviare contemporaneamente l'istanza locale e quella cloud**.
- **Causa**: Entrambe le istanze condividono lo stesso database TiDB Cloud (`db_home_os`) e rinnovano autonomamente i token OAuth2. Poiché i provider esterni (in particolare **Volvo Cars API v2**) applicano una politica di rotazione rigorosa del `refresh_token` ad ogni richiesta di rinnovo, l'accesso concorrente di due nodi invalida a catena i token provocando errori `invalid_grant` o `Token is not active`.
- **Raccomandazione Operativa**: Quando si testa l'istanza di sviluppo locale, assicurarsi che l'istanza remota Google Cloud sia fermata o impostata in standby.

---

## 5. Termovalvole Bosch EasyControl CT200: Modifica Setpoint e Override Temporaneo
- **Comportamento Tecnico Bosch CT200**: Quando le zone sono in modalità programma orario (`userMode: "clock"`), la risorsa REST `/zones/{id}/temperatureHeatingSetpoint` è a sola lettura (`writeable: 0`).
- **Soluzione Implementata in `Home Smart OS`**: Per impostare la temperatura desiderata dall'interfaccia, il sistema invia la richiesta all'endpoint `/zones/{id}/clockOverride/temperatureHeating` (autorizzato in scrittura con step 0.5°C nel range 5-30°C) e contestualmente aggiorna `/zones/{id}/manualTemperatureHeating`. Questo consente di regolare immediatamente la temperatura senza rompere la pianificazione oraria programmata sulla caldaia.

---

## 6. Allerte Impianto Caldaia: Pressione Acqua e Batterie Radiatori
- **Pressione Acqua Caldaia Bassa (< 1.0 bar)**: Segnala il rischio di blocco della caldaia a condensazione. Ruotare dolcemente il rubinetto di carico nero sotto la caldaia finché il manometro e l'app indicano 1.2 - 1.5 bar, poi richiuderlo saldamente.
- **Pressione Acqua Alta (> 2.5 bar)**: Sfiatare con l'apposita chiavetta uno o più caloriferi della casa per rilasciare l'eccesso d'acqua e ripristinare il range ottimale.
- **Batterie Termovalvole Scariche**: Ciascuna testa termostatica Bosch è alimentata da 2 pile stilo alcaline AA 1.5V. L'allerta tempestiva segnala quando la batteria scende sotto la soglia di sicurezza prima che la valvola rimanga bloccata in posizione aperta o chiusa.

---

## 7. Osservabilità: Log Rotanti (`logs/`), Timestamp & Pagina "Stato Servizi"
- **Timestamp Terminale & File Giornalieri**: Ogni riga di log console è prefissata con `[DD/MM/YYYY HH:mm:ss.SSS]` (fuso `Europe/Rome`) e salvata in `logs/home-os-YYYY-MM-DD.log` (tutti i livelli) e `logs/errors-YYYY-MM-DD.log` (`warn`/`error`/crash), con retention automatica di `14` giorni (`LOG_RETENTION_DAYS`) e redazione automatica di token/password/API key (`sanitizeForLog`). La cartella `logs/` è esclusa da Git.
- **Diagnostica Rapida (`Stato Servizi`)**: La sezione **Stato Servizi** (`#area-status` nella sidebar sinistra, alimentata da `GET /api/system/status`) mostra lo stato di tutte le integrazioni (`Operativo`, `Degradato`, `Sloggato / Ricollega`, `Offline`), le 36 tacche storiche di uptime e la timeline degli incidenti recenti. I servizi in stato `auth_expired` mostrano un alert prioritario con collegamento diretto all'area **Amministrazione**.

---

## 🌐 Deploy VPS Always Free, WireGuard Iliadbox & Tablet Legacy (`#5`)

1. **Guida rapida VPS + WireGuard Iliadbox (`2f824puh.ibxos.it`)**:
   - In **Iliadbox OS -> VPN Server -> WireGuard**, attiva il server, crea un peer per la VPS e scarica il file `.conf` (impostando `AllowedIPs = 192.168.1.0/24` se vuoi instradare solo la LAN domestica).
   - Imposta in DHCP statico sulla Iliadbox gli IP fissi di **Hue Bridge**, **Telecamere Tapo**, **Baby Monitor**, **Pantum** e **Google Nest** (es. `192.168.1.66` per Camera da letto), e configura il record `A` su **Netsons** per `home.alexsoluzioniweb.it` verso l'IP pubblico della VPS.
   - Sulla VPS, copia `.env` (con `WG_LOCAL_IP` = IP dell'interfaccia `wg0` sulla VPS e `NEST_IPS`), quindi avvia `docker compose up -d`.
2. **Annunci TTS o Cast su Google Nest non raggiungibili via VPN**:
   - mDNS non attraversa i tunnel Layer-3 WireGuard: verifica la mappa IP statici con `GET /api/system/nest-ips` (o aggiornala con `POST /api/system/nest-ips`), assicurati che la porta TCP `8009` del Nest sia raggiungibile dalla VPS e testa con `POST /api/system/nest-announce`.
3. **Tablet Android datati (es. Asus Nexus 7) lenti o con pagina bianca**:
   - `public/js/legacy-kiosk.js` applica automaticamente i polyfill ES2019+ e la classe `legacy-kiosk` su Chrome `< 88` / Android `< 9`. È possibile forzarla manualmente aprendo `?kiosk=legacy` oppure impostando `localStorage.setItem('kiosk_legacy', '1')`.

---

## 🧪 Sviluppo Locale WAMP, Clone DB & Conflitti Telegram (`#71`)

1. **Errore Telegram `409 Conflict` durante i test in locale (`staging`)**:
   - In locale attiva `SANDBOX_MODE=dry_run` oppure spunta **"Disattiva Polling Telegram Locale (Anti-409)"** nella card *"🧪 Ambiente Duale Staging / WAMP Locale (`db_home_os_dev`) & Sandbox (#71)"* in Amministrazione.
2. **Allineamento rapido WAMP `db_home_os_dev` con i dati di produzione**:
   - Avvia WAMP MySQL (`127.0.0.1:3306`) e lancia `npm run db:clone-wamp` (oppure premi **"🔄 Clona Ora da TiDB Cloud a WAMP"** in Amministrazione).

---

## 🛡️ Accesso Kiosk PIN, Rete Esterna & Whitelist Google (`#74`)

1. **Il tastierino PIN non compare da rete esterna (4G/5G) o restituisce `403 KIOSK_LAN_ONLY`**:
   - Comportamento intenzionale di sicurezza (`#74`): il login con PIN Kiosk è abilitato solo su Wi-Fi/LAN domestica (`192.168.1.*`), tunnel WireGuard (`192.168.27.*`) o IP WAN configurati in `HOME_PUBLIC_IP`. Da fuori casa usa **"Accedi con Google (Whitelist)"**.
   - Se il browser di casa esce dietro proxy/NAT con IP WAN pubblico, assicurati che `HOME_PUBLIC_IP` in `.env` contenga l'IP WAN domestico aggiornato.
2. **Dopo un riavvio senza `SESSION_SECRET` / `ENCRYPTION_KEY` le sessioni vengono scollegate**:
   - `AuthManager` genera un segreto effimero casuale ad ogni avvio in assenza di `SESSION_SECRET` o `ENCRYPTION_KEY` in `.env`. Per sessioni persistenti tra riavvii, imposta `SESSION_SECRET` in `.env`.

3. **Token OAuth2 stantii al riavvio del container Docker in `DB_MODE=cloud` (`#73`)**:
   - `syncAndSeed()` in `src/db.js` in modalità `cloud` sovrascrive sempre i file JSON locali del container (`ev-climate-config.json`, ecc.) con il payload cifrato più recente di `db_home_os`, evitando che `docker restart` ricarichi `refresh_token` già ruotati dal layer disco del container.
4. **Errore Volvo `Vehicle does not belong to allowed markets` da VPS US (`#73`)**:
   - `api.volvocars.com` risolve su Azure Front Door (`150.171.0.0/16`): instradare l'intera sottorete `150.171.0.0/16` tramite `wg0` verso la Iliadbox domestica in Italia in `/etc/wireguard/wg0.conf`.
5. **Disconnessioni improvvise `invalid_grant` al rinnovo orario Bosch/Volvo (`#83`)**:
   - Risolto con `startPolling()` idempotente (rimosso il doppio `setInterval` tra `server.js` e `src/ev-climate-hub.js`) e single-flight mutex `_runSingleFlight` su `syncAll()`, `_ensureBoschPointtToken()` e `_volvoGetToken()`, impedendo invii concorrenti dello stesso `refresh_token` a rotazione.
6. **Voce Gemini TTS (`Aoede`) muta su Google Nest Cast dopo il chime (`#86`)**:
   - Gemini TTS produce WAV a `24 kHz` mono con metadati `C2PA` in coda, che `DefaultMediaReceiver` su Chromecast/Nest spesso scarta dopo il chime (`44.1 kHz` stereo).
   - Risolto in `src/ai-gateway.js` (`_stripExtraWavChunks` + `_transcodeWavFileToMp3` via `ffmpeg` -> MP3 `44.1 kHz` stereo `128 kbps` `audio/mpeg`) e in `src/security-system.js` (`announceToNest` usa `player.queueLoad([chimeItem, speechItem])` con `REPEAT_OFF` anziché due `load()` separati).
7. **L'annuncio di benvenuto non parte al rientro (`#87`, `#85`)**:
   - Verifica in Amministrazione (*Google Nest & Smart Home Fulfillment*): se è attivo **"Attendi rilevamento persona su Telecamera Salone"**, la casa attende che la telecamera del Salone rilevi una persona (`IsPeople`) **oppure** l'apertura della **Porta d'Ingresso Shelly** (`handleDoorOpened`, finestra bidirezionale `20s` configurabile in `Finestra porta Shelly ↔ Wi-Fi (s)`), e **sospende** l'annuncio se la telecamera è in **Privacy Mode** (salvo apertura porta Shelly) oppure se si è nella **fascia silenziosa (`20:00 – 08:00`)**. I pulsanti di test in Amministrazione restano sempre utilizzabili a qualsiasi ora.
   - Per diagnosticare il motivo esatto di uno skip o di un'esecuzione (`previous_not_away`, `cooldown`, `quiet_hours`, `camera_privacy_mode`, `not_person_event`, `door_window_opened`, `announced`), attiva in **Amministrazione → Sicurezza & Presenza → Google Nest & Cast TTS** il toggle **"Debug benvenuto nel Centro Notifiche in-app (no Telegram)"** (`welcomeDebugNotificationsEnabled`): gli eventi diagnostici appariranno solo nel feed in-app senza inviare notifiche Telegram, WebPush o email.
8. **Consultazione log storici oltre i 2 giorni su TiDB (`#89`)**:
   - Ogni notte alle `01:00 Europe/Rome` `LogArchiver` esporta i record `activity_logs` più vecchi di 2 giorni in `data/logs-archive/YYYY-MM/audit-YYYY-MM-DD.log` e li rimuove dal DB. In **Amministrazione → Registro Eventi & Audit Log** seleziona **Archivio Giornaliero (.log)** per cercare, consultare o scaricare (`.log`/`.txt`) i file storici.
9. **Sospendere gli alert Sentinella quando entra una persona fidata in casa (`#92`)**:
   - Premi **`🤝 Persona Fidata (fino al rientro)`** direttamente sulla notifica Telegram, sul Centro Notifiche Web UI oppure in **Amministrazione → Sentinella Fuori Casa**. L'accredito sospende ronda AI, analisi Vision e alert movimento fino al rientro a casa di Alex o Cinzia (quando si resetta in automatico). Per azzerare le chiamate AI periodiche della ronda mantenendo solo i trigger da evento reale, imposta l'intervallo Sentinella su **Solo evento (0 AI timer)**.
10. **Volvo EX30: `invalid_scope` con `offline_access` (`#95`) / `Session doesn't have required client`**:
   - **Nota**: I client DCR (`vid-dcr-...`) del Volvo Developer Portal non accettano `offline_access` se non abilitato espressamente sul portale (`invalid_scope`). In `src/ev-climate-hub.js` restano attivi i soli scope `openid` + API Volvo. Se il refresh fallisce con `HTTP 400: Session doesn't have required client`, verificare l'assenza di istanze concorrenti o rigenerare la sessione dal Developer Portal Volvo.
11. **Falsi allarmi Sentinella / Movimento "Fuori Casa" dopo il rientro dei proprietari (`#96`)**:
   - In `src/security-system.js` (`_isCasaAway()` e `initHueSentinel()`), lo stato presenza Wi-Fi Iliadbox (`anyHome === true/false`) ha ora priorità su `this.mode === 'away'`: anche se le telecamere vengono lasciate con obiettivo aperto (`mode: 'away'`), non appena Alex o Cinzia sono connessi al Wi-Fi domestico la casa risulta "A Casa" (`_isCasaAway() === false`) e la Sentinella si arresta. Inoltre in `src/notifier.js` i normali cooldown anti-spam di `camera:vision` / `tts:announce` non generano più notifiche `AI Guardrail Attivato` su Telegram.
12. **Split Haier SmartAir2 bloccati a ventola al minimo dopo avvio ibrido silenzioso (`#215`)**:
   - Il protocollo Haier `:56800` dà precedenza al bit hardware `Quiet (0x04)` (byte 31) rispetto a `fanSpeed` (byte 25): cambiare solo `fanSpeed` senza azzerare `quiet` lasciava la ventola al minimo. Risolto in `src/haier-ac.js` azzerando `quiet = false` ad ogni cambio esplicito di `fanSpeed`, serializzando i comandi per unità (`_cmdChain` con `commandGapMs: 150ms`) e inviando il pre-comando `0x4d02` (`ON`) prima di `0x4d5f` (`setState`) quando lo split parte da spento.

13. **`PowerOutageWatchdog`: mancato rilevamento blackout o assenza email di allerta (`#236`)**:
   - Se un'interruzione di corrente non viene rilevata, verificare che la VPN WireGuard tra VPS e Iliadbox sia attiva e che almeno i nodi 230V locali (Hue Bridge, telecamere LAN) siano configurati. Con il fix `#236` il watchdog esegue probe TCP attivi ogni `30s` ignorando lo stato Cloud MQTT Meross (`isConnected`), i flag SSE `half-open` Hue e il fallback stale Iliadbox, legge `totalWatts` e invia notifiche/email con `force: true` e fallback diretto su `EmailSender`. In **Amministrazione → Watchdog Blackout** è visibile il riepilogo `Nodi 230V: X/Y` e `Iliadbox: OK/OFF` dell'ultimo probe.

14. **Stream persistenti bloccati silenziosamente (*half-open*) su Hue SSE, Telegram Long-Polling, Dyson MQTT o Meross MQTT (`#307`)**:
   - Dopo una micro-disconnessione NAT/VPN/Wi-Fi, una socket TCP può restare apparentemente aperta senza ricevere dati. Con il miglioramento `#307`:
     - **Philips Hue CLIP v2 SSE (`src/hue-local.js`)**: abilita TCP keep-alive (`30s`), aggiorna `lastSseChunkAt` anche sui commenti keep-alive SSE (`: ...`), gestisce `res.on('error')` / `res.on('close')` e verifica ogni `60s` (`checkSseHealth()`) se lo stream è silente da oltre `12` minuti (eseguendo probe HTTP sul Bridge e riavviando lo stream).
     - **Telegram Long-Polling (`src/telegram-bot.js`)**: usa `AbortController` su `getUpdates`, esegue throttling dei log `polling_error` (`60s` sullo stesso codice errore, log immediato al cambio codice) con backoff esponenziale fino a `30s`, e un watchdog ogni `30s` (`checkPollingHealth()`) riavvia il polling se una richiesta resta appesa oltre `60s`, se il loop muore o se non ci sono successi da oltre `5` minuti.
     - **Dyson HP11 MQTT (`src/dyson-purifier.js`) & Meross Cloud MQTT (`src/meross-energy.js`)**: aggiornano `lastMessageAt` ad ogni messaggio/telemetria e, se connessi ma silenti oltre `12` minuti, `checkMqttHealth()` forza la chiusura pulita (`disconnectMqtt()` / `disconnectMeross()`) e la riconnessione (con cooldown `60s` su Meross). Inoltre (`#339`), `DysonPurifierClient.sendControl()` esegue **auto-reconnect on-demand (`ensureConnected()`)** se il socket è caduto e **1 retry automatico** in caso di errore di pubblicazione, evitando errori *"riprova più tardi"* su Google Nest; in `src/google-smarthome.js` gli errori residui restituiscono `{ status: 'ERROR', errorCode: 'offline' }` senza fallire l'intero `EXECUTE`.
     - **Modularità `#244`**: `pause()` su tutti e 4 i moduli cancella ogni timer (`poll`, `reconnect`, `watchdog`) e chiude gli stream/client persistenti senza riconnessioni in background; `resume()` li riattiva in modo pulito.

15. **Prese Meross `mss315` con watt residui dopo lo spegnimento o tagli a cascata del Load Shedding (`#332`)**:
    - Alcune prese Meross `mss315` possono continuare a restituire in `getControlElectricity` l'ultima lettura di potenza in cache per ~`20–30s` dopo `controlToggleX(0, false)`, rischiando di far conteggiare watt fantasma al Load Shedding.
    - Con il fix `#332`:
      - `MerossEnergyService` mantiene una finestra di grazia `turnOffGraceMs` (`25s`, `recentTurnOffAt`) e forza `powerW = 0` / `currentA = 0` ogni volta che `isOn === false` o il relè risulta spento (`getSystemAllData`), escludendo le prese OFF da `getIntelligenceSummary()`, `_computeTotalPowerW()` e `checkMeterGuard()`.
      - `LoadSheddingService` azzera `overloadSinceAt` dopo ogni stacco (richiedendo una nuova finestra completa `cooldown + persistenza`), applica un credito temporaneo `pendingShedCredits` (`45s` TTL → stato `settling_after_shed`) contro telemetria stantia, esegue `nestCaster.speak()` in modo non bloccante e seleziona il taglio minimo con `_orderEligibleForMinimumShed()`.

16. **WebSocket ABB ChargerSync `"login rifiutato"` e protezione carichi domestici (`#375`)**:
    - Il server WebSocket ChargeDot (`wss://abb.api.chargedot.com:18971/ws/login`) richiede il carattere `@` in chiaro nel parametro query `e=` (non `%40`).
    - `buildAbbWsLoginUrl(sid, email)` in `src/providers/abb-wallbox.provider.js` codifica `sid` mantenendo `@` non codificato in `e=`, e `_abbSendWsFrame` effettua **1 solo retry automatico** forzando un nuovo token OAuth + `sessionId` (`forceToken = true`) se il login WS risponde con `code !== 0`.
    - Se la Wallbox resta irraggiungibile o in backoff (`30s → 60s → 120s → 240s → 300s`, badge Admin `Cloud ABB in backoff`), il `LoadSheddingService` **non stacca mai dispositivi di casa** su sforamenti del solo contatore `6 kW` (`wallbox_unreachable_house_protected`) e invia una notifica `critical` deduplicata ogni `5m`.
    - In caso di stacco reale di una presa **Shelly Gen3** per sovraccarico interno, l'auto-ripristino riaccende la presa dopo `15s` continui entro i margini di sicurezza (`-300 W`), pubblicando `energy:shelly_restored`, con protezione anti-loop (`max 3 tentativi / 15 min`).

17. **Esaurimento RU TiDB Cloud, falsi stacchi su blackout/telemetria stale & Shelly spento dopo blackout (`#381`)**:
    - **Consumo RU TiDB**: per abbattere le scritture periodiche non necessarie (`~85–90%`), `bosch-energy-history` usa hash SHA-1 sui record + throttle `15 min`, `power-watchdog-state` e `shelly-bthome-state` usano firma di stato + heartbeat `15 min`, `security-config` effettua debounce `5 min` (`immediate: false`) sui soli aggiornamenti `lastMotion` e `service-status-history` persiste solo su cambio stato o ogni `30 min`.
    - **Sovraccarichi rapidi & telemetria stale**: la 3ª fascia `emergency` (`>= 5300 W` o `mainBreakerShedW + 1400 W`) interviene in `10s`, mentre la guardia anti-blackout in `LoadSheddingService` ritorna `outage_guard_hold` non appena `powerWatchdog` segnala `consecutiveFailures >= 1` o `status === 'outage'`, evitando stacchi inutili su dati congelati.
    - **Shelly Gen3 dopo ripristino tensione**: le prese con `restoreAfterOutage: true` configurano automaticamente `Switch.SetConfig` (`initial_state: "on"`) al primo polling online e vengono riaccese da `restoreDevicesAfterOutage()` all'evento `power:restored`.

18. **Staffetta ibrida Fase 2 saltata dopo `coalesce_defer` / `baselineByZone` attiva (`#400`)**:
    - **Sintomo**: lanciando *"Ho freddo"* subito dopo un intervento `coalesce_defer` (o altra regolazione tracciata in `baselineByZone`), il condizionatore Haier si spegne correttamente allo scadere dei 20 minuti ma la termovalvola Bosch non passa alla Fase 2 (`21.0°C`) restando in attesa a `18.5°C`.
    - **Causa**: `startHybridComfortBoost()` abbassava la valvola a `18.5°C` senza aggiornare `baselineByZone`, così il ciclo successivo di `evaluateNow()` scambiava il proprio `18.5°C` per un override manuale esterno (`bosch_external`, 30m).
    - **Soluzione (`#400`)**: `startHybridComfortBoost()` ora preserva `originalSetpoint`, ripulisce eventuali override pregressi sulla zona e aggiorna `baselineByZone` (`lastAppliedTarget: 18.5`); `evaluateNow()` esclude lo standby `18.5°C` delle zone gestite da `hybridManagedUnits` dal rilevamento `bosch_external` (mantenendo però attivi i veri override esterni come `22°C`); `_finishComfortBoostUnit()` applica un fallback `_restoreZoneToScheduledSetpoint()` se la staffetta Fase 2 viene saltata per scadenza finestra.





