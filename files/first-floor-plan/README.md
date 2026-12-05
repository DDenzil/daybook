# First floor plan and 3D model

An interactive 3D model and a dimensioned plan of a one-bedroom first floor
(25'-0" x 24'-7" plus the bath extension on the parapet strip).

![Realistic view](assets/preview.png)

## Pages

- `index.html`: the interactive 3D model, with five views: Model, Roof on, Furnished, Realistic
  and Floor plan. Add `#model`, `#roof`, `#furnished`, `#real` or `#plan` to the address to open a
  view directly. Press H to hide or show the controls.
  - Furnished and Realistic have a Day / Night switch (night turns all the lights on).
  - Paint: preset swatches plus an "Any colour" picker, separately for inside and outside walls.
  - Language: English or Nepali (नेपाली). The choice is remembered; `?lang=ne` opens in Nepali.
- `plan.html`: the floor plan sheet with the room schedule and the design notes.

`plan.html` is a single self-contained file. `index.html` needs the `textures/` folder next to
it for the Realistic view; the other views work without it. The 3D page loads three.js 0.160.0 from
the jsDelivr CDN, so it needs an internet connection. It works on GitHub Pages as is:
in the repository go to Settings > Pages and choose "Deploy from a branch", main, root.

## Textures

`textures/` holds seamless colour and normal maps (wood, tile, stone, fabric, turf and more)
generated procedurally by `src/gen_textures.py`, so they are free to use. `apartment_env.png`
is an HDR sky stored as RGBE in a PNG (mantissa left half, exponent right half), made from the
CC0 "apartment" HDRI by Poly Haven (via the @pmndrs/assets package).

## Assets

- `assets/first-floor-plan.svg` and `.png`: the dimensioned plan drawing
- `assets/first-floor-electrical.svg` and `.png`: the electrical layout (sockets, switch boards,
  lights, fans, AC, TV/LAN, DB) with legend. The same points drive the sockets in the 3D model.
- `assets/first-floor-plan.json`: all geometry in inches (rooms, walls, openings, furniture).
  The origin is the outer top-left corner of the enclosed shell, with x to the right and y down.
- `assets/original-sketch.png`: the colour-coded footprint the design started from

## Regenerating

The `src/` folder holds the generators. `plan_data.py` is the single source of geometry.

```
python3 src/render.py <out-dir>   # plan + electrical SVG/PNG and JSON (needs cairosvg)
python3 src/page.py               # plan.html
python3 src/build3d.py            # 3D page from 3d_template.html (copies textures/)
python3 src/gen_textures.py       # regenerate the texture set (needs numpy, Pillow)
```

The scripts currently write to fixed paths (`/mnt/project-files/floor-plan/` and
`/home/user/fp/`). Change those paths at the top of each script before running them locally.
`src/option1/` keeps the alternative bathroom layout (strip above the stairs).

`src/i18n_ne.js` is the English to Nepali dictionary, already inlined in `3d_template.html`.
