# Music

Exploration music for the simulator. `js/music.js` plays the two takes in turn after you press Fly, crossfading over the last 4 seconds of each. The menu has Music on/off and Music volume (saved with the other settings).

| File | Length | Path from the page |
|---|---|---|
| `cloudborne-caravan.mp3` | 2:32 | `music/cloudborne-caravan.mp3` |
| `cloudborne-caravan_alt.mp3` | 2:44 | `music/cloudborne-caravan_alt.mp3` |

Two takes of one song, "Cloudborne Caravan" (MP3, 48 kHz stereo, about 190 kb/s), so they can play in turn. Both build to an ending instead of looping cleanly: crossfade between them, or fade out and in, rather than setting `loop`.

Made on 2026-12-29 with Suno (model V5, instrumental) through sunoapi.org, from this prompt:

> Whimsical instrumental airship exploration soundtrack. Gentle orchestral folk-fantasy, lilting 6/8 rhythm, playful flute, pizzicato strings, acoustic guitar, soft accordion, piano and celesta. Evoke floating above alpine valleys, winding rivers and enchanted forests. Nostalgic, carefree, curious and quietly adventurous. Memorable melodies, airy passages and gentle orchestral swells. Peaceful storybook magic, effortless flight, seamless loop feel. No vocals, lyrics or humming.
