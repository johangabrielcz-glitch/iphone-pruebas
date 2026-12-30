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
2. Con WDA ya compilado, **lo lanza el propio guion** (`scripts/lib/lanzar-wda.mjs`: el mismo `xcodebuild test-without-building`
   que usaría Appium, viendo su salida línea a línea) y espera a que conteste `/status` en el 8100. Si XCTest se rinde («Failed to
   initialize for UI testing … AX loaded notification», como en el Mac Intel del 29-dic) lo mata y relanza al momento (3 intentos;
   7 min por intento en Intel y 4 en Apple Silicon, con una prórroga si xcodebuild sigue sacando salida). Después arranca Appium y
   abre **Safari** con `appium:webDriverAgentUrl`: Appium solo se conecta. Sin WDA compilado, Appium lo compila él (plazo 15 min).
   `WDA_LANZAR=0` vuelve al modo de antes (Appium lanza WDA con `usePrebuiltWDA`).
3. Recorrido contra producción, con la cuenta de prueba:
   1. abre la PWA (`/?standalone=1`) y comprueba que ese Safari reproduce HLS nativo. La espera es por tiempo (240 s en Intel,
      75 s en Apple Silicon) y cada lectura tiene su plazo, porque en el Mac Intel del 29-dic Safari tardó 73 s en empezar a cargar
      y la primera lectura por WebDriver se quedó colgada 65 s (`scripts/lib/abrir.mjs`). Cada sondeo apunta qué página tiene
      enganchada WebDriver (URL, readyState). Si se queda quieta en otro sitio, mira los contextos de Appium y cambia al de la app,
      o navega una vez más (todo en `abrir` del resultado). Si sale un globo nativo de Safari («View Bookmarks, Share Menu…»), se
      cierra tocando su X por WDA (`scripts/lib/globos.mjs`, en `globos`);
   2. entra con usuario y contraseña (los secretos);
   3. busca películas **con audio latino** como las elegiría un usuario mirando la ficha: primero «Listo para ver» sin «En latino
      puede tardar» (la app pone LISTA tras pedir desde ese mismo iPhone la lista y el primer trozo de cada opción), Tarda solo de reserva;
   4. toca **Ver** con un toque táctil real → el `<video>` tiene que pasar de **5 s en ≤ 30 s** (**45 s en Mac Intel**, donde el
      simulador decodifica por software; `umbralArranque` dice cuál se aplicó), sin silenciar y con audio decodificado. Los tiempos los
      mide la propia página desde el toque (eventos `timeupdate`), no el sondeo por WebDriver, que en Intel tarda segundos por lectura.
      Si la app pregunta «El latino no está respondiendo ahora. ¿Seguir en inglés?», queda apuntado cuándo salió (reloj de la página)
      y se contesta **Seguir en Inglés** con un toque real; si entonces arranca dentro del umbral (contado desde la respuesta) el paso
      queda en **aviso**, y si no, en fallo;
   5. con el teléfono en vertical el reproductor va girado 90° y ocupa la pantalla; **gira el simulador a horizontal** → ocupa la
      pantalla, sin giro y sigue reproduciendo; vuelve a vertical. El giro (`scripts/lib/giro.mjs`) pone `animationCoolOffTimeout`
      a 0 (WDA no espera una «quietud» que con video no llega), en Intel pausa el video antes de girar y lo reanuda después, prueba
      dos maneras (orientation y rotation por ángulos) y es la página quien dice si giró. Si el simulador no puede girar, el paso queda
      **no verificable**, no como fallo de la app;
   6. **Volver** (`button[aria-label="ATRAS"]`: cierra el reproductor y suelta el `<video>`). Los controles se esconden a los 4 s si
      el video avanza: se sacan tocando fuera del centro (la pregunta de idioma, centrada, se come los toques de su cuadro). La página
      apunta cada toque (dónde cayó, sobre qué y si la flecha estaba en pantalla) y `scripts/lib/volver.mjs` lo clasifica: si el dedo
      cayó en la flecha y no cerró, o algo la tapa, es **fallo** de la app; si llegó tarde (en Intel un toque de Appium tarda 4-6 s y
      los controles viven 4 s), el siguiente intento **pausa el video** (en pausa los controles no se esconden) y vuelve a tocar; si
      cayó fuera de una flecha que sí recibe toques (coordenadas de Appium), cierra con click por JavaScript y queda como **aviso**.
      **Ver otra película** (si el reproductor anterior siguió abierto, la prueba lo cierra por JavaScript y lo apunta; si Appium no
      contesta al toque en «Ver», manda lo que pasó en la página) y Volver otra vez;
   7. **series, TV en vivo y canales 24/7** (30-dic, `scripts/lib/pasos-contenidos.mjs`; detalle abajo);
   8. recoge los eventos de fallo que la app guardó (`no_arranca`…), los errores de la página y la consola de Safari.
4. Siempre (también si falla): graba el **video de la pantalla**, hace capturas, escribe `resultado.json` y `resumen.md`.

### Series, TV en vivo y canales 24/7 (pasos 13-20 del recorrido)

Todo con un **toque táctil real** sobre lo que toca una persona, porque la regla del gesto de iPhone (`play()` con sonido solo dentro
de un toque) es lo que esta prueba existe para comprobar. «Arranca» = **5 s de reproducción** desde el primer `playing` (no
`currentTime` absoluto: un canal en vivo no empieza en 0), medidos por la propia página (`marcarAvance`/`leerAvance` de `pagina.mjs`),
con la misma pregunta de idioma y el mismo umbral que las películas.

| Paso | Qué hace |
|---|---|
| elegir una serie con los capítulos 1 y 2 listos | abre hasta 5 fichas (primero Breaking Bad, From, El mentalista, Big Bang, Friends, Juego de Tronos si están en el catálogo), espera la lista de capítulos, pide a la app que compruebe el T1E1 y el T1E2 y se queda con las que los tienen en LISTA/TARDA (primero las de latino sin duda) |
| serie: el capítulo 1 arranca | toca la **tarjeta del capítulo** en la ficha → 5 s de video en ≤30 s, con audio. Si la fuente de esa serie no responde prueba la siguiente (hasta 3) |
| serie: «Siguiente capítulo» abre el capítulo 2 | saca los controles (toque fuera del centro), toca el botón **«Siguiente capítulo»** del reproductor; comprueba que la sesión pasó al capítulo `i+1` y que arranca |
| TV en vivo: un canal arranca y avanza | abre «TV en vivo», busca el canal por su nombre, toca su **fila**; prueba en orden ESPN, ESPN 2, ESPN8 The Ocho (los que el vigía de ESPN tiene en verde), Globovisión y un canal de Pluto, y luego los primeros de «Venezuela»; hasta 4 candidatos. Tras los 5 s sigue mirando hasta 10 s de video (ritmo ≈ 1×) |
| TV en vivo: ESPN Latinoamérica 1, 2 y 3 de 3 (cada uno con su Volver) | los ESPN nuevos en producción desde el 30-dic 2:51 a. m. Orden: ESPN 3 Latin America, ESPN 7 Latin America, ESPN Premium y, de reserva, ESPN Latin America, 2, 4, 5, 6 y ESPN Deportes. Cada ranura prueba hasta 3 canales (los usados no se repiten): 5 s de video en ≤30 s, con audio, y 10 s de video a ritmo real **sin saltos atrás**. Señal caída = «fuente», se dice y se pasa al siguiente; un canal que la PWA **no muestra** en su lista es un **HALLAZGO** (aviso, se cuenta y se pasa al siguiente) |
| canal 24/7 | igual con Big Bang 24/7 (el del bucle del 29-dic), Friends, Los Simpson y El joven Sheldon. Observa 20 s de video: **el tiempo no puede retroceder** (un salto atrás de más de 1 s = el video se repite = fallo) y tiene que ir a ritmo real |
| Volver (serie / TV / 24/7) | el mismo «Volver» de las películas (`volver.mjs`), tras cada uno |

**De quién es un fallo** (`scripts/lib/contenidos.mjs`): si una señal no arranca porque la app agotó sus opciones («No disponible»,
«Este canal no está disponible ahora»), Safari no pudo reproducirla (MEDIA_ERR) o la app seguía probando otras opciones, es **de la
fuente**: la prueba lo dice, pasa al siguiente candidato y, si sirve otro, el paso queda ✔ (con lo saltado en el detalle). Si **ninguno**
responde, el paso queda en **aviso** («es de la fuente, no de la app»), nunca en fallo. Es **de la app** (fallo) lo que tiene evidencia
propia: «Toca para ver» que no se va tras un toque real, video sin audio, cuenta sin pantalla libre y un 24/7 que se repite; esas no las
borra otra señal que sí funcione. Si algo falla sin que nadie diga por qué y otra señal sirve, queda en aviso.

**Estados de cada paso**: ✔ ok · ✖ fallo · ! aviso (funcionó con un tropiezo que un usuario notaría, p. ej. la pregunta de idioma)
· ? no verificable (el simulador no pudo comprobarlo) · ⤼ saltado (sin tiempo, o no hacía falta). **Veredicto**: OK (todo ✔),
PARCIAL (nada ✖, pero algo !, ? o ⤼; el job sale en verde con un aviso) o FALLO.

**Tiempo**: cada paso tiene presupuesto y se salta si no queda tiempo para él (se reserva lo del último paso y el cierre). El tope del
recorrido es lo que antes llegue: `LIMITE_MIN` (14 por defecto; 20 en el workflow) o el tope del job (`JOB_TOPE_MIN`, 25 por defecto; el inicio del job sale
del proceso `Runner.Worker`) menos `RESERVA_MIN` (4) para cerrar el video y subir. Así el recorrido termina con veredicto, anotaciones y el
video bien cerrado aunque el Mac vaya lento (el 29-dic GitHub canceló el job a los 25 min y no quedó nada de eso).

**Capturas**: `simctl io screenshot`; si se cuelga una vez (con el simulador saturado pasó 60 s seguidos), las siguientes van por
WebDriver. Sin tiempo, se omiten y queda anotado.

## Dónde quedan los resultados

- **Servidor de CZ Play**: `/opt/iphone-pruebas/resultados/<AAAAMMDD-HHMM>-<sha>/` (hora de Caracas). Se suben solos por SFTP con
  una llave que solo puede escribir ahí. Se borran a los 14 días. No hay que bajar nada de GitHub.
- **Resumen** en la propia corrida (pestaña *Summary*): tabla de pasos y tiempos de arranque.
- **Anotaciones** de la corrida (como mucho 7; una es «Series, TV en vivo y 24/7»): veredicto, pasos con su tiempo, arranque y estado del `<video>` (readyState,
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

Campos útiles de `resultado.json`: `pasos[].estado/ok/error/detalle`, `pasos[n].detalle.primerAvanceMs` y `cincoSegundosMs` (desde el
toque en Ver; `medida` dice si los midió la página o el sondeo), `umbralArranque`, `tiempo` (tope y por qué), `giro.horizontal|vertical`
(cada intento con su respuesta de WDA y si la página giró), `capturasFallidas`,
`final.rs/ns/err` (readyState, networkState, error del `<video>`), `final.formato` (`hls`/`mp4`), `fuente.web/proveedor/idiomas`,
`geometria.vertical|horizontal`, `eventosApp`, `erroresPagina`, `consolaSafari`, `navegador.hlsNativo`.

## Lo que NO prueba

- **App «instalada» (Añadir a pantalla de inicio).** Appium con Safari solo maneja la pestaña. La prueba abre la PWA con `?standalone=1`,
  que activa la rama «app» de la PWA (login, motor), pero `navigator.standalone` sigue en `false` y la telemetría dice `ios-web`, no
  `ios-app`. Queda sin cubrir: el modo standalone de iOS (barras, márgenes seguros, `orientation` del manifest, comportamientos de iOS 18 en
  standalone). Se podría añadir un segundo recorrido que haga *Compartir → Añadir a pantalla de inicio* con el contexto nativo de Appium y abra
  el icono, pero es frágil y no está hecho.
- **Torrents lentos o 4K**: la prueba elige por la etiqueta de la ficha (Listo sin duda en latino primero); la fuente que sonó queda en `fuente`.
- **Audio audible**: se comprueba `muted`, `volume` y los bytes de audio decodificados por WebKit, no se escucha.
- **Redes móviles, bloqueo de pantalla, segundo plano.**

## Estructura

```
para-johan/iphone.yml   el workflow (se pega a mano en .github/workflows/: el servidor no puede publicar ahí)
para-johan/PASOS.md     pasos de Johan
scripts/elegir-simulador.mjs   elige/crea/arranca el iPhone y exporta UDID, DEVICE_NAME, IOS_VERSION (y en paralelo, preparar-wda)
scripts/preparar-wda.mjs       compila WebDriverAgent a la caché (.wda) si no está, como lo haría el driver
scripts/lib/lanzar-wda.mjs     lanza el WDA compilado y espera al 8100, relanzando si XCTest se rinde (registro en privado/xcodebuild-wda-test.log)
scripts/correr.mjs             orquesta Appium + video + recorrido y escribe los resultados
scripts/lib/recorrido.mjs      el recorrido (pasos)
scripts/lib/pasos-contenidos.mjs   series, TV en vivo y canales 24/7 (toque en tarjeta/fila/«Siguiente capítulo», medida de avance)
scripts/lib/contenidos.mjs     qué probar y de quién es un fallo (de la app o de la fuente); sin simulador
scripts/lib/pagina.mjs         funciones que corren DENTRO de la página
scripts/lib/abrir.mjs          paso «abrir la PWA»: espera por tiempo, qué página tiene WebDriver, contextos
scripts/lib/globos.mjs         cierra los globos nativos de Safari (TipKit) tocando su X por WDA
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
