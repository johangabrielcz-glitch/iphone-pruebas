// lib/esperar-appium.mjs: la espera al arranque de Appium (el «Appium no contestó en 60 s» del Mac Intel del 29-dic).
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { esperarAppium, plazoAppium } from '../scripts/lib/esperar-appium.mjs'

const d = mkdtempSync(join(tmpdir(), 'esperar-appium-'))
test.after(() => rmSync(d, { recursive: true, force: true }))
const proceso = () => ({ exitCode: null, signalCode: null })
const REGISTRO_29DIC = [
  '2026-12-30 00:12:10:798 [Appium] Loaded 6 filtering rules',
  '2026-12-30 00:12:11:831 [Appium] Attempting to load driver xcuitest...',
].join('\n') + '\n'

test('plazo: 240 s en Intel, 90 s en Apple Silicon, APPIUM_ESPERA_S manda', () => {
  assert.equal(plazoAppium({ lento: true, env: {} }), 240_000)
  assert.equal(plazoAppium({ lento: false, env: {} }), 90_000)
  assert.equal(plazoAppium({ lento: true, env: { APPIUM_ESPERA_S: '2' } }), 2_000)
})

test('contesta al cabo de varias vueltas: listo, con los intentos y el tiempo', async () => {
  let n = 0
  const r = await esperarAppium({ url: 'http://x', proceso: proceso(), plazoMs: 5_000, intervaloMs: 10, rutaLog: join(d, 'no-hay'),
    pedir: async () => { if (++n < 4) throw new Error('ECONNREFUSED') } })
  assert.equal(r.listo, true)
  assert.equal(r.intentos, 4)
  assert.ok(r.ms >= 0)
})

test('no contesta en el plazo (lo del 29-dic): dice que el proceso sigue vivo y por qué línea va su registro', async () => {
  const log = join(d, 'appium-mudo.log'); writeFileSync(log, REGISTRO_29DIC)
  await assert.rejects(
    esperarAppium({ url: 'http://x', proceso: proceso(), plazoMs: 300, intervaloMs: 20, rutaLog: log, pedir: async () => { throw new Error('connect ECONNREFUSED 127.0.0.1:4723') } }),
    e => {
      assert.match(e.message, /^Appium no contestó en 0 s: el proceso sigue vivo; su registro \(2 líneas\) va por «\[Appium\] Attempting to load driver xcuitest\.\.\.», escrita hace \d+ s · última respuesta: connect ECONNREFUSED/)
      assert.equal(e.detalle.fin, 'plazo'); assert.equal(e.detalle.vivo, true); assert.equal(e.detalle.escuchando, false)
      assert.deepEqual(e.detalle.registro.cola, REGISTRO_29DIC.trim().split('\n'))
      assert.ok(e.detalle.intentos > 1)
      return true
    })
})

test('el proceso muere: se deja en el acto (sin agotar el plazo) y queda su código', async () => {
  const p = proceso()
  setTimeout(() => { p.exitCode = 3 }, 50)
  const t0 = Date.now()
  await assert.rejects(
    esperarAppium({ url: 'http://x', proceso: p, plazoMs: 60_000, intervaloMs: 10, rutaLog: join(d, 'no-hay'), pedir: async () => { throw new Error('ECONNREFUSED') } }),
    e => { assert.match(e.message, /^Appium salió antes de contestar \(a los 0 s\): el proceso salió con código 3; su registro está vacío/); assert.equal(e.detalle.codigo, 3); return true })
  assert.ok(Date.now() - t0 < 5_000)
})

test('cancelado (paso abandonado): para y lo dice', async () => {
  let c = false; setTimeout(() => { c = true }, 30)
  await assert.rejects(
    esperarAppium({ url: 'http://x', proceso: proceso(), plazoMs: 60_000, intervaloMs: 10, rutaLog: join(d, 'no-hay'), cancelado: () => c, pedir: async () => { throw new Error('x') } }),
    e => { assert.equal(e.detalle.fin, 'cancelado'); assert.match(e.message, /^espera de Appium abandonada/); return true })
})

test('la petición nunca dura más de lo que queda de plazo', async () => {
  const plazos = []
  await assert.rejects(esperarAppium({ url: 'http://x', proceso: proceso(), plazoMs: 1_500, intervaloMs: 10, peticionMs: 5_000, rutaLog: join(d, 'no-hay'),
    pedir: async (_u, ms) => { plazos.push(ms); await new Promise(r => setTimeout(r, 200)); throw new Error('lento') } }))
  assert.ok(plazos.every(ms => ms <= 1_500), plazos.join(','))
})
