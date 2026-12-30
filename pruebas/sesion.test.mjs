// correr.mjs entero, paso 1: cómo crea la sesión según cómo arranque WebDriverAgent. Sin macOS: xcodebuild y Appium falsos.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { execFile } from 'node:child_process'
import net from 'node:net'

const REPO = resolve('.')
const libre = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)) }) })
const carpetas = []
test.after(() => { for (const d of carpetas) rmSync(d, { recursive: true, force: true }) })

/** Un runner de mentira: driver de Appium con su proyecto de WDA, WDA ya compilado (la caché) y los dos falsos. */
async function correr(extra = {}) {
  const d = mkdtempSync(join(tmpdir(), 'sesion-')); carpetas.push(d)
  const appiumHome = join(d, '.appium'), derived = join(d, '.wda')
  mkdirSync(join(appiumHome, 'node_modules', 'appium-xcuitest-driver', 'node_modules', 'appium-webdriveragent', 'WebDriverAgent.xcodeproj'), { recursive: true })
  mkdirSync(join(derived, 'Build', 'Products', 'Debug-iphonesimulator', 'WebDriverAgentRunner-Runner.app'), { recursive: true })
  writeFileSync(join(derived, 'Build', 'Products', 'WebDriverAgentRunner_iphonesimulator18.5-x86_64.xctestrun'), '<plist/>')
  const estado = join(d, 'xb'); mkdirSync(estado)
  const simctl = join(d, 'simctl'); writeFileSync(simctl, '#!/bin/sh\nexit 0\n', { mode: 0o755 })
  const env = {
    PATH: process.env.PATH, HOME: d, SIN_SIMULADOR: '1', ANOTAR: '1', CZPLAY_URL: 'https://203-0-113-7.sslip.io', CZPLAY_USUARIO: 'usuario-x', CZPLAY_CLAVE: 'clave-secreta-x',
    SALIDA: join(d, 'salida'), WDA_DERIVED: derived, APPIUM_HOME: appiumHome, UDID: 'U-1', IOS_VERSION: '26.2', LIMITE_MIN: '3', SIM_LENTO: '1',
    APPIUM_BIN: join(REPO, 'pruebas/dev/appium-minimo.mjs'), APPIUM_PUERTO: String(await libre()), APPIUM_MINIMO_CAPS: join(d, 'caps.jsonl'),
    XCODEBUILD_BIN: join(REPO, 'pruebas/dev/falso-xcodebuild-wda.mjs'), SIMCTL_BIN: simctl, WDA_PUERTO: String(await libre()),
    FALSO_WDA_ESTADO: estado, FALSO_WDA_MS: '200', WDA_PLAZOS: JSON.stringify({ intentoMs: 5_000, extraMs: 1_000, minimoMs: 1_000, silencioMs: 500, intentos: 3 }),
    ...extra,
  }
  const salida = await new Promise(res => execFile(process.execPath, [join(REPO, 'scripts/correr.mjs')], { env, cwd: d, timeout: 120_000 }, (e, stdout, stderr) => res({ codigo: e?.code ?? 0, stdout: String(stdout), stderr: String(stderr) })))
  const R = JSON.parse(readFileSync(join(d, 'salida', 'resultado.json'), 'utf8'))
  const caps = existsSync(env.APPIUM_MINIMO_CAPS) ? readFileSync(env.APPIUM_MINIMO_CAPS, 'utf8').trim().split('\n').map(l => JSON.parse(l)) : []
  const intentosWda = existsSync(join(estado, 'n')) ? Number(readFileSync(join(estado, 'n'), 'utf8')) : 0
  return { ...salida, R, caps, intentosWda, d }
}

test('WDA precompilado: lo lanza el guion y la sesión va con webDriverAgentUrl (sin usePrebuiltWDA)', async () => {
  const r = await correr({ FALSO_WDA_GUION: 'ok' })
  assert.equal(r.R.wdaArranque.ok, true, r.stdout)
  assert.equal(r.caps.length, 1, 'una sola petición de sesión')
  assert.match(r.caps[0]['appium:webDriverAgentUrl'], /^http:\/\/127\.0\.0\.1:\d+$/)
  assert.equal(r.caps[0]['appium:usePrebuiltWDA'], undefined)
  assert.equal(r.R.sesion.intentos[0].via, 'propio')
  // el Appium falso rechaza la sesión: con WDA arriba, eso es un fallo de Appium y no se esconde con otro plan
  assert.match(r.R.sesion.intentos[0].error, /session not created/)
  assert.equal(r.R.veredicto, 'FALLO')
  assert.match(r.stdout, /::error title=iPhone%3A FALLO::[^\n]*arranque de WDA: listo en/)
  assert.ok(!/clave-secreta-x|203[.-]0[.-]113[.-]7/.test(r.stdout + readFileSync(join(r.d, 'salida', 'resultado.json'), 'utf8')), 'nada de secretos')
})

test('fallo AX en el primer intento (29-dic): relanza, llega, y la sesión sale con el WDA del segundo intento', async () => {
  const r = await correr({ FALSO_WDA_GUION: 'ax,ok' })
  assert.equal(r.intentosWda, 2)
  assert.deepEqual(r.R.wdaArranque.intentos.map(i => i.fin), ['fallo', 'listo'])
  assert.match(r.R.wdaArranque.resumen, /#1 fallo .*Failed to initialize for UI testing/)
  assert.equal(r.caps.length, 1); assert.ok(r.caps[0]['appium:webDriverAgentUrl'])
})

test('WDA no arranca en ningún intento: el paso falla con el motivo de xcodebuild y NO se le pasa el problema a Appium', async () => {
  const r = await correr({ FALSO_WDA_GUION: 'ax' })
  assert.equal(r.intentosWda, 3)
  assert.equal(r.caps.length, 0, 'ninguna sesión: Appium haría lo mismo y esperaría ~12 min a ciegas')
  assert.equal(r.R.pasos[0].estado, 'fallo')
  assert.match(r.R.pasos[0].error, /WDA no arrancó en 3 intentos \(fallo \d+ s, fallo \d+ s, fallo \d+ s\): Failed to initialize for UI testing/)
  const error = r.stdout.split('\n').find(l => l.startsWith('::error title=Error::')) || ''
  assert.match(error, /%0AWDA #1 fallo en \d+ s · hitos testing \d+ s: Failed to initialize for UI testing[^%]*AX loaded notification/, 'cada intento, con su motivo, sale en la anotación')
})

test('WDA_LANZAR=0 y Appium muere a mitad de la sesión: NO se reintenta contra un Appium apagado (el «0,2 s» del 29-dic)', async () => {
  const r = await correr({ WDA_LANZAR: '0', APPIUM_MINIMO_SESION: 'morir' })
  assert.equal(r.caps.length, 1)
  assert.equal(r.caps[0]['appium:usePrebuiltWDA'], true)
  assert.equal(r.R.sesion.intentos.length, 1)
  assert.equal(r.R.sesion.intentos[0].sinReintento, 'Appium ya no está')
  assert.match(r.R.sesion.intentos[0].error, /ECONNRESET|socket hang up/)
  assert.equal(r.intentosWda, 0)
})

test('Appium tarda en abrir su puerto (Mac Intel saturado del 29-dic): se le espera por tiempo y el paso sigue', async () => {
  // 70 vueltas de 1 s con el bucle viejo serían el fallo; aquí el puerto se abre a los 4 s y la espera dura lo que haga falta
  const r = await correr({ FALSO_WDA_GUION: 'ok', APPIUM_MINIMO_ARRANQUE: 'lento', APPIUM_MINIMO_TARDA_MS: '4000' })
  assert.equal(r.R.appium.listo, true, r.stdout)
  assert.ok(r.R.appium.ms >= 3_000, String(r.R.appium.ms))
  // Intel: 240 s, recortado aquí por el tope de la prueba (LIMITE_MIN=3); en todo caso, más que los 60 s de antes
  assert.ok(r.R.appium.plazoS > 60 && r.R.appium.plazoS <= 240, String(r.R.appium.plazoS))
  assert.equal(r.caps.length, 1, 'llegó a pedir la sesión')
  assert.match(readFileSync(join(r.d, 'salida', 'resumen.md'), 'utf8'), /Appium: contestó a los \d+ s/)
})

test('Appium vivo pero sin contestar: el paso falla al agotar el plazo y dice qué pasó (proceso vivo y cola del registro)', async () => {
  const r = await correr({ APPIUM_MINIMO_ARRANQUE: 'mudo', APPIUM_ESPERA_S: '2' })
  assert.equal(r.R.pasos[0].estado, 'fallo')
  assert.match(r.R.pasos[0].error, /^Appium no contestó en 2 s: el proceso sigue vivo; su registro \(1 línea\) va por «\[Appium\] Attempting to load driver xcuitest\.\.\.»/)
  assert.equal(r.R.appium.vivo, true)
  assert.ok(r.R.appium.registro.cola.some(l => /Attempting to load driver/.test(l)))
  assert.equal(r.caps.length, 0)
  assert.match(readFileSync(join(r.d, 'salida', 'resumen.md'), 'utf8'), /Appium: no contestó \(plazo, \d+ s de 2 s; proceso vivo\)/)
})

test('Appium sale antes de abrir el puerto: el paso falla en el acto con su código', async () => {
  const r = await correr({ APPIUM_MINIMO_ARRANQUE: 'morir' })
  assert.equal(r.R.pasos[0].estado, 'fallo')
  assert.match(r.R.pasos[0].error, /^Appium salió antes de contestar \(a los \d+ s\): el proceso salió con código 3/)
  assert.ok(r.R.pasos[0].ms < 10_000, `no espera el plazo de 240 s (${r.R.pasos[0].ms} ms)`)
  assert.equal(r.R.appium.codigo, 3)
})

test('el primer paso usa todo el tope del recorrido (no se guarda la reserva de los pasos que no podrían correr)', async () => {
  const r = await correr({ FALSO_WDA_GUION: 'mudo', LIMITE_MIN: '0.5', WDA_PLAZOS: JSON.stringify({ intentoMs: 60_000, extraMs: 1_000, minimoMs: 1_000, silencioMs: 500, intentos: 3 }) })
  // tope 30 s: paso 1 = 20 s de presupuesto; WDA sin margen de sesión (90 s en Intel) no llega a intentarlo
  assert.equal(r.R.pasos[0].estado, 'fallo')
  assert.ok(r.R.pasos[0].ms < 30_000)
  assert.ok(!/presupuesto de 5 s/.test(r.R.pasos[0].error || ''), r.R.pasos[0].error)
})
