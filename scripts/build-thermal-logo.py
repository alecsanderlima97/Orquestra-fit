"""Gera a logo da academia para impressora térmica (203 dpi, 48 mm de largura).

Origem: deriva de public/dama-de-ferro.jpeg (logo da cliente Dama de Ferro).
A logo original tem fundo preto, que na térmica vira um bloco escuro; aqui ela
é invertida, o fundo vira branco e a imagem é pontilhada em 1 bit.
Uso: python3 scripts/build-thermal-logo.py
"""
from PIL import Image, ImageEnhance, ImageOps

WIDTH = 384  # 48 mm a 203 dpi
image = Image.open("public/dama-de-ferro.jpeg").convert("L").resize((WIDTH, WIDTH), Image.LANCZOS)
image = ImageOps.autocontrast(ImageOps.invert(image), cutoff=1)
image = image.point([255 if v >= 205 else int(max(0, min(255, (v / 205) ** 1.35 * 235))) for v in range(256)])
image = ImageEnhance.Sharpness(image).enhance(1.6)
image.convert("1").save("public/print/dama-de-ferro-termica.png", optimize=True)
