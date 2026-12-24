"""Genera las dos versiones de un solo archivo a partir de pagina.html y los .js:

- Conversor-VALO.html: para abrir localmente (datos en el navegador). Trae todo adentro.
- ../web/index.html (raíz del repo): el sitio propio (GitHub Pages) con la base compartida en Supabase (usuario y contraseña).
  Trae todo adentro, más la librería de Supabase y supabase-config.js.
- compartido/conversor-valo-compartido.html: la página que se publica en claude.ai con la base
  compartida. Sin <html>/<head>/<body> (los agrega la publicación), SheetJS desde cdnjs y sin la
  tabla de bancos embebida (vive en la base: maestros/bancos y maestros/bancosOriginales).

Uso: python3 construir.py   (volver a ejecutarlo después de modificar pagina.html o algún .js)
"""
import os
import re

CARPETA = os.path.dirname(os.path.abspath(__file__))
SHEETJS_CDN = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js"


def leer(nombre):
    with open(os.path.join(CARPETA, nombre), encoding="utf-8") as f:
        return f.read()


def escribir(nombre, html):
    destino = os.path.join(CARPETA, nombre)
    os.makedirs(os.path.dirname(destino), exist_ok=True)
    with open(destino, "w", encoding="utf-8", newline="\n") as f:
        f.write(html)
    print("Generado:", destino, f"({len(html.encode('utf-8')) // 1024} KB)")


def script_en_linea(nombre):
    return "<script>\n" + leer(nombre).replace("</script", "<\\/script") + "\n</script>"


fuente = leer("pagina.html")

# Versión local: todo embebido.
local = re.sub(r'<script src="([^"?]+)(?:\?[^"]*)?"></script>', lambda m: script_en_linea(m.group(1)), fuente)
escribir("Conversor-VALO.html", local)

# Versión de un solo módulo: Descuento de cheques (mismo código, solo se muestra esa funcionalidad). Datos en el navegador.
SOLO_CHEQUES = """<style id="soloCheques">
  section.vista { display: none !important; }
  #vista-cheques { display: block !important; }
  #navSector, #btnRespaldo, #btnRestaurar, #avisoLocal, #avisoViejo, #btnLimpiarPantalla { display: none !important; }
</style>"""
solo = local.replace("</head>", SOLO_CHEQUES + "\n</head>", 1)
solo = re.sub(r"<title>[^<]*</title>", "<title>VALO – Descuento de cheques</title>", solo, count=1)
escribir("Descuento-de-cheques.html", solo)


# Versión compartida (claude.ai).
def script_compartido(m):
    src = m.group(1)
    if src.startswith("vendor/xlsx"):
        return f'<script src="{SHEETJS_CDN}"></script>'
    if src in ("bancos-iniciales.js", "bancos-meli-iniciales.js"):
        return ""
    return script_en_linea(src)


titulo = re.search(r"<title>.*?</title>", fuente, re.S).group(0)
estilo = re.search(r"<style>.*?</style>", fuente, re.S).group(0)
cuerpo = re.search(r"<body>(.*)</body>", fuente, re.S).group(1)
cuerpo = re.sub(r'<script src="([^"?]+)(?:\?[^"]*)?"></script>', script_compartido, cuerpo)
escribir(os.path.join("compartido", "conversor-valo-compartido.html"), titulo + "\n" + estilo + "\n" + cuerpo.strip() + "\n")


# Versión web (GitHub Pages + Supabase).
def script_web(m):
    src = m.group(1)
    if src in ("bancos-iniciales.js", "bancos-meli-iniciales.js"):
        return ""
    if src == "almacen.js":
        return ("<script>window.VALO_WEB = true;</script>\n" + script_en_linea("supabase-config.js") + "\n"
                + script_en_linea("vendor/supabase.js") + "\n" + script_en_linea(src))
    return script_en_linea(src)


web = re.sub(r'<script src="([^"?]+)(?:\?[^"]*)?"></script>', script_web, fuente)
# El sitio vive en /web/ de la raíz del repositorio (https://dsemino83.github.io/DANI/web/): la dirección no lleva "valo".
# La dirección vieja (/valo/web/) queda como una página que redirige a la nueva.
escribir(os.path.join("..", "web", "index.html"), web)
REDIRECCION = """<!doctype html>
<html lang="es"><head><meta charset="utf-8"><title>VALO</title>
<meta http-equiv="refresh" content="0; url=../../web/">
<script>location.replace('../../web/' + location.search + location.hash);</script></head>
<body><p>El sitio cambió de dirección: <a href="../../web/">https://dsemino83.github.io/DANI/web/</a></p></body></html>
"""
escribir(os.path.join("web", "index.html"), REDIRECCION)
