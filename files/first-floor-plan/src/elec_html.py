import re, sys
sys.path.insert(0, '/home/user/fp')
from plan_data import PLAN
NAMES = {"kitchen": "Kitchen", "utility": "Kitchen utility", "dining": "Dining", "lobby": "Stair lobby", "stair_up": "Stair up", "bath": "Bath + WC", "bedroom": "Bedroom", "living": "Sitting area", "balcony": "Balcony"}
COLS = [("Lights", ("light", "pendant", "wlight")), ("Fans", ("fan", "exhaust")), ("6 A", ("s6",)), ("16 A", ("s16",)), ("AC", ("ac",)), ("TV / LAN", ("tv", "data")), ("Switch boards", ("sb",))]
def esvg(path):
    s = open(path).read()
    return re.sub(r' width="\d+" height="\d+" font-family', ' role="img" aria-label="Electrical layout" font-family', s, count=1)
def etable():
    E = PLAN["electrical"]; rows = []; tot = [0] * len(COLS)
    for rid, nm in NAMES.items():
        items = [e for e in E if e["room"] == rid]
        if not items: continue
        c = [sum(1 for e in items if e["t"] in ts) for _, ts in COLS]
        tot = [a + b for a, b in zip(tot, c)]
        notes = []
        for e in items:
            n = e.get("note")
            if e["t"] == "db": n = "Main DB (MCBs + RCCB)"
            if e["t"] == "sb": continue
            if n and n not in notes: notes.append(n)
        rows.append(f'<tr><td>{nm}</td>' + ''.join(f'<td class="num">{v or "–"}</td>' for v in c) + f'<td>{", ".join(notes)}</td></tr>')
    rows.append('<tr class="tot"><td>Total</td>' + ''.join(f'<td class="num">{v}</td>' for v in tot) + '<td></td></tr>')
    head = '<tr><th>Room</th>' + ''.join(f'<th class="num">{h}</th>' for h, _ in COLS) + '<th>Dedicated points</th></tr>'
    return f'<table class="etab"><thead>{head}</thead><tbody>{"".join(rows)}</tbody></table>'
