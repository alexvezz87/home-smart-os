const https = require('https');

const CATEGORY_TO_LABEL = {
  idea: 'type: idea',
  feature: 'type: feature',
  enhancement: 'type: enhancement',
  bug: 'type: bug',
  refactor: 'type: refactor',
  chore: 'type: chore'
};

/**
 * Redige deterministicamente dati sensibili prima di qualsiasi invio verso GitHub pubblico.
 */
function sanitizePublicGitHubText(text) {
  if (text === null || text === undefined) return '';
  let out = String(text);

  // Token noti (GitHub PAT, Google API Key, Bearer)
  out = out.replace(/\b(github_pat_[A-Za-z0-9_]+|gh[pousr]_[A-Za-z0-9_]+|AIza[0-9A-Za-z_-]{16,})\b/g, '[REDACTED_TOKEN]');
  out = out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED_TOKEN]');

  // Indirizzi IPv4 privati (RFC 1918)
  out = out.replace(/\b192\.168\.\d{1,3}\.\d{1,3}\b/g, '[LAN_IP]');
  out = out.replace(/\b10\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g, '[LAN_IP]');
  out = out.replace(/\b172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}\b/g, '[LAN_IP]');

  // MAC address
  out = out.replace(/\b(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}\b/g, '[MAC]');

  // Indirizzi email
  out = out.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[EMAIL]');

  // Codici POD/PDR italiani (es. IT001E...)
  out = out.replace(/\bIT\d{3}E[A-Z0-9]{6,12}\b/gi, '[REDACTED_ID]');

  // Codici VIN (17 caratteri alfanumerici senza I, O, Q, con almeno una cifra e una lettera)
  out = out.replace(/\b(?=[A-HJ-NPR-Z0-9]{17}\b)(?=.*\d)(?=.*[A-HJ-NPR-Z])[A-HJ-NPR-Z0-9]{17}\b/gi, '[REDACTED_ID]');

  return out;
}

class GitHubAssistant {
  constructor(deps = {}) {
    this._deps = deps;
  }

  get token() {
    if (this._deps.token !== undefined) return String(this._deps.token || '').trim();
    return String(process.env.GITHUB_TOKEN || '').trim();
  }

  get repo() {
    if (this._deps.repo !== undefined) return String(this._deps.repo || '').trim();
    return String(process.env.GITHUB_REPO || 'alexvezz87/home-smart-os').trim();
  }

  isConfigured() {
    return Boolean(this.token);
  }

  async _request(method, endpoint, body = null) {
    if (!this.isConfigured()) {
      throw new Error('GITHUB_TOKEN non configurato.');
    }
    const url = `https://api.github.com${endpoint}`;
    const headers = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${this.token}`,
      'User-Agent': 'home-smart-os-bot/2.0',
      'X-GitHub-Api-Version': '2022-11-28'
    };
    if (body !== null) {
      headers['Content-Type'] = 'application/json';
    }

    if (typeof this._deps.requestFn === 'function') {
      return this._deps.requestFn({ method, url, endpoint, headers, body });
    }

    const payload = body !== null ? JSON.stringify(body) : null;
    if (payload !== null) {
      headers['Content-Length'] = Buffer.byteLength(payload);
    }

    return new Promise((resolve, reject) => {
      const req = https.request({
        hostname: 'api.github.com',
        port: 443,
        path: endpoint,
        method,
        headers,
        timeout: 8000
      }, (res) => {
        let text = '';
        res.on('data', (chunk) => { text += chunk; });
        res.on('end', () => {
          let json = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch (_) {
            json = { message: text };
          }
          const status = Number(res.statusCode) || 500;
          resolve({ status, ok: status >= 200 && status < 300, data: json });
        });
      });
      req.on('error', reject);
      req.on('timeout', () => req.destroy(new Error('Timeout richiesta GitHub API')));
      if (payload !== null) req.write(payload);
      req.end();
    });
  }

  async listOpenIssues({ limit = 10 } = {}) {
    const perPage = Math.max(1, Math.min(30, Number(limit) || 10));
    const resp = await this._request('GET', `/repos/${this.repo}/issues?state=open&per_page=${perPage}`);
    if (!resp.ok && resp.status >= 400) {
      throw new Error(resp.data?.message || `Errore GitHub listOpenIssues (${resp.status})`);
    }
    const list = Array.isArray(resp.data) ? resp.data : [];
    return list
      .filter((item) => !item.pull_request)
      .map((item) => ({
        number: item.number,
        title: item.title,
        labels: Array.isArray(item.labels) ? item.labels.map((l) => (typeof l === 'string' ? l : l.name)) : [],
        url: item.html_url,
        createdAt: item.created_at
      }));
  }

  async createIssue({ title, body = '', category = 'idea' } = {}) {
    const cleanTitle = sanitizePublicGitHubText(title || '').trim();
    if (!cleanTitle) {
      throw new Error('Titolo issue mancante.');
    }
    const cleanBody = sanitizePublicGitHubText(body || '').trim();
    const catKey = String(category || 'idea').toLowerCase().trim();
    const label = CATEGORY_TO_LABEL[catKey] || CATEGORY_TO_LABEL.idea;

    let resp = await this._request('POST', `/repos/${this.repo}/issues`, {
      title: cleanTitle,
      body: cleanBody,
      labels: [label]
    });

    if ((resp.status === 403 || resp.status === 422) && !resp.ok) {
      resp = await this._request('POST', `/repos/${this.repo}/issues`, {
        title: cleanTitle,
        body: cleanBody
      });
    }

    if (!resp.ok && resp.status >= 400) {
      throw new Error(resp.data?.message || `Errore GitHub createIssue (${resp.status})`);
    }

    return {
      success: true,
      number: resp.data?.number,
      title: resp.data?.title || cleanTitle,
      url: resp.data?.html_url,
      label
    };
  }

  async commentOnIssue({ issueNumber, comment } = {}) {
    const num = Number(issueNumber);
    if (!Number.isInteger(num) || num <= 0) {
      throw new Error('Numero issue non valido.');
    }
    const cleanComment = sanitizePublicGitHubText(comment || '').trim();
    if (!cleanComment) {
      throw new Error('Testo commento mancante.');
    }

    const resp = await this._request('POST', `/repos/${this.repo}/issues/${num}/comments`, {
      body: cleanComment
    });
    if (!resp.ok && resp.status >= 400) {
      throw new Error(resp.data?.message || `Errore GitHub commentOnIssue (${resp.status})`);
    }

    return {
      success: true,
      issueNumber: num,
      url: resp.data?.html_url
    };
  }
}

const githubAssistant = new GitHubAssistant();
module.exports = githubAssistant;
module.exports.GitHubAssistant = GitHubAssistant;
module.exports.sanitizePublicGitHubText = sanitizePublicGitHubText;
module.exports.CATEGORY_TO_LABEL = CATEGORY_TO_LABEL;
