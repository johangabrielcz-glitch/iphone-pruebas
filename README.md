# iphone-pruebas

Prueba la PWA de CZ Play en un **iPhone simulado de Xcode**, con el **Safari de iOS de verdad** (reproductor HLS nativo, regla del
gesto de iPhone, giro de pantalla), usando los Mac gratuitos de GitHub Actions. En Linux, WebKit no trae HLS; aquí sí.

## Cómo se dispara

- **Empujando una rama que no sea `main`** (el servidor publica las ramas como `cz/…`): corre solo.
- O a mano: pestaña **Actions → iPhone (Safari en simulador) → Run workflow**.

El workflow vive en `.github/workflows/iphone.yml`. Su copia para pegar está en [`para-johan/iphone.yml`](para-johan/iphone.yml) y los
pasos de puesta en marcha en [`para-johan/PASOS.md`](para-johan/PASOS.md).

## Qué hace una corrida

1. Elige un iPhone del simulador (iOS más nuevo de la imagen del runner; iPhone 16 o 15 si hay) y lo arranca. **Mientras arranca**,
   compila WebDriverAgent si la caché no lo trae (`scripts/preparar-wda.mjs`, `xcodebuild build-for-testing` a `.wda`).
2. Arranca Appium (driver XCUITest) y abre **Safari** en ese iPhone. Con WDA ya compilado usa `appium:usePrebuiltWDA` (solo
   `test-without-building`, ~1 min); si eso falla, reintenta una vez dejando que Appium compile. Crear la sesión tiene 15 min de plazo.
3. Recorrido contra producción, con la cuenta de prueba:
   1. abre la PWA (`/?standalone=1`) y comprueba que ese Safari reproduce HLS nativo;
   2. entra con usuario y contraseña (los secretos);
   3. busca películas cuya etiqueta sea Listo/Tarda **con audio latino**;
   4. toca **Ver** con un toque táctil real → el `<video>` tiene que pasar de **5 s en ≤ 30 s**, sin silenciar y con audio decodificado;
   5. con el teléfono en vertical el reproductor va girado 90° y ocupa la pantalla; **gira el simulador a horizontal** → ocupa la
      pantalla, sin giro y sigue reproduciendo; vuelve a vertical;
   6. **Volver** (cierra el reproductor y suelta el `<video>`); **Ver otra película** y Volver otra vez;
   7. recoge los eventos de fallo que la app guardó (`no_arranca`…), los errores de la página y la consola de Safari.
4. Siempre (también si falla): graba el **video de la pantalla**, hace capturas, escribe `resultado.json` y `resumen.md`.

## Dónde quedan los resultados

- **Servidor de CZ Play**: `/opt/iphone-pruebas/resultados/<AAAAMMDD-HHMM>-<sha>/` (hora de Caracas). Se suben solos por SFTP con
  una llave que solo puede escribir ahí. Se borran a los 14 días. No hay que bajar nada de GitHub.
- **Resumen** en la propia corrida (pestaña *Summary*): tabla de pasos y tiempos de arranque.
- **Anotaciones** de la corrida (como mucho 8): veredicto, pasos con su tiempo, arranque y estado del `<video>` (readyState,
  networkState, error, currentTime, audio), el error exacto si falló, capturas fallidas, el final útil del registro de Appium,
  cómo quedó WebDriverAgent y la carpeta subida. **Se leen sin iniciar sesión** (el repo es público):
  `GET https://api.github.com/repos/<dueño>/iphone-pruebas/commits/<sha>/check-runs` → `id` → `GET …/check-runs/<id>/annotations`.
  Pasan por el filtro de secretos y se tapan las URL que no sean de la propia máquina.
- **Artefacto** de GitHub (3 días): SOLO si falló la subida al servidor, y solo `resultado.json` y `resumen.md` (sin capturas ni
  video). El repo es público, así que cualquiera con cuenta de GitHub podría bajarlo: no lleva credenciales ni registros, y todo lo que
  se escribe pasa por un filtro que tapa la cuenta de prueba.

```
<carpeta>/
  resultado.json     veredicto, pasos con tiempos, serie del <video> (cada ~1 s), geometría vertical/horizontal, fuente que sonó,
                     eventos de la app, errores de página, consola de Safari, runner/Xcode/iOS
  resumen.md         lo mismo en tabla
  video.mp4          la pantalla del simulador durante todo el recorrido
  capturas/NN-*.png  una por paso (y `fallo-N` si algo falla)
  privado/appium.log registro de Appium sin la cuenta de prueba (solo en el servidor)
```

Campos útiles de `resultado.json`: `pasos[].ok/error/detalle`, `pasos[n].detalle.primerAvanceMs` y `cincoSegundosMs` (desde el toque en Ver),
`final.rs/ns/err` (readyState, networkState, error del `<video>`), `final.formato` (`hls`/`mp4`), `fuente.web/proveedor/idiomas`,
`geometria.vertical|horizontal`, `eventosApp`, `erroresPagina`, `consolaSafari`, `navegador.hlsNativo`.

## Lo que NO prueba

- **App «instalada» (Añadir a pantalla de inicio).** Appium con Safari solo maneja la pestaña. La prueba abre la PWA con `?standalone=1`,
  que activa la rama «app» de la PWA (login, motor), pero `navigator.standalone` sigue en `false` y la telemetría dice `ios-web`, no
  `ios-app`. Queda sin cubrir: el modo standalone de iOS (barras, márgenes seguros, `orientation` del manifest, comportamientos de iOS 18 en
  standalone). Se podría añadir un segundo recorrido que haga *Compartir → Añadir a pantalla de inicio* con el contexto nativo de Appium y abra
  el icono, pero es frágil y no está hecho.
- **Torrents lentos o 4K**: la prueba elige lo primero que dé Listo/Tarda con latino; la fuente que sonó queda en `fuente`.
- **Audio audible**: se comprueba `muted`, `volume` y los bytes de audio decodificados por WebKit, no se escucha.
- **Redes móviles, bloqueo de pantalla, segundo plano.**

## Estructura

```
para-johan/iphone.yml   el workflow (se pega a mano en .github/workflows/: el servidor no puede publicar ahí)
para-johan/PASOS.md     pasos de Johan
scripts/elegir-simulador.mjs   elige/crea/arranca el iPhone y exporta UDID, DEVICE_NAME, IOS_VERSION (y en paralelo, preparar-wda)
scripts/preparar-wda.mjs       compila WebDriverAgent a la caché (.wda) si no está, como lo haría el driver
scripts/correr.mjs             orquesta Appium + video + recorrido y escribe los resultados
scripts/lib/recorrido.mjs      el recorrido (pasos)
scripts/lib/pagina.mjs         funciones que corren DENTRO de la página
scripts/lib/webdriver.mjs      cliente W3C mínimo (sin dependencias)
scripts/lib/limpiar.mjs        quita secretos de lo que se guarda
scripts/lib/anotaciones.mjs    las anotaciones públicas de la corrida (::notice/::error)
scripts/subir-resultados.sh    sube la carpeta por SFTP con la llave dedicada
pruebas/*.test.mjs             pruebas del propio repo (npm test), sin macOS
pruebas/dev/                   herramientas para probar el guion en Linux (app falsa + «Appium» falso con Playwright)
```

## Probar el guion sin macOS

```
npm ci && npm run prueba && npm run sintaxis        # unitarias y sintaxis
PLAYWRIGHT_DIR=<carpeta con node_modules/playwright> bash pruebas/dev/probar-sin-macos.sh   # guion completo contra una app falsa
```

Eso valida el guion, los plazos y las funciones de página; **no** valida Appium, el simulador ni Safari de iOS: eso solo se ve en la
primera corrida real en macOS.

## Seguridad

Repositorio público. Los secretos (`CZPLAY_USUARIO`, `CZPLAY_CLAVE`, `CZ_SUBIDA_LLAVE`, `CZ_SUBIDA_HOST_KEY`) viven en *Settings → Secrets*.
Los workflows con secretos solo se disparan con `push` (no con pull requests de forks); **no des acceso de escritura al repo a nadie de
quien no te fíes**, porque quien pueda empujar una rama puede hacer que el workflow imprima los secretos.
