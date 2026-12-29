import test from 'node:test'
import assert from 'node:assert/strict'
import { girar, clasificarGiro, reanudarYComprobar } from '../scripts/lib/giro.mjs'
import { ErrorWebDriver } from '../scripts/lib/webdriver.mjs'

/**
 * Una sesión falsa con reloj falso: la «página» es un objeto { ancho, alto, t, pausado } y cada función de página se reconoce
 * por su nombre o su texto. `wda(metodo, args)` decide qué contesta WebDriverAgent (y cuánto «tarda»).
 */
function sesionFalsa({ wda, paginaMuerta = false, playRechaza = false } = {}) {
  const reloj = { t: 0 }
  const pag = { ancho: 393, alto: 852, t: 14, pausado: false, reanudar: null }
  const llamadas = []
  const s = {
    corte: null,
    async js(fn, ...args) {
      reloj.t += 300
      if (paginaMuerta) throw new ErrorWebDriver('plazo', 'execute/sync → sin respuesta en 60 s')
      const txt = String(fn)
      if (/enOrientacion/.test(txt)) return args[0] === 'LANDSCAPE' ? pag.ancho > pag.alto : pag.alto > pag.ancho
      if (/pausarVideo/.test(txt)) { pag.pausado = true; return pag.t }
      if (/reanudarVideo/.test(txt)) { pag.reanudar = playRechaza ? 'NotAllowedError' : 'ok'; if (!playRechaza) pag.pausado = false; return true }
      if (/__reanudar/.test(txt)) return pag.reanudar
      if (/currentTime > t0 \+ 1/.test(txt)) { if (!pag.pausado) pag.t += 1.5; return pag.t > args[0] + 1 ? pag.t : null }
      if (/function video/.test(txt)) return { t: pag.t }
      throw new Error(`función de página inesperada: ${txt.slice(0, 60)}`)
    },
    async ajustes(a) { llamadas.push(['ajustes', a]) },
    async orientacion(o, plazo) { llamadas.push(['orientation', o, plazo]); return wda('orientation', o, pag, reloj) },
    async rotacion(z, plazo) { llamadas.push(['rotation', z, plazo]); return wda('rotation', z, pag, reloj) },
  }
  return { s, pag, reloj, llamadas, opciones: { ahora: () => reloj.t, dormir: async ms => { reloj.t += ms } } }
}
const horizontal = pag => { pag.ancho = 852; pag.alto = 393 }
const vertical = pag => { pag.ancho = 393; pag.alto = 852 }

test('giro normal: WDA gira, la página lo confirma; animationCoolOffTimeout a 0 y restaurado', async () => {
  const f = sesionFalsa({ wda: (m, o, pag, reloj) => { reloj.t += 2000; horizontal(pag) } })
  const r = await girar(f.s, 'LANDSCAPE', { presupuestoMs: 150_000, ...f.opciones })
  assert.equal(r.girado, true)
  assert.equal(r.intentos.length, 1)
  assert.equal(r.intentos[0].respuesta, 'ok')
  assert.equal(r.pausado, null, 'sin pausar si no se pidió')
  assert.deepEqual(f.llamadas.filter(l => l[0] === 'ajustes').map(l => l[1]), [{ animationCoolOffTimeout: 0 }, { animationCoolOffTimeout: 2 }])
  assert.equal(clasificarGiro(r).estado, 'ok')
})

test('29-dic en Intel: WDA tarda 2 min y da «Unable To Rotate Device», pero Safari sí giró: cuenta como girado', async () => {
  const f = sesionFalsa({ wda: (m, o, pag, reloj) => { reloj.t += 124_000; horizontal(pag); throw new ErrorWebDriver('unknown error', 'Unable To Rotate Device', 500) } })
  const r = await girar(f.s, 'LANDSCAPE', { presupuestoMs: 240_000, pausar: true, ...f.opciones })
  assert.equal(r.girado, true)
  assert.equal(r.pausado.t, 14, 'en Intel se pausa antes de girar')
  assert.match(r.intentos[0].error, /Unable To Rotate/)
  assert.ok(f.llamadas.find(l => l[0] === 'orientation')[2] >= 120_000, 'plazo largo: WDA no queda ocupado con una petición abandonada')
  assert.equal(clasificarGiro(r).estado, 'ok')
})

test('el simulador no puede girar: prueba la segunda manera (otra dirección, en pausa) y queda NO VERIFICABLE, no fallo', async () => {
  const f = sesionFalsa({ wda: (m, o, pag, reloj) => { reloj.t += 30_000; throw new ErrorWebDriver('unknown error', 'Unable To Rotate Device', 500) } })
  const r = await girar(f.s, 'LANDSCAPE', { presupuestoMs: 240_000, ...f.opciones })
  assert.equal(r.girado, false)
  assert.deepEqual(r.intentos.map(i => i.metodo), ['orientation LANDSCAPE', 'rotation z=90 (horizontal a la derecha)'])
  assert.equal(r.intentos[0].pausado, false); assert.equal(r.intentos[1].pausado, true, 'el segundo intento va con el video en pausa')
  const c = clasificarGiro(r)
  assert.equal(c.estado, 'no_verificable')
  assert.match(c.motivo, /no verificable en este simulador/)
  assert.match(c.motivo, /Unable To Rotate Device/)
})

test('presupuesto: un WDA colgado no se come más tiempo del dado', async () => {
  const f = sesionFalsa({ wda: (m, o, pag, reloj) => { reloj.t += 150_000; throw new ErrorWebDriver('plazo', 'sin respuesta en 150 s') } })
  const r = await girar(f.s, 'LANDSCAPE', { presupuestoMs: 160_000, ...f.opciones })
  assert.equal(r.intentos.length, 1, 'no queda tiempo para el segundo intento')
  assert.equal(r.sinTiempo, true)
  assert.ok(r.ms <= 160_000 + 1_000, String(r.ms))
  assert.equal(clasificarGiro(r).estado, 'no_verificable')
})

test('WDA dice ok y la página no gira: eso SÍ es fallo (hay que mirarlo)', async () => {
  const f = sesionFalsa({ wda: () => {} })
  const r = await girar(f.s, 'LANDSCAPE', { presupuestoMs: 120_000, ...f.opciones })
  assert.equal(r.girado, false)
  assert.equal(clasificarGiro(r).estado, 'fallo')
})

test('la página no contesta: no verificable (no se puede saber si giró)', async () => {
  const f = sesionFalsa({ wda: () => {}, paginaMuerta: true })
  const r = await girar(f.s, 'LANDSCAPE', { presupuestoMs: 120_000, ...f.opciones })
  assert.ok(r.intentos.every(i => i.lecturas === 0))
  assert.equal(clasificarGiro(r).estado, 'no_verificable')
})

test('ya en vertical: no llama a WDA; con forzar, sí (deja el dispositivo en vertical tras un giro a medias)', async () => {
  const f = sesionFalsa({ wda: (m, o, pag) => vertical(pag) })
  const r = await girar(f.s, 'PORTRAIT', { presupuestoMs: 60_000, ...f.opciones })
  assert.equal(r.girado, true); assert.equal(r.yaEstaba, true); assert.equal(f.llamadas.length, 0)
  const r2 = await girar(f.s, 'PORTRAIT', { presupuestoMs: 60_000, forzar: true, ...f.opciones })
  assert.equal(r2.girado, true); assert.equal(r2.intentos.length, 1)
  assert.ok(f.llamadas.some(l => l[0] === 'orientation' && l[1] === 'PORTRAIT'))
})

test('reanudar tras girar en pausa: play() y el video vuelve a avanzar', async () => {
  const f = sesionFalsa({ wda: () => {} })
  f.pag.pausado = true
  const r = await reanudarYComprobar(f.s, 14, { ms: 10_000, ...f.opciones })
  assert.equal(r.reanudar, 'ok'); assert.equal(r.avanza, true); assert.ok(r.tDespues > 15)
})

test('reanudar: si Safari rechaza play(), lo dice (NotAllowedError) y no da por bueno el avance', async () => {
  const f = sesionFalsa({ wda: () => {}, playRechaza: true })
  f.pag.pausado = true
  const r = await reanudarYComprobar(f.s, 14, { ms: 5_000, ...f.opciones })
  assert.equal(r.avanza, false); assert.equal(r.reanudar, 'NotAllowedError')
})
