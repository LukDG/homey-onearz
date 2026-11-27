'use strict';

// Web API used by the app settings page (settings/index.html)

function favError(homey, err) {
  const key = { bad_url: 'error.bad_url', too_many: 'error.too_many' }[err.message];
  return key ? new Error(homey.__(key)) : err;
}

module.exports = {
  async getStatus({ homey }) {
    return homey.drivers.getDriver('speaker').getDevices().map(d => d.getState());
  },

  async getFavorites({ homey }) {
    return homey.app.favorites.list();
  },

  async addFavorite({ homey, body }) {
    try {
      return homey.app.favorites.add({
        name: body.name,
        url: body.url,
        favicon: body.favicon,
        stationId: body.id,
        source: body.id ? 'radiobrowser' : 'stream',
      });
    } catch (err) {
      throw favError(homey, err);
    }
  },

  async updateFavorite({ homey, params, body }) {
    if (body.move) return homey.app.favorites.move(params.id, Number(body.move));
    return homey.app.favorites.rename(params.id, body.name);
  },

  async removeFavorite({ homey, params }) {
    return homey.app.favorites.remove(params.id);
  },

  async searchStations({ homey, query }) {
    try {
      return await homey.app.searchStations(query.q || '', query.country === 'all' ? '' : 'BE');
    } catch (err) {
      throw new Error(homey.__('error.radiobrowser'));
    }
  },

  async getLog({ homey }) {
    const logger = homey.app.logger;
    return {
      text: await logger.read(),
      size: logger.size,
      maxSize: logger.maxSize,
      enabled: logger.enabled,
    };
  },

  async clearLog({ homey }) {
    await homey.app.logger.clear();
    homey.app.log('Log cleared from the settings page');
    return { ok: true };
  },
};
