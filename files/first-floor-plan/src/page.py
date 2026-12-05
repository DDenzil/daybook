import re, json, sys
sys.path.insert(0, '/home/user/fp')
import elec_html
esvg = elec_html.esvg('/mnt/project-files/floor-plan/first-floor-electrical.svg')
etab = elec_html.etable()
svg = open('/mnt/project-files/floor-plan/first-floor-plan.svg').read()
svg = re.sub(r' width="\d+" height="\d+" font-family', ' role="img" aria-label="Dimensioned first floor plan" font-family', svg, count=1)
rows = [
 ("Bedroom","13'-0\" × 15'-0\"",195,"Top right, now running out to the edge where the bedroom balcony was. A 9 ft wide window on the outer wall, from the ceiling down to 1 ft above the floor, plus a side window. Queen bed on the kitchen wall, 8 ft wardrobe."),
 ("Sitting area","13'-0\" × 12'-1\"",157,"Bottom right. 3 + 2 sofa set: the 3-seater backs onto the stair landing, the 2-seater sits against the bedroom wall. 65-inch TV on the solid side wall, mounted 4 in above a 6 ft cabinet. 8 ft sliding door to the balcony."),
 ("Kitchen (open)","12'-0\" × 7'-6\"",90,"Top left. L-shaped counter, sink under the window to the grill utility, washing machine under the counter beside the hob, and the fridge right next to it on the left wall, so the walk to the utility door stays clear. The drain runs along the left wall into the bath."),
 ("Dining","12'-0\" × 7'-10\"",94,"Between kitchen and lobby, open to both. Six-seat table (two each side, one at each end), set 14 in toward the stairs and 8 in toward the sitting area for a clear walkway past the fridge. The side window has moved down toward the bath to make room for the fridge."),
 ("Bath + WC","L-shape",62,"Your option 2: a 3'-5\" leg down the left wall, turning into a 7'-11\" × 4'-0\" end on the parapet strip. Basin in the leg, WC and shower side by side at the end, vent on the outer wall. Door from the lobby."),
 ("Stair lobby","8'-7\" × 2'-9\"",24,"Open landing above the stair from the ground floor, between dining, bath door and the stairs."),
 ("Stair from ground","8'-0\" × 3'-0\"",24,"Fixed, unchanged."),
 ("Stair to 2nd floor","8'-0\" × 3'-0\"",24,"Now the full 8 ft, the same as the flight below, with nothing cutting it short."),
 ("Balcony","17'-1\" × 4'-0\"",68,"The blue strip beyond the bath, artificial turf. The wrought iron grill stands 1 ft out past the slab edge on a steel tray, leaving a planter ledge for pots all along the front and side; the concrete is unchanged. Reached through the sitting-area slider."),
  ("Kitchen utility","12'-0\" × 3'-0\"",36,"Dark orange strip with grills, widened to 3 ft by moving the kitchen wall 6 in inward. Door from the kitchen."),
]
tr = "".join(f'<tr><td>{a}</td><td class="num">{b}</td><td class="num">{c}</td><td>{d}</td></tr>' for a,b,c,d in rows)
html = f'''<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>First Floor Plan</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&family=Archivo:wght@700&display=swap" rel="stylesheet">
<style>
/* VOICE work: an architect's drawing sheet for a homeowner
   IDEA a printed A-series plan sheet with title block and room schedule
   PICTURE the dimensioned plan itself, large, at the top
   COLOUR white sheet, black walls, warm room tints, one terracotta accent for the fixed slab line
   TYPE Archivo 700 titles + Inter text
   LAYOUT laptop: plan left, title block and key figures right; phone: title, plan, figures, schedule */
:root{{color-scheme:light;--bg:#fff;--ink:#1b1b1b;--mut:#5b6068;--acc:#c2410c;--rule:#dadde2;--pan:#f6f3ee}}
*{{box-sizing:border-box;min-width:0}}
body{{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 Inter,Helvetica,Arial,sans-serif;overflow-x:clip}}
.band{{padding:clamp(20px,3.5vw,48px) max(4vw,16px)}}
.wrap{{max-width:1240px;margin:0 auto}}
h1{{font:700 clamp(32px,4.4vw,48px)/1.05 Archivo,Inter,sans-serif;letter-spacing:-.02em;margin:0 0 10px;text-wrap:balance}}
h2{{font:700 24px/1.15 Archivo,Inter,sans-serif;margin:0 0 12px;letter-spacing:-.01em}}
.top{{display:grid;grid-template-columns:minmax(0,1.55fr) minmax(0,1fr);gap:clamp(20px,3vw,44px);align-items:start}}
.sheet{{border:1.5px solid var(--ink);padding:10px;background:#fff}}
.sheet svg{{display:block;width:100%;height:auto}}
.lede{{font-size:17px;margin:0 0 18px;max-width:60ch}}
.figs{{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));border-top:1.5px solid var(--ink);margin-bottom:18px}}
.figs div{{padding:12px 0;border-bottom:1px solid var(--rule)}}
.figs b{{display:block;font:700 28px/1.1 Archivo,Inter,sans-serif;white-space:nowrap}}
.figs span{{color:var(--mut);font-size:14px}}
.key{{list-style:none;padding:0;margin:0 0 18px;display:grid;gap:6px;font-size:14px}}
.key i{{display:inline-block;width:26px;height:12px;margin-right:8px;vertical-align:-1px;border:1px solid #9aa0a8}}
.tb{{border:1.5px solid var(--ink);font-size:14px}}
.tb div{{display:flex;justify-content:space-between;gap:12px;padding:6px 10px;border-bottom:1px solid var(--rule)}}
.tb div:last-child{{border-bottom:0}}
.tb span:first-child{{color:var(--mut)}}
.scroll{{overflow-x:auto}}
table{{width:100%;border-collapse:collapse;font-size:15px}}
th{{text-align:left;font-weight:600;border-bottom:1.5px solid var(--ink);padding:8px 10px 8px 0}}
td{{border-bottom:1px solid var(--rule);padding:9px 10px 9px 0;vertical-align:top}}
td.num,th.num{{white-space:nowrap;text-align:right;font-variant-numeric:tabular-nums}}
.cols{{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:clamp(20px,3vw,44px)}}
.cols ul{{margin:0;padding-left:20px}}.cols li{{margin-bottom:8px}}
.pan{{background:var(--pan)}}
.etab td,.etab th{{padding:6px 10px 6px 0;border-bottom:1px solid var(--rule);text-align:left;vertical-align:top}}.etab .num{{text-align:right}}.etab th{{border-bottom:1.5px solid var(--ink)}}.etab .tot td{{font-weight:700;border-top:1.5px solid var(--ink)}}.etab{{border-collapse:collapse;width:100%;font-size:14px}}
code{{overflow-wrap:anywhere;font-size:14px}}
@media(max-width:860px){{.top,.cols{{grid-template-columns:minmax(0,1fr)}}}}
@media(max-width:600px){{table{{font-size:13px}}.stack thead{{display:none}}.stack tr{{display:grid;padding-block:10px;border-bottom:1px solid var(--rule)}}.stack td{{display:flex;justify-content:space-between;gap:12px;border:0;padding:3px 0;text-align:right}}.stack td::before{{content:attr(data-l);color:var(--mut);text-align:left}}.stack td:last-child{{display:block;text-align:left}}.stack td:last-child::before{{display:none}}}}
</style></head><body>
<section class="band"><div class="wrap top">
<div class="sheet">{svg}</div>
<div>
<h1>First floor plan, one bedroom</h1>
<p class="lede">Bedroom and sitting area take the right half; kitchen, dining and the bath stack down the left, so the bath wraps the stairs on the left and the kitchen opens onto its grill utility. The 22'-6" × 24'-7" slab is unchanged, and both stair flights are a full 8 ft.</p>
<div class="figs">
<div><b>672 sq ft</b><span>enclosed, incl. the bath end on the parapet strip</span></div>
<div><b>104 sq ft</b><span>balcony and kitchen utility</span></div>
<div><b>1'-6" + 1'-0"</b><span>walls pushed out to the parapet edge</span></div>
<div><b>195 sq ft</b><span>bedroom, the largest room</span></div>
</div>
<ul class="key">
<li><i style="background:#1b1b1b"></i>9" outer walls, 4½" inner walls</li>
<li><i style="border:0;border-top:2px dashed var(--acc);height:2px"></i>original gray slab outline (fixed)</li>
<li><i style="border:0;border-top:3px dashed #1b1b1b;height:3px"></i>stair railing</li>
<li><i style="background:#fff;border:0;border-top:2px solid #2f6fb0;border-bottom:2px solid #2f6fb0;height:8px"></i>window</li>
</ul>
<div class="tb">
<div><span>Drawing</span><span>First floor, plan view</span></div>
<div><span>Scale</span><span>Not to scale, dimensions govern</span></div>
<div><span>Dimensions</span><span>Wall centre to centre</span></div>
<div><span>Revision</span><span>G, 5 Dec 2026</span></div>
</div>
</div></div></section>
<section class="band pan"><div class="wrap">
<h2>Room schedule</h2>
<div class="scroll"><table class="stack"><thead><tr><th>Space</th><th class="num">Size</th><th class="num">Sq ft</th><th>Notes</th></tr></thead><tbody>{tr}</tbody></table></div>
</div></section>
<section class="band"><div class="wrap">
<h2>Electrical layout</h2>
<p class="lede" style="max-width:70ch">Sockets, switch boards, lights, fans, AC, TV and internet points, with the main distribution board on the dining wall by the bath. Dashed orange lines show which switch board controls each light or fan.</p>
<div class="sheet">{esvg}</div>
<h2 style="margin-top:28px">Electrical points by room</h2>
<div class="scroll">{etab}</div>
</div></section>
<section class="band"><div class="wrap cols">
<div><h2>Why it is laid out this way</h2><ul>
<li>The colour sketch already pairs the kitchen with the grill strip (top left) and the bedroom (top right). The bedroom now takes over its balcony strip and gets a large window there instead.</li>
<li>Plumbing stays on one side: the bath, kitchen sink and washing machine drain all sit on the same left outer wall.</li>
<li>Kitchen, dining, lobby and sitting area form one open L. Light comes in from both ends and nobody walks through the bedroom.</li>
<li>Arriving from the stairs you land in the lobby with the bath door beside you and the living space ahead, and the bedroom stays private.</li>
<li>The bath follows your option 2 sketch: down the left wall and across the end of the blue strip. Both stair flights are the full 8 ft and nothing cuts the stair going up.</li><li>The balcony takes the rest of the blue strip, 17 ft long, finished in artificial turf.</li>
</ul></div>
<div><h2>Assumptions</h2><ul>
<li>Both stairs open at their right end, by the sitting area (confirmed).</li>
<li>Wall thickness is 9" outside and 4½" inside, as in typical brick construction. Clear room sizes are about 4½" to 7" less than the centre-line sizes shown.</li>
<li>Fixed edges were measured from the sketch at about 59 px per foot and rounded to the nearest inch.</li>
<li>The geometry is stored in <code>first-floor-plan.json</code> (inches, origin at the outer top-left corner), ready for the 3D model.</li>
</ul></div>
</div></section>
</body></html>'''
open('/mnt/project-files/floor-plan/index.html','w').write(html)
print(len(html))
