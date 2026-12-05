# First floor plan and 3D model

An interactive 3D model and a dimensioned plan of a one-bedroom first floor
(25'-0" x 24'-7" plus the bath extension on the parapet strip).

![Furnished view](assets/preview.png)

## Pages

- `index.html`: the interactive 3D model, with four views. Add `#model`, `#roof`, `#furnished`
  or `#plan` to the address to open a view directly. Press H to hide or show the controls.
- `plan.html`: the floor plan sheet with the room schedule and the design notes.

Both pages are single, self-contained HTML files. The 3D page loads three.js 0.160.0 from
the jsDelivr CDN, so it needs an internet connection. It works on GitHub Pages as is:
in the repository go to Settings > Pages and choose "Deploy from a branch", main, root.

## Assets

- `assets/first-floor-plan.svg` and `.png`: the dimensioned plan drawing
- `assets/first-floor-plan.json`: all geometry in inches (rooms, walls, openings, furniture).
  The origin is the outer top-left corner of the enclosed shell, with x to the right and y down.
- `assets/original-sketch.png`: the colour-coded footprint the design started from

## Regenerating

The `src/` folder holds the generators. `plan_data.py` is the single source of geometry.

```
python3 src/render.py <out-dir>   # SVG, PNG and JSON plan (needs cairosvg)
python3 src/page.py               # plan.html
python3 src/build3d.py            # 3D page from 3d_template.html
```

The scripts currently write to fixed paths (`/mnt/project-files/floor-plan/` and
`/home/user/fp/`). Change those paths at the top of each script before running them locally.
`src/option1/` keeps the alternative bathroom layout (strip above the stairs).
