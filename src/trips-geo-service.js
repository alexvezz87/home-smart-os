const axios = require('axios');
const defaultDb = require('./db');

const GEOCODE_CACHE_KEY = 'volvo-trips-geocode-cache';
const MAPS_CONFIG_KEY = 'volvo-maps-config';
const NEGATIVE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const ROUTE_CACHE_MAX_SIZE = 500;
const DEFAULT_NOMINATIM_DELAY_MS = 1050;
const NOMINATIM_USER_AGENT = 'HomeSmartOS/1.0 (https://github.com/alexvezz87/home-smart-os)';

function normalizeAddressKey(addr) {
  return String(addr || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function stripHouseNumbers(addr) {
  return String(addr || '')
    .replace(/\b\d+[a-zA-Z]?\b/g, '')
    .replace(/\s+,/g, ',')
    .replace(/,\s*,/g, ',')
    .replace(/\s+/g, ' ')
    .trim();
}

function haversineMeters(a, b) {
  if (!a || !b) return Infinity;
  const lat1 = Number(a.lat);
  const lng1 = Number(a.lng);
  const lat2 = Number(b.lat);
  const lng2 = Number(b.lng);
  if (![lat1, lng1, lat2, lng2].every(Number.isFinite)) return Infinity;

  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * sinDLng * sinDLng;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function sleep(ms) {
  if (!ms || ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class TripsGeoService {
  constructor({ db = defaultDb, httpClient = axios, nominatimDelayMs = DEFAULT_NOMINATIM_DELAY_MS } = {}) {
    this.db = db;
    this.httpClient = httpClient;
    this.nominatimDelayMs = Number.isFinite(Number(nominatimDelayMs)) ? Number(nominatimDelayMs) : DEFAULT_NOMINATIM_DELAY_MS;
    this._cacheLoaded = false;
    this._loadPromise = null;
    this._geocodeCache = {};
    this._mapsConfigLoaded = false;
    this._mapsApiKeyFromDb = '';
    this._inflightGeocode = new Map();
    this._routeCache = new Map();
    this._lastNominatimCallMs = 0;
  }

  async ensureMapsConfigLoaded() {
    if (this._mapsConfigLoaded) return;
    try {
      if (this.db && typeof this.db.getSetting === 'function') {
        const cfg = await this.db.getSetting(MAPS_CONFIG_KEY, null);
        if (cfg && typeof cfg === 'object') {
          const decrypted = cfg.apiKeyEnc && typeof this.db.decryptSecret === 'function'
            ? this.db.decryptSecret(cfg.apiKeyEnc)
            : (cfg.apiKey || '');
          this._mapsApiKeyFromDb = String(decrypted || '').trim();
        }
      }
    } catch (err) {
      console.warn('[TripsGeoService] Impossibile leggere config Google Maps da TiDB:', err.message);
    } finally {
      this._mapsConfigLoaded = true;
    }
  }

  async getEffectiveMapsApiKey() {
    await this.ensureMapsConfigLoaded();
    return this._mapsApiKeyFromDb || String(process.env.GOOGLE_MAPS_API_KEY || '').trim();
  }

  async getMapsConfig({ includeKey = false } = {}) {
    await this.ensureMapsConfigLoaded();
    const envKey = String(process.env.GOOGLE_MAPS_API_KEY || '').trim();
    const dbKey = this._mapsApiKeyFromDb;
    const apiKey = dbKey || envKey;
    const source = dbKey ? 'tidb' : (envKey ? 'env' : 'none');
    const configured = Boolean(apiKey);
    const keyPreview = configured
      ? (apiKey.length > 8 ? `${apiKey.slice(0, 6)}…${apiKey.slice(-4)}` : '••••')
      : null;

    return {
      configured,
      source,
      keyPreview,
      ...(includeKey ? { apiKey } : {})
    };
  }

  async saveMapsApiKey(rawKey) {
    await this.ensureLoaded();
    const trimmed = String(rawKey || '').trim();
    this._mapsApiKeyFromDb = trimmed;
    this._mapsConfigLoaded = true;

    if (this.db && typeof this.db.saveSetting === 'function') {
      const apiKeyEnc = trimmed && typeof this.db.encryptSecret === 'function'
        ? this.db.encryptSecret(trimmed)
        : trimmed;
      await this.db.saveSetting(
        MAPS_CONFIG_KEY,
        { apiKeyEnc, updatedAt: new Date().toISOString() },
        Boolean(process.env.ENCRYPTION_KEY)
      );
    }

    if (trimmed) {
      let cleared = 0;
      for (const [k, v] of Object.entries(this._geocodeCache)) {
        if (v && v.notFound) {
          delete this._geocodeCache[k];
          cleared++;
        }
      }
      if (cleared > 0) {
        await this._persistCache();
      }
    }

    return this.getMapsConfig({ includeKey: false });
  }

  async ensureLoaded() {
    if (this._cacheLoaded) return;
    if (this._loadPromise) {
      await this._loadPromise;
      return;
    }
    this._loadPromise = (async () => {
      try {
        if (this.db && typeof this.db.getSetting === 'function') {
          const saved = await this.db.getSetting(GEOCODE_CACHE_KEY, {});
          if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
            this._geocodeCache = saved;
          }
        }
      } catch (err) {
        console.warn('[TripsGeoService] Impossibile leggere cache geocoding da TiDB:', err.message);
      } finally {
        this._cacheLoaded = true;
        this._loadPromise = null;
      }
    })();
    await this._loadPromise;
  }

  async _persistCache() {
    try {
      if (this.db && typeof this.db.saveSetting === 'function') {
        const shouldEncrypt = Boolean(process.env.ENCRYPTION_KEY);
        await this.db.saveSetting(GEOCODE_CACHE_KEY, this._geocodeCache, shouldEncrypt);
      }
    } catch (err) {
      console.warn('[TripsGeoService] Impossibile salvare cache geocoding su TiDB:', err.message);
    }
  }

  _getValidCachedEntry(key) {
    const entry = this._geocodeCache[key];
    if (!entry || typeof entry !== 'object') return null;
    if (entry.notFound) {
      const age = Date.now() - Number(entry.cachedAt || 0);
      if (age < NEGATIVE_CACHE_TTL_MS) return entry;
      delete this._geocodeCache[key];
      return null;
    }
    if (Number.isFinite(Number(entry.lat)) && Number.isFinite(Number(entry.lng))) {
      return entry;
    }
    return null;
  }

  async _queryNominatim(query) {
    const elapsed = Date.now() - this._lastNominatimCallMs;
    if (this._lastNominatimCallMs > 0 && elapsed < this.nominatimDelayMs) {
      await sleep(this.nominatimDelayMs - elapsed);
    }
    this._lastNominatimCallMs = Date.now();

    try {
      const res = await this.httpClient.get('https://nominatim.openstreetmap.org/search', {
        params: { format: 'json', limit: 1, countrycodes: 'it', q: query },
        headers: { 'User-Agent': NOMINATIM_USER_AGENT },
        timeout: 6000
      });
      const first = Array.isArray(res?.data) ? res.data[0] : null;
      if (first && first.lat != null && first.lon != null) {
        const lat = Number(first.lat);
        const lng = Number(first.lon);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          return {
            lat,
            lng,
            displayName: String(first.display_name || query),
            provider: 'nominatim'
          };
        }
      }
    } catch (_) {}
    return null;
  }

  async _queryPhoton(query) {
    try {
      const res = await this.httpClient.get('https://photon.komoot.io/api/', {
        params: { limit: 1, lang: 'it', q: query },
        headers: { 'User-Agent': NOMINATIM_USER_AGENT },
        timeout: 6000
      });
      const feature = Array.isArray(res?.data?.features) ? res.data.features[0] : null;
      const coords = feature?.geometry?.coordinates;
      if (Array.isArray(coords) && coords.length >= 2) {
        const lng = Number(coords[0]);
        const lat = Number(coords[1]);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          const props = feature.properties || {};
          const parts = [props.name, props.street, props.city || props.town || props.village].filter(Boolean);
          return {
            lat,
            lng,
            displayName: parts.join(', ') || query,
            provider: 'photon'
          };
        }
      }
    } catch (_) {}
    return null;
  }

  async _queryGoogleGeocoding(query) {
    const apiKey = await this.getEffectiveMapsApiKey();
    if (!apiKey) return null;
    try {
      const res = await this.httpClient.get('https://maps.googleapis.com/maps/api/geocode/json', {
        params: { address: query, language: 'it', region: 'it', key: apiKey },
        timeout: 6000
      });
      if (res?.data?.status === 'OK') {
        const first = Array.isArray(res.data.results) ? res.data.results[0] : null;
        const loc = first?.geometry?.location;
        if (loc && Number.isFinite(Number(loc.lat)) && Number.isFinite(Number(loc.lng))) {
          return {
            lat: Number(loc.lat),
            lng: Number(loc.lng),
            displayName: String(first.formatted_address || query),
            provider: 'google'
          };
        }
      }
    } catch (_) {}
    return null;
  }

  async _geocodeLive(rawAddress) {
    const primaryQuery = String(rawAddress || '').trim();
    if (!primaryQuery) return null;

    let hit = await this._queryGoogleGeocoding(primaryQuery);
    if (hit) return hit;

    hit = await this._queryNominatim(primaryQuery);
    if (hit) return hit;

    hit = await this._queryPhoton(primaryQuery);
    if (hit) return hit;

    const stripped = stripHouseNumbers(primaryQuery);
    if (stripped && stripped.toLowerCase() !== primaryQuery.toLowerCase()) {
      hit = await this._queryNominatim(stripped);
      if (hit) return hit;

      hit = await this._queryPhoton(stripped);
      if (hit) return hit;
    }

    return null;
  }

  async geocodeAddress(rawAddress, { allowLive = true } = {}) {
    await this.ensureLoaded();
    const key = normalizeAddressKey(rawAddress);
    if (!key) return { coords: null, fromCache: false };

    const cached = this._getValidCachedEntry(key);
    if (cached) {
      if (cached.notFound) return { coords: null, fromCache: true };
      return {
        coords: {
          lat: Number(cached.lat),
          lng: Number(cached.lng),
          displayName: cached.displayName || rawAddress,
          provider: cached.provider || 'cache'
        },
        fromCache: true
      };
    }

    if (!allowLive) {
      return { coords: null, fromCache: false, skippedLive: true };
    }

    if (this._inflightGeocode.has(key)) {
      return this._inflightGeocode.get(key);
    }

    const promise = (async () => {
      try {
        const result = await this._geocodeLive(rawAddress);
        if (result) {
          this._geocodeCache[key] = {
            lat: result.lat,
            lng: result.lng,
            displayName: result.displayName,
            provider: result.provider,
            cachedAt: Date.now()
          };
          await this._persistCache();
          return { coords: result, fromCache: false };
        }

        this._geocodeCache[key] = {
          notFound: true,
          cachedAt: Date.now()
        };
        await this._persistCache();
        return { coords: null, fromCache: false };
      } finally {
        this._inflightGeocode.delete(key);
      }
    })();

    this._inflightGeocode.set(key, promise);
    return promise;
  }

  _setRouteCache(key, value) {
    if (this._routeCache.has(key)) {
      this._routeCache.delete(key);
    } else if (this._routeCache.size >= ROUTE_CACHE_MAX_SIZE) {
      const oldestKey = this._routeCache.keys().next().value;
      if (oldestKey !== undefined) this._routeCache.delete(oldestKey);
    }
    this._routeCache.set(key, value);
  }

  async fetchRouteGeometry(from, to) {
    if (!from || !to || !Number.isFinite(Number(from.lat)) || !Number.isFinite(Number(from.lng)) || !Number.isFinite(Number(to.lat)) || !Number.isFinite(Number(to.lng))) {
      return { geometry: [], isFallback: true };
    }

    const fLat = Number(from.lat);
    const fLng = Number(from.lng);
    const tLat = Number(to.lat);
    const tLng = Number(to.lng);
    const directLine = [[fLat, fLng], [tLat, tLng]];

    if (haversineMeters({ lat: fLat, lng: fLng }, { lat: tLat, lng: tLng }) < 40) {
      return { geometry: directLine, isFallback: false, distanceM: 0 };
    }

    const cacheKey = `${fLat.toFixed(4)},${fLng.toFixed(4)}->${tLat.toFixed(4)},${tLng.toFixed(4)}`;
    if (this._routeCache.has(cacheKey)) {
      const cached = this._routeCache.get(cacheKey);
      this._setRouteCache(cacheKey, cached);
      return cached;
    }

    try {
      const url = `https://router.project-osrm.org/route/v1/driving/${fLng},${fLat};${tLng},${tLat}?overview=simplified&geometries=geojson`;
      const res = await this.httpClient.get(url, {
        headers: { 'User-Agent': NOMINATIM_USER_AGENT },
        timeout: 5000
      });
      const route = Array.isArray(res?.data?.routes) ? res.data.routes[0] : null;
      const coords = route?.geometry?.coordinates;
      if (Array.isArray(coords) && coords.length >= 2) {
        const geometry = coords
          .filter((pt) => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(Number(pt[0])) && Number.isFinite(Number(pt[1])))
          .map((pt) => [Number(pt[1]), Number(pt[0])]);
        if (geometry.length >= 2) {
          const payload = {
            geometry,
            isFallback: false,
            distanceM: Number.isFinite(Number(route.distance)) ? Math.round(Number(route.distance)) : null
          };
          this._setRouteCache(cacheKey, payload);
          return payload;
        }
      }
    } catch (_) {}

    return { geometry: directLine, isFallback: true };
  }

  async resolveDailyRoute(trips = [], { maxLiveGeocode = 12 } = {}) {
    await this.ensureLoaded();
    const list = Array.isArray(trips) ? trips : [];
    const uniqueAddresses = new Map();
    for (const t of list) {
      for (const addr of [t.startAddress, t.endAddress]) {
        const key = normalizeAddressKey(addr);
        if (key && !uniqueAddresses.has(key)) {
          uniqueAddresses.set(key, String(addr).trim());
        }
      }
    }

    const resolvedMap = new Map();
    const missingSet = new Set();
    let liveCount = 0;
    let cachedCount = 0;
    let geocodedCount = 0;

    for (const [key, rawAddr] of uniqueAddresses.entries()) {
      const cached = this._getValidCachedEntry(key);
      if (cached) {
        cachedCount++;
        if (cached.notFound) {
          missingSet.add(rawAddr);
          resolvedMap.set(key, null);
        } else {
          resolvedMap.set(key, {
            lat: Number(cached.lat),
            lng: Number(cached.lng),
            displayName: cached.displayName || rawAddr,
            provider: cached.provider || 'cache'
          });
        }
        continue;
      }

      const allowLive = liveCount < maxLiveGeocode;
      if (allowLive) liveCount++;
      const res = await this.geocodeAddress(rawAddr, { allowLive });
      if (res.coords) {
        if (res.fromCache) cachedCount++;
        else geocodedCount++;
        resolvedMap.set(key, res.coords);
      } else {
        missingSet.add(rawAddr);
        resolvedMap.set(key, null);
      }
    }

    const legs = [];
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      const startKey = normalizeAddressKey(t.startAddress);
      const endKey = normalizeAddressKey(t.endAddress);
      const startCoords = startKey ? (resolvedMap.get(startKey) || null) : null;
      const endCoords = endKey ? (resolvedMap.get(endKey) || null) : null;

      let routeInfo = { geometry: [], isFallback: true };
      if (startCoords && endCoords) {
        routeInfo = await this.fetchRouteGeometry(startCoords, endCoords);
      }

      legs.push({
        tripId: t.id,
        legIndex: t.legIndex ?? (i + 1),
        color: t.color || '#38bdf8',
        startedAt: t.startedAt,
        stoppedAt: t.stoppedAt,
        startTime: t.startTime || (t.startedAt ? t.startedAt.slice(11, 16) : ''),
        endTime: t.endTime || (t.stoppedAt ? t.stoppedAt.slice(11, 16) : ''),
        duration: t.duration || '',
        durationLabel: t.durationLabel || '',
        category: t.normalizedCategory || t.category || 'Privati',
        distanceKm: t.distanceKm ?? 0,
        energyKwh: t.energyKwh ?? 0,
        startAddress: t.startAddress || '',
        endAddress: t.endAddress || '',
        startCoords,
        endCoords,
        geometry: routeInfo.geometry,
        isFallback: Boolean(routeInfo.isFallback)
      });
    }

    const stops = [];
    const pushStop = ({ address, coords, arrivedAt = null, departedAt = null, legIndex, role }) => {
      if (!coords) return;
      const addrKey = normalizeAddressKey(address);
      const prev = stops[stops.length - 1];
      const isSameAsPrev = prev && (
        (addrKey && prev._addrKey === addrKey) ||
        haversineMeters(prev, coords) <= 80
      );

      if (isSameAsPrev) {
        if (arrivedAt && !prev.arrivedAt) prev.arrivedAt = arrivedAt;
        if (departedAt) prev.departedAt = departedAt;
        if (!prev.legIndices.includes(legIndex)) prev.legIndices.push(legIndex);
        return;
      }

      stops.push({
        stopNumber: stops.length + 1,
        address: address || coords.displayName || '',
        lat: coords.lat,
        lng: coords.lng,
        arrivedAt,
        departedAt,
        role,
        legIndices: [legIndex],
        _addrKey: addrKey
      });
    };

    for (const leg of legs) {
      if (leg.startCoords) {
        pushStop({
          address: leg.startAddress,
          coords: leg.startCoords,
          departedAt: leg.startTime,
          legIndex: leg.legIndex,
          role: 'start'
        });
      }
      if (leg.endCoords) {
        pushStop({
          address: leg.endAddress,
          coords: leg.endCoords,
          arrivedAt: leg.endTime,
          legIndex: leg.legIndex,
          role: 'end'
        });
      }
    }

    for (const st of stops) {
      delete st._addrKey;
      if (st.arrivedAt && st.departedAt) {
        st.stopLabel = `Arrivo ${st.arrivedAt} • Ripartenza ${st.departedAt}`;
      } else if (st.departedAt) {
        st.stopLabel = `Partenza ${st.departedAt}`;
      } else if (st.arrivedAt) {
        st.stopLabel = `Arrivo ${st.arrivedAt}`;
      } else {
        st.stopLabel = '';
      }
    }

    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;
    const expandBounds = (lat, lng) => {
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
    };

    for (const st of stops) expandBounds(st.lat, st.lng);
    for (const leg of legs) {
      for (const pt of leg.geometry || []) {
        expandBounds(pt[0], pt[1]);
      }
    }

    const bounds = Number.isFinite(minLat)
      ? [[minLat, minLng], [maxLat, maxLng]]
      : null;

    return {
      stops,
      legs,
      bounds,
      geocodedCount,
      cachedCount,
      missingAddresses: Array.from(missingSet)
    };
  }
}

const instance = new TripsGeoService();
module.exports = instance;
module.exports.TripsGeoService = TripsGeoService;
module.exports.GEOCODE_CACHE_KEY = GEOCODE_CACHE_KEY;
module.exports.MAPS_CONFIG_KEY = MAPS_CONFIG_KEY;
module.exports.normalizeAddressKey = normalizeAddressKey;
module.exports.haversineMeters = haversineMeters;
