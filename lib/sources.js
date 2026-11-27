'use strict';

/**
 * Sources of a LinkPlay speaker.
 *
 * "Source" = what you can choose (the physical inputs plus the network).
 * "Service" = which streaming service plays while the source is the network
 * (TuneIn, Spotify, ...). A service can't be chosen with switchmode; it is started from the
 * service itself, from a preset or with "play URL".
 */

// Values of the onearz_source capability, in display order.
// input: name of the bit in LinkPlayApi.parseInputs (null = always available)
const SOURCES = [
  { id: 'network', switchmode: ['wifi'], input: null },
  { id: 'radio', switchmode: ['radio'], input: 'vendorBit7' },
  { id: 'bluetooth', switchmode: ['bluetooth'], input: 'bluetooth' },
  { id: 'line_in', switchmode: ['line-in'], input: 'lineIn' },
  { id: 'line_in2', switchmode: ['line-in2'], input: 'lineIn2' },
  { id: 'optical', switchmode: ['optical'], input: 'optical' },
];

// mode numbers of getPlayerStatus (LinkPlay documentation, checked on the ON.EARZ soundbar).
// The FM tuner sits in the speaker's own MCU, not in the LinkPlay module: after
// switchmode:radio the module reports mode 0 ("nothing playing"), title "Unknown",
// and it does not know the frequency. So on a speaker with a tuner, mode 0 = radio.
const RADIO_MODES = [0];
const MODE_SOURCE = {
  40: 'line_in',
  41: 'bluetooth',
  43: 'optical',
  47: 'line_in2',
};

const MODE_SERVICE = {
  1: 'airplay',
  2: 'dlna',
  31: 'spotify',
  32: 'tidal',
};

/**
 * Which source a getPlayerStatus mode belongs to (null = idle / unknown).
 * @param {boolean} hasRadio the speaker has an FM tuner (see availableSources)
 */
function sourceForMode(mode, hasRadio = true) {
  const m = Number(mode);
  if (RADIO_MODES.includes(m)) return hasRadio ? 'radio' : null;
  if (MODE_SOURCE[m]) return MODE_SOURCE[m];
  // 1 AirPlay, 2 DLNA, 10-39 network playback (playlist, http API, Spotify, Tidal, ...)
  if (m === 1 || m === 2 || (m >= 10 && m <= 39)) return 'network';
  return null;
}

// streaming services we can recognise, with the words that give them away
const SERVICE_HINTS = [
  { id: 'tunein', re: /tunein|radiotime/i },
  { id: 'iheartradio', re: /iheart/i },
  { id: 'spotify', re: /spotify/i },
  { id: 'tidal', re: /tidal/i },
  { id: 'napster', re: /napster|rhapsody/i },
  { id: 'alexa', re: /amazon|alexa/i },
];

const SERVICES = ['tunein', 'iheartradio', 'spotify', 'tidal', 'napster', 'alexa', 'airplay', 'dlna', 'stream', 'other'];

/**
 * Which streaming service plays. Only for the network source; null otherwise.
 * @param {object} status result of LinkPlayApi.getPlayerStatus()
 */
function serviceFor(status) {
  if (!status || sourceForMode(status.mode, false) !== 'network') return null;
  if (MODE_SERVICE[status.mode]) return MODE_SERVICE[status.mode];
  const text = [status.vendor, status.artist, status.uri].join(' ');
  const hit = SERVICE_HINTS.find(h => h.re.test(text));
  if (hit) return hit.id;
  return status.playing || status.title ? 'other' : null;
}

/** The sources this speaker has, from the plm_support bits of getStatusEx. */
function availableSources(inputs) {
  if (!inputs || !inputs.mask) return SOURCES.map(s => s.id); // unknown: show everything
  return SOURCES.filter(s => !s.input || inputs[s.input]).map(s => s.id);
}

module.exports = {
  SOURCES, SERVICES, RADIO_MODES, sourceForMode, serviceFor, availableSources,
};
