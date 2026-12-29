import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import net from 'node:net'
import { lanzarWda, argsLanzar, wdaListo, resumenLanzar, plazosLanzar, FALLO_INTENTO } from '../scripts/lib/lanzar-wda.mjs'

const FALSO = resolve('pruebas/dev/falso-xcodebuild-wda.mjs')
const libre = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)) }) })
const carpetas = []
const vivos = []
test.after(async () => { for (const r of vivos) await r.parar(); for (const d of carpetas) rmSync(d, { recursive: true, force: true }) })

/** Un entorno de prueba: proyecto de WDA, carpeta de estado del xcodebuild falso y un simctl falso que apunta lo que le piden. */
function entorno(guion, ms = 150) {
  const d = mkdtempSync(join(tmpdir(), 'lanzar-wda-')); carpetas.push(d)
  const proyecto = join(d, 'wda', 'WebDriverAgent.xcodeproj'); mkdirSync(proyecto, { recursive: true })
  const simctl = join(d, 'simctl'); writeFileSync(simctl, `#!/bin/sh\necho "$@" >> "${d}/simctl-llamadas"\n`); chmodSync(simctl, 0o755)
  process.env.FALSO_WDA_ESTADO = d; process.env.FALSO_WDA_GUION = guion; process.env.FALSO_WDA_MS = String(ms)
  return { d, proyecto, simctl, rutaLog: join(d, 'privado', 'xcodebuild-wda-test.log') }
}
const plazos = (o = {}) => ({ intentoMs: 4_000, extraMs: 2_000, minimoMs: 500, silencioMs: 500, intentos: 3, ...o })
const lanzar = async (e, { plazos: p, ...o } = {}) => guardarVivo(await lanzarWda({ udid: 'U-1', ios: '26.2', proyecto: e.proyecto, derived: join(e.d, '.wda'), rutaLog: e.rutaLog,
  xcodebuild: FALSO, simctl: e.simctl, puerto: o.puerto ?? await libre(), sondeoMs: 100, ...o, plazos: plazos(p) }))
const guardarVivo = r => { vivos.push(r); return r }

test('los argumentos son los de Appium con usePrebuiltWDA, sin su marca (para que Appium no lo mate)', () => {
  const a = argsLanzar({ proyecto: '/p/WebDriverAgent.xcodeproj', derived: '/w/.wda', udid: 'U-1', ios: '26.2' })
  assert.deepEqual(a, ['test-without-building', '-project', '/p/WebDriverAgent.xcodeproj', '-scheme', 'WebDriverAgentRunner', '-derivedDataPath', '/w/.wda',
    '-destination', 'id=U-1', 'IPHONEOS_DEPLOYMENT_TARGET=26.2', 'GCC_TREAT_WARNINGS_AS_ERRORS=0', 'COMPILER_INDEX_STORE_ENABLE=NO'])
  assert.ok(!a.some(x => /APPIUM_XCODEBUILD_WDA_MARKER/.test(x)))
})

test('la línea del 29-dic cuenta como fallo del intento', () => {
  const l = '2026-12-29 22:19:50.890977+0000 WebDriverAgentRunner-Runner[25942:67016] [Default] Failed to initialize for UI testing: Error Domain=XCTDaemonErrorDomain Code=18 "Timed out waiting for AX loaded notification"'
  assert.ok(FALLO_INTENTO.some(r => r.test(l)))
  assert.ok(!FALLO_INTENTO.some(r => r.test("Test Suite 'All tests' started")))
})

test('plazos: Intel más largos que Apple Silicon (el primer arranque en Intel tardó 171 s)', () => {
  assert.ok(plazosLanzar(true).intentoMs >= 400_000 && plazosLanzar(true).intentoMs > plazosLanzar(false).intentoMs)
})

test('arranca a la primera: listo, con su puerto y el entorno de Appium, y queda vivo hasta parar()', async () => {
  const e = entorno('ok')
  const puerto = await libre()
  const r = await lanzar(e, { puerto })
  assert.equal(r.ok, true)
  assert.equal(r.intentos.length, 1); assert.equal(r.intentos[0].fin, 'listo')
  assert.ok(r.intentos[0].hitos.servidor != null && r.intentos[0].hitos.testing != null)
  assert.match(readFileSync(join(e.d, 'env-1'), 'utf8'), new RegExp(`USE_PORT=${puerto}\\nWDA_PRODUCT_BUNDLE_IDENTIFIER=com.facebook.WebDriverAgentRunner`))
  assert.match(readFileSync(e.rutaLog, 'utf8'), /intento 1[\s\S]*ServerURLHere[\s\S]*WDA contesta/)
  assert.ok(await wdaListo(r.url), 'el servidor sigue vivo después de devolver')
  await r.parar()
  assert.equal(await wdaListo(r.url), null, 'parar() lo apaga')
  assert.match(resumenLanzar(r), /^listo en \d+ s · #1 listo/)
})

test('fallo AX (29-dic): se detecta al momento, se mata, se cierra el runner en el simulador y el segundo intento arranca', async () => {
  const e = entorno('ax,ok', 300)
  const t = Date.now()
  const r = await lanzar(e, { plazos: { intentoMs: 60_000 } })
  assert.equal(r.ok, true)
  assert.deepEqual(r.intentos.map(i => i.fin), ['fallo', 'listo'])
  assert.match(r.intentos[0].motivo, /Failed to initialize for UI testing/)
  assert.ok(r.intentos[0].ms < 5_000, `no espera al plazo del intento (tardó ${r.intentos[0].ms} ms)`)
  assert.ok(Date.now() - t < 15_000)
  assert.match(readFileSync(join(e.d, 'simctl-llamadas'), 'utf8'), /terminate U-1 com\.facebook\.WebDriverAgentRunner\.xctrunner/)
  assert.ok(r.intentos[0].lineas.some(l => /AX loaded/.test(l)))
  await r.parar()
})

test('xcodebuild que sale sin abrir el puerto: «salio» con el motivo, y tres fallos seguidos devuelven ok=false', async () => {
  const e = entorno('salir', 100)
  const r = await lanzar(e)
  assert.equal(r.ok, false)
  assert.deepEqual(r.intentos.map(i => i.fin), ['salio', 'salio', 'salio'])
  assert.match(r.intentos[0].motivo, /código 65/)
  assert.match(resumenLanzar(r), /^no arrancó .* #1 salio/)
})

test('colgado y callado: se corta al plazo del intento, sin prórroga', async () => {
  const e = entorno('mudo,ok')
  const r = await lanzar(e, { plazos: { intentoMs: 1_200, extraMs: 5_000 } })
  assert.equal(r.ok, true)
  assert.equal(r.intentos[0].fin, 'plazo'); assert.equal(r.intentos[0].extendido, undefined)
  assert.ok(r.intentos[0].ms < 3_000)
  await r.parar()
})

test('un arranque que sigue avanzando (sale algo por xcodebuild) no se corta al plazo: se prorroga y llega', async () => {
  const e = entorno('lento', 2_000)
  const r = await lanzar(e, { plazos: { intentoMs: 1_200, extraMs: 3_000 } })
  assert.equal(r.ok, true)
  assert.equal(r.intentos.length, 1); assert.equal(r.intentos[0].fin, 'listo'); assert.equal(r.intentos[0].extendido, true)
  await r.parar()
})

test('la prórroga es una sola: si sigue hablando sin abrir el puerto, se corta y se relanza', async () => {
  const e = entorno('charla,ok')
  const r = await lanzar(e, { plazos: { intentoMs: 800, extraMs: 800 } })
  assert.equal(r.ok, true)
  assert.equal(r.intentos[0].fin, 'plazo'); assert.equal(r.intentos[0].extendido, true)
  assert.ok(r.intentos[0].ms >= 1_500 && r.intentos[0].ms < 4_000, `${r.intentos[0].ms} ms`)
  await r.parar()
})

test('no empieza un intento sin el tiempo mínimo, ni pasa de `hasta`', async () => {
  const e = entorno('mudo')
  const r = await lanzar(e, { hasta: Date.now() + 1_500, plazos: { intentoMs: 60_000, minimoMs: 1_000 } })
  assert.equal(r.ok, false)
  assert.equal(r.intentos[0].fin, 'plazo')
  assert.ok(r.intentos[0].ms < 3_000)
  assert.equal(r.intentos.at(-1).fin, 'corte'); assert.match(r.intentos.at(-1).motivo, /sin tiempo para otro intento/)
})

test('cancelado (el paso agotó su presupuesto): lo deja enseguida y no relanza', async () => {
  const e = entorno('mudo')
  let cancelar = false
  setTimeout(() => { cancelar = true }, 500)
  const r = await lanzar(e, { cancelado: () => cancelar, plazos: { intentoMs: 60_000 } })
  assert.equal(r.ok, false)
  assert.equal(r.intentos.length, 1); assert.equal(r.intentos[0].fin, 'corte')
  assert.equal(readFileSync(join(e.d, 'n'), 'utf8'), '1')
})

test('xcodebuild que no existe: «no_arranco» y no lo reintenta', async () => {
  const e = entorno('ok')
  const r = await lanzar(e, { xcodebuild: join(e.d, 'no-existe') })
  assert.equal(r.ok, false)
  assert.deepEqual(r.intentos.map(i => i.fin), ['no_arranco'])
  assert.ok(!existsSync(join(e.d, 'n')))
})
