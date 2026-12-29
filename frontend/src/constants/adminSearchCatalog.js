export const ADMIN_SEARCH_CATALOG = [
  {
    id: 'bosch-climate',
    title: 'Caldaia Bosch CT200 & Termovalvole',
    subtitle: 'Telemetria, fiamma, pressione e 9 zone',
    tab: 'climate',
    tabLabel: 'Clima & Aria',
    moduleId: 'bosch_climate',
    targetSelector: '[data-admin-card="bosch-climate"]',
    icon: 'fa-fire',
    keywords: 'caldaia bosch ct200 termovalvole pressione fiamma acqua calda riscaldamento'
  },
  {
    id: 'bosch-profile',
    title: 'Profilo Orario Famiglia',
    subtitle: 'Programmazione oraria Cinzia & Francesco',
    tab: 'climate',
    tabLabel: 'Clima & Aria',
    moduleId: 'bosch_climate',
    targetSelector: '[data-admin-card="bosch-profile"]',
    icon: 'fa-clock',
    keywords: 'cinzia francesco profilo programmazione orari temperature comfort fasce'
  },
  {
    id: 'bosch-oauth',
    title: 'Login Bosch SingleKey ID',
    subtitle: 'Autenticazione cloud PointT OAuth',
    tab: 'climate',
    tabLabel: 'Clima & Aria',
    moduleId: 'bosch_climate',
    targetSelector: '[data-admin-card="bosch-oauth"]',
    icon: 'fa-key',
    keywords: 'login singlekey bosch oauth token redirect pointt'
  },
  {
    id: 'climate-optimizer',
    title: 'Ottimizzatore Termico AI',
    subtitle: 'Riscaldamento intelligente, solar trim e curva climatica',
    tab: 'climate',
    tabLabel: 'Clima & Aria',
    moduleId: 'bosch_climate',
    targetSelector: '[data-admin-card="climate-optimizer"]',
    icon: 'fa-temperature-arrow-up',
    keywords: 'ottimizzatore termico riscaldamento intelligente inerzia solar trim'
  },
  {
    id: 'haier-ac',
    title: 'Condizionatori Haier SmartAir2',
    subtitle: 'Split Salone e Cameretta TCP :56800 & staffetta ibrida',
    tab: 'climate',
    tabLabel: 'Clima & Aria',
    moduleId: 'haier_ac',
    targetSelector: '[data-admin-card="haier-ac"]',
    icon: 'fa-snowflake',
    keywords: 'haier smartair2 condizionatori split aria condizionata salone cameretta'
  },
  {
    id: 'dyson-hp11',
    title: 'Purificatore Dyson HP11 (MQTT)',
    subtitle: 'OTP MyDyson, configurazione Wi-Fi locale e MQTT :1883',
    tab: 'climate',
    tabLabel: 'Clima & Aria',
    moduleId: 'dyson',
    targetSelector: '[data-admin-card="dyson-hp11"]',
    icon: 'fa-fan',
    keywords: 'dyson hp11 purificatore mqtt otp mydyson ssid wifi aria'
  },
  {
    id: 'hue-bridge',
    title: 'Philips Hue Bridge LAN & Scene',
    subtitle: 'Pairing Bridge CLIP v2, luci e lampadari',
    tab: 'lights',
    tabLabel: 'Luci & Scenari',
    moduleId: 'hue_lights',
    targetSelector: '[data-admin-card="hue-bridge"]',
    icon: 'fa-lightbulb',
    keywords: 'philips hue luci bridge lan scene lampadari pairing'
  },
  {
    id: 'nessino-bridge',
    title: 'Lampada Nessino (4x IKEA Matter)',
    subtitle: 'Comodino Cinzia, Google HomeGraph e script YAML Script Editor',
    tab: 'lights',
    tabLabel: 'Luci & Scenari',
    moduleId: 'nessino_bridge',
    targetSelector: '[data-admin-card="nessino-bridge"]',
    icon: 'fa-lightbulb',
    keywords: 'nessino artemide comodino cinzia ikea matter kajplats homegraph script editor rgb colori bianchi luminosita'
  },
  {
    id: 'hue-sensor',
    title: 'Sensore Corridoio & Scia Notturna',
    subtitle: 'Sensibilità movimento Hue, lux e luce guida notturna',
    tab: 'lights',
    tabLabel: 'Luci & Scenari',
    moduleId: 'hue_lights',
    targetSelector: '[data-admin-card="hue-sensor"]',
    icon: 'fa-shoe-prints',
    keywords: 'sensore corridoio scia notturna movimento lux hue sse'
  },
  {
    id: 'twinkly-cinema',
    title: 'Albero di Natale Twinkly & Modalità Cinema',
    subtitle: 'Visibilità stagionale, inclusione Cinema e policy RGBW',
    tab: 'lights',
    tabLabel: 'Luci & Scenari',
    moduleId: 'twinkly',
    targetSelector: '[data-admin-card="twinkly-cinema"]',
    icon: 'fa-tree',
    keywords: 'twinkly albero natale rgbw cinema stagionale dimming'
  },
  {
    id: 'smartthings-tv',
    title: 'Samsung SmartThings, TV & Soundbar',
    subtitle: 'OAuth2/PAT, Samsung TV Tizen, Soundbar HW-QS750F e Sync Box',
    tab: 'media_home',
    tabLabel: 'TV, Media & Casa',
    moduleId: 'cinema_media',
    targetSelector: '[data-admin-card="smartthings-tv"]',
    icon: 'fa-tv',
    keywords: 'smartthings samsung tv tizen soundbar hw-qs750f sync box oauth2 pat filmmaker'
  },
  {
    id: 'lg-thinq',
    title: 'Elettrodomestici LG ThinQ',
    subtitle: 'Lavastoviglie D0211 e Asciugatrice Wendy',
    tab: 'media_home',
    tabLabel: 'TV, Media & Casa',
    moduleId: 'lg_thinq',
    targetSelector: '[data-admin-card="lg-thinq"]',
    icon: 'fa-kitchen-set',
    keywords: 'lg thinq lavastoviglie asciugatrice wendy elettrodomestici pat'
  },
  {
    id: 'pantum-printer',
    title: 'Stampante Pantum P2500W (IPP LAN)',
    subtitle: 'Stato toner nero, IP LAN e discovery',
    tab: 'media_home',
    tabLabel: 'TV, Media & Casa',
    moduleId: 'pantum_printer',
    targetSelector: '[data-admin-card="pantum-printer"]',
    icon: 'fa-print',
    keywords: 'stampante pantum toner ipp lan discovery p2500w'
  },
  {
    id: 'security-cameras',
    title: 'Telecamere Tapo ONVIF/RTSP',
    subtitle: 'Flussi WebRTC go2rtc, preset PTZ e privacy',
    tab: 'security',
    tabLabel: 'Sicurezza & Presenza',
    moduleId: 'security_cameras',
    targetSelector: '[data-admin-card="security-cameras"]',
    icon: 'fa-video',
    keywords: 'telecamere tapo onvif rtsp webrtc go2rtc ptz privacy'
  },
  {
    id: 'baby-monitor',
    title: 'Baby Monitor GHB 2K',
    subtitle: 'Camera Cameretta Francesco, RTSP e PTZ dedicato',
    tab: 'security',
    tabLabel: 'Sicurezza & Presenza',
    moduleId: 'baby_monitor',
    targetSelector: '[data-admin-card="baby-monitor"]',
    icon: 'fa-baby',
    keywords: 'baby monitor ghb francesco cameretta culla onvif'
  },
  {
    id: 'ai-sentinel',
    title: 'AI Sentinella & Vision',
    subtitle: 'Sorveglianza fuori casa, analisi Gemini Vision e ospite fidato',
    tab: 'security',
    tabLabel: 'Sicurezza & Presenza',
    moduleId: 'security_cameras',
    targetSelector: '[data-admin-card="ai-sentinel"]',
    icon: 'fa-user-shield',
    keywords: 'sentinella ai gemini vision sorveglianza ospite fidato pet'
  },
  {
    id: 'nest-cast',
    title: 'Google Nest & Cast TTS',
    subtitle: 'Speaker Nest, annunci vocali Leda e Follow-Me audio',
    tab: 'security',
    tabLabel: 'Sicurezza & Presenza',
    moduleId: 'nest_speakers',
    targetSelector: '[data-admin-card="nest-cast"]',
    icon: 'fa-volume-high',
    keywords: 'google nest cast tts leda speaker altoparlanti annunci vocali bentornato rientro saluto persona debug diagnostica mp3 ffmpeg porta shelly'
  },
  {
    id: 'iliadbox-presence',
    title: 'Presenza Wi-Fi Iliadbox LAN',
    subtitle: 'Router FreeboxOS, MAC Alex & Cinzia e grace period',
    tab: 'security',
    tabLabel: 'Sicurezza & Presenza',
    moduleId: 'iliadbox_presence',
    targetSelector: '[data-admin-card="iliadbox-presence"]',
    icon: 'fa-wifi',
    keywords: 'iliadbox router wifi mac presence presenza alex cinzia'
  },
  {
    id: 'shelly-door-sensor',
    title: "Sensore Porta d'Ingresso (Shelly BLU)",
    subtitle: 'Shelly BLU Door/Window BTHome (Pin #60), alert away e benvenuto',
    tab: 'security',
    tabLabel: 'Sicurezza & Presenza',
    moduleId: 'shelly_door_sensor',
    targetSelector: '[data-admin-card="shelly-door-sensor"]',
    icon: 'fa-door-open',
    keywords: 'shelly blu door window bthome porta ingresso pin 60 sensore apertura batteria away benvenuto'
  },
  {
    id: 'power-watchdog',
    title: 'Watchdog Blackout & Email SMTP',
    subtitle: 'Probe LAN 30s, isteresi blackout e allerte email',
    tab: 'security',
    tabLabel: 'Sicurezza & Presenza',
    moduleId: 'iliadbox_presence',
    targetSelector: '[data-admin-card="power-watchdog"]',
    icon: 'fa-plug-circle-exclamation',
    keywords: 'watchdog blackout corrente elettrica email smtp nodemailer frigo'
  },
  {
    id: 'floorplan-editor',
    title: 'Editor Piantina Drag & Drop',
    subtitle: 'Posizionamento 58 pin, Furniture Studio arredi 2D/3D e reset layout',
    tab: 'floorplan',
    tabLabel: 'Editor Piantina',
    moduleId: 'core_system',
    targetSelector: '[data-admin-card="floorplan-editor"]',
    icon: 'fa-map-pin',
    keywords: 'piantina pin drag drop coordinate reset stanze floorplan arredi mobili furniture studio divano letto tavolo cucina scaffale rotazione dimensioni 3d isometrico dollhouse vista 3d switch 2d 3d bento dashboard home nexora'
  },
  {
    id: 'meross-plugs',
    title: 'Prese Smart Meross & Carichi 3 kW',
    subtitle: 'Monitoraggio carichi elettrici, prese e protezione quadro',
    tab: 'energy',
    tabLabel: 'Energia',
    moduleId: 'meross_plugs',
    targetSelector: '[data-admin-card="meross-plugs"]',
    icon: 'fa-plug',
    keywords: 'meross prese smart watt carichi 3kw cucina lavatrice asciugatrice frigo freezer forno storico consumi elettricità picchi quiete baseload archivio json retention standby vampire csv'
  },
  {
    id: 'load-shedding',
    title: 'Load Shedding Dual-Breaker (3 kW / 6 kW)',
    subtitle: 'Taglio automatico carichi anti-distacco, priorità e dry-run',
    tab: 'energy',
    tabLabel: 'Energia',
    moduleId: 'load_shedding',
    targetSelector: '[data-admin-card="load-shedding"]',
    icon: 'fa-shield-halved',
    keywords: 'load shedding distacco contatore 3kw 6kw carichi priorità taglio automatico dry run nest'
  },
  {
    id: 'eco-guard',
    title: 'Eco-Guard & Antispreco',
    subtitle: 'Training 14gg prese smart, cycle guard e spegnimento luci dimenticate',
    tab: 'energy',
    tabLabel: 'Energia',
    moduleId: 'eco_guard',
    targetSelector: '[data-admin-card="eco-guard"]',
    icon: 'fa-leaf',
    keywords: 'eco guard antispreco vampire standby prese luci hue training risparmio bolletta'
  },
  {
    id: 'shelly-gen3',
    title: 'Shelly Gen3 (RPC LAN)',
    subtitle: 'Presa Cappa Cucina (Pin #59) e carichi Shelly locali',
    tab: 'energy',
    tabLabel: 'Energia',
    moduleId: 'shelly_energy',
    targetSelector: '[data-admin-card="shelly-gen3"]',
    icon: 'fa-bolt',
    keywords: 'shelly gen3 1pm cappa cucina rpc lan presa watt wh pin 59 always on prese smart energy intelligence standby csv'
  },
  {
    id: 'dolomiti-bills',
    title: 'Sync Bollette Dolomiti Energia',
    subtitle: 'Centro Bollette Luce/Gas, riconciliazione, proiezione, YoY, convenienza termica & AI',
    tab: 'energy',
    tabLabel: 'Energia',
    moduleId: 'dolomiti_bills',
    targetSelector: '[data-admin-card="dolomiti-bills"]',
    icon: 'fa-file-invoice-dollar',
    keywords: 'bollette dolomiti energia luce gas drive pdf fatture riconciliazione fasce f1 f2 f3 proiezione yoy csv convenienza termica analisi ai gemini pdf drive'
  },
  {
    id: 'volvo-ev',
    title: 'Volvo EX30 OAuth2',
    subtitle: 'Connessione Volvo Connected Vehicle API v2 e refresh token',
    tab: 'ev',
    tabLabel: 'Mobilità EV',
    moduleId: 'volvo_ev',
    targetSelector: '[data-admin-card="volvo-ev"]',
    icon: 'fa-car-side',
    keywords: 'volvo ex30 oauth2 token auto batteria soc box auto garage pertinenza pin 57'
  },
  {
    id: 'google-maps-ev',
    title: 'Google Maps API Key (EV Timeline)',
    subtitle: 'Chiave mappe dark/satellitare e geocoding viaggi Volvo',
    tab: 'ev',
    tabLabel: 'Mobilità EV',
    moduleId: 'volvo_ev',
    targetSelector: '[data-admin-card="google-maps-ev"]',
    icon: 'fa-map-location-dot',
    keywords: 'google maps api key mappa timeline viaggi geocoding'
  },
  {
    id: 'abb-wallbox',
    title: 'Wallbox ABB Terra AC',
    subtitle: 'Credenziali ChargeDot / ChargerSync e ricarica domestica',
    tab: 'ev',
    tabLabel: 'Mobilità EV',
    moduleId: 'abb_wallbox',
    targetSelector: '[data-admin-card="abb-wallbox"]',
    icon: 'fa-charging-station',
    keywords: 'wallbox abb terra ac chargedot chargersync ricarica ampere box auto garage pertinenza pin 58'
  },
  {
    id: 'drive-trips-sync',
    title: 'Google Drive Sync Viaggi & Wallbox',
    subtitle: 'Cartelle Drive report mensili PDF Volvo e Wallbox',
    tab: 'ev',
    tabLabel: 'Mobilità EV',
    moduleId: 'volvo_ev',
    targetSelector: '[data-admin-card="drive-trips-sync"]',
    icon: 'fa-cloud-arrow-up',
    keywords: 'google drive sync viaggi wallbox pdf oauth'
  },
  {
    id: 'gmail-hub',
    title: 'Hub Posta Gmail Multi-Account',
    subtitle: 'Sync mail Alex & Cinzia per consegne e bollette extra',
    tab: 'apps',
    tabLabel: 'Apps',
    moduleId: 'gmail_hub',
    targetSelector: '[data-admin-card="gmail-hub"]',
    icon: 'fa-envelope',
    keywords: 'gmail posta mail oauth consegne pacchi bollette extra'
  },
  {
    id: 'calendar-hub',
    title: 'Google Calendar Famiglia',
    subtitle: 'Agenda condivisa e reminder eventi casa',
    tab: 'apps',
    tabLabel: 'Apps',
    moduleId: 'calendar_hub',
    targetSelector: '[data-admin-card="calendar-hub"]',
    icon: 'fa-calendar-days',
    keywords: 'google calendar calendario famiglia agenda eventi reminder'
  },
  {
    id: 'telegram-bot',
    title: 'Telegram Bot @casa_alex_smart_bot',
    subtitle: 'Pairing chat autorizzate, comandi remoti e notifiche',
    tab: 'apps',
    tabLabel: 'Apps',
    moduleId: 'telegram_bot',
    targetSelector: '[data-admin-card="telegram-bot"]',
    icon: 'fa-paper-plane',
    keywords: 'telegram bot pairing chat alex cinzia codice'
  },
  {
    id: 'web-push',
    title: 'Notifiche Web Push PWA',
    subtitle: 'Chiavi VAPID e dispositivi PWA iscritti',
    tab: 'apps',
    tabLabel: 'Apps',
    moduleId: 'core_system',
    targetSelector: '[data-admin-card="web-push"]',
    icon: 'fa-bell',
    keywords: 'web push pwa notifiche vapid smartphone tablet'
  },
  {
    id: 'sys-tidb',
    title: 'Parametri Database TiDB Cloud & Sicurezza',
    subtitle: 'Endpoint AWS Frankfurt, tabelle e Kiosk PIN',
    tab: 'system',
    tabLabel: 'Sistema, AI & DB',
    moduleId: 'core_system',
    targetSelector: '[data-admin-card="sys-tidb"]',
    icon: 'fa-database',
    keywords: 'tidb cloud database mysql endpoint kv_store kiosk pin oauth'
  },
  {
    id: 'sys-dual-env',
    title: 'Ambiente Duale WAMP & Sandbox (#71)',
    subtitle: 'Switch ambiente dev/prod, db_home_os_dev e arresto sicuro',
    tab: 'system',
    tabLabel: 'Sistema, AI & DB',
    moduleId: 'core_system',
    targetSelector: '[data-admin-card="sys-dual-env"]',
    icon: 'fa-flask',
    keywords: 'ambiente duale staging wamp sandbox db_home_os_dev test riavvio'
  },
  {
    id: 'sys-ai-gateway',
    title: 'AI Gateway & Guardrail Gemini',
    subtitle: 'Modelli Gemini, quote sicurezza e audit azioni AI',
    tab: 'system',
    tabLabel: 'Sistema, AI & DB',
    moduleId: 'core_system',
    targetSelector: '[data-admin-card="sys-ai-gateway"]',
    icon: 'fa-shield-halved',
    keywords: 'ai gateway guardrail gemini modello limiti sicurezza'
  },
  {
    id: 'sys-avatars',
    title: 'Avatar Presenza Famiglia',
    subtitle: 'Upload foto Alex & Cinzia con ritaglio circolare',
    tab: 'system',
    tabLabel: 'Sistema, AI & DB',
    moduleId: 'core_system',
    targetSelector: '[data-admin-card="sys-avatars"]',
    icon: 'fa-users',
    keywords: 'avatar foto alex cinzia cerchio upload presenza'
  },
  {
    id: 'sys-logs',
    title: 'Log & Diagnostica',
    subtitle: 'Live tail SSE, filtro modulo, TiDB 2gg e archivi giornalieri',
    tab: 'logs',
    tabLabel: 'Log & Diagnostica',
    moduleId: 'core_system',
    targetSelector: '[data-admin-card="sys-logs"]',
    icon: 'fa-terminal',
    keywords: 'log audit eventi registro archivio scarica svuota live sse diagnostica'
  }
];

export function filterAdminSearchCatalog(query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  return ADMIN_SEARCH_CATALOG.filter((item) => {
    const hay = `${item.title} ${item.subtitle} ${item.tabLabel} ${item.keywords}`.toLowerCase();
    return q.split(/\s+/).every((tok) => hay.includes(tok));
  }).slice(0, 10);
}
