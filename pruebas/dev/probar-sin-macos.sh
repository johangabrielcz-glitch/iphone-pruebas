#!/usr/bin/env bash
# Corre el guion completo (correr.mjs → recorrido.mjs → pagina.mjs) en Linux, contra una app falsa y un «Appium» falso hecho con
# Playwright. NO prueba Safari de iOS ni Appium: prueba que el guion, las funciones de página y los plazos hacen lo que dicen.
#   PLAYWRIGHT_DIR=/ruta/con/node_modules/playwright  bash pruebas/dev/probar-sin-macos.sh [carpeta de la app falsa: web/]
# URL_FALSA=http://127.0.0.1:8099/#escenario  elige un escenario de la app falsa (ver la cabecera de app-falsa.html).
# Hace falta: <WEB>/index.html (app-falsa.html) y <WEB>/medios/prueba.mp4 (H.264 + AAC).
set -u
AQUI="$(cd "$(dirname "$0")" && pwd)"; REPO="$(cd "$AQUI/../.." && pwd)"
WEB="${1:-$REPO/web-falsa}"; SAL="${SALIDA:-/tmp/iphone-sin-macos}"
: "${PLAYWRIGHT_DIR:?falta PLAYWRIGHT_DIR}"
node "$AQUI/servir.mjs" "$WEB" 8099 & SRV=$!
trap 'kill $SRV 2>/dev/null' EXIT
sleep 1
cd "$REPO" || exit 2
SIN_SIMULADOR=1 PERMITIR_SIN_HLS=1 APPIUM_BIN="$AQUI/falso-appium.mjs" PLAYWRIGHT_DIR="$PLAYWRIGHT_DIR" APPIUM_PUERTO=4733 \
  CZPLAY_URL="${URL_FALSA:-http://127.0.0.1:8099}" CZPLAY_USUARIO="${CZPLAY_USUARIO:-ok}" CZPLAY_CLAVE="${CZPLAY_CLAVE:-clave}" SALIDA="$SAL" LIMITE_MIN="${LIMITE_MIN:-6}" \
  node scripts/correr.mjs
RC=$?
echo "rc=$RC"; echo "--- resumen.md"; cat "$SAL/resumen.md"
exit $RC
