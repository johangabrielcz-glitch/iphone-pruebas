import test from 'node:test'
import assert from 'node:assert/strict'
import { crearPaso } from '../scripts/lib/pasos.mjs'
import { veredictoDe } from '../scripts/lib/estados.mjs'

const dormir = ms => new Promise(r => setTimeout(r, ms))
class Abortar extends Error {}
function montar({ quedaMs = 600_000, reservaFinalMs = 0, graciaMs = 300 } = {}) {
  const R = { pasos: [] }
  const fin = Date.now() + quedaMs
  const s = { corte: null, async js() { if (s.corte?.()) throw new Error('cancelado'); await dormir(50); return 1 } }
  const capturas = []
  const paso = crearPaso({ R, restante: () => fin - Date.now(), reservaFinalMs, captura: async n => { capturas.push(n) }, sesion: () => s, Abortar, graciaMs })
  return { R, s, paso, capturas }
}

test('estados: ok, fallo (con captura), no verificable y saltado (sin captura)', async () => {
  const { R, paso, capturas } = montar()
  assert.equal(await paso('bien', async () => ({ x: 1 })), true)
  assert.equal(await paso('mal', async () => { throw new Error('la app no abrió') }), false)
  assert.equal(await paso('giro', async () => { throw Object.assign(new Error('no pudo girar'), { noVerificable: true, detalle: { d: 1 } }) }), false)
  assert.equal(await paso('volver', async () => { throw Object.assign(new Error('no hacía falta'), { saltado: true }) }), false)
  assert.deepEqual(R.pasos.map(p => p.estado), ['ok', 'fallo', 'no_verificable', 'saltado'])
  assert.deepEqual(R.pasos[0].detalle, { x: 1 }); assert.deepEqual(R.pasos[2].detalle, { d: 1 })
  assert.deepEqual(capturas, ['fallo-2'], 'solo los fallos llevan captura de fallo')
  assert.equal(veredictoDe(R), 'FALLO')
})

test('presupuesto agotado: el paso acaba a tiempo, corta las peticiones nuevas de lo abandonado y queda como se pidió', async () => {
  const { R, s, paso } = montar({ graciaMs: 1_000 })
  let vueltas = 0, cortado = null
  const t = Date.now()
  // Un bucle que no acaba nunca por sí solo (como un WDA colgado al que se le sigue preguntando).
  const ok = await paso('girar', async () => { for (;;) { try { await s.js() } catch (e) { cortado = e.message; return 'deshecho' } vueltas++ } }, { presupuestoMs: 300, siAgota: 'no_verificable' })
  const ms = Date.now() - t
  assert.equal(ok, false)
  // El mínimo de presupuesto es 5 s (para que nada se quede sin margen por un cálculo raro).
  assert.ok(ms >= 5_000 && ms < 7_000, String(ms))
  assert.equal(R.pasos[0].estado, 'no_verificable')
  assert.match(R.pasos[0].error, /presupuesto de 5 s agotado \(no verificable en este simulador\)/)
  assert.equal(cortado, 'cancelado'); assert.equal(R.pasos[0].deshecho, true)
  assert.equal(s.corte, null, 'el corte se quita para el paso siguiente')
  assert.ok(vueltas > 10)
  assert.equal(await paso('siguiente', async () => s.js()), true, 'el siguiente paso usa la sesión con normalidad')
})

test('sin tiempo: el paso se salta (respetando la reserva del final) y el último paso sí la usa', async () => {
  const { R, paso } = montar({ quedaMs: 50_000, reservaFinalMs: 40_000 })
  assert.equal(await paso('ver otra', async () => 1, { minimoMs: 30_000 }), false)
  assert.equal(R.pasos[0].estado, 'saltado'); assert.match(R.pasos[0].error, /sin tiempo: quedan 10 s y el paso necesita 30 s/)
  assert.equal(await paso('eventos', async () => 1, { minimoMs: 10_000, final: true }), true)
  assert.equal(veredictoDe(R), 'PARCIAL')
})

test('crítico: si falla, corta el resto con Abortar', async () => {
  const { paso } = montar()
  await assert.rejects(paso('entrar', async () => { throw new Error('no entró') }, { critico: true }), Abortar)
})

test('aviso: funcionó con un tropiezo; no es ok, lleva su detalle y deja la corrida en PARCIAL (sin captura de fallo)', async () => {
  const { R, paso, capturas } = montar()
  assert.equal(await paso('ver', async () => { throw Object.assign(new Error('salió la pregunta de idioma'), { aviso: true, detalle: { pregunta: { ms: 1 } } }) }), false)
  assert.equal(R.pasos[0].estado, 'aviso'); assert.equal(R.pasos[0].ok, false)
  assert.deepEqual(R.pasos[0].detalle, { pregunta: { ms: 1 } })
  assert.deepEqual(capturas, [])
  assert.equal(veredictoDe(R), 'PARCIAL')
})
