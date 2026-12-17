"""Descarga todos los recursos externos del juego para que funcione sin internet.

Uso:  python tools/descargar-recursos.py
Crea assets/pokemon/{menu,anim,still,cries}/<id>.* y assets/fonts/ (+ fonts.css).
Los archivos que ya existen no se vuelven a descargar.
"""
import concurrent.futures as cf
import pathlib
import re
import sys
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
DEX = 151
SPRITES = "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon"
CRIES = "https://raw.githubusercontent.com/PokeAPI/cries/main/cries/pokemon/latest"
FONTS_CSS = ("https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600;700;800;900"
             "&family=DM+Sans:wght@400;500;600;700;800&family=Pixelify+Sans:wght@400;500;600;700&display=swap")
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"}

KINDS = {
    "menu": (lambda i: f"{SPRITES}/{i}.png", "png"),
    "anim": (lambda i: f"{SPRITES}/versions/generation-v/black-white/animated/{i}.gif", "gif"),
    "still": (lambda i: f"{SPRITES}/versions/generation-v/black-white/{i}.png", "png"),
    "cries": (lambda i: f"{CRIES}/{i}.ogg", "ogg"),
}


def fetch(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
        return r.read()


def download(url, dest):
    if dest.exists() and dest.stat().st_size > 0:
        return "ok"
    try:
        data = fetch(url)
    except Exception as e:  # noqa: BLE001 - se informa y se sigue con el resto
        return f"ERROR {url}: {e}"
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    tmp.write_bytes(data)
    tmp.replace(dest)
    return "new"


def fonts():
    """Guarda las fuentes (solo el subconjunto latino) y un fonts.css con rutas locales."""
    out = ASSETS / "fonts"
    out.mkdir(parents=True, exist_ok=True)
    css = fetch(FONTS_CSS).decode("utf-8")
    blocks = re.findall(r"/\* ([\w-]+) \*/\s*(@font-face\s*\{[^}]*\})", css)
    kept, jobs = [], []
    for subset, block in blocks:
        if subset != "latin":
            continue
        url = re.search(r"url\((https://[^)]+)\)", block).group(1)
        family = re.search(r"font-family: '([^']+)'", block).group(1).replace(" ", "")
        weight = re.search(r"font-weight: (\d+)", block).group(1)
        name = f"{family}-{weight}.woff2"
        jobs.append((url, out / name))
        kept.append(block.replace(url, f"./{name}"))
    for url, dest in jobs:
        result = download(url, dest)
        if result.startswith("ERROR"):
            print(result)
    (out / "fonts.css").write_text("/* Generado por tools/descargar-recursos.py */\n" + "\n".join(kept) + "\n", encoding="utf-8")
    print(f"fuentes: {len(jobs)} archivos")


def main():
    jobs = [(make(i), ASSETS / "pokemon" / kind / f"{i}.{ext}") for kind, (make, ext) in KINDS.items() for i in range(1, DEX + 1)]
    errors = 0
    with cf.ThreadPoolExecutor(max_workers=12) as pool:
        for result in pool.map(lambda job: download(*job), jobs):
            if result.startswith("ERROR"):
                errors += 1
                print(result)
    print(f"pokemon: {len(jobs) - errors}/{len(jobs)} archivos")
    fonts()
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
