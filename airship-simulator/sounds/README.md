# Sounds

`wind-loop.mp3`: "Wind in Swedish pine forest at 25 mps", a field recording from Wikimedia Commons
(https://commons.wikimedia.org/wiki/File:Wind_in_Swedish_pine_forest_at_25_mps.ogg), trimmed to
56 s with a 4-second crossfade so it loops, and re-encoded as MP3. Commons hosts only freely
licensed files; the file's page gives its author and exact licence (not checked from here,
since that page couldn't be opened from the build machine).

`js/audio.js` plays it once it has loaded, in place of the synthesised wind layers: quiet and
dull at low airspeed, louder and brighter as the airspeed rises (0 to 40 km/h).
