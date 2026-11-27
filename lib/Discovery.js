'use strict';

const dgram = require('dgram');
const LinkPlayApi = require('./LinkPlayApi');

const SSDP_ADDR = '239.255.255.250';
const SSDP_PORT = 1900;

// LinkPlay speakers announce themselves as a UPnP MediaRenderer
const SEARCH_TARGETS = [
  'urn:schemas-upnp-org:device:MediaRenderer:1',
  'urn:schemas-wiimu-com:service:PlayQueue:1',
  'ssdp:all',
];

function parseHeaders(msg) {
  const headers = {};
  String(msg).split(/\r?\n/).slice(1).forEach(line => {
    const i = line.indexOf(':');
    if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  });
  return headers;
}

/**
 * Send SSDP M-SEARCH requests and collect the IP addresses that answer.
 * @returns {Promise<Map<string, object>>} ip -> headers of the first answer
 */
function ssdpSearch({ timeout = 4000 } = {}) {
  return new Promise(resolve => {
    const found = new Map();
    let socket;
    try {
      socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    } catch (err) {
      resolve(found);
      return;
    }

    const finish = () => {
      try { socket.close(); } catch (e) { /* ignore */ }
      resolve(found);
    };

    socket.on('message', (msg, rinfo) => {
      if (!found.has(rinfo.address)) found.set(rinfo.address, parseHeaders(msg));
    });
    socket.on('error', finish);

    socket.bind(0, () => {
      try { socket.setMulticastTTL(4); } catch (e) { /* ignore */ }
      SEARCH_TARGETS.forEach((st, i) => {
        const req = [
          'M-SEARCH * HTTP/1.1',
          `HOST: ${SSDP_ADDR}:${SSDP_PORT}`,
          'MAN: "ssdp:discover"',
          'MX: 2',
          `ST: ${st}`,
          '', '',
        ].join('\r\n');
        // send each a couple of times, UDP is lossy
        [0, 600].forEach(delay => setTimeout(() => {
          socket.send(req, SSDP_PORT, SSDP_ADDR, () => {});
        }, delay + i * 50));
      });
    });

    setTimeout(finish, timeout);
  });
}

function udnFromHeaders(headers = {}) {
  const m = String(headers.usn || '').match(/uuid:([0-9a-f-]+)/i);
  return m ? m[1].toLowerCase() : null;
}

/**
 * Find LinkPlay speakers on the LAN.
 * Every IP that answers SSDP is checked with getStatusEx.
 * @returns {Promise<Array<{ip, name, uuid, udn, project, firmware, protocol}>>}
 */
async function discoverSpeakers({ timeout = 4000, log = () => {} } = {}) {
  const answers = await ssdpSearch({ timeout });
  log(`SSDP: ${answers.size} device(s) answered`);

  const checks = [...answers.entries()].map(async ([ip, headers]) => {
    const api = new LinkPlayApi({ host: ip, timeout: 2500 });
    try {
      const info = await api.getInfo();
      if (!info.uuid) return null;
      return {
        ip,
        name: info.name,
        uuid: info.uuid,
        udn: info.udn || udnFromHeaders(headers),
        project: info.project,
        firmware: info.firmware,
        protocol: api.protocol,
      };
    } catch (err) {
      return null; // not a LinkPlay speaker
    }
  });

  const results = (await Promise.all(checks)).filter(Boolean);
  log(`LinkPlay speakers: ${results.map(r => `${r.name}@${r.ip}`).join(', ') || 'none'}`);
  return results;
}

module.exports = { discoverSpeakers, ssdpSearch };
