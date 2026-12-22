# -*- coding: utf-8 -*-
"""Render evidence images for the appendix pages from REAL test output and source code.

- assets/tdd_terminal.png : snapshot of actual local test commands/results
- assets/tdd_code.png     : snippet of agent/tests/test_chat_delete.py (real code)
No external data is invented; texts are copied from the actual runs / file.
"""
from __future__ import annotations

import re
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent
ASSETS = ROOT / "assets"
FONTS = Path("C:/Windows/Fonts")

BG = (15, 29, 23, 255)
BAR = (18, 36, 29, 255)
LINE = (32, 58, 47, 255)
GREEN = (111, 227, 168, 255)
MINT = (94, 234, 212, 255)
TEXT = (221, 238, 230, 255)
DIM = (127, 160, 147, 255)
AMBER = (240, 198, 116, 255)
KW = (125, 226, 180, 255)


def font(name: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(str(FONTS / name), size)


def tw(draw: ImageDraw.ImageDraw, text: str, f: ImageFont.FreeTypeFont) -> int:
    return int(draw.textlength(text, font=f))


def window(draw: ImageDraw.ImageDraw, w: int, h: int, title: str, title_font) -> None:
    draw.rounded_rectangle([0, 0, w - 1, h - 1], radius=18, fill=BG, outline=(43, 74, 62, 255), width=2)
    draw.rounded_rectangle([1, 1, w - 2, 42], radius=18, fill=BAR)
    draw.rectangle([1, 24, w - 2, 42], fill=BAR)
    draw.line([0, 42, w, 42], fill=LINE, width=1)
    for i, col in enumerate([(226, 106, 106), (242, 193, 78), (91, 208, 138)]):
        cx = 26 + i * 22
        draw.ellipse([cx - 5, 18 - 5, cx + 5, 18 + 5], fill=col + (235,))
    draw.text((96, 20), title, font=title_font, fill=DIM, anchor="lm")


def make_terminal() -> None:
    W, H = 1160, 236
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    window(d, W, H, "agent  ·  pytest / tsc / tsx", font("consola.ttf", 17))

    f = font("consolab.ttf", 24)
    fout = font("consolab.ttf", 24)
    fnote = font("consola.ttf", 19)

    rows = [
        ("cd agent && python -m pytest -q", "82 passed in 5.28s"),
        ("npx tsc --noEmit", "0 errors"),
        ("npx tsx --test src/**/__tests__/*.test.ts", "61 passed"),
    ]
    y = 58
    for cmd, out in rows:
        d.text((24, y), "$", font=fout, fill=MINT, anchor="lm")
        d.text((48, y), cmd, font=f, fill=TEXT, anchor="lm")
        d.text((W - 24, y), out, font=fout, fill=GREEN, anchor="rm")
        y += 42

    d.text((24, y + 2), "#", font=fnote, fill=GREEN, anchor="lm")
    d.text((44, y + 2), "GitHub Actions: quality · build · agent-tests   |   main 945454d",
           font=fnote, fill=DIM, anchor="lm")

    im.convert("RGB").save(ASSETS / "tdd_terminal.png")
    print("saved", ASSETS / "tdd_terminal.png", im.size)


CODE_LINES = [
    "# delete only the addressed message; the rest stays ordered",
    "def test_history_returns_ids_and_delete_removes_one_message(monkeypatch):",
    "    resp = client.delete(",
    '        f"/api/chat/message/{done1[\'assistant_message_id\']}",',
    "        headers=headers,",
    "    )",
    "    assert resp.status_code == 200",
    "    assert resp.json() == {\"ok\": True, \"id\": done1[\"assistant_message_id\"]}",
    "    assert [m[\"content\"] for m in msgs] == [\"第一句\", \"第二句\", \"记下了。\"]",
]
TOKEN_RE = re.compile(r'("(?:[^"\\]|\\.)*"|\'(?:[^\'\\]|\\.)*\'|#.*$|\b(?:def|assert|with|as|return)\b)')


def draw_code_line(d: ImageDraw.ImageDraw, x: int, y: int, text: str, f) -> None:
    idx = 0
    pos = x
    for m in TOKEN_RE.finditer(text):
        if m.start() > idx:
            seg = text[idx:m.start()]
            d.text((pos, y), seg, font=f, fill=TEXT, anchor="lm")
            pos += tw(d, seg, f)
        seg = m.group(0)
        if seg.startswith("#"):
            col = DIM
        elif seg[0] in ('"', "'"):
            col = AMBER
        else:
            col = KW
        d.text((pos, y), seg, font=f, fill=col, anchor="lm")
        pos += tw(d, seg, f)
        idx = m.end()
    if idx < len(text):
        seg = text[idx:]
        d.text((pos, y), seg, font=f, fill=TEXT, anchor="lm")


def make_code() -> None:
    W = 1120
    LH = 36
    top = 64
    H = top + len(CODE_LINES) * LH + 16
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    window(d, W, H, "agent/tests/test_chat_delete.py  (real snippet)", font("consola.ttf", 17))

    fl = font("consola.ttf", 18)
    fc = font("msyh.ttc", 26)
    y = top
    for i, line in enumerate(CODE_LINES, 1):
        d.text((22, y), f"{i:2d}", font=fl, fill=(78, 107, 95, 255), anchor="lm")
        draw_code_line(d, 66, y, line, fc)
        y += LH

    im.convert("RGB").save(ASSETS / "tdd_code.png")
    print("saved", ASSETS / "tdd_code.png", im.size)




GIT_LINES = [
    ("767f0bc", "(HEAD -> main, origin/main)", "docs(ppt): 3 concrete appendix pages"),
    ("c0a6b73", "", "docs(ppt): v1.7.1 refresh numbers + rubric page"),
    ("945454d", "", "fix: repair wellness videos; reminder diagnostics"),
    ("da29c16", "", "feat(chat): delete a single chat message (web / app)"),
    ("8cc3ac4", "", "docs(sdd): v1.5.2 ASR endpoint + native reminders"),
]


def make_gitlog() -> None:
    W, H = 1160, 240
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    window(d, W, H, "git log --oneline --decorate -5  (real commits on main)", font("consola.ttf", 17))
    f = font("consolab.ttf", 21)
    fr = font("consola.ttf", 19)
    y = 64
    for h, refs, msg in GIT_LINES:
        d.text((24, y), "*", font=f, fill=GREEN, anchor="lm")
        d.text((46, y), h, font=f, fill=AMBER, anchor="lm")
        x = 46 + tw(d, h, f) + 14
        if refs:
            d.text((x, y), refs, font=fr, fill=MINT, anchor="lm")
            x += tw(d, refs, fr) + 12
        d.text((x, y), msg, font=fr, fill=TEXT, anchor="lm")
        y += 35
    im.convert("RGB").save(ASSETS / "git_log.png")
    print("saved", ASSETS / "git_log.png", im.size)


if __name__ == "__main__":
    make_terminal()
    make_code()
    make_gitlog()
