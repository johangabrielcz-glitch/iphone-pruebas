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
  assert.match(d[0].texto, /sesión de Appium: 48 s · intentos: con WDA precompilado 48 s ✔/)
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
