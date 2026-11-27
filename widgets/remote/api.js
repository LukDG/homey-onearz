'use strict';

function findDevice(homey, id) {
  const devices = homey.drivers.getDriver('speaker').getDevices();
  if (!devices.length) throw new Error('No speaker added yet');
  if (!id) return devices[0];
  const device = devices.find(d => String(d.getData().id) === String(id));
  if (!device) throw new Error('Speaker not found');
  return device;
}

module.exports = {
  async getState({ homey, query }) {
    return findDevice(homey, query.id).getState();
  },

  async action({ homey, body }) {
    const { id, action, value } = body || {};
    await findDevice(homey, id).widgetAction(action, value);
    return { ok: true };
  },

  async search({ homey, query }) {
    try {
      const list = await homey.app.searchStations(query.q || '', query.country === 'all' ? '' : 'BE');
      return list.slice(0, 15);
    } catch (err) {
      throw new Error(homey.__('error.radiobrowser'));
    }
  },

  async addFavorite({ homey, body }) {
    try {
      return homey.app.favorites.add({
        name: body.name, url: body.url, favicon: body.favicon, stationId: body.id, source: 'radiobrowser',
      });
    } catch (err) {
      const key = { bad_url: 'error.bad_url', too_many: 'error.too_many' }[err.message];
      throw key ? new Error(homey.__(key)) : err;
    }
  },
};
