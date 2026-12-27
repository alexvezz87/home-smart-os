const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const axios = require('axios');

const HOMEGRAPH_SCOPE = 'https://www.googleapis.com/auth/homegraph';
const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REPORT_STATE_URL = 'https://homegraph.googleapis.com/v1/devices:reportStateAndNotification';
const REQUEST_SYNC_URL = 'https://homegraph.googleapis.com/v1/devices:requestSync';
const TOKEN_REFRESH_MARGIN_SEC = 120;
const PERMISSION_DENIED_MESSAGE = 'HomeGraph API non abilitata o ruolo HomeGraph Admin mancante sul Service Account GCP.';

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function resolveServiceAccountPath(customPath) {
  const raw = String(customPath || process.env.GOOGLE_SERVICE_ACCOUNT_PATH || '').trim();
  if (!raw) return null;
  return path.isAbsolute(raw) ? raw : path.resolve(process.cwd(), raw);
}

function loadServiceAccountFromDisk(customPath) {
  const resolved = resolveServiceAccountPath(customPath);
  if (!resolved) return null;
  try {
    if (!fs.existsSync(resolved)) return null;
    const raw = fs.readFileSync(resolved, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch (_) {
    return null;
  }
}

class GoogleHomeGraphClient {
  constructor(options = {}) {
    this._requestFn = typeof options.requestFn === 'function' ? options.requestFn : (cfg) => axios(cfg);
    this._nowFn = typeof options.nowFn === 'function' ? options.nowFn : () => Date.now();
    this._serviceAccountPath = options.serviceAccountPath || null;
    this._serviceAccountOverride = options.serviceAccount || null;
    this._serviceAccountLoaded = Boolean(options.serviceAccount);
    this._serviceAccount = options.serviceAccount || null;

    this._accessToken = null;
    this._tokenExpiresAtMs = 0;

    this.lastReportAt = null;
    this.lastSyncAt = null;
    this.lastError = null;
    this.lastErrorCode = null;
  }

  _getServiceAccount() {
    if (this._serviceAccountOverride) {
      return this._serviceAccountOverride;
    }
    if (!this._serviceAccountLoaded) {
      this._serviceAccount = loadServiceAccountFromDisk(this._serviceAccountPath);
      this._serviceAccountLoaded = true;
    }
    return this._serviceAccount;
  }

  isConfigured() {
    const sa = this._getServiceAccount();
    return Boolean(sa && typeof sa.client_email === 'string' && sa.client_email.trim() && typeof sa.private_key === 'string' && sa.private_key.trim());
  }

  getStatus() {
    const sa = this._getServiceAccount();
    const configured = this.isConfigured();
    const hasFatalError = this.lastErrorCode === 403 || (Boolean(this.lastError) && !this.lastReportAt);
    return {
      configured,
      ready: configured && !hasFatalError && this.lastErrorCode !== 403,
      lastReportAt: this.lastReportAt,
      lastSyncAt: this.lastSyncAt,
      lastError: this.lastError,
      lastErrorCode: this.lastErrorCode,
      projectId: sa?.project_id || null
    };
  }

  _createJwtAssertion(sa) {
    const nowSec = Math.floor(this._nowFn() / 1000);
    const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const payload = base64UrlEncode(JSON.stringify({
      iss: sa.client_email,
      scope: HOMEGRAPH_SCOPE,
      aud: OAUTH_TOKEN_URL,
      iat: nowSec,
      exp: nowSec + 3600
    }));
    const signingInput = `${header}.${payload}`;
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(signingInput);
    signer.end();
    const signature = signer.sign(sa.private_key);
    return `${signingInput}.${base64UrlEncode(signature)}`;
  }

  async _getAccessToken() {
    if (!this.isConfigured()) {
      return null;
    }
    const nowMs = this._nowFn();
    if (this._accessToken && (this._tokenExpiresAtMs - nowMs) > (TOKEN_REFRESH_MARGIN_SEC * 1000)) {
      return this._accessToken;
    }

    const sa = this._getServiceAccount();
    const assertion = this._createJwtAssertion(sa);
    const body = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion
    }).toString();

    const resp = await this._requestFn({
      method: 'POST',
      url: OAUTH_TOKEN_URL,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      data: body,
      timeout: 10000
    });

    const data = resp?.data || {};
    if (!data.access_token) {
      throw new Error('Risposta OAuth2 Google priva di access_token.');
    }
    const expiresInSec = Number(data.expires_in) > 0 ? Number(data.expires_in) : 3600;
    this._accessToken = String(data.access_token);
    this._tokenExpiresAtMs = nowMs + (expiresInSec * 1000);
    return this._accessToken;
  }

  _recordError(err) {
    const status = Number(err?.response?.status ?? err?.status ?? 0) || null;
    const apiStatus = String(err?.response?.data?.error?.status || '').toUpperCase();
    const apiMessage = String(err?.response?.data?.error?.message || err?.message || 'Errore HomeGraph');

    if (status === 403 || apiStatus === 'PERMISSION_DENIED') {
      this.lastErrorCode = 403;
      this.lastError = PERMISSION_DENIED_MESSAGE;
      return { ok: false, statusCode: 403, error: this.lastError };
    }

    this.lastErrorCode = status || null;
    this.lastError = apiMessage.slice(0, 240);
    return { ok: false, statusCode: this.lastErrorCode, error: this.lastError };
  }

  async reportState(states, agentUserId = 'home-smart-os-family') {
    if (!this.isConfigured()) {
      this.lastErrorCode = null;
      this.lastError = 'Service Account GCP non configurato (GOOGLE_SERVICE_ACCOUNT_PATH mancante o invalido).';
      return { ok: false, skipped: true, reason: 'not_configured', error: this.lastError };
    }
    if (!states || typeof states !== 'object' || Object.keys(states).length === 0) {
      return { ok: false, skipped: true, reason: 'empty_states' };
    }

    try {
      const accessToken = await this._getAccessToken();
      if (!accessToken) {
        return { ok: false, skipped: true, reason: 'not_configured' };
      }
      const requestId = `nessino-${this._nowFn()}-${crypto.randomBytes(4).toString('hex')}`;
      await this._requestFn({
        method: 'POST',
        url: REPORT_STATE_URL,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        data: {
          requestId,
          agentUserId,
          payload: {
            devices: { states }
          }
        },
        timeout: 10000
      });
      this.lastReportAt = new Date(this._nowFn()).toISOString();
      this.lastError = null;
      this.lastErrorCode = null;
      return { ok: true, requestId, reportedAt: this.lastReportAt };
    } catch (err) {
      return this._recordError(err);
    }
  }

  async requestSync(agentUserId = 'home-smart-os-family') {
    if (!this.isConfigured()) {
      this.lastErrorCode = null;
      this.lastError = 'Service Account GCP non configurato (GOOGLE_SERVICE_ACCOUNT_PATH mancante o invalido).';
      return { ok: false, skipped: true, reason: 'not_configured', error: this.lastError };
    }

    try {
      const accessToken = await this._getAccessToken();
      if (!accessToken) {
        return { ok: false, skipped: true, reason: 'not_configured' };
      }
      await this._requestFn({
        method: 'POST',
        url: REQUEST_SYNC_URL,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        data: { agentUserId },
        timeout: 10000
      });
      this.lastSyncAt = new Date(this._nowFn()).toISOString();
      this.lastError = null;
      this.lastErrorCode = null;
      return { ok: true, syncedAt: this.lastSyncAt };
    } catch (err) {
      return this._recordError(err);
    }
  }
}

const googleHomeGraph = new GoogleHomeGraphClient();

module.exports = googleHomeGraph;
module.exports.GoogleHomeGraphClient = GoogleHomeGraphClient;
module.exports.HOMEGRAPH_SCOPE = HOMEGRAPH_SCOPE;
module.exports.PERMISSION_DENIED_MESSAGE = PERMISSION_DENIED_MESSAGE;
