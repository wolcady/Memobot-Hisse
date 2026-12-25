import io
import json
import sys

data = json.load(sys.stdin)
out = io.BytesIO()
if sys.argv[1] == "xlsx":
    from openpyxl import Workbook
    book = Workbook(write_only=True)
    sheet = book.create_sheet("MemoBot")
    for row in data:
        sheet.append(["'" + v if isinstance(v, str) and v.startswith(("=", "+", "-", "@")) else v for v in row])
    book.save(out)
    sys.stdout.buffer.write(out.getvalue())
    sys.exit()

from PIL import Image, ImageDraw, ImageFont
from functools import lru_cache

# Yazi tipi adaylari sirayla denenir. Windows yolu bilerek basta: hedef hostta ciktinin birebir
# ayni kalmasi icin once o bulunur. Daha once yalniz bu mutlak yol vardi, bu yuzden Arial tam orada
# degilse (farkli Windows surumu ya da Windows disi bir sistem) gorsel hic uretilemiyordu.
FONTS = (
    "C:/Windows/Fonts/arial.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    "/System/Library/Fonts/Supplemental/Arial.ttf",
)


@lru_cache
def font(size):
    for path in FONTS:
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            continue
    # Hicbiri yoksa gorsel yine uretilir; yazi tipi olcegi kaybolur ama sessizce bos cikti vermez.
    return ImageFont.load_default()

premium = data.get("premium", [])
premium_plan = data.get("premiumPlan")
show_premium = bool(premium_plan) or len(premium) >= 4
image = Image.new("RGB", (1200, 1680 if premium_plan else 1510 if show_premium else 1260), "#111c2b")
draw = ImageDraw.Draw(image)
green, red, blue, muted = "#43dbb2", "#ff7584", "#71baff", "#adc2db"

def label(x, y, value, size=23, fill="#edf4ff"):
    draw.text((x, y), str(value), font=font(size), fill=fill)

label(40, 26, "MemoBot Hisse   /   " + data["symbol"], 38)
label(40, 87, data.get("subtitle", "Bağlantı ve görsel testi"), 23, muted)
bars = data.get("bars", [])
settings = data.get("settings", {})
if bars:
    count = len(bars)
    spacing = 815 / count
    levels = [(key, data.get(key), color) for key, color in [("entry", blue), ("target", green), ("stop", red)] if data.get(key)]
    prices = [bar[k] for bar in bars for k in ("high", "low")] + [v for _, v, _ in levels]
    low, high = min(prices), max(prices)
    spread = max(high - low, 0.01)
    def y(price):
        return 680 - (price - low) * 495 / spread
    def x(i):
        return 48 + spacing * i
    for i in range(6):
        price = low + spread * i / 5
        draw.line((36, y(price), 1055, y(price)), fill="#253449")
        label(1060, y(price)-12, f"{price:.2f}", 19, muted)
    if settings.get("zones", True) and len(levels) == 3:
        for key, color in [("target", "#133e39"), ("stop", "#472739")]:
            a, b = sorted([y(data[key]), y(data["entry"])])
            draw.rectangle((857, a, 1044, b), fill=color)
    for mark in data.get("marks", []):
        value = mark["value"]
        if low <= value <= high:
            color = mark.get("color", muted)
            draw.line((36, y(value), 845, y(value)), fill=color)
            label(38, y(value) - 23, mark["label"] + f" {value:.2f}", 16, color)
    max_volume = max([bar.get("volume") or 0 for bar in bars] + [1])
    for i, bar in enumerate(bars):
        color = green if bar["close"] >= bar["open"] else red
        draw.line((x(i), y(bar["high"]), x(i), y(bar["low"])), fill=color)
        width = max(1, round(spacing * .65))
        draw.line((x(i), y(bar["open"]), x(i), y(bar["close"])), fill=color, width=width)
        draw.line((x(i), 810, x(i), 810-95*(bar.get("volume") or 0)/max_volume), fill=color, width=width)
        if bar["date"] == data.get("signalDay"):
            label(x(i)-9, y(bar["low"])+6, "AL", 16, blue)
    for j, (name, values) in enumerate(data.get("lines", {}).items()):
        color = ["#f0c166", "#c899ff", "#74d9ff", "#ef90d1", "#92cba1", "#b5a293"][j % 6]
        points = [(x(i), y(v)) for i, v in enumerate(values) if v is not None and low <= v <= high]
        if len(points) >= 2:
            draw.line(points, fill=color, width=2)
        label(40+(j%6)*186, 126+24*(j//6), name, 17, color)
    for key, price, color in levels:
        draw.line((36, y(price), 1044, y(price)), fill=color, width=2)
        label(864, y(price)-25, {"entry":"Giriş", "target":"Hedef", "stop":"Stop"}[key]+f" {price:.2f}", 19, color)
    if settings.get("arrow", True) and data.get("due") and data.get("target"):
        start, end = y(data["entry"]), y(data["target"])
        for i in range(0, 20, 2):
            draw.line((860+i*8, start+(end-start)*i/20, 860+(i+1)*8, start+(end-start)*(i+1)/20), fill="#ffffff", width=2)
        draw.polygon([(1020,end),(1006,end),(1020,end+14)],fill="#ffffff")
        label(859, 716, data["due"], 20)
    if data.get("signalDay") and bars[-1]["date"] < data["signalDay"]:
        label(862, 758, "AL · " + data["signalDay"], 18, blue)
    label(38, 820, bars[0]["date"]+"   —   "+bars[-1]["date"]+"     ·     Hacim", 20, muted)
else:
    label(42, 190, "MemoBot görsel gönderim kontrolü", 30, green)
for i, line in enumerate(data.get("notes", [])[:10]):
    label(42, 864+i*37, line[:90], 22)
for i, value in enumerate(data.get("gauges", [])):
    if value is not None:
        for j in range(12):
            draw.rectangle((845+j*24, 874+i*37, 864+j*24, 890+i*37), fill=(green if i==0 else blue) if j<round(value*4) else "#304256")
if show_premium:
    import math
    plan_marks = [(name, premium_plan.get(key), color) for key, name, color in [
        ("entry", "Giriş", blue), ("initialStop", "İlk stop", red), ("activeStop", "Aktif stop", "#f0c166"),
        ("target", "Hedef", green), ("exit", "Çıkış", "#c899ff")
    ]] if premium_plan else []
    plan_marks = [(name, v, color) for name, v, color in plan_marks if isinstance(v, (int, float)) and math.isfinite(v) and v >= 0]
    prices = [q[k] for q in premium for k in ("bid", "ask")] + [v for _, v, _ in plan_marks]
    if prices:
        floor, ceiling = min(prices), max(prices)
        width = max(ceiling - floor, 0.01)
        bottom, top = (1610, 1365) if premium_plan else (1470, 1330)
        def py(value):
            return bottom - (value - floor) * (bottom-top) / width
        label(42, 1260, "Opsiyon primi · Alış / satış kotasyonu (USD)", 25)
        label(50, 1300, "Alış (bid)", 17, green)
        label(175, 1300, "Satış (ask)", 17, blue)
        if premium_plan:
            label(42, 1327, "Seviyeler güncel planı gösterir; gerçekleşme garantisi değildir.", 17, muted)
        for step in range(4):
            value = floor + width * step / 3
            height = py(value)
            draw.line((45, height, 1045, height), fill="#253449")
            label(1050, height - 10, f"{value:.2f}", 18, muted)
        for idx, (name, v, color) in enumerate(plan_marks):
            yv = py(v)
            for x0 in range(45, 1045, 20):
                draw.line((x0, yv, min(x0+11,1045), yv), fill=color, width=2)
            label(45 + idx*220, 1640, name + f" {v:.4g}", 17, color)
        for key, color in [("bid", green), ("ask", blue)]:
            points = [(46 + 995 * i / max(1,len(premium)-1), py(quote[key])) for i, quote in enumerate(premium)]
            if len(points) >= 2:
                draw.line(points, fill=color, width=3)
            for x0, y0 in points:
                draw.ellipse((x0-2,y0-2,x0+2,y0+2),fill=color)
        label(45, bottom+8, data.get("premiumStart", ""), 16, muted)
        label(875, bottom+8, data.get("premiumEnd", ""), 16, muted)
    else:
        label(42, 1260, "Güncel prim gözlemi yok", 25, muted)
image.save(out, format="PNG")
sys.stdout.buffer.write(out.getvalue())
