'use strict';

const Homey = require('homey');
const LinkPlayApi = require('../../lib/LinkPlayApi');
const { discoverSpeakers } = require('../../lib/Discovery');
const { SERVICES, availableSources } = require('../../lib/sources');

class SpeakerDriver extends Homey.Driver {

  async onInit() {
    this._registerFlowCards();
    this.log('Speaker driver initialised');
  }

  _registerFlowCards() {
    const sourceAutocomplete = async (query, args) => {
      const q = String(query || '').toLowerCase();
      return args.device.getSources()
        .map(id => ({ id, name: args.device._sourceName(id) }))
        .filter(s => s.name.toLowerCase().includes(q));
    };

    const selectSource = this.homey.flow.getActionCard('select_source');
    selectSource.registerArgumentAutocompleteListener('source', sourceAutocomplete);
    selectSource.registerRunListener(async args => args.device.selectSource(args.source.id));

    const sourceIs = this.homey.flow.getConditionCard('source_is');
    sourceIs.registerArgumentAutocompleteListener('source', sourceAutocomplete);
    sourceIs.registerRunListener(async args => args.device.isSource(args.source.id));

    const serviceIs = this.homey.flow.getConditionCard('service_is');
    serviceIs.registerArgumentAutocompleteListener('service', async (query, args) => {
      const q = String(query || '').toLowerCase();
      return SERVICES
        .map(id => ({ id, name: args.device._serviceName(id) }))
        .filter(s => s.name.toLowerCase().includes(q));
    });
    serviceIs.registerRunListener(async args => args.device.isService(args.service.id));

    this.homey.flow.getActionCard('play_preset')
      .registerRunListener(async args => args.device.playPreset(args.number));

    this.homey.flow.getActionCard('fm_station')
      .registerRunListener(async args => args.device.fmStation(args.direction));

    this.homey.flow.getActionCard('play_url')
      .registerRunListener(async args => args.device.playUrl(args.url));

    // ---- Radio Browser stations and favourites
    const stationAutocomplete = async query => {
      const q = String(query || '').trim();
      let list;
      try {
        // Belgian stations first; a search with no Belgian match looks worldwide
        list = await this.homey.app.searchStations(q, 'BE');
        if (q.length >= 3 && !list.length) list = await this.homey.app.searchStations(q, '');
      } catch (err) {
        throw new Error(this.homey.__('error.radiobrowser'));
      }
      return list.map(s => ({
        name: s.name,
        description: [s.country, s.codec, s.bitrate ? `${s.bitrate} kbps` : '', s.tags.join(', ')].filter(Boolean).join(' · '),
        image: /^https:\/\//i.test(s.favicon) ? s.favicon : undefined,
        id: s.id,
        url: s.url,
        favicon: s.favicon,
      }));
    };

    const favoriteAutocomplete = async query => {
      const q = String(query || '').toLowerCase();
      return this.homey.app.favorites.list()
        .filter(f => f.name.toLowerCase().includes(q))
        .map(f => ({ name: f.name, id: f.id, image: /^https:\/\//i.test(f.favicon) ? f.favicon : undefined }));
    };

    const playStation = this.homey.flow.getActionCard('play_station');
    playStation.registerArgumentAutocompleteListener('station', stationAutocomplete);
    playStation.registerRunListener(async args => args.device.playStation(args.station));

    const playFavorite = this.homey.flow.getActionCard('play_favorite');
    playFavorite.registerArgumentAutocompleteListener('favorite', favoriteAutocomplete);
    playFavorite.registerRunListener(async args => args.device.playFavorite(args.favorite.id));

    this.homey.flow.getActionCard('save_favorite')
      .registerRunListener(async args => {
        const fav = await args.device.saveCurrentAsFavorite(args.name);
        return { favorite: fav.name };
      });

    const addFavorite = this.homey.flow.getActionCard('add_favorite');
    addFavorite.registerArgumentAutocompleteListener('station', stationAutocomplete);
    addFavorite.registerRunListener(async args => {
      const s = args.station;
      try {
        this.homey.app.favorites.add({ name: s.name, url: s.url, favicon: s.favicon, source: 'radiobrowser', stationId: s.id });
      } catch (err) {
        throw new Error(this.homey.__(err.message === 'too_many' ? 'error.too_many' : 'error.bad_url'));
      }
    });

    const removeFavorite = this.homey.flow.getActionCard('remove_favorite');
    removeFavorite.registerArgumentAutocompleteListener('favorite', favoriteAutocomplete);
    removeFavorite.registerRunListener(async args => {
      this.homey.app.favorites.remove(args.favorite.id);
    });

    const favoriteIs = this.homey.flow.getConditionCard('favorite_is');
    favoriteIs.registerArgumentAutocompleteListener('favorite', favoriteAutocomplete);
    favoriteIs.registerRunListener(async args => args.device.getCapabilityValue('onearz_favorite') === args.favorite.id);
  }

  /** Called from pairing and repair: find speakers, mark the ones already added. */
  async _discover() {
    const speakers = await discoverSpeakers({ log: (...a) => this.log(...a) });
    const devices = this.getDevices();
    // keep paired devices' addresses up to date while we're at it
    for (const speaker of speakers) {
      const device = devices.find(d => d.matches(speaker));
      if (device) device.updateAddress(speaker).catch(this.error);
    }
    return speakers.map(s => ({ ...s, paired: devices.some(d => d.matches(s)) }));
  }

  async _check(ip) {
    ip = String(ip || '').trim();
    if (!ip) throw new Error(this.homey.__('pair.no_ip'));
    const api = new LinkPlayApi({ host: ip });
    let info;
    try {
      info = await api.getInfo();
    } catch (err) {
      throw new Error(`${this.homey.__('error.unreachable')} (${err.message})`);
    }
    if (!info.uuid) throw new Error(this.homey.__('error.not_linkplay'));
    return { ip, info, protocol: api.protocol };
  }

  async onPair(session) {
    session.setHandler('discover', async () => {
      const speakers = await this._discover();
      return speakers.map(s => ({ ip: s.ip, name: s.name, paired: s.paired }));
    });

    // returns a device object for Homey.createDevice()
    session.setHandler('check', async ({ ip }) => {
      const { info, protocol } = await this._check(ip);
      if (this.getDevices().some(d => d.matches(info))) throw new Error(this.homey.__('pair.already_added'));
      return {
        name: info.name || 'ON.EARZ',
        data: { id: info.uuid },
        settings: { ip: String(ip).trim(), poll_interval: 5 },
        store: {
          udn: info.udn,
          protocol,
          presets: info.presets || 6,
          inputs: info.inputs,
          sources: availableSources(info.inputs),
          firmware: info.firmware,
          project: info.project,
        },
      };
    });
  }

  async onRepair(session, device) {
    session.setHandler('discover', async () => {
      const speakers = await this._discover();
      return speakers.map(s => ({
        ip: s.ip, name: s.name, paired: false, self: device.matches(s),
      }));
    });

    session.setHandler('check', async ({ ip }) => {
      const { info, protocol } = await this._check(ip);
      if (String(device.getData().id).toUpperCase() !== info.uuid) {
        throw new Error(this.homey.__('error.other_speaker'));
      }
      await device.setSettings({ ip: String(ip).trim() });
      await device.setStoreValue('protocol', protocol).catch(() => {});
      device._createApi();
      return { name: device.getName() };
    });
  }

}

module.exports = SpeakerDriver;
