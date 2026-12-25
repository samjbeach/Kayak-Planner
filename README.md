# Kayak Planner

A small installable web app (PWA) for planning paddles around Sydney and the Central Coast.

**Forecast:** air temperature, wind, rain chance and tide, hour by hour for 7 days, with good hours in green and fair hours in orange.

**Map:** street, NSW topo and NSW aerial maps with an OpenSeaMap sea-marks layer, plus launch spots: official boat ramps, OpenStreetMap slipways and put-ins, and your own spots with your verdicts, tide needs and notes. Draw routes by tapping, see distance and paddle time, save them with notes, import and export GPX, and jump to the forecast for any route or spot.

- Forecast, tide model, waves and water temperature from [Open-Meteo](https://open-meteo.com).
**Saved:** every route and spot you've saved, with search, groups, pins and notes, plus import and backup.

- Limits for "good" and "fair" can be changed in the app (sliders icon).
- Works offline with the last saved forecast and your saved routes (map tiles need a connection).
- Routes are stored on your phone only. Use Saved routes → Back up all now and then.

Modelled tide heights can be off in bays, rivers and estuaries. Check the official tide table for your launch spot.

Hosted with GitHub Pages: Settings → Pages → Deploy from a branch → `main` / root.

Map data: © OpenStreetMap contributors · Boat ramps: Maritime NSW Boat Ramps, © Transport for NSW (CC BY 4.0), trimmed to Sydney–Lake Macquarie in `data/boat-ramps.json` · © State of New South Wales (Spatial Services, DCS) · OpenSeaMap. Map library: [Leaflet](https://leafletjs.com) 1.9.4 (BSD-2-Clause), in `vendor/leaflet`.
