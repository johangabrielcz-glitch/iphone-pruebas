import test from 'node:test'
import assert from 'node:assert/strict'
import { parseEtime, inicioJobDesdePs, plazoRecorrido, esIntel, umbralArranque } from '../scripts/lib/tiempo.mjs'
import { veredictoDe, estadoDe } from '../scripts/lib/estados.mjs'

test('etime de ps (macOS y Linux)', () => {
  assert.equal(parseEtime('05:07'), 307_000)
  assert.equal(parseEtime('01:02:03'), 3_723_000)
  assert.equal(parseEtime('2-00:00:01'), 172_801_000)
  assert.equal(parseEtime('nada'), null)
})

test('inicio del job: el Runner.Worker más viejo (no el Listener)', () => {
  const ps = [
    ' 3-01:00:00 /Users/runner/actions-runner/bin/Runner.Listener run',
    '     09:30 /Users/runner/actions-runner/bin/Runner.Worker spawnclient 124 127',
    '     00:05 node scripts/correr.mjs',
  ].join('\n')
  assert.equal(inicioJobDesdePs(ps, 1_000_000_000), 1_000_000_000 - 570_000)
  assert.equal(inicioJobDesdePs('  00:05 node x', 5), null)
})

test('29-dic en Intel: con el job a 25 min, el recorrido acaba antes del tope del job dejando la reserva', () => {
  // Job empezado a las 20:58; el recorrido arranca a las 21:12 (WDA compilado 13 min). Tope 25 min, reserva 4 → hasta las 21:19.
  const inicio = Date.UTC(2026, 11, 29, 20, 58), t0 = Date.UTC(2026, 11, 29, 21, 12)
  const p = plazoRecorrido({ t0, limiteMs: 14 * 60_000, inicioJobMs: inicio, topeJobMs: 25 * 60_000, reservaMs: 4 * 60_000 })
  assert.equal(p.por, 'tope del job'); assert.equal(p.hasta, Date.UTC(2026, 11, 29, 21, 19))
  // Con el workflow nuevo (40 min y LIMITE_MIN 20) manda el propio tope del recorrido.
  const q = plazoRecorrido({ t0, limiteMs: 20 * 60_000, inicioJobMs: inicio, topeJobMs: 40 * 60_000, reservaMs: 4 * 60_000 })
  assert.equal(q.por, 'tope del recorrido'); assert.equal(q.hasta, Date.UTC(2026, 11, 29, 21, 32))
  const r = plazoRecorrido({ t0, limiteMs: 14 * 60_000, inicioJobMs: null, topeJobMs: 25 * 60_000, reservaMs: 4 * 60_000 })
  assert.equal(r.por, 'tope del recorrido'); assert.equal(r.hasta, t0 + 14 * 60_000)
  // Nunca menos de 1 min (si el job ya va tardísimo, al menos se intenta y sale con veredicto).
  const tarde = plazoRecorrido({ t0, limiteMs: 14 * 60_000, inicioJobMs: t0 - 30 * 60_000, topeJobMs: 25 * 60_000, reservaMs: 4 * 60_000 })
  assert.equal(tarde.hasta, t0 + 60_000)
})

test('umbral de arranque: 45 s en Intel, 30 s en Apple Silicon, y se dice cuál', () => {
  assert.equal(esIntel({ RUNNER_ARCH: 'X64' }, 'arm64'), true)
  assert.equal(esIntel({ RUNNER_ARCH: 'ARM64' }, 'x64'), false)
  assert.equal(esIntel({}, 'x64'), true)
  assert.deepEqual(umbralArranque({ RUNNER_ARCH: 'X64' }).ms, 45_000)
  assert.match(umbralArranque({ RUNNER_ARCH: 'X64' }).motivo, /Intel/)
  assert.deepEqual(umbralArranque({ RUNNER_ARCH: 'ARM64' }), { ms: 30_000, motivo: 'Apple Silicon' })
  assert.equal(umbralArranque({ RUNNER_ARCH: 'ARM64', UMBRAL_ARRANQUE_S: '20' }).ms, 20_000)
})

test('veredicto: no verificable o saltado = PARCIAL; cualquier fallo = FALLO', () => {
  const p = (estado, ok = estado === 'ok') => ({ estado, ok })
  assert.equal(veredictoDe({ pasos: [p('ok'), p('ok')] }), 'OK')
  assert.equal(veredictoDe({ pasos: [p('ok'), p('no_verificable'), p('saltado')] }), 'PARCIAL')
  assert.equal(veredictoDe({ pasos: [p('ok'), p('no_verificable'), p('fallo')] }), 'FALLO')
  assert.equal(veredictoDe({ pasos: [p('ok'), p('en curso')] }), 'FALLO')
  assert.equal(veredictoDe({ pasos: [p('ok')], error: 'tope' }), 'FALLO')
  assert.equal(veredictoDe({ pasos: [] }), 'FALLO')
  assert.equal(estadoDe({ ok: false }), 'fallo', 'JSON viejo sin estado')
})
