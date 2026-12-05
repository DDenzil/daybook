import json, sys
sys.path.insert(0, '/home/user/fp')
from plan_data import PLAN
S = 2.0           # px per inch
ML, MT, MR, MB = 120, 100, 120, 120
X0, Y0, X1, Y1 = 0, -30, 314, 357
W0 = W = (X1 - X0) * S + ML + MR
H = (Y1 - Y0) * S + MT + MB
def px(x): return ML + (x - X0) * S
def py(y): return MT + (y - Y0) * S
def fi(inch):
    i = int(round(inch)); return f"{i//12}'-{i%12}\""
FILL = {"kitchen": "#f4e6d4", "living": "#f7efe3", "bed": "#e4ebf5", "wet": "#d5ecf0",
        "stair_dn": "#cfe6d3", "stair_up": "#e5f1d4", "utility": "#f6dcc8", "balcony": "#fbecc4", "ledge": "#e6e9ef", "turf": "url(#turf)"}
def build(ELEC=False):
    global W, H
    W = W0 + (300 if ELEC else 0)
    o = []
    a = o.append
    a(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W:.0f} {H:.0f}" width="{W:.0f}" height="{H:.0f}" font-family="Inter, Helvetica, Arial, sans-serif">')
    a('''<defs><pattern id="hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="8" height="8" fill="#e6e9ef"/><line x1="0" y1="0" x2="0" y2="8" stroke="#b9c0cc" stroke-width="1.2"/></pattern>
    <pattern id="turf" width="10" height="10" patternUnits="userSpaceOnUse"><rect width="10" height="10" fill="#cfe8b4"/><path d="M2,8 l1,-4 M6,9 l1,-5 M8,4 l-1,-3 M4,3 l0,-2" stroke="#86b85c" stroke-width="1"/></pattern>
    <marker id="ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="#1b1b1b"/></marker>
    <style>.t{font-size:13px;fill:#1b1b1b}.h{fill:#fff;stroke:#fff;stroke-width:4px;stroke-linejoin:round}.n{font-size:15px;font-weight:600}.d{font-size:12px;fill:#444}.s{font-size:11px;fill:#555}.fur{fill:#fff;stroke:#8a8f99;stroke-width:1}.counter{fill:#ece4d8;stroke:#8a8f99;stroke-width:1}.fix{fill:#fff;stroke:#3d7d8c;stroke-width:1.1}.dim{stroke:#555;stroke-width:.9}</style></defs>''')
    a(f'<rect width="{W:.0f}" height="{H:.0f}" fill="#fff"/>')
    # rooms
    for r in PLAN["rooms"]:
        for (x1, y1, x2, y2) in r["rects"]:
            f = "url(#hatch)" if r["kind"] == "ledge" else FILL[r["kind"]]
            a(f'<rect x="{px(x1)}" y="{py(y1)}" width="{(x2-x1)*S}" height="{(y2-y1)*S}" fill="{f}"/>')
    # outdoor edges (parapet / grill line)
    for r in PLAN["rooms"]:
        if r.get("outdoor") and r["kind"] != "ledge":
            x1, y1, x2, y2 = r["rects"][0]
            a(f'<rect x="{px(x1)+1}" y="{py(y1)+1}" width="{(x2-x1)*S-2}" height="{(y2-y1)*S-2}" fill="none" stroke="#6b6f78" stroke-width="2" stroke-dasharray="{"2 3" if r["kind"]=="utility" else "none"}"/>')

    # stairs treads
    def treads(r, n, label, arrow_left, txt):
        x1, y1, x2, y2 = r
        step = (x2 - x1) / n
        for i in range(1, n):
            X = px(x1 + i * step); a(f'<line x1="{X}" y1="{py(y1)}" x2="{X}" y2="{py(y2)}" stroke="#6b8f6f" stroke-width="1"/>')
        ym = py(y2 - 13)
        xs, xe = (px(x2) - 12, px(x1) + 14) if arrow_left else (px(x1) + 12, px(x2) - 14)
        a(f'<line x1="{xs}" y1="{ym}" x2="{xe}" y2="{ym}" stroke="#1b1b1b" stroke-width="1.4" marker-end="url(#ar)"/>')
        a(f'<text class="t" x="{(xs+xe)/2}" y="{py(y1+11)}" text-anchor="middle" font-size="12" font-weight="700">{txt}</text>')
    treads(PLAN["fixed"]["stair_from_ground"], 9, "", True, "DN · from ground floor")
    treads(PLAN["fixed"]["stair_to_second"], 9, "", True, "UP · to 2nd floor")
    # gray slab outline (original)
    gx1, gy1, gx2, gy2 = PLAN["fixed"]["gray_slab"]
    if ELEC: a('<g opacity=".33">')
    # furniture
    for f in PLAN["furniture"]:
        x1, y1, x2, y2 = f["r"]
        if f["shape"] == "chairs":
            for cx in (x1 + 15, x1 + 45):
                for cy in (y1 - 10, y2 + 2):
                    a(f'<rect class="fur" x="{px(cx-7)}" y="{py(cy)}" width="{14*S}" height="{8*S}" rx="3"/>')
            for cx in (x1 - 10, x2 + 2):
                a(f'<rect class="fur" x="{px(cx)}" y="{py((y1+y2)/2-7)}" width="{8*S}" height="{14*S}" rx="3"/>')
            continue
        if f["shape"] == "circle":
            a(f'<ellipse class="fur" cx="{px((x1+x2)/2)}" cy="{py((y1+y2)/2)}" rx="{(x2-x1)*S/2}" ry="{(y2-y1)*S/2}"/><ellipse class="fur" cx="{px((x1+x2)/2)}" cy="{py((y1+y2)/2)}" rx="{(x2-x1)*S*.36}" ry="{(y2-y1)*S*.3}"/>')
            a(f'<text class="s" x="{px((x1+x2)/2)}" y="{py((y1+y2)/2)+4}" text-anchor="middle">{f["label"]}</text>')
            continue
        if f["shape"] == "bistro":
            cx0, cy0 = (x1 + x2) / 2, (y1 + y2) / 2
            a(f'<circle class="fur" cx="{px(cx0)}" cy="{py(cy0)}" r="{10*S}"/>')
            for dx in (-18, 18): a(f'<rect class="fur" x="{px(cx0+dx-7)}" y="{py(cy0-7)}" width="{14*S}" height="{14*S}" rx="3"/>')
            continue
        a(f'<rect class="{f["cls"]}" x="{px(x1)}" y="{py(y1)}" width="{(x2-x1)*S}" height="{(y2-y1)*S}" rx="{3 if f["cls"]=="fur" else 2}"/>')
        if f["shape"] == "wc":
            a(f'<ellipse class="fix" cx="{px(x1+18)}" cy="{py((y1+y2)/2)}" rx="{9*S}" ry="{7*S}"/>')
        if f["shape"] == "shower":
            a(f'<line x1="{px(x1)}" y1="{py(y1)}" x2="{px(x2)}" y2="{py(y2)}" stroke="#3d7d8c" stroke-width=".8"/><line x1="{px(x1)}" y1="{py(y2)}" x2="{px(x2)}" y2="{py(y1)}" stroke="#3d7d8c" stroke-width=".8"/><circle cx="{px((x1+x2)/2)}" cy="{py((y1+y2)/2)}" r="4" fill="#fff" stroke="#3d7d8c"/>')
        if f["label"] and f["shape"] != "shower":
            cx, cy = px((x1 + x2) / 2), py((y1 + y2) / 2)
            rot = f' transform="rotate(-90 {cx} {cy})"' if (y2 - y1) > (x2 - x1) * 1.6 else ""
            a(f'<text class="s" x="{cx}" y="{cy+4}" text-anchor="middle"{rot}>{f["label"]}</text>')
        if f["shape"] == "shower":
            pass
    for sv in PLAN.get("services", []):
        pts = " ".join(f"{px(x)},{py(y)}" for x, y in sv["pts"])
        a(f'<polyline points="{pts}" fill="none" stroke="#2f6fb0" stroke-width="2" stroke-dasharray="5 3"/>')
        (x0, y0) = sv["pts"][0]; (xe, ye) = sv["pts"][-1]
        a(f'<text class="t s" x="{px(x0)+10}" y="{(py(y0)+py(ye))/2-30}" transform="rotate(90 {px(x0)+10} {(py(y0)+py(ye))/2-30})" fill="#2f6fb0">drain</text>')
    if ELEC: a('</g>')
    # balcony planter grill, 1 ft out from the slab edge (front and right side)
    gp = [(95, 343), (95, 355), (312, 355), (312, 295), (300, 295)]
    a(f'<path d="M{px(95)},{py(343)} L{px(95)},{py(355)} L{px(312)},{py(355)} L{px(312)},{py(295)} L{px(300)},{py(295)} L{px(300)},{py(343)} Z" fill="#eef0e8"/>')
    a(f'<polyline points="{" ".join(f"{px(x)},{py(y)}" for x, y in gp)}" fill="none" stroke="#1b1b1b" stroke-width="2.4"/>')
    a(f'<polyline points="{" ".join(f"{px(x)},{py(y)}" for x, y in gp)}" fill="none" stroke="#fff" stroke-width="1" stroke-dasharray="2 4"/>')
    if not ELEC:
        a(f'<text class="t s" x="{px(200)}" y="{py(351)+4}" text-anchor="middle" font-size="10.5">planter ledge · grill 1\'-0" out from slab</text>')
    # walls
    for (x1, y1, x2, y2, t, kind) in PLAN["walls"]:
        if y1 == y2:
            a(f'<rect x="{px(min(x1,x2))}" y="{py(y1-t/2)}" width="{abs(x2-x1)*S}" height="{t*S}" fill="#1b1b1b"/>')
        else:
            a(f'<rect x="{px(x1-t/2)}" y="{py(min(y1,y2))}" width="{t*S}" height="{abs(y2-y1)*S}" fill="#1b1b1b"/>')
    for (x1, y1, x2, y2) in PLAN["railings"]:
        a(f'<line x1="{px(x1)}" y1="{py(y1)}" x2="{px(x2)}" y2="{py(y2)}" stroke="#1b1b1b" stroke-width="3" stroke-dasharray="7 3"/>')
    # openings
    for op in PLAN["openings"]:
        ax, at, f0, f1 = op["axis"], op["at"], op["from"], op["to"]
        t = 9 if at in (4.5, 290.5, 295.5) else 4.5
        if ax == "h":
            a(f'<rect x="{px(f0)}" y="{py(at-t/2)-.5}" width="{(f1-f0)*S}" height="{t*S+1}" fill="#fff"/>')
        else:
            a(f'<rect x="{px(at-t/2)-.5}" y="{py(f0)}" width="{t*S+1}" height="{(f1-f0)*S}" fill="#fff"/>')
        if op["type"] == "window":
            for k in (-t/4, t/4):
                if ax == "h": a(f'<line x1="{px(f0)}" y1="{py(at+k)}" x2="{px(f1)}" y2="{py(at+k)}" stroke="#2f6fb0" stroke-width="1.4"/>')
                else: a(f'<line x1="{px(at+k)}" y1="{py(f0)}" x2="{px(at+k)}" y2="{py(f1)}" stroke="#2f6fb0" stroke-width="1.4"/>')
            if ax == "h": a(f'<line x1="{px(f0)}" y1="{py(at-t/2)}" x2="{px(f0)}" y2="{py(at+t/2)}" stroke="#1b1b1b"/><line x1="{px(f1)}" y1="{py(at-t/2)}" x2="{px(f1)}" y2="{py(at+t/2)}" stroke="#1b1b1b"/>')
            else: a(f'<line x1="{px(at-t/2)}" y1="{py(f0)}" x2="{px(at+t/2)}" y2="{py(f0)}" stroke="#1b1b1b"/><line x1="{px(at-t/2)}" y1="{py(f1)}" x2="{px(at+t/2)}" y2="{py(f1)}" stroke="#1b1b1b"/>')
        elif op["type"] == "slider":
            m = (f0 + f1) / 2
            a(f'<line x1="{px(f0)}" y1="{py(at-1.5)}" x2="{px(m+4)}" y2="{py(at-1.5)}" stroke="#1b1b1b" stroke-width="2"/><line x1="{px(m-4)}" y1="{py(at+1.5)}" x2="{px(f1)}" y2="{py(at+1.5)}" stroke="#1b1b1b" stroke-width="2"/>')
        else:
            w = f1 - f0; sw = op["swing"]
            hinge = f1 if op.get("hinge") == "end" else f0
            other = f0 if hinge == f1 else f1
            if ax == "h":
                hx, hy = px(hinge), py(at + sw * t / 2)
                lx, ly = hx, py(at + sw * (t / 2 + w))
                ex, ey = px(other), hy
            else:
                hx, hy = px(at + sw * t / 2), py(hinge)
                lx, ly = px(at + sw * (t / 2 + w)), hy
                ex, ey = hx, py(other)
            a(f'<line x1="{hx}" y1="{hy}" x2="{lx}" y2="{ly}" stroke="#1b1b1b" stroke-width="1.6"/>')
            cross = (lx - hx) * (ey - hy) - (ly - hy) * (ex - hx)
            a(f'<path d="M{lx},{ly} A{w*S},{w*S} 0 0 {1 if cross>0 else 0} {ex},{ey}" fill="none" stroke="#1b1b1b" stroke-width=".8" stroke-dasharray="3 2"/>')
    # gray slab outline
    a(f'<rect x="{px(gx1)}" y="{py(gy1)}" width="{(gx2-gx1)*S}" height="{(gy2-gy1)*S}" fill="none" stroke="#c2410c" stroke-width="1" stroke-dasharray="5 5" opacity=".7"/>')
    # room labels
    ELAB = {"kitchen": (68, 88), "utility": (112, -10), "dining": (116, 187), "balcony": (278, 336), "bath": (24, 280), "lobby": (66, 207), "bedroom": (238, 112), "living": (218, 272)}
    LAB = {"kitchen": (72, 60), "dining": (100, 187), "bedroom": (238, 95), "living": (236, 274), "lobby": (90, 207),
           "bath": (21, 272), "utility": (72, -12), "bed_balcony": (222, -15), "balcony": (228, 331)}
    for r in PLAN["rooms"]:
        if r["id"] not in LAB: continue
        cx, cy = LAB[r["id"]]
        x1, y1, x2, y2 = r["rects"][0]
        dims = f'{fi(x2-x1)} × {fi(y2-y1)}'
        if r["id"] == "bath": dims = "L-shape, 62 sq ft"
        if r["id"] == "lobby": dims = fi(x2-x1) + " × " + fi(y2-y1)
        big = r["kind"] not in ("utility", "balcony", "ledge") or r["id"] == "balcony"
        if ELEC:
            ex, ey = ELAB.get(r["id"], (cx, cy))
            nm = {"utility": "Utility", "balcony": "Balcony", "lobby": "Lobby", "bath": "Bath"}.get(r["id"], r["name"])
            a(f'<text class="t" x="{px(ex)}" y="{py(ey)}" text-anchor="middle" font-size="13" font-weight="700" fill="#5b6068">{nm}</text>')
            continue
        if r["id"] == "bath":
            a(f'<text class="t" x="{px(cx)}" y="{py(cy)}" text-anchor="middle" font-size="12" font-weight="700">Bath</text>')
            a(f'<text class="t" x="{px(cx)}" y="{py(cy)+14}" text-anchor="middle" font-size="12" font-weight="700">+ WC</text>')
        elif r["id"] in ("utility", "bed_balcony", "ledge", "dining"):
            a(f'<text class="t" x="{px(cx)}" y="{py(cy)}" text-anchor="middle" font-weight="600">{r["name"]} · {dims}</text>')
        elif r["id"] == "lobby":
            a(f'<text class="t" x="{px(cx)}" y="{py(cy)}" text-anchor="middle" font-size="12" font-weight="600">Lobby</text>')
        else:
            a(f'<text class="t n" x="{px(cx)}" y="{py(cy)}" text-anchor="middle"{' font-size="13"' if r["id"]=="bath" else ""}>{r["name"]}</text>')
            a(f'<text class="t d" x="{px(cx)}" y="{py(cy)+16}" text-anchor="middle"{' font-size="10.5"' if r["id"]=="bath" else ""}>{dims}</text>')
    if ELEC:
        import elec_layer
        elec_layer.draw(a, PLAN["electrical"], px, py)
        elec_layer.legend(a, px(300) + 110, py(-30) + 10, PLAN["electrical"])
        a(f'<text class="t n" x="{px(0)}" y="{py(-30) - 84}" font-size="17">Electrical layout</text>')
    # dimensions
    def hdim(xa, xb, y, label, tick=6):
        Y = py(y); a(f'<line class="dim" x1="{px(xa)}" y1="{Y}" x2="{px(xb)}" y2="{Y}"/>')
        for X in (px(xa), px(xb)): a(f'<line class="dim" x1="{X-4}" y1="{Y+4}" x2="{X+4}" y2="{Y-4}" stroke-width="1.4"/><line class="dim" x1="{X}" y1="{Y-tick}" x2="{X}" y2="{Y+tick}"/>')
        a(f'<text class="t d" x="{(px(xa)+px(xb))/2}" y="{Y-5}" text-anchor="middle">{label}</text>')
    def vdim(ya, yb, x, label, tick=6):
        X = px(x); a(f'<line class="dim" x1="{X}" y1="{py(ya)}" x2="{X}" y2="{py(yb)}"/>')
        for Y in (py(ya), py(yb)): a(f'<line class="dim" x1="{X-4}" y1="{Y+4}" x2="{X+4}" y2="{Y-4}" stroke-width="1.4"/><line class="dim" x1="{X-tick}" y1="{Y}" x2="{X+tick}" y2="{Y}"/>')
        cx, cy = X - 5, (py(ya) + py(yb)) / 2
        a(f'<text class="t d" x="{cx}" y="{cy}" text-anchor="middle" transform="rotate(-90 {cx} {cy})">{label}</text>')
    hdim(0, 144, -42, fi(144)); hdim(144, 300, -42, fi(156)); hdim(0, 300, -64, "25'-0\" overall (walls to parapet edge)")
    hdim(0, 18, 370, "1'-6\""); hdim(18, 288, 370, "22'-6\" gray slab (fixed)"); hdim(288, 300, 370, "1'-0\"")
    hdim(0, 41, 392, fi(41)); hdim(41, 137, 392, fi(96) + " stairs"); hdim(137, 300, 392, fi(163))
    for (ya, yb) in [(-30, 6), (6, 96), (96, 190), (190, 223), (223, 259), (259, 295), (295, 343)]:
        vdim(ya, yb, -14, fi(yb - ya))
    vdim(0, 295, -40, "24'-7\" gray slab depth (fixed)")
    for (ya, yb) in [(-30, 150), (150, 295), (295, 343)]:
        vdim(ya, yb, 326, fi(yb - ya))
    a('</svg>')
    import re
    o2=[]
    for line in o:
        for m in re.finditer(r'<text class="t[^"]*"[^>]*>[^<]*</text>', line):
            pass
        o2.append(re.sub(r'(<text class=")(t[^"]*)("[^>]*>[^<]*</text>)', lambda m: m.group(1)+m.group(2)+' h'+m.group(3)+m.group(1)+m.group(2)+m.group(3), line))
    svg = "\n".join(o2)
    return svg
out = sys.argv[1]
import cairosvg
for name, el in (("first-floor-plan", False), ("first-floor-electrical", True)):
    svg = build(el)
    open(out + f"/{name}.svg", "w").write(svg)
    cairosvg.svg2png(bytestring=svg.encode(), write_to=out + f"/{name}.png", output_width=int(W * 2))
json.dump(PLAN, open(out + "/first-floor-plan.json", "w"), indent=1)
print(W, H)
