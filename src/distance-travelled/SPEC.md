# 1000 Distance Travelled — 4D exhibition system

A photography exhibition where captured **moments** go in, **kaleidoscopes**
come out, and the audience's response decides which **combinations** of
moments are shown, bred and fed back in as new moments.

The "4D" is literal. Every kaleidoscope has four axes:

| Axis | What it is in the work | How it is rendered |
| --- | --- | --- |
| x, y | The mirrored plane of the kaleidoscope | Polar fold into N mirrored segments |
| z (depth) | A tunnel you travel down | Log-polar mapping: each ring further in is the next moment |
| d (distance) | Where you are along the 1000-unit journey | Moments are ordered by distance; travelling down the tunnel moves d forward |

Time is what moves you along z, and z is what moves you along d. Standing in
front of the screen, the audience is carried through the journey one moment
per ring.

---

## 1. Input — the Moment

A moment is one photograph plus where and when it happened on the journey.

```jsonc
{
  "id": "m07",                 // stable id (filename stem if omitted)
  "src": "photos/m07.jpg",      // image, relative to the manifest
  "km": 412,                    // position on the journey, 0–1000
  "takenAt": "2026-06-14T18:02:00Z",  // optional
  "place": "Glen Coe",          // optional, shown in the caption
  "caption": "Last light on the ridge"  // optional
}
```

**Where moments come from (in priority order):**

1. **Manifest** — `public/moments/manifest.json` with a `moments` array
   (see `public/moments/manifest.example.json`). This is the exhibition
   install path: drop the photos in `public/moments/photos/`, list them, build.
2. **Drag and drop / Open** — drop photos onto the screen, or press `O`.
   EXIF is read in the browser: `DateTimeOriginal` orders them and GPS gives
   real distance (cumulative haversine between consecutive photos). Distances
   are then normalised onto 0–1000 so the last photo is at 1000.
   Without GPS, photos are spaced evenly in time order.
3. **Echoes** — kaleidoscopes the audience kept (see §3). These re-enter as
   moments, so the loop can feed itself.
4. **Placeholder moments** — if nothing else is loaded, eight generated
   landscapes stand in so the system always runs.

**What the system reads from each moment (analysis, on a 64×64 copy):**

| Feature | Range | Drives |
| --- | --- | --- |
| `luma` mean brightness | 0–1 | tunnel speed (bright = faster) |
| `sat` mean saturation | 0–1 | saturation gain of the output |
| `edge` edge energy (Sobel) | 0–1 | segment count (busy image = fewer mirrors) |
| `warmth` warm vs cool balance | −1–1 | hue drift direction |
| `focus` the image's visual centre | uv 0–1 | the point the kaleidoscope folds around |
| `palette` three dominant colours | rgb | HUD swatches and the transition tint |

---

## 2. Output — the Kaleidoscope

Each kaleidoscope is rendered live from a **combination**: two to four
moments plus a genome of parameters.

```jsonc
{
  "id": "c-3f9a1",
  "generation": 3,
  "parents": ["c-118e2", "c-77b0c"],  // empty for a new combination
  "moments": ["m02", "m07", "m11"],   // sorted by km: the journey order down the tunnel
  "segments": 8,      // mirror count, 3–16
  "twist": 0.22,      // spiral: angle added per unit of depth
  "speed": 0.18,      // how fast you travel down the tunnel
  "zoom": 1.1,        // ring density: how many moments are visible at once
  "spin": 0.04,       // slow rotation of the whole field
  "blend": 1,         // 0 rings · 1 screen (moments overlap) · 2 difference
  "hue": 0.05,        // hue rotation, −0.5–0.5
  "sat": 1.1,         // saturation gain
  "seed": 0.731       // jitter for the per-moment wedge offsets
}
```

**Surfaces it appears on:**

- **Exhibition screen** — full screen, one combination for `duration`
  seconds (default 24), a two-second crossfade to the next. Runs unattended.
- **Caption** (toggle `H`) — the distance range being travelled
  (`km 412 → 538`), the places and captions of the moments in view, the
  generation, and the combination's current score.
- **Stills** — `S` saves the current frame as a 3840-pixel-wide PNG,
  named after the combination id, for print.
- **Echoes** — a combination that has been kept twice is captured at
  768 pixels and becomes a new moment (§3).

---

## 3. Feedback loop — combinations

```
          ┌──────────── moments (photos + echoes) ◄──────────────┐
          ▼                                                       │
   choose combination ── explore: new pairing of under-seen moments│
          │            ├─ encore: replay a strong combination     │
          │            └─ breed: cross two top combinations       │
          ▼                                                       │
   render kaleidoscope  (24 s, or until the audience acts)        │
          ▼                                                       │
   audience signal: keep · skip · stayed · interacted             │
          ▼                                                       │
   score combination ─► score moments ─► kept twice? ─► echo ─────┘
```

**Signals.** Each showing is logged as
`{combinationId, shownAt, dwellMs, outcome, interactions}`.

| Signal | How it is given | Weight |
| --- | --- | --- |
| keep | `K`, `↑`, or tap the right side | +3 |
| complete | the audience let it run to the end | +1 |
| interaction | pointer, touch or key activity while it played | +0.25 each, max +1 |
| skip | `Space`, `→`, or tap the left side | −1.5 for an instant skip, easing to −0.75 at the end |

**Score.** `fitness = (sum of signal weights + 0.5) / (showings + 1)`. The
`+0.5` prior lets a new combination start slightly positive and the
denominator stops one lucky showing dominating. A moment's score is the mean
fitness of the combinations it has appeared in.

**Choosing the next combination.**

- **Explore** (probability 35%, falling to 15% as the population grows):
  a new combination of 2–4 moments, picked with weight
  `1 / (times shown + 1)`, so unseen photos surface first. Its genome is
  seeded from the moments' analysis (§1).
- **Encore** (20%): show an existing combination again, chosen by
  tournament from those already seen. This is how a strong combination
  collects the repeat keeps it needs to become an echo.
- **Breed** (the rest): pick two parents by tournament from the
  population (best of three, by fitness), cross them over
  (moments taken from both, parameters chosen per gene), then mutate
  (each numeric gene nudged with probability 0.3, and a 15% chance to swap
  one moment for a high-scoring one). The child's generation is one more
  than its older parent.
- The same combination never shows twice in a row, and the population is
  capped at 120, dropping the lowest-scoring combinations that have been
  shown at least twice.

**Echoes: output becomes input.** When a combination reaches two keeps, its
current frame is captured and added to the moments as an echo. Its distance
is the mean of its source moments, its caption names the combination, and it
can be combined like any photograph. Echo depth is capped at 3 (an echo of
an echo of an echo) and at 24 echoes, so the photographs always stay in the
majority.

**Memory.** The population, the log and the echoes are saved on the
exhibition machine (browser storage), so the work keeps learning across days.
`E` exports everything as JSON for analysis after the show; `?reset=1`
starts the loop again.

---

## 4. Running it

```
npm run dev          # then open /distance-travelled/
```

| Key | Action |
| --- | --- |
| `K` / `↑` | keep this combination |
| `Space` / `→` | skip to the next |
| `H` | show or hide the caption |
| `S` | save a 4K still |
| `O` | open photos |
| `E` | export the loop (JSON) |
| `L` | show the leaderboard |
| `F` | full screen |

URL options: `?duration=24` seconds per combination, `?explore=0.35`
starting explore rate, `?hud=0` start with the caption hidden,
`?manifest=path/to/manifest.json`, `?reset=1` clear the saved loop.
