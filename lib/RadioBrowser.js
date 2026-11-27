'use strict';

const https = require('https');
const dns = require('dns').promises;

/**
 * Client for Radio Browser (https://www.radio-browser.info), an open community database of
 * internet radio stations. No account or key needed.
 *
 * Etiquette asked by the project: pick a server from the DNS list, send a descriptive
 * User-Agent, and report a "click" when a station is played.
 */

const FALLBACK_SERVERS = [
  'de1.api.radio-browser.info',
  'de2.api.radio-browser.info',
  'fi1.api.radio-browser.info',
  'nl1.api.radio-browser.info',
];

class RadioBrowser {

  constructor({ userAgent = 'Homey-ONEARZ', timeout = 8000, log = () => {} } = {}) {
    this.userAgent = userAgent;
    this.timeout = timeout;
    this.log = log;
    this._servers = null;
    this._serversAt = 0;
    this._cache = new Map(); // query -> { at, result }
  }

  async _getServers() {
    if (this._servers && Date.now() - this._serversAt < 6 * 3600 * 1000) return this._servers;
    let servers = [];
    try {
      const srv = await dns.resolveSrv('_api._tcp.radio-browser.info');
      servers = srv.map(s => s.name);
    } catch (err) {
      this.log('Radio Browser: DNS lookup failed, using the fallback list');
    }
    if (!servers.length) servers = FALLBACK_SERVERS.slice();
    // random order spreads the load, as the project asks
    servers.sort(() => Math.random() - 0.5);
    this._servers = servers;
    this._serversAt = Date.now();
    return servers;
  }

  _get(host, path) {
    return new Promise((resolve, reject) => {
      const req = https.get({
        host,
        path,
        timeout: this.timeout,
        headers: { 'User-Agent': this.userAgent, Accept: 'application/json' },
      }, res => {
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error(`HTTP ${res.statusCode}`));
          return;
        }
        let data = '';
        res.setEncoding('utf8');
        res.on('data', c => { data += c; });
        res.on('end', () => {
          try {
            resolve(JSON.parse(data));
          } catch (err) {
            reject(new Error('Invalid answer from Radio Browser'));
          }
        });
      });
      req.on('timeout', () => req.destroy(new Error('Timeout')));
      req.on('error', reject);
    });
  }

  async _request(path) {
    const servers = await this._getServers();
    let lastErr;
    for (const host of servers) {
      try {
        return await this._get(host, path);
      } catch (err) {
        lastErr = err;
        this.log(`Radio Browser: ${host} failed (${err.message})`);
      }
    }
    throw lastErr || new Error('Radio Browser not reachable');
  }

  static _station(s) {
    return {
      id: s.stationuuid,
      name: String(s.name || '').trim(),
      url: s.url_resolved || s.url,
      favicon: s.favicon || '',
      country: s.countrycode || '',
      codec: s.codec || '',
      bitrate: Number(s.bitrate) || 0,
      tags: String(s.tags || '').split(',').map(t => t.trim()).filter(Boolean).slice(0, 4),
      votes: Number(s.votes) || 0,
    };
  }

  /**
   * Search stations by name. Belgian stations by default, most listened to first.
   * @param {string} query part of the name ("nostal", "studio brussel")
   * @param {object} opts { country: 'BE' | '' (all), limit }
   */
  async search(query, { country = 'BE', limit = 25 } = {}) {
    const q = String(query || '').trim();
    const key = `${country}|${q.toLowerCase()}|${limit}`;
    const cached = this._cache.get(key);
    if (cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.result;

    const params = new URLSearchParams({
      hidebroken: 'true',
      order: 'clickcount',
      reverse: 'true',
      limit: String(limit),
    });
    if (q) params.set('name', q);
    if (country) params.set('countrycode', country);
    const list = await this._request(`/json/stations/search?${params}`);

    // the database has duplicates (same name and stream): keep the first
    const seen = new Set();
    const result = list.map(RadioBrowser._station).filter(s => {
      const k = `${s.name.toLowerCase()}|${s.url}`;
      if (!s.url || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    this._cache.set(key, { at: Date.now(), result });
    if (this._cache.size > 200) this._cache.delete(this._cache.keys().next().value);
    return result;
  }

  /** Tell Radio Browser a station was played (counts towards its popularity). */
  async click(stationId) {
    if (!stationId) return;
    try {
      await this._request(`/json/url/${encodeURIComponent(stationId)}`);
    } catch (err) {
      // not important
    }
  }

}

module.exports = RadioBrowser;
