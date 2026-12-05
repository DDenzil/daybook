# electrical symbols for render.py (S px per inch, px/py map plan inches to svg)
import math
ORANGE = '#c2410c'; INK = '#1b1b1b'; YEL = '#fff4cc'; AMB = '#a16207'
LEG = [('light', 'LED ceiling light'), ('pendant', 'Pendant light'), ('wlight', 'Wall light'), ('fan', 'Ceiling fan with light kit'), ('exhaust', 'Exhaust fan'),
       ('s6', '6 A socket (lights, TV, chargers)'), ('s16', '16 A power socket (appliances, geyser)'), ('ac', '20 A AC point'), ('tv', 'TV cable / dish point'),
       ('data', 'Internet (LAN) point'), ('sb', 'Switch board'), ('db', 'Main distribution board'), ('wire', 'Switch to light / fan')]
def sym(a, t, cx, cy, n=(0, 1), size=48):
    nx, ny = n
    if t in ('light', 'pendant'):
        a(f'<circle cx="{cx}" cy="{cy}" r="9" fill="{YEL}" stroke="{AMB}" stroke-width="1.6"/>')
        a(f'<path d="M{cx-6.3},{cy-6.3} L{cx+6.3},{cy+6.3} M{cx-6.3},{cy+6.3} L{cx+6.3},{cy-6.3}" stroke="{AMB}" stroke-width="1.3"/>')
        if t == 'pendant': a(f'<circle cx="{cx}" cy="{cy}" r="13" fill="none" stroke="{AMB}" stroke-width="1.2" stroke-dasharray="3 2"/>')
    elif t == 'fan':
        r = 15
        a(f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="#fff" stroke="{INK}" stroke-width="1.6"/>')
        for k in range(3):
            ang = k * 2 * math.pi / 3 - math.pi / 2; ex, ey = cx + math.cos(ang) * (r - 3), cy + math.sin(ang) * (r - 3)
            px2, py2 = -math.sin(ang) * 3.5, math.cos(ang) * 3.5
            a(f'<path d="M{cx},{cy} Q{(cx+ex)/2+px2},{(cy+ey)/2+py2} {ex},{ey} Q{(cx+ex)/2-px2/3},{(cy+ey)/2-py2/3} {cx},{cy}z" fill="{INK}"/>')
        a(f'<circle cx="{cx}" cy="{cy}" r="3.2" fill="{YEL}" stroke="{AMB}"/>')
    elif t == 'wlight':
        a(f'<line x1="{cx-nx*9}" y1="{cy-ny*9}" x2="{cx}" y2="{cy}" stroke="{AMB}" stroke-width="1.4"/>')
        a(f'<circle cx="{cx}" cy="{cy}" r="6.5" fill="{YEL}" stroke="{AMB}" stroke-width="1.4"/><path d="M{cx-4.5},{cy-4.5} L{cx+4.5},{cy+4.5} M{cx-4.5},{cy+4.5} L{cx+4.5},{cy-4.5}" stroke="{AMB}" stroke-width="1.1"/>')
    elif t == 'exhaust':
        a(f'<rect x="{cx-8}" y="{cy-8}" width="16" height="16" fill="#fff" stroke="{INK}" stroke-width="1.4"/><circle cx="{cx}" cy="{cy}" r="5.5" fill="none" stroke="{INK}"/><path d="M{cx-5.5},{cy} L{cx+5.5},{cy} M{cx},{cy-5.5} L{cx},{cy+5.5}" stroke="{INK}"/>')
    elif t in ('s6', 's16'):
        # half circle on the wall face, two prongs
        bx, by = cx - nx * 7, cy - ny * 7
        ang = math.atan2(ny, nx); deg = math.degrees(ang)
        a(f'<g transform="translate({bx},{by}) rotate({deg})"><path d="M0,-7 A7,7 0 0 1 0,7 z" fill="{INK if t=="s16" else "#fff"}" stroke="{INK}" stroke-width="1.5"/>'
          f'<line x1="7" y1="-3.2" x2="12" y2="-3.2" stroke="{INK}" stroke-width="1.4"/><line x1="7" y1="3.2" x2="12" y2="3.2" stroke="{INK}" stroke-width="1.4"/></g>')
    elif t in ('ac', 'tv', 'data'):
        lab = {'ac': 'AC', 'tv': 'TV', 'data': 'LAN'}[t]; w = 22 if t != 'data' else 26
        a(f'<rect x="{cx-w/2}" y="{cy-7}" width="{w}" height="14" rx="2" fill="{"#e0f2fe" if t=="ac" else "#fff"}" stroke="{INK}" stroke-width="1.3"/><text x="{cx}" y="{cy+3.6}" text-anchor="middle" font-size="9.5" font-weight="700" fill="{INK}">{lab}</text>')
    elif t == 'sb':
        a(f'<rect x="{cx-7}" y="{cy-7}" width="14" height="14" fill="{ORANGE}" stroke="{INK}" stroke-width="1"/><line x1="{cx-3}" y1="{cy-3.5}" x2="{cx-3}" y2="{cy+3.5}" stroke="#fff" stroke-width="1.6"/><line x1="{cx+3}" y1="{cy-3.5}" x2="{cx+3}" y2="{cy+3.5}" stroke="#fff" stroke-width="1.6"/>')
    elif t == 'db':
        a(f'<rect x="{cx-14}" y="{cy-8}" width="28" height="16" fill="{INK}"/><text x="{cx}" y="{cy+4}" text-anchor="middle" font-size="10" font-weight="700" fill="#fff">DB</text>')
    elif t == 'wire':
        a(f'<path d="M{cx-16},{cy+4} Q{cx},{cy-10} {cx+16},{cy+4}" fill="none" stroke="{ORANGE}" stroke-width="1.2" stroke-dasharray="4 3"/>')

OFF = {'s6': 7, 's16': 7, 'ac': 12, 'tv': 12, 'data': 12, 'sb': 11, 'db': 13, 'wlight': 9, 'exhaust': 12}
def centre(e, px, py):
    if 'n' in e and e['t'] not in ('light', 'pendant', 'fan'):
        nx, ny = e['n']; d = OFF.get(e['t'], 8)
        return px(e['x']) + nx * d, py(e['y']) + ny * d
    return px(e['x']), py(e['y'])
def draw(a, E, px, py):
    pos = {}
    for e in E:
        if e['t'] == 'sb': pos[e['id']] = centre(e, px, py)
    a('<g id="elec">')
    # wires first
    for e in E:
        sb = e.get('sb')
        if not sb or sb not in pos: continue
        x0, y0 = pos[sb]; x1, y1 = centre(e, px, py)
        mx, my = (x0 + x1) / 2, (y0 + y1) / 2; dx, dy = x1 - x0, y1 - y0; L = math.hypot(dx, dy) or 1
        k = min(40, L * .22)
        a(f'<path d="M{x0:.1f},{y0:.1f} Q{mx - dy / L * k:.1f},{my + dx / L * k:.1f} {x1:.1f},{y1:.1f}" fill="none" stroke="{ORANGE}" stroke-width="1.2" stroke-dasharray="4 3" opacity=".85"/>')
    for e in E:
        cx, cy = centre(e, px, py)
        sym(a, e['t'], cx, cy, tuple(e.get('n', (0, 1))), e.get('size', 48))
        if e['t'] == 'sb':
            nx, ny = e['n']
            tx, ty = cx + (ny != 0) * 0 + nx * 0, cy
            # label beside the board, along the wall
            if nx: a(f'<text class="t" x="{cx + nx*12}" y="{cy + 4}" text-anchor="{"start" if nx > 0 else "end"}" font-size="10.5" font-weight="700" fill="{ORANGE}">{e["id"]}</text>')
            else: a(f'<text class="t" x="{cx + 11}" y="{cy + ny*14 + 3}" font-size="10.5" font-weight="700" fill="{ORANGE}">{e["id"]}</text>')
    a('</g>')
def legend(a, x, y, E):
    a(f'<text class="t" x="{x}" y="{y}" font-size="15" font-weight="700">Legend</text>')
    cnt = {}
    for e in E: cnt[e['t']] = cnt.get(e['t'], 0) + 1
    yy = y + 28
    for t, lab in LEG:
        sym(a, t, x + 16, yy, (1, 0) if t in ('s6', 's16', 'wlight') else (0, 1))
        n = f' ({cnt[t]})' if t in cnt else ''
        a(f'<text class="t" x="{x + 40}" y="{yy + 4}" font-size="12">{lab}{n}</text>')
        yy += 30
    yy += 6
    for line in ['Socket heights: 12" low, 30" bedside,', '36" behind TV, 42" kitchen counter,', '48" fridge and switch boards,', '60" DB, 84" geyser and chimney,', '102" AC. Separate MCB circuits for', 'lights, 6 A sockets, kitchen, AC', 'and geyser; RCCB on all sockets.']:
        a(f'<text class="t s" x="{x}" y="{yy}" font-size="11.5">{line}</text>'); yy += 16
