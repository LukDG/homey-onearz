'use strict';

const Homey = require('homey');
const Logger = require('./lib/Logger');
const Favorites = require('./lib/Favorites');
const RadioBrowser = require('./lib/RadioBrowser');

class OnEarzApp extends Homey.App {

  async onInit() {
    // keep a copy of everything the app logs (this.log / this.error of app, driver and devices)
    this.logger = new Logger(this.homey);
    this.logger.capture();

    this.favorites = new Favorites(this.homey);
    this.radio = new RadioBrowser({
      userAgent: `Homey-ONEARZ/${this.homey.manifest.version} (be.lukdg.onearz)`,
      log: (...a) => this.log(...a),
    });

    // favourites changed (flow card, widget, settings page): update every speaker's picker
    this.favorites.onChange(() => {
      for (const device of this.homey.drivers.getDriver('speaker').getDevices()) {
        device.applyFavoriteOptions().catch(err => this.error(err.message));
      }
    });

    const widget = this.homey.dashboards.getWidget('remote');
    widget.registerSettingAutocompleteListener('speaker', async query => {
      const q = String(query || '').toLowerCase();
      return this.homey.drivers.getDriver('speaker').getDevices()
        .filter(d => d.getName().toLowerCase().includes(q))
        .map(d => ({ name: d.getName(), description: d.getSetting('ip'), id: String(d.getData().id) }));
    });
    this.log('ON.EARZ app started');
  }

  /** Search Radio Browser; country 'BE' by default, '' = all countries. */
  async searchStations(query, country = 'BE') {
    return this.radio.search(query, { country });
  }

}

module.exports = OnEarzApp;
