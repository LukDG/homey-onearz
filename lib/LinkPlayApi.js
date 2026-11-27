'use strict';

const http = require('http');
const https = require('https');

/**
 * Small client for the local LinkPlay / WiiMu HTTP API:
 *   http://<ip>/httpapi.asp?command=<command>
 * Older firmware (like 4.2 on the ON.EARZ soundbar) answers on http; newer firmware only on https
 * with a self-signed certificate. We try http first and switch to https when http fails.
 */
class LinkPlayApi {

  constructor({ host, timeout = 5000, protocol = null }) {
    this.host = String(host || '').trim();
    this.timeout = timeout;
    this.protocol = protocol; // 'http' | 'https' | null (= find out)
  }

  /** Send a command; returns the raw text answer. */
  async command(cmd) {
    const order = this.protocol ? [this.protocol] : ['http', 'https'];
    let lastErr;
    for (const proto of order) {
      try {
        const text = await this._request(proto, cmd);
        this.protocol = proto;
        return text;
      } catch (err) {
        lastErr = err;
      }
    }
    // the remembered protocol failed: next time try both again
    if (this.protocol && order.length === 1) this.protocol = null;
    throw lastErr;
  }

  /** Send a command that answers JSON. */
  async json(cmd) {
    const text = await this.command(cmd);
    if (/^\s*unknown command/i.test(text)) throw LinkPlayApi._unknown(cmd);
    try {
      // some firmware writes a trailing comma: {"securemode":"0",}
      return JSON.parse(text.replace(/,\s*}/g, '}'));
    } catch (err) {
      throw new Error(`Invalid answer to ${cmd}: ${text.slice(0, 80)}`);
    }
  }

  /** Send a command that answers "OK" (or "Failed"/"unknown command"). */
  async ok(cmd) {
    const text = String(await this.command(cmd)).trim();
    if (/^unknown command/i.test(text)) throw LinkPlayApi._unknown(cmd);
    if (/^fail/i.test(text)) throw new Error(`${cmd}: ${text}`);
    return text;
  }

  static _unknown(cmd) {
    const err = new Error(`Unknown command: ${cmd}`);
    err.code = 'UNKNOWN_COMMAND';
    return err;
  }

  _request(proto, cmd) {
    const lib = proto === 'https' ? https : http;
    const url = `${proto}://${this.host}/httpapi.asp?command=${cmd}`;
    return new Promise((resolve, reject) => {
      const req = lib.get(url, {
        timeout: this.timeout,
        rejectUnauthorized: false, // LinkPlay uses a self-signed certificate
      }, res => {
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error(`HTTP ${res.statusCode}`));
          return;
        }
        let data = '';
        res.setEncoding('utf8');
        res.on('data', chunk => { data += chunk; });
        res.on('end', () => resolve(data));
      });
      req.on('timeout', () => req.destroy(new Error('Timeout')));
      req.on('error', reject);
    });
  }

  /* ------------------------------------------------------------------ */
  /* Reading                                                            */
  /* ------------------------------------------------------------------ */

  /** Device info (getStatusEx, falls back to getStatus on very old firmware). */
  async getInfo() {
    let raw;
    try {
      raw = await this.json('getStatusEx');
    } catch (err) {
      if (err.code !== 'UNKNOWN_COMMAND') throw err;
      raw = await this.json('getStatus');
    }
    return {
      raw,
      uuid: String(raw.uuid || '').toUpperCase() || null,
      udn: String(raw.upnp_uuid || '').replace(/^uuid:/i, '').toLowerCase() || null,
      name: raw.DeviceName || raw.ssid || 'LinkPlay',
      project: raw.project || '',
      firmware: raw.firmware || '',
      hardware: raw.hardware || '',
      mac: raw.MAC || '',
      presets: Number(raw.preset_key) || 0,
      inputs: LinkPlayApi.parseInputs(raw.plm_support),
    };
  }

  /** Playback status, with Title/Artist/Album decoded from hex. */
  async getPlayerStatus() {
    const raw = await this.json('getPlayerStatus');
    return {
      raw,
      mode: Number(raw.mode),
      status: String(raw.status || ''), // play | pause | stop | load | none
      playing: ['play', 'load', 'loading'].includes(String(raw.status || '').toLowerCase()),
      volume: Math.max(0, Math.min(100, Number(raw.vol) || 0)),
      mute: String(raw.mute) === '1',
      title: LinkPlayApi.hexToText(raw.Title),
      artist: LinkPlayApi.hexToText(raw.Artist),
      album: LinkPlayApi.hexToText(raw.Album),
      uri: LinkPlayApi.hexToText(raw.uri),
      vendor: raw.vendor ? LinkPlayApi.hexToText(raw.vendor) : '',
    };
  }

  /* ------------------------------------------------------------------ */
  /* Control                                                            */
  /* ------------------------------------------------------------------ */

  setVolume(percent) {
    const v = Math.round(Math.max(0, Math.min(100, percent)));
    return this.ok(`setPlayerCmd:vol:${v}`);
  }

  setMute(on) { return this.ok(`setPlayerCmd:mute:${on ? 1 : 0}`); }

  play() { return this.ok('setPlayerCmd:resume'); }

  pause() { return this.ok('setPlayerCmd:pause'); }

  stop() { return this.ok('setPlayerCmd:stop'); }

  next() { return this.ok('setPlayerCmd:next'); }

  prev() { return this.ok('setPlayerCmd:prev'); }

  /** Play a stream / file URL. */
  playUrl(url) { return this.ok(`setPlayerCmd:play:${encodeURI(String(url).trim())}`); }

  /** Preset button 1..n (as on the remote / in the app). */
  playPreset(number) { return this.ok(`MCUKeyShortClick:${Math.round(number)}`); }

  /** switchmode:<name>, e.g. wifi, line-in, bluetooth, optical, line-in2 */
  switchMode(name) { return this.ok(`setPlayerCmd:switchmode:${name}`); }

  /* ------------------------------------------------------------------ */
  /* Helpers                                                            */
  /* ------------------------------------------------------------------ */

  static hexToText(hex) {
    const s = String(hex || '').trim();
    if (!s) return '';
    if (!/^[0-9a-f]+$/i.test(s) || s.length % 2) return s; // already plain text
    try {
      return Buffer.from(s, 'hex').toString('utf8').replace(/\0/g, '').trim();
    } catch (err) {
      return s;
    }
  }

  /**
   * plm_support is a bit mask of the physical inputs.
   * bit 1 line-in, 2 bluetooth, 3 USB, 4 optical, 6 coaxial, 8 line-in 2, 15 USB DAC.
   * Other bits (bit 7 on the ON.EARZ soundbar) are vendor specific, e.g. an FM tuner in the MCU.
   */
  static parseInputs(mask) {
    const n = typeof mask === 'number' ? mask : parseInt(String(mask || '0'), 16) || 0;
    const has = bit => (n & (1 << bit)) !== 0;
    return {
      mask: n,
      lineIn: has(1),
      bluetooth: has(2),
      usb: has(3),
      optical: has(4),
      coaxial: has(6),
      vendorBit7: has(7),
      lineIn2: has(8),
    };
  }

}

module.exports = LinkPlayApi;
