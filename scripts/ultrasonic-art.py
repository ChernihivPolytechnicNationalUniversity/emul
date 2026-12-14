import json
import math
import re
import sys
import xml.etree.ElementTree as ET

NS = "{http://www.w3.org/2000/svg}"
UNIT = 50.8
LOGOS = {"RCWL", "jsn-mark", "parallax-mark", "ping-mark"}
LIGHT = {"#E5E5E5", "#F5F5F5", "#EBEBEB", "#F1F1F1", "#E1E1E1", "#FAFAFA"}
DARK = {"#B6B6B6", "#888888", "#757575", "#626262", "#737373", "#B4B4B4", "#404040", "#AD9C72"}
BLACK = {"#0A0A0A"}
FILLS = {"#FFFFFF": "board", "#FAFAFA": "board", "#F5F5F5": "zone", "#F1F1F1": "zone", "#EBEBEB": "zone", "#E1E1E1": "zone", "#E5E5E5": "zone", "#D7C496": "connector"}


def mul(a, b):
    return (
        a[0] * b[0] + a[2] * b[1],
        a[1] * b[0] + a[3] * b[1],
        a[0] * b[2] + a[2] * b[3],
        a[1] * b[2] + a[3] * b[3],
        a[0] * b[4] + a[2] * b[5] + a[4],
        a[1] * b[4] + a[3] * b[5] + a[5],
    )


IDENT = (1, 0, 0, 1, 0, 0)


def parse_transform(t):
    m = IDENT
    for name, args in re.findall(r"(\w+)\(([^)]*)\)", t or ""):
        v = [float(x) for x in re.split(r"[\s,]+", args.strip()) if x]
        if name == "translate":
            step = (1, 0, 0, 1, v[0], v[1] if len(v) > 1 else 0)
        elif name == "scale":
            step = (v[0], 0, 0, v[1] if len(v) > 1 else v[0], 0, 0)
        elif name == "rotate":
            a = math.radians(v[0])
            step = (math.cos(a), math.sin(a), -math.sin(a), math.cos(a), 0, 0)
        elif name == "matrix":
            step = tuple(v)
        else:
            raise ValueError(name)
        m = mul(m, step)
    return m


def apply(m, x, y):
    return (m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5])


def tokens(d):
    return re.findall(r"[MmLlHhVvCcSsQqTtAaZz]|-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?", d)


def arc_points(x1, y1, rx, ry, phi, large, sweep, x2, y2):
    if rx == 0 or ry == 0:
        return [(x2, y2)]
    phi = math.radians(phi)
    c, s = math.cos(phi), math.sin(phi)
    dx, dy = (x1 - x2) / 2, (y1 - y2) / 2
    x1p, y1p = c * dx + s * dy, -s * dx + c * dy
    rx, ry = abs(rx), abs(ry)
    lam = x1p**2 / rx**2 + y1p**2 / ry**2
    if lam > 1:
        rx, ry = rx * math.sqrt(lam), ry * math.sqrt(lam)
    num = rx**2 * ry**2 - rx**2 * y1p**2 - ry**2 * x1p**2
    den = rx**2 * y1p**2 + ry**2 * x1p**2
    k = math.sqrt(max(0, num / den)) * (-1 if large == sweep else 1)
    cxp, cyp = k * rx * y1p / ry, -k * ry * x1p / rx
    cx, cy = c * cxp - s * cyp + (x1 + x2) / 2, s * cxp + c * cyp + (y1 + y2) / 2

    def ang(ux, uy, vx, vy):
        a = math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)
        return a

    t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry)
    dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry)
    if not sweep and dt > 0:
        dt -= 2 * math.pi
    elif sweep and dt < 0:
        dt += 2 * math.pi
    n = max(4, int(abs(dt) / (math.pi / 12)))
    out = []
    for i in range(1, n + 1):
        t = t1 + dt * i / n
        px, py = rx * math.cos(t), ry * math.sin(t)
        out.append((c * px - s * py + cx, s * px + c * py + cy))
    return out


def flatten(d):
    toks = tokens(d)
    subs, cur = [], []
    i, cmd = 0, None
    x = y = sx = sy = 0.0
    last_ctrl = None

    def num():
        nonlocal i
        v = float(toks[i])
        i += 1
        return v

    while i < len(toks):
        if re.match(r"[A-Za-z]", toks[i]):
            cmd = toks[i]
            i += 1
        rel = cmd.islower()
        C = cmd.upper()
        if C == "Z":
            if cur:
                subs.append((cur, True))
            cur = []
            x, y = sx, sy
            last_ctrl = None
            continue
        if C == "M":
            nx, ny = num(), num()
            if rel:
                nx, ny = x + nx, y + ny
            if cur:
                subs.append((cur, False))
            cur = [(nx, ny)]
            x, y, sx, sy = nx, ny, nx, ny
            cmd = "l" if rel else "L"
            last_ctrl = None
        elif C in "LHV":
            if C == "L":
                nx, ny = num(), num()
                if rel:
                    nx, ny = x + nx, y + ny
            elif C == "H":
                nx, ny = num(), y
                if rel:
                    nx = x + nx
            else:
                nx, ny = x, num()
                if rel:
                    ny = y + ny
            cur.append((nx, ny))
            x, y = nx, ny
            last_ctrl = None
        elif C in "CS":
            if C == "C":
                c1 = (num(), num())
                if rel:
                    c1 = (x + c1[0], y + c1[1])
            else:
                c1 = (2 * x - last_ctrl[0], 2 * y - last_ctrl[1]) if last_ctrl else (x, y)
            c2 = (num(), num())
            e = (num(), num())
            if rel:
                c2 = (x + c2[0], y + c2[1])
                e = (x + e[0], y + e[1])
            for k in range(1, 13):
                t = k / 12
                u = 1 - t
                cur.append((u**3 * x + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t**3 * e[0], u**3 * y + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t**3 * e[1]))
            last_ctrl = c2
            x, y = e
        elif C in "QT":
            if C == "Q":
                c1 = (num(), num())
                if rel:
                    c1 = (x + c1[0], y + c1[1])
            else:
                c1 = (2 * x - last_ctrl[0], 2 * y - last_ctrl[1]) if last_ctrl else (x, y)
            e = (num(), num())
            if rel:
                e = (x + e[0], y + e[1])
            for k in range(1, 9):
                t = k / 8
                u = 1 - t
                cur.append((u * u * x + 2 * u * t * c1[0] + t * t * e[0], u * u * y + 2 * u * t * c1[1] + t * t * e[1]))
            last_ctrl = c1
            x, y = e
        elif C == "A":
            rx, ry, phi, large, sweep = num(), num(), num(), int(num()), int(num())
            nx, ny = num(), num()
            if rel:
                nx, ny = x + nx, y + ny
            cur.extend(arc_points(x, y, rx, ry, phi, large, sweep, nx, ny))
            x, y = nx, ny
            last_ctrl = None
    if cur:
        subs.append((cur, False))
    return subs


def circle_d(cx, cy, r, ccw=False):
    n = 32
    pts = [(cx + r * math.cos(2 * math.pi * k / n * (-1 if ccw else 1)), cy + r * math.sin(2 * math.pi * k / n * (-1 if ccw else 1))) for k in range(n)]
    return [(pts, True)]


def rect_d(x, y, w, h, rx):
    rx = min(rx, w / 2, h / 2)
    if rx <= 0:
        return [([(x, y), (x + w, y), (x + w, y + h), (x, y + h)], True)]
    pts = []
    for cx, cy, a0 in ((x + w - rx, y + rx, -90), (x + w - rx, y + h - rx, 0), (x + rx, y + h - rx, 90), (x + rx, y + rx, 180)):
        for k in range(7):
            a = math.radians(a0 + 15 * k)
            pts.append((cx + rx * math.cos(a), cy + rx * math.sin(a)))
    return [(pts, True)]


class Converter:
    def __init__(self, ox, oy):
        self.ox, self.oy = ox, oy
        self.shapes = []
        self.pins = []

    def cell(self, m, p):
        x, y = apply(m, *p)
        return (round(x / UNIT + self.ox, 3), round(y / UNIT + self.oy, 3))

    def d_of(self, m, subs):
        parts = []
        for pts, closed in subs:
            cs = [self.cell(m, p) for p in pts]
            parts.append("M " + " L ".join(f"{fmt(a)} {fmt(b)}" for a, b in cs) + (" Z" if closed else ""))
        return " ".join(parts)

    def emit(self, m, subs, fill, stroke, width):
        fill = (fill or "none").upper()
        stroke = (stroke or "none").upper()
        token = FILLS.get(fill)
        d = self.d_of(m, subs)
        if stroke == "NONE" or (stroke in LIGHT and width <= 2.5):
            if fill in BLACK:
                self.shapes.append({"type": "art", "d": d})
            elif fill in DARK:
                self.shapes.append({"type": "art", "d": d, "muted": True})
            elif token:
                self.shapes.append({"type": "art", "d": d, "fill": token})
            elif stroke != "NONE":
                self.shapes.append({"type": "art", "d": d, "fill": "none"})
            return
        if token:
            self.shapes.append({"type": "art", "d": d, "fill": token})
        elif fill in BLACK:
            self.shapes.append({"type": "art", "d": d})
        elif fill in DARK:
            self.shapes.append({"type": "art", "d": d, "muted": True})
        line = {"type": "art", "d": self.outline(m, subs, width)}
        if stroke not in BLACK:
            line["muted"] = True
        self.shapes.append(line)

    def emit_fill(self, m, subs, fill):
        fill = (fill or "none").upper()
        d = self.d_of(m, subs)
        if FILLS.get(fill):
            self.shapes.append({"type": "art", "d": d, "fill": FILLS[fill]})
        elif fill in BLACK:
            self.shapes.append({"type": "art", "d": d})
        elif fill in DARK:
            self.shapes.append({"type": "art", "d": d, "muted": True})

    def band(self, m, subs, stroke):
        shape = {"type": "art", "d": self.d_of(m, subs)}
        if stroke.upper() not in BLACK:
            shape["muted"] = True
        self.shapes.append(shape)

    def outline(self, m, subs, width):
        half = width * math.hypot(m[0], m[1]) / UNIT / 2
        polys = []

        def ring_at(c):
            n = 10
            return [(c[0] + half * math.cos(2 * math.pi * k / n), c[1] + half * math.sin(2 * math.pi * k / n)) for k in range(n)]

        for pts, closed in subs:
            cs = [(x / UNIT + self.ox, y / UNIT + self.oy) for x, y in (apply(m, *p) for p in pts)]
            segs = list(zip(cs, cs[1:])) + ([(cs[-1], cs[0])] if closed and len(cs) > 2 else [])
            for a, b in segs:
                dx, dy = b[0] - a[0], b[1] - a[1]
                L = math.hypot(dx, dy)
                if L < 1e-9:
                    continue
                nx, ny = -dy / L * half, dx / L * half
                polys.append([(a[0] + nx, a[1] + ny), (b[0] + nx, b[1] + ny), (b[0] - nx, b[1] - ny), (a[0] - nx, a[1] - ny)])
            if self.round and len(cs) <= 40:
                polys.extend(ring_at(c) for c in cs)
        out = []
        for poly in polys:
            area = sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in zip(poly, poly[1:] + poly[:1]))
            if area < 0:
                poly = poly[::-1]
            out.append("M " + " L ".join(f"{fmt(round(x, 3))} {fmt(round(y, 3))}" for x, y in poly) + " Z")
        return " ".join(out)

    def native(self, m, fill, stroke, width):
        fill = (fill or "none").upper()
        stroke = (stroke or "none").upper()
        light = stroke == "NONE" or (stroke in LIGHT and width <= 2.5)
        return light and (fill == "NONE" and stroke != "NONE" or fill in FILLS)

    def ring(self, m, cx, cy, r, w, stroke):
        outer = circle_d(cx, cy, r + w / 2)[0]
        inner = circle_d(cx, cy, r - w / 2, ccw=True)[0]
        token = FILLS.get(stroke.upper(), "zone")
        self.shapes.append({"type": "art", "d": self.d_of(m, [outer, inner]), "fill": token})

    def text(self, m, g, label, muted):
        xs, ys, top = [], [], 0
        for p in g.iter(NS + "path"):
            pm = mul(m, parse_transform(p.get("transform")))
            for pts, _ in flatten(p.get("d", "")):
                for q in pts:
                    top = max(top, abs(q[1]))
                    a, b = apply(pm, *q)
                    xs.append(a)
                    ys.append(b)
        if not xs:
            return
        upm = 2048 if top > 1000 else 1000
        scale = math.hypot(m[0], m[1])
        size = round(scale * upm / UNIT, 3)
        rot = round(math.degrees(math.atan2(m[1], m[0])))
        cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
        x, y = round(cx / UNIT + self.ox, 3), round(cy / UNIT + self.oy, 3)
        shape = {"type": "text", "x": x, "y": y, "text": label, "size": size}
        if muted:
            shape["muted"] = True
        if upm == 2048:
            shape["mono"] = True
            shape["printed"] = True
        if rot:
            shape["rotate"] = rot
        self.shapes.append(shape)

    def walk(self, e, m, logo=False):
        tag = e.tag.replace(NS, "")
        if tag in ("title", "desc"):
            return
        m = mul(m, parse_transform(e.get("transform")))
        eid = e.get("id", "")
        label = e.get("aria-label")
        if tag == "g" and eid.startswith("pin-") or (tag == "g" and eid in ("Vcc", "Trig", "Echo", "Gnd")):
            self.pins.append((label or eid, apply(m, 0, 0)))
            for c in e:
                if c.tag.replace(NS, "") == "rect":
                    self.walk(c, m, logo)
            return
        if tag == "g" and label and not eid and not logo and e.find(NS + "title") is not None:
            fills = {c.get("fill", "").upper() for c in e.iter() if c.get("fill")}
            self.text(m, e, label, bool(fills & {"#737373", "#888888"}))
            return
        if tag in ("g", "svg"):
            for c in e:
                self.walk(c, m, logo or eid in LOGOS)
            return
        fill = e.get("fill") or self.inherited_fill(e)
        self.round = (e.get("stroke-linecap") or self.inherited(e, "stroke-linecap")) == "round"
        stroke = e.get("stroke")
        width = float(e.get("stroke-width", "1"))
        if tag == "circle":
            cx, cy, r = float(e.get("cx", 0)), float(e.get("cy", 0)), float(e.get("r"))
            if (fill or "none") == "none" and stroke and stroke.upper() in LIGHT and width > 4:
                self.ring(m, cx, cy, r, width, stroke)
                return
            if self.native(m, fill, stroke, width):
                a, b = self.cell(m, (cx, cy))
                shape = {"type": "circle", "cx": a, "cy": b, "r": round(r * math.hypot(m[0], m[1]) / UNIT, 3)}
                token = FILLS.get((fill or "none").upper())
                shape["fill"] = token or "none"
                self.shapes.append(shape)
                return
            if stroke and stroke.upper() not in LIGHT and stroke != "none":
                self.emit_fill(m, circle_d(cx, cy, r), fill)
                band = [circle_d(cx, cy, r + width / 2)[0], circle_d(cx, cy, max(0.01, r - width / 2), ccw=True)[0]]
                self.band(m, band, stroke)
                return
            self.emit(m, circle_d(cx, cy, r), fill, stroke, width)
        elif tag == "rect":
            x, y, w, h, rx = float(e.get("x", 0)), float(e.get("y", 0)), float(e.get("width")), float(e.get("height")), float(e.get("rx", 0))
            if self.native(m, fill, stroke, width) and abs(m[1]) < 1e-9 and abs(m[2]) < 1e-9:
                a, b = self.cell(m, (x, y))
                k = abs(m[0]) / UNIT
                shape = {"type": "rect", "x": a, "y": b, "w": round(w * k, 3), "h": round(h * k, 3)}
                if rx:
                    shape["rx"] = round(rx * k, 3)
                shape["fill"] = FILLS.get((fill or "none").upper()) or "none"
                self.shapes.append(shape)
                return
            if stroke and stroke.upper() not in LIGHT and stroke != "none":
                self.emit_fill(m, rect_d(x, y, w, h, rx), fill)
                hw = width / 2
                outer = rect_d(x - hw, y - hw, w + width, h + width, rx + hw)[0]
                inner = rect_d(x + hw, y + hw, max(0.01, w - width), max(0.01, h - width), max(0, rx - hw))[0]
                self.band(m, [outer, (inner[0][::-1], True)], stroke)
                return
            self.emit(m, rect_d(x, y, w, h, rx), fill, stroke, width)
        elif tag == "path":
            self.emit(m, flatten(e.get("d", "")), fill, stroke, width)
        else:
            raise ValueError(tag)

    parents = {}

    round = False

    def inherited(self, e, key):
        p = self.parents.get(e)
        while p is not None:
            if p.get(key):
                return p.get(key)
            p = self.parents.get(p)
        return None

    def inherited_fill(self, e):
        p = self.parents.get(e)
        while p is not None:
            if p.get("fill"):
                return p.get("fill")
            p = self.parents.get(p)
        return None


def fmt(v):
    s = f"{v:.3f}".rstrip("0").rstrip(".")
    return "0" if s == "-0" else s


def convert(path, first_cell, row):
    root = ET.parse(path).getroot()
    pins = []
    for g in root.iter(NS + "g"):
        eid = g.get("id", "")
        if eid.startswith("pin-") or eid in ("Vcc", "Trig", "Echo", "Gnd"):
            m = IDENT
            pins.append(g)
    probe = Converter(0, 0)
    probe.parents = {c: p for p in root.iter() for c in p}
    probe.walk(root, IDENT)
    xs = sorted(p[1][0] for p in probe.pins)
    y0 = probe.pins[0][1][1]
    conv = Converter(first_cell - xs[0] / UNIT, row - y0 / UNIT)
    conv.parents = probe.parents
    conv.walk(root, IDENT)
    vb = [float(v) for v in root.get("viewBox").split()]
    return {
        "shapes": conv.shapes,
        "pins": [{"label": label, "x": round(p[0] / UNIT + conv.ox, 3), "y": round(p[1] / UNIT + conv.oy, 3)} for label, p in conv.pins],
        "board": {"w": round((vb[2] - 16) / UNIT, 3), "h": round((vb[3] - 16) / UNIT, 3), "ox": round(conv.ox, 3), "oy": round(conv.oy, 3)},
    }


if __name__ == "__main__":
    src, out = sys.argv[1], sys.argv[2]
    boards = {
        "hc-sr04": ("HC-SR04-light.svg", 8, 8),
        "hc-sr04p": ("HC-SR04P-light.svg", 8, 8),
        "rcwl-1601": ("RCWL-1601-light.svg", 8, 8),
        "us-100": ("US-100-light.svg", 7, 8),
        "jsn-sr04t": ("JSN-SR04T-light.svg", 7, 11),
        "parallax-ping": ("Parallax-PING-light.svg", 9, 8),
    }
    result = {k: convert(f"{src}/{f}", c, r) for k, (f, c, r) in boards.items()}
    with open(out, "w") as fh:
        fh.write('import type { BodyShape } from "../types"\n\n')
        fh.write("export type SonarArt = { shapes: BodyShape[]; pins: { label: string; x: number; y: number }[]; board: { w: number; h: number; ox: number; oy: number } }\n\n")
        fh.write("export const SONAR_ART: Record<string, SonarArt> = " + json.dumps(result, ensure_ascii=False, indent=None) + "\n")
    for k, v in result.items():
        print(k, len(v["shapes"]), v["board"], [(p["label"], p["x"], p["y"]) for p in v["pins"]])
