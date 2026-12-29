#!/usr/bin/env bash
# Sube una carpeta de resultados al servidor de CZ Play por SFTP, con una llave que SOLO puede escribir en /resultados
# (usuario enjaulado, sin shell). Pensado para correr siempre, también si la prueba falló.
#
#   scripts/subir-resultados.sh <carpeta>        sube <carpeta> como /resultados/<nombre de la carpeta>
#
# Entorno (secretos del repositorio):
#   CZ_SUBIDA_LLAVE      llave privada (la entera, con las líneas BEGIN/END)
#   CZ_SUBIDA_HOST_KEY   línea de known_hosts del servidor: «<ip> ssh-ed25519 AAAA…» (de ahí sale también el destino)
# Opcional: CZ_SUBIDA_USUARIO (por defecto iphsub), CZ_SUBIDA_INTENTOS (3).
set -uo pipefail
# OJO (bash de macOS): una variable SIN llaves pegada a un carácter no ASCII (las comillas «», los puntos suspensivos…) se
# come el primer byte de ese carácter como parte del nombre («NOMBRE\xc2: unbound variable», primera corrida real).
# Siempre con llaves, ${NOMBRE}; pruebas/shell.test.mjs lo comprueba en todos los .sh y en el workflow.

DIR="${1:-}"
[ -n "$DIR" ] && [ -d "$DIR" ] || { echo "uso: $0 <carpeta de resultados>"; exit 2; }
DIR="$(cd "$DIR" && pwd)"
NOMBRE="$(basename "$DIR")"
USUARIO="${CZ_SUBIDA_USUARIO:-iphsub}"
INTENTOS="${CZ_SUBIDA_INTENTOS:-3}"

if [ -z "${CZ_SUBIDA_LLAVE:-}" ] || [ -z "${CZ_SUBIDA_HOST_KEY:-}" ]; then
  echo "::warning::Faltan los secretos CZ_SUBIDA_LLAVE / CZ_SUBIDA_HOST_KEY: no se sube al servidor (queda solo el artefacto de GitHub)."
  exit 0
fi

TMP="$(mktemp -d)"
trap 'rm -f "$TMP"/* 2>/dev/null; rmdir "$TMP" 2>/dev/null' EXIT
# Los secretos pegados a mano pueden traer retornos de carro (Windows) o no acabar en salto de línea: ssh es estricto.
printf '%s\n' "$CZ_SUBIDA_LLAVE" | tr -d '\r' > "$TMP/llave"
printf '%s\n' "$CZ_SUBIDA_HOST_KEY" | tr -d '\r' > "$TMP/known_hosts"
chmod 600 "$TMP/llave"
if ! ssh-keygen -y -f "$TMP/llave" > /dev/null 2>&1; then
  echo "::error::CZ_SUBIDA_LLAVE no es una llave privada válida (¿faltan las líneas -----BEGIN/END-----?)"
  exit 1
fi
HOST="$(awk 'NR==1 {print $1}' "$TMP/known_hosts" | cut -d, -f1)"
[ -n "$HOST" ] || { echo "::error::CZ_SUBIDA_HOST_KEY no tiene el formato «host ssh-ed25519 clave»"; exit 1; }

OPC=(-i "$TMP/llave" -o IdentitiesOnly=yes -o UserKnownHostsFile="$TMP/known_hosts" -o StrictHostKeyChecking=yes
     -o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=4)

# -mkdir (con guion) no falla si ya existe: así un reintento a medias no se atasca.
printf -- '-mkdir /resultados/%s\nput -r %s /resultados/\nls -l /resultados/%s\n' "$NOMBRE" "$DIR" "$NOMBRE" > "$TMP/lote"

n=1
while [ "$n" -le "$INTENTOS" ]; do
  echo "Subiendo «${NOMBRE}» (intento ${n} de ${INTENTOS}, $(du -sh "$DIR" | cut -f1))…"
  if sftp "${OPC[@]}" -b "$TMP/lote" "$USUARIO@$HOST" > "$TMP/salida" 2>&1; then
    # Nunca se imprime el destino (IP): solo lo subido.
    grep -E '^[-d]r' "$TMP/salida" | sed 's/^/  /' | head -20
    echo "Subido: resultados/${NOMBRE}"
    # Anotación pública (sin el servidor): así se sabe qué carpeta mirar sin iniciar sesión en GitHub.
    echo "::notice title=Resultados::Subidos al servidor de CZ Play: resultados/${NOMBRE} ($(du -sh "$DIR" | cut -f1))"
    exit 0
  fi
  echo "Falló el intento $n:"; sed -E "s/$HOST/<servidor>/g" "$TMP/salida" | tail -5 | sed 's/^/  /'
  n=$((n + 1)); sleep $((n * 5))
done
echo "::error::No se pudo subir al servidor tras $INTENTOS intentos (los resultados siguen en el artefacto de GitHub)."
exit 1
