'use strict';

const crypto = require('crypto');

const KEY = 'favorites';
const MAX = 60;

/**
 * Favourite stations, kept in Homey (app settings) and shared by all speakers.
 * A favourite is { id, name, url, favicon, source } where source is 'radiobrowser' or 'stream'
 * (saved from what was playing).
 */
class Favorites {

  constructor(homey) {
    this.homey = homey;
    this._listeners = new Set();
  }

  list() {
    const list = this.homey.settings.get(KEY);
    return Array.isArray(list) ? list : [];
  }

  get(id) {
    return this.list().find(f => f.id === id) || null;
  }

  onChange(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _save(list) {
    this.homey.settings.set(KEY, list);
    for (const fn of this._listeners) {
      try { fn(list); } catch (err) { /* ignore */ }
    }
  }

  /**
   * Add a favourite (or rename it when the same stream is already a favourite).
   * @returns the favourite
   */
  add({ name, url, favicon = '', source = 'stream', stationId = '' }) {
    const u = String(url || '').trim();
    if (!/^https?:\/\//i.test(u)) throw new Error('bad_url');
    const n = String(name || '').trim().slice(0, 60) || u.replace(/^https?:\/\//i, '').split(/[/?]/)[0];
    const list = this.list();
    const existing = list.find(f => f.url === u || (stationId && f.stationId === stationId));
    if (existing) {
      existing.name = n;
      if (favicon) existing.favicon = favicon;
      this._save(list);
      return existing;
    }
    if (list.length >= MAX) throw new Error('too_many');
    const fav = {
      id: crypto.randomBytes(4).toString('hex'),
      name: n,
      url: u,
      favicon: String(favicon || ''),
      source,
      stationId: String(stationId || ''),
    };
    list.push(fav);
    this._save(list);
    return fav;
  }

  remove(id) {
    const list = this.list();
    const next = list.filter(f => f.id !== id);
    if (next.length === list.length) return false;
    this._save(next);
    return true;
  }

  rename(id, name) {
    const list = this.list();
    const fav = list.find(f => f.id === id);
    if (!fav) return null;
    fav.name = String(name || '').trim().slice(0, 60) || fav.name;
    this._save(list);
    return fav;
  }

  move(id, delta) {
    const list = this.list();
    const i = list.findIndex(f => f.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= list.length) return false;
    [list[i], list[j]] = [list[j], list[i]];
    this._save(list);
    return true;
  }

}

Favorites.MAX = MAX;
module.exports = Favorites;
