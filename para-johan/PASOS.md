# Pasos para dejar la prueba del iPhone funcionando (Johan)

Son 3 cosas, unos 10 minutos. Los valores de los secretos te los pasa JANNIS (no están en este repositorio porque es público).

## 1. Pegar el workflow

GitHub no deja que el servidor publique en `.github/workflows/`, así que va a mano:

1. En GitHub, abre el repo `iphone-pruebas`, rama **`main`** → **Add file → Create new file**.
2. En el nombre escribe exactamente: `.github/workflows/iphone.yml` (al escribir las `/` se crean las carpetas).
3. Abre en otra pestaña el archivo `para-johan/iphone.yml` (de la rama que te diga JANNIS; sale `cz/…primera-version…`), pulsa **Raw**,
   selecciona todo y cópialo. Pégalo en el archivo nuevo.
4. **Commit changes** (directo a `main`).

## 2. Crear los 4 secretos

Repo → **Settings → Secrets and variables → Actions → New repository secret**. Uno por uno, con estos nombres EXACTOS:

| Nombre | De dónde sale el valor |
|---|---|
| `CZPLAY_USUARIO` | El usuario de la cuenta de prueba de CZ Play (te lo da JANNIS al crearla) |
| `CZPLAY_CLAVE` | Su contraseña (te la da JANNIS al crearla; se muestra una sola vez) |
| `CZ_SUBIDA_LLAVE` | La llave privada de subida: JANNIS te manda el archivo `llave-subida`. Ábrelo y pega **todo su contenido**, con las líneas `-----BEGIN…` y `-----END…` |
| `CZ_SUBIDA_HOST_KEY` | Una sola línea que te pasa JANNIS (empieza por la dirección del servidor y sigue con `ssh-ed25519 AAAA…`). Pégala tal cual |

La llave de subida solo puede escribir en una carpeta del servidor de CZ Play (sin shell, sin leer nada más). Aun así, trátala como
un secreto: no la pegues en chats ni en archivos del repo.

## 3. Primera corrida

1. Repo → **Actions → iPhone (Safari en simulador) → Run workflow** (rama `main`). Tiene que ser a mano y en `main`: empujar a `main`
   no la dispara, y las cachés que se guardan en `main` (WebDriverAgent y el driver XCUITest) son las únicas que ven las demás ramas
   (la que se guarda en una rama `cz/…` solo la ve esa rama: por eso la corrida de `giro-robusto` volvió a compilar WDA, 749 s).
   **Cada vez que pegues un `iphone.yml` nuevo en `main`, lanza una corrida a mano en `main`**: así se guardan ahí las cachés nuevas
   (con el del 29-dic noche, la del driver: hasta entonces no se había guardado nunca y cada rama lo reinstalaba, 2,5-4,7 min).
2. La primera vez tarda más (compila WebDriverAgent: **unos 15-18 min** en Apple Silicon; en Mac Intel compilarlo solo tardó 13 min).
   Las siguientes, con caché: **12-15 min** en Apple Silicon y **unos 20** en Intel. El tope es 40 min (con el workflow de
   `para-johan/iphone.yml`); el recorrido acaba solo antes del tope, con veredicto, aunque tenga que saltarse pasos.
   Veredicto: **OK**, **PARCIAL** (nada falló pero algo no se pudo comprobar en el simulador, p. ej. el giro en un Mac Intel; sale en
   verde con aviso) o **FALLO**.
3. Al terminar, el resumen sale en la propia corrida (pestaña *Summary*) y los archivos (video, capturas, JSON) aparecen solos en el
   servidor: dile a JANNIS «mira la corrida del iPhone» y los lee de ahí. No hace falta bajar nada de GitHub.

A partir de ahí, cada rama que JANNIS empuje (que no sea `main`) dispara la prueba sola.

## Si algo no sale

- **Falla al arrancar el simulador o Appium** (suele ser un cambio de la imagen de Mac de GitHub): en *Settings → Secrets and variables →
  Actions → Variables* crea `RUNNER_MACOS` con el valor `macos-15` (o `macos-14`) y vuelve a lanzar. No hay que tocar el workflow.
- **Dice que el usuario o la contraseña no entran**: revisa `CZPLAY_USUARIO` / `CZPLAY_CLAVE` (sin espacios al final) o dile a JANNIS
  que mire si la cuenta de prueba sigue activa.
- **No sube al servidor**: la corrida lo avisa en rojo; el artefacto de GitHub (3 días, solo resultado.json y resumen.md) queda de respaldo en la propia corrida.

## Ojo

- El repo es público: **no des acceso de escritura a nadie** que no sea de confianza (quien pueda empujar una rama puede hacer que el
  workflow muestre los secretos).
- Los Mac de GitHub son gratis en repos públicos, pero hay un tope de corridas simultáneas: el workflow ya corre de una en una.
