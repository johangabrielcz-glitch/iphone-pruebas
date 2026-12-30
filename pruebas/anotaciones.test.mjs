import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { anotaciones, taparUrls, comando, MAX_ANOTACIONES } from '../scripts/lib/anotaciones.mjs'
import { motivoExec } from '../scripts/lib/motivo.mjs'

const SECRETOS = ['cuentaprueba', 'Cl4ve-Secreta', 'https://203-0-113-7.sslip.io', '203-0-113-7.sslip.io', '203.0.113.7']

/** Lo que dejó la primera corrida real (29-dic), con la cuenta y la dirección colándose en los textos. */
const fallo1 = () => ({
  veredicto: 'FALLO', duracionS: 371,
  ejecucion: { sha: '3fad484', runner: 'macos-26-arm64 20261215.0569' },
  simulador: { dispositivo: 'iPhone 16', ios: '26.5' },
  wda: { estado: 'fallo', ms: 2000, motivo: 'xcodebuild salió con 65' },
  sesion: { ms: 314000, intentos: [{ prebuilt: false, ms: 314000, error: 'red: POST http://127.0.0.1:4723/session → fetch failed' }] },
  pasos: [{ n: 1, nombre: 'arrancar Appium y abrir Safari en el simulador', ok: false, ms: 314000, error: 'red: POST http://127.0.0.1:4723/session → fetch failed causa: UND_ERR_HEADERS_TIMEOUT Headers Timeout Error (a los 314 s) usuario cuentaprueba en https://203-0-113-7.sslip.io/?standalone=1 fuente https://cdn.ejemplo.com/a.m3u8?firma=zz' }],
  error: 'paso crítico fallido: arrancar Appium y abrir Safari en el simulador',
  capturasFallidas: [{ nombre: 'fallo-1', motivo: 'sin respuesta en 60 s (cortado con SIGKILL)', estadoSimulador: 'Booted' }],
  appiumCola: ['[xcuitest] Launching WebDriverAgent', 'info normal', '[WD Proxy] Error: connect ECONNREFUSED 127.0.0.1:8100', 'token AAAAbbbbCCCCddddEEEEffffGGGGhhhhIIIIjjjjKKKK1234', `curl https://cdn.ejemplo.com/v.m3u8?token=abc clave Cl4ve-Secreta 203.0.113.7`],
})

const ok1 = () => ({
  veredicto: 'OK', duracionS: 540, ejecucion: { sha: 'abc1234', runner: 'macos-26-arm64' }, simulador: { dispositivo: 'iPhone 16', ios: '26.5' },
  wda: { estado: 'cache', ms: 300 }, sesion: { ms: 48000, intentos: [{ prebuilt: true, ms: 48000 }] },
  navegador: { hlsNativo: 'maybe', viewport: { w: 393, h: 852 } },
  pasos: [
    { n: 1, nombre: 'arrancar Appium y abrir Safari en el simulador', ok: true, ms: 70000 },
    { n: 5, nombre: 'Ver: arranca (>5 s en ≤30 s) y con audio', ok: true, ms: 9000, detalle: { pelicula: 'Peli', gesto: 'nativo', primerAvanceMs: 2100, cincoSegundosMs: 7300, audio: true, audioVerificable: true, final: { rs: 4, ns: 2, err: null, t: 5.2, pausado: false, formato: 'hls', ancho: 1920, alto: 1080, muted: false, vol: 1, bytesAudio: 81234, buf: 30 }, fuente: { web: true, proveedor: 'x' } } },
  ],
})

/** Decodifica un comando de flujo como lo hace el runner de GitHub. */
const decodificar = l => { const m = /^::(\w+) title=([^:]*)::(.*)$/.exec(l); return m && { nivel: m[1], titulo: decodeURIComponent(m[2].replace(/%(?![0-9A-F]{2})/g, '%25')), texto: m[3].replace(/%0A/g, '\n').replace(/%0D/g, '\r').replace(/%25/g, '%') } }

test('primera corrida (FALLO): veredicto, pasos, error exacto, capturas y cola de Appium; sin secretos ni URL ajenas', () => {
  const a = anotaciones(fallo1(), SECRETOS)
  assert.ok(a.length <= MAX_ANOTACIONES && a.length >= 5, String(a.length))
  for (const l of a) {
    assert.match(l, /^::(notice|warning|error) title=[^:\n]*::/)
    assert.doesNotMatch(l, /[\n\r]/)
    assert.ok(l.length < 2000, String(l.length))
    for (const s of SECRETOS) assert.ok(!l.includes(s), `${s} en ${l}`)
    assert.doesNotMatch(l, /cdn\.ejemplo\.com|AAAAbbbbCCCC/)
  }
  const d = a.map(decodificar)
  assert.equal(d[0].nivel, 'error'); assert.match(d[0].titulo, /FALLO/)
  assert.match(d[0].texto, /iPhone 16 · iOS 26\.5 · 371 s/)
  assert.match(d[0].texto, /WebDriverAgent antes de la sesión: fallo 2 s \(xcodebuild salió con 65\)/)
  const err = d.find(x => x.titulo === 'Error')
  assert.match(err.texto, /UND_ERR_HEADERS_TIMEOUT/); assert.match(err.texto, /127\.0\.0\.1:4723\/session/); assert.match(err.texto, /<url>/)
  assert.match(d.find(x => x.titulo === 'Capturas').texto, /fallo-1: sin respuesta en 60 s .* simulador Booted/)
  assert.match(d.find(x => /Appium/.test(x.titulo)).texto, /ECONNREFUSED 127\.0\.0\.1:8100/)
})

test('OK: notice con el arranque y el estado del <video>', () => {
  const d = anotaciones(ok1(), SECRETOS).map(decodificar)
  assert.equal(d[0].nivel, 'notice')
  assert.match(d[0].texto, /sesión de Appium: 48 s · intentos: Appium con WDA precompilado 48 s ✔/)
  const v = d.find(x => x.titulo === 'Video')
  assert.equal(v.nivel, 'notice')
  assert.match(v.texto, /primer avance 2100 ms, 5 s de video a 7300 ms/)
  assert.match(v.texto, /readyState=4 networkState=2 error=- currentTime=5\.2/)
  assert.match(v.texto, /audio: sí muted=false volumen=1 bytesAudio=81234/)
  assert.ok(!d.some(x => x.titulo === 'Error'))
})

test('un texto larguísimo se recorta a ~900 caracteres', () => {
  const R = fallo1(); R.pasos[0].error = 'x'.repeat(5000)
  const err = anotaciones(R, SECRETOS).map(decodificar).find(x => x.titulo === 'Error')
  assert.ok(err.texto.length <= 900, String(err.texto.length))
})

test('taparUrls deja las de esta máquina', () => {
  assert.equal(taparUrls('a http://127.0.0.1:4723/session b https://x.y/z?t=1 c http://localhost/ d'), 'a http://127.0.0.1:4723/session b <url> c http://localhost/ d')
  assert.match(comando('notice', 'a:b,c', 'uno\ndos 100%'), /^::notice title=a%3Ab%2Cc::uno%0Ados 100%25$/)
})

test('motivoExec: un simctl colgado dice que se cortó por plazo y lo que dijo stderr', async () => {
  const r = await new Promise(res => execFile('sh', ['-c', 'echo atascado >&2; exec sleep 5'], { timeout: 300, killSignal: 'SIGKILL' }, (e, o, er) => res({ e, er })))
  const m = motivoExec(r.e, r.er, 300)
  assert.match(m, /sin respuesta en 0\.3 s \(cortado con SIGKILL\)/); assert.match(m, /stderr: atascado/)
  const r2 = await new Promise(res => execFile('sh', ['-c', 'echo "Invalid device state" >&2; exit 149'], (e, o, er) => res({ e, er })))
  assert.equal(motivoExec(r2.e, r2.er, 60000), 'código 149 · stderr: Invalid device state')
})

/** La segunda corrida real (29-dic, Mac Intel) tal como la dejaría ahora el guion: giro no verificable, el resto bien. */
const intelParcial = () => ({
  veredicto: 'PARCIAL', duracionS: 790, ejecucion: { sha: 'abc1234', runner: 'macos15 20261215.0925.1' }, simulador: { dispositivo: 'iPhone 16', ios: '26.2' },
  umbralArranque: { s: 45, motivo: 'Mac Intel: el simulador decodifica el video por software' },
  tiempo: { simuladorLento: true, topeRecorridoS: 840, por: 'tope del job' },
  giro: { horizontal: { objetivo: 'LANDSCAPE', girado: false, ajustes: 'animationCoolOffTimeout=0', intentos: [
    { metodo: 'orientation LANDSCAPE', pausado: true, error: 'unknown error: Unable To Rotate Device', ms: 124000, paginaGiro: false, lecturas: 12 },
    { metodo: 'rotation z=90 (horizontal a la derecha)', pausado: true, error: 'plazo: sin respuesta en 90 s', ms: 90000, paginaGiro: false, lecturas: 0 }] } },
  pasos: [
    { n: 1, nombre: 'arrancar Appium y abrir Safari en el simulador', ok: true, estado: 'ok', ms: 223000 },
    { n: 6, nombre: 'Ver: arranca (>5 s en ≤45 s) y con audio', ok: true, estado: 'ok', ms: 60000, detalle: { pelicula: 'La Odisea', gesto: 'nativo', primerAvanceMs: 21400, cincoSegundosMs: 26500, umbralMs: 45000, medida: 'página (desde el toque)', audio: true, audioVerificable: true, final: { rs: 4, ns: 2, t: 14.3, muted: false, vol: 1 } } },
    { n: 8, nombre: 'girar a horizontal: ocupa la pantalla y sigue reproduciendo', ok: false, estado: 'no_verificable', ms: 240000, error: 'no verificable en este simulador: no pudo girar a LANDSCAPE.' },
    { n: 9, nombre: 'volver a vertical', ok: false, estado: 'saltado', ms: 30000, error: 'no hacía falta: el giro a horizontal no se pudo verificar y Safari sigue en vertical' },
    { n: 13, nombre: 'errores y eventos de la app', ok: true, estado: 'ok', ms: 2000 },
  ],
})

test('Intel PARCIAL: aviso (no error), umbral 45 s y por qué, intentos de giro; ningún «Error»', () => {
  const d = anotaciones(intelParcial(), SECRETOS).map(decodificar)
  assert.ok(d.length <= MAX_ANOTACIONES)
  assert.equal(d[0].nivel, 'warning'); assert.match(d[0].titulo, /PARCIAL \(giro no verificable en este simulador\)/)
  assert.match(d[0].texto, /umbral de arranque 45 s \(Mac Intel/); assert.match(d[0].texto, /tope del recorrido 840 s \(tope del job\)/)
  const pasos = d.find(x => x.titulo === 'Pasos').texto
  assert.match(pasos, /\? 8\. girar a horizontal.* · no verificable/); assert.match(pasos, /⤼ 9\. volver a vertical.* · saltado: no hacía falta/)
  assert.match(d.find(x => x.titulo === 'Video').texto, /5 s de video a 26500 ms \(umbral 45 s\), medido en página \(desde el toque\)/)
  const nv = d.find(x => x.titulo === 'No verificable')
  assert.equal(nv.nivel, 'warning')
  assert.match(nv.texto, /giro a LANDSCAPE: orientation LANDSCAPE \(en pausa\) → unknown error: Unable To Rotate Device en 124 s, página no giró \| rotation z=90.*página no contestó · animationCoolOffTimeout=0/)
  assert.match(nv.texto, /⤼ 9\. volver a vertical: no hacía falta/)
  assert.ok(!d.some(x => x.titulo === 'Error'))
})

test('PARCIAL por falta de tiempo: el título lo dice y se listan los saltados', () => {
  const R = intelParcial()
  R.pasos.splice(2, 2, { n: 8, nombre: 'girar a horizontal', ok: false, estado: 'saltado', ms: 0, error: 'sin tiempo: quedan 29 s y el paso necesita 60 s' }, { n: 11, nombre: 'Ver otra película: arranca igual', ok: false, estado: 'saltado', ms: 0, error: 'sin tiempo: quedan 29 s y el paso necesita 120 s' })
  delete R.giro
  const d = anotaciones(R, SECRETOS).map(decodificar)
  assert.match(d[0].titulo, /PARCIAL \(2 pasos sin tiempo\)/)
  assert.match(d.find(x => x.titulo === 'No verificable').texto, /⤼ 8\. girar a horizontal: sin tiempo: quedan 29 s[\s\S]*⤼ 11\. Ver otra película/)
})

test('PARCIAL con aviso: la pregunta de idioma sale en el título, en el video y en «Con aviso» (nunca como «Error»)', () => {
  const R = intelParcial()
  R.giro = undefined
  R.pasos.splice(1, 3,
    { n: 6, nombre: 'Ver: arranca (>5 s en ≤45 s) y con audio', ok: false, estado: 'aviso', ms: 120000, error: 'salió la pregunta de idioma a los 43 s («El latino no está respondiendo ahora.»); con «Seguir en Inglés» llegó a 5 s de video 30 s después (80 s desde el toque de «Ver»)',
      detalle: { pelicula: 'Love Actually', gesto: 'nativo', primerAvanceMs: 76000, cincoSegundosMs: 80000, umbralMs: 45000, audio: true, audioVerificable: false, final: { rs: 4, ns: 2, t: 6.1, muted: false, vol: 1 },
        pregunta: { ms: 43000, texto: 'El latino no está respondiendo ahora.', eleccion: 'OTRO', respuestaMs: 50000, otraVez: null } } },
    { n: 10, nombre: 'Volver cierra el reproductor y suelta el video', ok: true, estado: 'ok', ms: 9000 })
  const d = anotaciones(R, SECRETOS).map(decodificar)
  assert.equal(d[0].nivel, 'warning'); assert.match(d[0].titulo, /PARCIAL \(1 paso con aviso\)/)
  assert.match(d.find(x => x.titulo === 'Pasos').texto, /! 6\. Ver: .* · aviso/)
  const video = d.find(x => x.titulo === 'Video')
  assert.equal(video.nivel, 'warning')
  assert.match(video.texto, /pregunta de idioma a los 43000 ms \(«El latino no está respondiendo ahora\.»\): contestó OTRO a los 50000 ms/)
  const av = d.find(x => x.titulo === 'Con aviso')
  assert.match(av.texto, /! 6\. Ver: .*Seguir en Inglés/)
  assert.ok(!d.some(x => x.titulo === 'Error'))
})

test('series, TV en vivo y 24/7: su propia anotación con lo medido, lo observado y lo saltado (sin URL ni secretos)', () => {
  const R = ok1()
  R.pasos.push(
    { n: 13, nombre: 'elegir una serie con los capítulos 1 y 2 listos', ok: true, ms: 5000 },
    { n: 14, nombre: 'serie: el capítulo 1 arranca (>5 s en ≤30 s) y con audio', ok: true, ms: 9000, detalle: { nombre: 'Breaking Bad T1E1', gesto: 'nativo', primerAvanceMs: 1900, cincoSegundosMs: 5200, umbralMs: 30000, audio: true, audioVerificable: false, final: { rs: 4, ns: 2, t: 5.3, pausado: false, formato: 'hls', ancho: 1280, alto: 720 } } },
    { n: 17, nombre: 'canal 24/7: arranca (>5 s en ≤30 s), el tiempo avanza y no se repite', ok: true, ms: 40000, detalle: {
      nombre: 'Friends 24/7', gesto: 'nativo', cincoSegundosMs: 5300, umbralMs: 30000, audio: true, sesion: { stream: '24/7 · T10E3' }, final: { rs: 4, ns: 2, t: 21 },
      observado: { reproducidoS: 20.1, paredS: 20.3, ritmo: 0.99, saltos: [], seeks: 0 },
      candidatos: [{ nombre: 'The Big Bang Theory 24/7', clase: 'fuente', motivo: 'la app agotó todas las opciones desde https://cdn.ejemplo.com/x.m3u8' }, { nombre: 'Friends 24/7', clase: 'ok' }] } },
  )
  R.contenidos = { series: { probadas: [{ titulo: 'Breaking Bad', estados: ['LISTA/LATINO', 'LISTA/LATINO'] }] } }
  const a = anotaciones(R, SECRETOS)
  assert.ok(a.length <= MAX_ANOTACIONES, String(a.length))
  const c = a.map(decodificar).find(x => x.titulo === 'Series, TV en vivo y 24/7')
  assert.ok(c, 'falta la anotación de contenidos')
  assert.equal(c.nivel, 'notice')
  assert.match(c.texto, /Breaking Bad T1E1/); assert.match(c.texto, /5 s de reproducción a 5200 ms/)
  assert.match(c.texto, /observado: 20\.1 s de video en 20\.3 s reales \(ritmo 0\.99×\), 0 salto/)
  assert.match(c.texto, /saltado «The Big Bang Theory 24\/7» \(la fuente\)/)
  assert.doesNotMatch(c.texto, /cdn\.ejemplo\.com/)
  // sin pasos de contenido no hay anotación
  assert.ok(!anotaciones(ok1(), SECRETOS).map(decodificar).some(x => x.titulo === 'Series, TV en vivo y 24/7'))
  // un fallo la pone en error
  R.pasos[R.pasos.length - 1] = { n: 17, nombre: 'canal 24/7: arranca (>5 s en ≤30 s), el tiempo avanza y no se repite', ok: false, estado: 'fallo', ms: 40000, error: 'se repite', detalle: { nombre: 'Big Bang 24/7', observado: { reproducidoS: 12, paredS: 20, ritmo: 0.6, saltos: [{ de: 40.2, a: 3.1 }] } } }
  assert.equal(anotaciones(R, SECRETOS).map(decodificar).find(x => x.titulo === 'Series, TV en vivo y 24/7').nivel, 'error')
})
