"""Build Majlis' clean ticket master from the approved ticket artwork."""
from PIL import Image, ImageDraw
import random

source = Image.open("data/ticket-template-first.png").convert("RGB")
width, height = source.size
random.seed(26)

# A single uninterrupted blue-black paper field - not patches placed over data.
canvas = Image.new("RGB", (width, height))
pixels = canvas.load()
for y in range(height):
    for x in range(width):
        grain = random.randrange(-6, 7)
        # The navy tone matches the signed-off Majlis ticket, while remaining
        # sufficiently dark for gold lattice and white typography.
        pixels[x, y] = (max(5, 12 + grain), max(7, 22 + grain), max(10, 31 + grain))

draw = ImageDraw.Draw(canvas, "RGBA")
draw.rounded_rectangle((47, 47, width - 48, height - 48), radius=52, outline=(74, 78, 82, 175), width=4)

# Gold lattice - drawn continuously beneath all content so the data areas do
# not form visible rectangles when values are placed there later.
for start in range(-height, width + height, 250):
    draw.line((start, 47, start + height, height - 47), fill=(198, 159, 90, 92), width=2)
for start in range(-height, width + height, 500):
    draw.line((start, height - 47, start + height, 47), fill=(198, 159, 90, 35), width=2)
draw.line((98, 1000, 1100, 1000), fill=(210, 210, 210, 80), width=3)

# Transfer only bright pixels from the approved source. Its dark paper becomes
# transparent, so no old black boxes, sample numbers or QR blocks survive.
def transfer_fixed_art(box):
    crop = source.crop(box).convert("RGBA")
    rgba = crop.load()
    for y in range(crop.height):
        for x in range(crop.width):
            r, g, b, _ = rgba[x, y]
            rgba[x, y] = (r, g, b, 255 if max(r, g, b) > 92 else 0)
    canvas.paste(crop, box[:2], crop)

for box in [
    (72, 92, 485, 220),       # Majlis logo
    (805, 100, 1145, 160),    # Entrada / Ticket
    (88, 565, 650, 640),      # Segunda mesa / Second table
    (88, 660, 350, 742),      # Mesa de
    (88, 735, 850, 950),      # Madrid for this edition
    (88, 1045, 1120, 1145),   # Fecha / Hora / Lugar labels
    (545, 1275, 900, 1360),   # Asistente / Guest labels
    (535, 1590, 1130, 1700),  # Closing line
]:
    transfer_fixed_art(box)

canvas.save("data/ticket-template-clean.png", optimize=True)
