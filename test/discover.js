'use strict';

// Search the LAN for LinkPlay speakers via UPnP (SSDP), from your PC:
//   npm run discover
const { ssdpSearch, discoverSpeakers } = require('../lib/Discovery');

(async () => {
  const answers = await ssdpSearch({ timeout: 4000 });
  for (const [ip, h] of answers) console.log('SSDP', ip, h.st || h.nt || '', h.usn || '', h.server || '');
  console.log('\nLinkPlay speakers:', await discoverSpeakers());
})();
