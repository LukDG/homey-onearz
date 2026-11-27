# ON.EARZ for Homey (be.lukdg.onearz)

Local control of ON.EARZ wifi speakers and soundbars ("Lounge Play" app) and other LinkPlay/WiiMu
speakers, through the LinkPlay HTTP API (`http://<ip>/httpapi.asp?command=...`). No cloud account.

Tested on the ON.EARZ soundbar `OE_VAALEXSB80` (LinkPlay A31, firmware 4.2.6917, FM tuner, Alexa).

## Features
- Volume, mute, play/pause, next/previous
- Now playing: title and artist (TuneIn shows the station), own cover per source as album art
- Source picker: network/streaming, FM radio, Bluetooth, Line in, Line in 2, Optical
  (only the inputs the speaker reports in `plm_support`)
- Streaming service (read only): TuneIn, iHeartRadio, Spotify, TIDAL, Napster, Alexa, AirPlay, DLNA
- Presets 1-6 (`MCUKeyShortClick`), same as the preset buttons
- FM: next/previous station (in radio mode `next`/`prev` jump to the next station)
- Play a stream URL
- Radio stations from Radio Browser (radio-browser.info, open community database, no key): search
  by name, Belgian stations first (about 460), worldwide when nothing Belgian matches
- Favourites kept in Homey and shared by all speakers: add from Radio Browser or save the stream that
  is playing; pick them in the device view, the widget, Flows and the settings page (rename, reorder,
  remove). Firmware 4.2 has no stored presets with names (`GetKeyMapping` is empty), so these replace them.
- Flows: source changed, streaming service changed, came online, went offline; source is, service is;
  favourite is playing; select source, play preset, FM next/previous station, play station, play
  favourite, save what is playing as favourite, add station to favourites, remove favourite, play stream
- Settings page: live status of every speaker plus a log
- Dashboard widget "ON.EARZ remote"
- No fixed IP needed: speakers are found via UPnP (SSDP) and identified by their LinkPlay UUID,
  so a new DHCP address is picked up automatically

## What the speaker can't tell us
- **On/off**: only on the speaker itself. A speaker that is off disappears from the network; the device
  goes unavailable and the "went offline" flow card fires. There is no on/off button in Homey.
- **FM**: the tuner is in the speaker's own MCU. After `switchmode:radio` the LinkPlay module reports
  mode 0 / "Unknown" and does not know the frequency, so there is no frequency slider or "tune to".
  The module also reports mode 0 on the network when nothing plays, so mode 0 is ambiguous: the app
  remembers whether network or FM was chosen in Homey, and treats a drop to mode 0 from a playing
  source as the FM button on the speaker. Right after a source is chosen, the choice is kept for up to
  8 seconds while the speaker switches.
- **Stream titles**: after `play:<url>` the module keeps the title/artist of the previous queue, so for
  streams started from Homey (and favourites, found by URL) the app shows its own station name.
- **Radioplayer.be**: its database needs a partner agreement (API key and certificate), so the app uses
  Radio Browser instead.
- **Preset names**: firmware 4.2 has no `getPresetInfo`. The preset picker shows "Preset 1-6"; a preset
  chosen in Homey stays selected until the title or source changes.

## Run / test
```
npm run discover              # search speakers on the LAN via UPnP
npm test -- <ip>              # read-only probe of one speaker
homey app run --remote        # run on your Homey Pro
```
Pairing searches the network; an IP address can also be entered by hand.

Edit `.homeycompose/` and not `app.json` (that file is generated).

## Artwork
`python3 scripts/make-artwork.py` draws all images, covers and icons from scratch (generic soundbar,
no manufacturer logo or photo). Needs Pillow and numpy.

## Versioning
See VERSIONING.md. Short version: `node scripts/set-version.js changelog.json` (a text per language)
then `homey app validate --level publish` and `homey app publish`.
