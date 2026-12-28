"""Draw original 16 × 16 sprites and scale each pixel to a 4 × 4 block."""
from pathlib import Path

from PIL import Image

PALETTE = {
    ".": "#080D22", "w": "#FFEDC2", "m": "#F54B76", "r": "#AC285C",
    "b": "#5480E8", "c": "#54E1E4", "y": "#FFC247", "o": "#FF754D",
    "p": "#843CBF", "g": "#1DB484", "l": "#BAF774", "d": "#202965",
}
SPRITES = {
    "heart": [
        "................", "...c............", "..........y.....", "................",
        "...mmm....mmm...", "..mwwmm..mmmmm..", ".mmwmmmmmmmmmmr.", ".mmmmmmmmmmmmrr.",
        ".mmmmmmmmmmmrrr.", "..mmmmmmmmmrrr..", "...mmmmmmmrrr...", "....mmmmmrrr....",
        ".....mmmrrr.....", "......mrrr......", ".......rr.......", "................",
    ],
    "rocket": [
        "........w.......", "...c...wow......", ".......ooo......", "......wwwww.....",
        "......wwwww..y..", "......wbbbw.....", ".....wwbcbww....",
        ".....wwbbbww....", "..y.mwwwwwwwm...", "....mwwwwwwwm...", "...mmmooooommm..",
        "...mr..yyy..rm..", "......oywyo.....", ".......oyo...c..", "..c.....o.......", "................",
    ],
    "sprout": [
        "................", "............y...", "..c.............", ".........llllll.",
        "........llggggl.", ".llllll.lggggg..", ".lggggglggggg...", "..gggggglgg.....",
        "....ggggl....c..", ".......gl.......", ".......gl.......", "....wwwwwwww....",
        ".....ooooor.....", ".....ooooor.....", "......rrrr......", "................",
    ],
    "sunrise": [
        "....c...........", "..........w.....", "..w.............", "..............c.",
        "......yyyy......", ".....yyyyyy.....", "....yyyyyyyy....", "...oooooooooo...",
        "pppooooooooooppp", "ddddmmmmmmmmdddd", "bbbbbbbbbbbbbbbb", "...cc.yyyy...cc.",
        ".bb....oo..bb...", "......oooo....b.", "...b...mm..c....", "................",
    ],
}


def draw(rows):
    assert len(rows) == 16 and all(len(row) == 16 for row in rows)
    image = Image.new("RGB", (16, 16))
    for y, row in enumerate(rows):
        for x, char in enumerate(row):
            image.putpixel((x, y), tuple(bytes.fromhex(PALETTE[char][1:])))
    return image.resize((64, 64), Image.Resampling.NEAREST)


if __name__ == "__main__":
    gallery = Path(__file__).resolve().parents[1] / "images"
    for name, rows in SPRITES.items():
        draw(rows).save(gallery / f"{name}.png")
