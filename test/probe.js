'use strict';

// Quick read-only check from your PC (same LAN as the speaker):
//   npm test -- 192.168.1.50
const LinkPlayApi = require('../lib/LinkPlayApi');
const { sourceForMode, serviceFor, availableSources } = require('../lib/sources');

(async () => {
  const host = process.argv[2];
  if (!host) {
    console.log('Usage: npm test -- <ip>');
    process.exit(1);
  }
  const api = new LinkPlayApi({ host });
  const info = await api.getInfo();
  const sources = availableSources(info.inputs);
  console.log('Protocol :', api.protocol);
  console.log('Name     :', info.name);
  console.log('UUID     :', info.uuid, '/', info.udn);
  console.log('Project  :', info.project, 'firmware', info.firmware, 'hardware', info.hardware);
  console.log('Presets  :', info.presets);
  console.log('Inputs   :', info.inputs);
  console.log('Sources  :', sources.join(', '));

  const s = await api.getPlayerStatus();
  console.log('\nMode     :', s.mode, '->', sourceForMode(s.mode, sources.includes('radio')));
  console.log('Service  :', serviceFor(s));
  console.log('Status   :', s.status, s.playing ? '(playing)' : '');
  console.log('Volume   :', s.volume, s.mute ? '(muted)' : '');
  console.log('Title    :', s.title);
  console.log('Artist   :', s.artist);
  console.log('Album    :', s.album);
  console.log('URI      :', s.uri.slice(0, 100));
})().catch(err => {
  console.error('FAILED:', err.message);
  process.exit(1);
});
