'use strict';

const fs = require('fs');
const path = require('path');
const Homey = require('homey');
const LinkPlayApi = require('../../lib/LinkPlayApi');
const { discoverSpeakers } = require('../../lib/Discovery');
const {
  SOURCES, sourceForMode, serviceFor, availableSources,
} = require('../../lib/sources');

const MAX_FAILURES = 3;
const REDISCOVER_MIN_INTERVAL = 60 * 1000;

const CAPABILITIES = [
  'volume_set', 'volume_mute',
  'speaker_playing', 'speaker_prev', 'speaker_next',
  'speaker_track', 'speaker_artist', 'speaker_album',
  'onearz_source', 'onearz_service', 'onearz_preset', 'onearz_favorite',
];

// own cover images in assets/covers/<source>.png, shown as album art
const COVERS = SOURCES.map(s => s.id);

class SpeakerDevice extends Homey.Device {

  async onInit() {
    this._failures = 0;
    this._lastSource = undefined;
    this._lastService = undefined;
    this._lastRediscover = 0;
    this._chosen = null; // preset chosen in Homey: { number, at, title }
    this._status = null;

    await this._migrateCapabilities();
    await this._applyPresetOptions(this.getStoreValue('presets') || 6);
    await this._applySourceOptions(this.getStoreValue('sources'));
    await this.applyFavoriteOptions();
    this._createApi();
    this._registerCapabilityListeners();
    await this._setupCovers();

    this._poll().catch(err => this.error('First poll failed:', err.message));
    this._startPolling();

    this.log(`Speaker "${this.getName()}" initialised at ${this.getSetting('ip')}`);
  }

  async _migrateCapabilities() {
    for (const cap of this.getCapabilities()) {
      if (!CAPABILITIES.includes(cap)) await this.removeCapability(cap).catch(this.error);
    }
    for (const cap of CAPABILITIES) {
      if (!this.hasCapability(cap)) await this.addCapability(cap).catch(this.error);
    }
  }

  _createApi() {
    this.api = new LinkPlayApi({
      host: this.getSetting('ip'),
      protocol: this.getStoreValue('protocol') || null,
    });
  }

  _startPolling() {
    this.homey.clearInterval(this._pollTimer);
    const seconds = Math.max(2, Number(this.getSetting('poll_interval')) || 5);
    this._pollTimer = this.homey.setInterval(() => {
      this._poll().catch(() => { /* handled in _poll */ });
    }, seconds * 1000);
  }

  _schedulePoll(delay = 1000) {
    this.homey.clearTimeout(this._quickPoll);
    this._quickPoll = this.homey.setTimeout(() => {
      this._poll().catch(() => {});
    }, delay);
  }

  /* ------------------------------------------------------------------ */
  /* Rediscovery (the speaker has no fixed IP)                          */
  /* ------------------------------------------------------------------ */

  /** True when a discovery result is this speaker. */
  matches(speaker) {
    const id = String(this.getData().id || '').toUpperCase();
    const udn = this.getStoreValue('udn');
    return (speaker.uuid && String(speaker.uuid).toUpperCase() === id)
      || (udn && speaker.udn && speaker.udn === udn);
  }

  async _rediscover() {
    if (Date.now() - this._lastRediscover < REDISCOVER_MIN_INTERVAL) return false;
    this._lastRediscover = Date.now();
    this.log('Speaker not reachable, searching via UPnP...');
    const speakers = await discoverSpeakers().catch(() => []);
    const me = speakers.find(s => this.matches(s));
    if (!me) {
      this.log('Speaker not found on the network');
      return false;
    }
    await this.updateAddress(me);
    return true;
  }

  /** Called by discovery (pairing, repair, rediscovery) when it sees this speaker. */
  async updateAddress(speaker) {
    if (speaker.udn && speaker.udn !== this.getStoreValue('udn')) {
      await this.setStoreValue('udn', speaker.udn).catch(this.error);
    }
    if (speaker.ip && speaker.ip !== this.getSetting('ip')) {
      this.log(`Speaker moved to ${speaker.ip}`);
      await this.setSettings({ ip: speaker.ip }).catch(this.error);
      this._createApi();
      this._schedulePoll(100);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Capability listeners                                               */
  /* ------------------------------------------------------------------ */

  _registerCapabilityListeners() {
    this.registerCapabilityListener('volume_set', async value => {
      await this.api.setVolume(Math.min(1, Math.max(0, value)) * 100);
    });

    this.registerCapabilityListener('volume_mute', async value => {
      await this.api.setMute(value);
    });

    this.registerCapabilityListener('speaker_playing', async value => {
      if (value) await this.api.play();
      else await this.api.pause().catch(() => this.api.stop());
      this._schedulePoll();
    });

    this.registerCapabilityListener('speaker_next', async () => {
      await this.api.next();
      this._schedulePoll(1500);
    });

    this.registerCapabilityListener('speaker_prev', async () => {
      await this.api.prev();
      this._schedulePoll(1500);
    });

    this.registerCapabilityListener('onearz_source', async value => {
      await this.selectSource(value);
    });

    this.registerCapabilityListener('onearz_favorite', async value => {
      if (!value || value === 'none') return;
      await this.playFavorite(value);
    });

    this.registerCapabilityListener('onearz_preset', async value => {
      await this.playPreset(Number(String(value).replace(/^p/, '')));
    });
  }

  /* ------------------------------------------------------------------ */
  /* Polling                                                            */
  /* ------------------------------------------------------------------ */

  async _poll() {
    if (this._polling || this._busy) return;
    this._polling = true;
    try {
      const status = await this.api.getPlayerStatus();
      this._status = status;
      if (this.api.protocol && this.api.protocol !== this.getStoreValue('protocol')) {
        await this.setStoreValue('protocol', this.api.protocol).catch(this.error);
      }

      const source = this._resolveSource(status);
      const own = this._ownStream(status, source);
      // a stream started with play:<url> keeps the old title/artist of the previous queue
      const service = own ? 'stream' : serviceFor(status);
      const radio = source === 'radio';

      await this._set('volume_set', status.volume / 100);
      await this._set('volume_mute', status.mute);
      // FM plays in the speaker's own tuner; the module itself reports "stop"
      await this._set('speaker_playing', radio || status.playing);
      // the module says "Unknown" when it plays nothing itself (FM, idle)
      const clean = v => (/^unknown$/i.test(v || '') ? '' : (v || ''));
      let track = clean(status.title);
      let artist = clean(status.artist);
      if (radio) [track, artist] = [this._sourceName('radio'), ''];
      else if (own) [track, artist] = [own.name || track, this._serviceName('stream')];
      await this._set('speaker_track', track);
      await this._set('speaker_artist', artist);
      await this._updateFavorite(status, source);
      await this._set('speaker_album', clean(status.album));
      if (source === null && !this._loggedModes) this._loggedModes = new Set();
      if (source === null && !this._loggedModes.has(status.mode)) {
        this._loggedModes.add(status.mode);
        this.log(`Unknown mode ${status.mode} (status ${status.status}, title "${status.title}")`);
      }
      await this._set('onearz_source', source);
      await this._set('onearz_service', service);
      await this._updatePreset(status, source);
      await this._showCover(source);

      if (this._lastSource !== undefined && source !== this._lastSource && source) {
        this._trigger('source_changed', { source: this._sourceName(source) });
      }
      if (this._lastService !== undefined && service !== this._lastService && service) {
        this._trigger('service_changed', { service: this._serviceName(service) });
      }
      this._lastSource = source;
      this._lastService = service;

      this._failures = 0;
      this._lastSeen = new Date().toISOString();
      if (!this.getAvailable()) {
        await this.setAvailable().catch(this.error);
        this.log('Speaker is back online');
        this._trigger('came_online', {});
      }
    } catch (err) {
      this._failures++;
      this.error(`Poll failed (${this._failures}):`, err.message);
      if (this._failures >= 2) {
        // maybe the speaker got a new IP address from DHCP
        const moved = await this._rediscover().catch(() => false);
        if (moved) this._schedulePoll(200);
      }
      if (this._failures >= MAX_FAILURES && this.getAvailable()) {
        await this.setUnavailable(this.homey.__('error.unreachable')).catch(this.error);
        await this._set('speaker_playing', false);
        this.log('Speaker went offline (switched off or out of reach)');
        this._trigger('went_offline', {});
      }
      throw err;
    } finally {
      this._polling = false;
    }
  }

  /**
   * Which source is active.
   *
   * Mode 0 is ambiguous on a speaker with an FM tuner: the LinkPlay module reports mode 0
   * ("nothing playing") both on FM (the tuner is in the speaker's own MCU) and on the network
   * when nothing plays. We remember which of the two it should be:
   * - chosen in Homey (network or FM) -> that one
   * - the speaker drops to mode 0 from a known source (e.g. FM button on the speaker) -> FM
   *
   * Right after a source is chosen in Homey, the speaker needs a few seconds to switch; during
   * that time we keep showing the chosen source instead of an older answer.
   */
  _resolveSource(status) {
    const hasRadio = this.getSources().includes('radio');
    let source = sourceForMode(status.mode, false);
    if (source === null && Number(status.mode) === 0 && hasRadio) {
      source = this.getStoreValue('idle_source') || 'radio';
    }
    if (source && Number(status.mode) !== 0 && this.getStoreValue('idle_source') !== 'radio') {
      // a known, non-idle source: a later drop to mode 0 is the FM button on the speaker
      this.setStoreValue('idle_source', 'radio').catch(this.error);
    }
    const wanted = this._wanted;
    if (wanted) {
      if (source === wanted.id || Date.now() - wanted.at > 8000) this._wanted = null;
      else return wanted.id;
    }
    return source;
  }

  _trigger(id, tokens) {
    this.homey.flow.getDeviceTriggerCard(id)
      .trigger(this, tokens)
      .catch(this.error);
  }

  async _set(cap, value) {
    if (!this.hasCapability(cap)) return;
    if (this.getCapabilityValue(cap) === value) return;
    await this.setCapabilityValue(cap, value).catch(this.error);
  }

  _sourceName(id) {
    return this.homey.__(`source.${id}`) || id;
  }

  _serviceName(id) {
    return this.homey.__(`service.${id}`) || id;
  }

  /* ------------------------------------------------------------------ */
  /* Sources                                                            */
  /* ------------------------------------------------------------------ */

  getSources() {
    return availableSources(this.getStoreValue('inputs'));
  }

  /** Show only the sources this speaker has in the picker. */
  async _applySourceOptions(ids) {
    if (!ids || !ids.length || ids.length === SOURCES.length) return;
    try {
      // translated titles come from the capability definition in the manifest
      const { values } = this.homey.manifest.capabilities.onearz_source;
      const keep = values.filter(v => ids.includes(v.id));
      if (keep.length) await this.setCapabilityOptions('onearz_source', { values: keep });
    } catch (err) {
      this.error('Could not limit the source list:', err.message);
    }
  }

  async selectSource(id) {
    const source = SOURCES.find(s => s.id === id);
    if (!source || !this.getSources().includes(id)) {
      throw new Error(this.homey.__('error.source_not_supported'));
    }
    let lastErr;
    for (const name of source.switchmode) {
      try {
        await this.api.switchMode(name);
        this.log(`Source ${id} selected (switchmode:${name})`);
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
      }
    }
    if (lastErr) {
      this.error(`Selecting source ${id} failed:`, lastErr.message);
      throw new Error(this.homey.__('error.source_failed'));
    }
    // network and FM both report mode 0 when idle: remember which one was chosen
    if (id === 'network' || id === 'radio') await this.setStoreValue('idle_source', id).catch(this.error);
    // show the choice right away and keep it while the speaker switches
    this._wanted = { id, at: Date.now() };
    await this._set('onearz_source', id);
    this._schedulePoll(2000);
  }

  isSource(id) {
    return this.getCapabilityValue('onearz_source') === id;
  }

  isService(id) {
    return this.getCapabilityValue('onearz_service') === id;
  }

  /* ------------------------------------------------------------------ */
  /* Presets                                                            */
  /* ------------------------------------------------------------------ */

  getPresetCount() {
    return this.getStoreValue('presets') || 6;
  }

  /** Limit the preset picker to the number of preset buttons of the speaker. */
  async _applyPresetOptions(count) {
    if (!count || count >= 10) return;
    try {
      const manifest = this.homey.manifest.capabilities.onearz_preset;
      const values = manifest.values.slice(0, count);
      await this.setCapabilityOptions('onearz_preset', { values });
    } catch (err) {
      this.error('Could not set the preset list:', err.message);
    }
  }

  /** @param {number} number 1-based preset number, as on the remote */
  async playPreset(number) {
    const n = Math.round(Number(number));
    if (!(n >= 1 && n <= this.getPresetCount())) throw new Error(this.homey.__('error.preset_range', { max: this.getPresetCount() }));
    this._busy = true;
    try {
      await this.api.playPreset(n);
      this.log(`Preset ${n} played`);
      this._chosen = { number: n, at: Date.now(), title: null };
      this._own = null;
      await this._set('onearz_preset', `p${n}`);
    } finally {
      this._busy = false;
    }
    this._schedulePoll(2500);
  }

  /**
   * The speaker can't tell which preset plays. A preset chosen in Homey stays selected
   * until the title changes (another station) or the source changes.
   */
  async _updatePreset(status, source) {
    const chosen = this._chosen;
    if (!chosen) {
      await this._set('onearz_preset', null);
      return;
    }
    if (Date.now() - chosen.at < 6000) return; // let the speaker settle first
    const title = `${source}|${status.title}`;
    if (chosen.title === null) {
      chosen.title = title;
      return;
    }
    if (chosen.title !== title) {
      this._chosen = null;
      await this._set('onearz_preset', null);
    }
  }

  /* ------------------------------------------------------------------ */
  /* FM                                                                 */
  /* ------------------------------------------------------------------ */

  /**
   * Next / previous FM station. The tuner is in the speaker's MCU, so there is no frequency
   * to read or set; next/prev in radio mode jump to the next/previous station.
   * @param {'up'|'down'} direction
   */
  async fmStation(direction) {
    if (!this.getSources().includes('radio')) throw new Error(this.homey.__('error.source_not_supported'));
    if (this.getCapabilityValue('onearz_source') !== 'radio') {
      await this.selectSource('radio');
      await new Promise(r => this.homey.setTimeout(r, 2000));
    }
    await this.setStoreValue('idle_source', 'radio').catch(this.error);
    if (direction === 'down') await this.api.prev();
    else await this.api.next();
    this.log(`FM: ${direction === 'down' ? 'previous' : 'next'} station`);
    this._schedulePoll(1500);
  }

  /* ------------------------------------------------------------------ */
  /* Streams, Radio Browser stations and favourites                     */
  /* ------------------------------------------------------------------ */

  get favorites() {
    return this.homey.app.favorites;
  }

  /**
   * Play a stream URL. name: shown as title when the stream itself sends none.
   */
  async playUrl(url, name = '') {
    const u = String(url || '').trim();
    if (!/^https?:\/\//i.test(u)) throw new Error(this.homey.__('error.bad_url'));
    await this.api.playUrl(u);
    this._chosen = null;
    this._own = { url: u, name: String(name || '').trim(), at: Date.now() };
    this._wanted = { id: 'network', at: Date.now() };
    await this._set('onearz_source', 'network');
    this.log(`Playing stream ${name ? `"${name}" ` : ''}${u}`);
    this._schedulePoll(2500);
  }

  /** @param {object} station a Radio Browser station { id, name, url } */
  async playStation(station) {
    if (!station || !station.url) throw new Error(this.homey.__('error.bad_url'));
    await this.playUrl(station.url, station.name);
    const fav = this.favorites.list().find(f => f.url === station.url);
    await this._set('onearz_favorite', fav ? fav.id : null);
    this.homey.app.radio.click(station.id).catch(() => {});
  }

  async playFavorite(id) {
    const fav = this.favorites.get(id);
    if (!fav) throw new Error(this.homey.__('error.favorite_not_found'));
    await this.playUrl(fav.url, fav.name);
    await this._set('onearz_favorite', fav.id);
    if (fav.stationId) this.homey.app.radio.click(fav.stationId).catch(() => {});
  }

  /** Save the stream that is playing now as a favourite. */
  async saveCurrentAsFavorite(name = '') {
    const status = await this.api.getPlayerStatus().catch(() => this._status);
    if (!status) throw new Error(this.homey.__('error.unreachable'));
    const source = sourceForMode(status.mode, false);
    if (source !== 'network' || !/^https?:\/\//i.test(status.uri || '')) {
      throw new Error(this.homey.__('error.nothing_to_save'));
    }
    const own = this._ownStream(status, source);
    const title = own || /^unknown$/i.test(status.title || '') ? '' : status.title;
    let fav;
    try {
      fav = this.favorites.add({
        name: name || (own && own.name) || title || status.artist,
        url: status.uri,
        source: 'stream',
      });
    } catch (err) {
      const key = { bad_url: 'error.bad_url', too_many: 'error.too_many' }[err.message];
      throw key ? new Error(this.homey.__(key)) : err;
    }
    this.log(`Favourite saved: "${fav.name}"`);
    await this._set('onearz_favorite', fav.id);
    return fav;
  }

  /**
   * The stream we started ourselves (or a favourite, found by its URL), while it plays.
   * @returns {{url, name}|null}
   */
  _ownStream(status, source) {
    if (source !== 'network' || Number(status.mode) === 0) return null;
    const own = this._own;
    if (own) {
      if (!status.uri || status.uri === own.url || Date.now() - own.at < 10000) return own;
      this._own = null;
    }
    const fav = status.uri && this.favorites.list().find(f => f.url === status.uri);
    return fav ? { url: fav.url, name: fav.name } : null;
  }

  /** Mark the favourite that is playing (compared by stream URL). */
  async _updateFavorite(status, source) {
    if (Date.now() - ((this._own && this._own.at) || 0) < 6000) return;
    let id = null;
    if (source === 'network' && status.uri) {
      const fav = this.favorites.list().find(f => f.url === status.uri || (this._own && f.url === this._own.url));
      if (fav) id = fav.id;
    }
    await this._set('onearz_favorite', id);
  }

  /** Fill the favourites picker with the favourites list. */
  async applyFavoriteOptions() {
    const list = this.favorites.list();
    const values = list.length
      ? list.map(f => ({ id: f.id, title: { en: f.name } }))
      : [{ id: 'none', title: this._allLanguages('favorite.none') }];
    const key = JSON.stringify(values);
    if (key === this._favoriteOptionsKey) return;
    this._favoriteOptionsKey = key;
    await this.setCapabilityOptions('onearz_favorite', { values }).catch(err => this.error('Favourite list:', err.message));
    const cur = this.getCapabilityValue('onearz_favorite');
    if (cur && !list.some(f => f.id === cur)) await this._set('onearz_favorite', null);
  }

  _allLanguages(key) {
    // translated in Homey's own language; used for every language key
    const text = this.homey.__(key);
    return Object.fromEntries(['en', 'nl', 'de', 'fr', 'it', 'sv', 'no', 'es', 'da', 'ru', 'pl', 'ko', 'ar'].map(l => [l, text]));
  }

  /* ------------------------------------------------------------------ */
  /* Album art: our own cover per source                                */
  /* ------------------------------------------------------------------ */

  async _setupCovers() {
    this._coverImages = {};
    for (const id of COVERS) {
      try {
        const file = path.join(__dirname, '..', '..', 'assets', 'covers', `${id}.png`);
        if (!fs.existsSync(file)) continue;
        // Homey serves images from /userdata
        const target = `/userdata/cover-${id}.png`;
        fs.copyFileSync(file, target);
        const image = await this.homey.images.createImage();
        image.setPath(target);
        this._coverImages[id] = image;
      } catch (err) {
        this.error(`Cover ${id} not available:`, err.message);
      }
    }
  }

  async _showCover(source) {
    if (!source || source === this._coverShown) return;
    const image = this._coverImages && this._coverImages[source];
    if (!image) return;
    this._coverShown = source;
    await this.setAlbumArtImage(image).catch(err => this.error('Album art failed:', err.message));
  }

  /* ------------------------------------------------------------------ */
  /* Dashboard widget and settings page                                 */
  /* ------------------------------------------------------------------ */

  getState() {
    const source = this.getCapabilityValue('onearz_source');
    const service = this.getCapabilityValue('onearz_service');
    return {
      id: String(this.getData().id),
      name: this.getName(),
      ip: this.getSetting('ip'),
      available: this.getAvailable(),
      volume: this.getCapabilityValue('volume_set'),
      mute: this.getCapabilityValue('volume_mute'),
      playing: this.getCapabilityValue('speaker_playing'),
      track: this.getCapabilityValue('speaker_track'),
      artist: this.getCapabilityValue('speaker_artist'),
      source,
      sourceName: source ? this._sourceName(source) : '',
      service,
      serviceName: service ? this._serviceName(service) : '',
      preset: this.getCapabilityValue('onearz_preset'),
      favorite: this.getCapabilityValue('onearz_favorite'),
      favorites: this.favorites.list().map(f => ({ id: f.id, name: f.name, favicon: f.favicon })),
      canSave: !!(this._status && sourceForMode(this._status.mode, false) === 'network' && /^https?:/i.test(this._status.uri || '')),
      presets: this.getPresetCount(),
      sources: this.getSources().map(id => ({ id, name: this._sourceName(id) })),
      mode: this._status ? this._status.mode : null,
      firmware: this.getStoreValue('firmware') || '',
      project: this.getStoreValue('project') || '',
      lastSeen: this._lastSeen || null,
    };
  }

  async widgetAction(action, value) {
    switch (action) {
      case 'volume': return this.triggerCapabilityListener('volume_set', Number(value));
      case 'mute': return this.triggerCapabilityListener('volume_mute', !!value);
      case 'play': return this.triggerCapabilityListener('speaker_playing', !!value);
      case 'next': return this.triggerCapabilityListener('speaker_next', true);
      case 'prev': return this.triggerCapabilityListener('speaker_prev', true);
      case 'source': return this.selectSource(String(value));
      case 'preset': return this.playPreset(Number(value));
      case 'fm': return this.fmStation(value === 'down' ? 'down' : 'up');
      case 'favorite': return this.playFavorite(String(value));
      case 'station': return this.playStation(value);
      case 'save': return this.saveCurrentAsFavorite();
      default: throw new Error(`Unknown action ${action}`);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Lifecycle                                                          */
  /* ------------------------------------------------------------------ */

  async onSettings({ newSettings, changedKeys }) {
    if (changedKeys.includes('ip')) {
      const test = new LinkPlayApi({ host: newSettings.ip });
      try {
        await test.getInfo();
      } catch (err) {
        throw new Error(this.homey.__('error.unreachable'));
      }
      this.api = test;
    }
    if (changedKeys.includes('poll_interval')) {
      this.homey.setTimeout(() => this._startPolling(), 100);
    }
  }

  onDeleted() {
    this.homey.clearInterval(this._pollTimer);
    this.homey.clearTimeout(this._quickPoll);
  }

  onUninit() {
    this.onDeleted();
  }

}

module.exports = SpeakerDevice;
