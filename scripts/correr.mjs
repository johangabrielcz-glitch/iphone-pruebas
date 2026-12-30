#!/usr/bin/env node
// Orquesta la prueba en el runner de macOS: Appium → sesión de Safari en el simulador ya arrancado → video de pantalla →
// recorrido → cierre. Siempre deja `salida/resultado.json`, `salida/resumen.md`, el video y las capturas, también si algo falla
// o se agota el tiempo (el JSON se reescribe tras cada paso y el video se cierra con SIGINT, que es como simctl lo finaliza).
//
// Entorno: CZPLAY_URL, CZPLAY_USUARIO, CZPLAY_CLAVE (secretos), UDID, DEVICE_NAME, IOS_VERSION (los pone elegir-simulador.mjs),
// SALIDA (carpeta), WDA_DERIVED (caché de WebDriverAgent), APPIUM_HOME, LIMITE_MIN (tope interno, 14 por defecto),
// WDA_LANZAR=0 (que Appium lance WDA como antes, en vez de lanzarlo este guion: ver lib/lanzar-wda.mjs),
// JOB_TOPE_MIN (timeout-minutes del job, 25 por defecto: el del workflow de main) y RESERVA_MIN (lo que se deja para subir, 4).
// El tope real es el que antes llegue: LIMITE_MIN desde que arranca este guion o el del job menos la reserva (ver lib/tiempo.mjs).
import { spawn, execFile } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync, existsSync, appendFileSync, statSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Sesion, pedir, PLAZO_SESION_MS } from './lib/webdriver.mjs'
import { recorrido, cierre, leerConsola } from './lib/recorrido.mjs'
import { limpiar, variantes } from './lib/limpiar.mjs'
import { anotaciones, compactar, esPasoDeContenido } from './lib/anotaciones.mjs'
import { estadoWda, rutasWda } from './preparar-wda.mjs'
import { lanzarWda, resumenLanzar, motivoLanzar, PUERTO_WDA } from './lib/lanzar-wda.mjs'
import { motivoExec } from './lib/motivo.mjs'
import { inicioJob, plazoRecorrido, esIntel, umbralArranque } from './lib/tiempo.mjs'
import { veredictoDe } from './lib/estados.mjs'
import { crearPaso } from './lib/pasos.mjs'
import { esperarAppium, plazoAppium } from './lib/esperar-appium.mjs'

const env = process.env
const cfg = {
  url: (env.CZPLAY_URL || '').replace(/\/$/, ''),
  usuario: env.CZPLAY_USUARIO || '',
  clave: env.CZPLAY_CLAVE || '',
  salida: resolve(env.SALIDA || 'salida'),
  udid: env.UDID || 'booted',
  dispositivo: env.DEVICE_NAME || '',
  ios: env.IOS_VERSION || '',
  derivedData: env.WDA_DERIVED ? resolve(env.WDA_DERIVED) : '',
  appiumHome: env.APPIUM_HOME ? resolve(env.APPIUM_HOME) : join(process.cwd(), '.appium'),
  appium: `http://127.0.0.1:${env.APPIUM_PUERTO || 4723}`,
  puertoWda: Number(env.WDA_PUERTO || PUERTO_WDA),
  xcodebuild: env.XCODEBUILD_BIN || 'xcodebuild', // XCODEBUILD_BIN / SIMCTL_BIN: solo para probar el guion fuera de macOS
  simctlBin: env.SIMCTL_BIN || 'xcrun',
  limiteMs: Math.round(Number(env.LIMITE_MIN || 14) * 60_000),
  topeJobMs: Math.round(Number(env.JOB_TOPE_MIN || 25) * 60_000),
  reservaMs: Math.round(Number(env.RESERVA_MIN || 4) * 60_000),
  simLento: env.SIM_LENTO ? env.SIM_LENTO === '1' : esIntel(env), // Mac Intel: simulador por software
  umbralArranqueMs: 30_000,
  permitirSinHls: env.PERMITIR_SIN_HLS === '1', // solo para probar el guion fuera de macOS
  simulado: env.SIN_SIMULADOR === '1', // solo para probar el orquestador fuera de macOS (no graba ni hace capturas)
}
// Todo lo que sale de aquí es público: además de la cuenta, la dirección de CZ Play tampoco se escribe (ni su IP con puntos,
// que es la del servidor de la llave de subida y puede salir en un error de red).
const hostDe = u => { try { return new URL(u).host } catch { return '' } }
const ipSslip = h => (/^(\d+)-(\d+)-(\d+)-(\d+)\.sslip\.io/.exec(h) || []).slice(1, 5).join('.')
const hostSubida = String(env.CZ_SUBIDA_HOST_KEY || '').trim().split(/\s+/)[0]?.split(',')[0] || ''
const SECRETOS = [cfg.usuario, cfg.clave, cfg.url, hostDe(cfg.url), ipSslip(hostDe(cfg.url)), hostSubida].filter(Boolean)
const T0 = Date.now()
const UMBRAL = umbralArranque(env)
cfg.umbralArranqueMs = UMBRAL.ms
const JOB = inicioJob(env)
const PLAZO = plazoRecorrido({ t0: T0, limiteMs: cfg.limiteMs, inicioJobMs: JOB.ms, topeJobMs: cfg.topeJobMs, reservaMs: cfg.reservaMs })
/** Lo que le queda al recorrido (ms) antes de su tope. */
const restante = () => PLAZO.hasta - Date.now()
/** Lo que se guarda para el último paso (errores y eventos de la app) y el cierre: ningún paso intermedio puede comérselo. */
const RESERVA_FINAL_MS = 75_000
const hora = () => `${Math.round((Date.now() - T0) / 1000)}s`
const log = (...a) => console.log(`[${hora()}]`, ...a.map(x => (typeof x === 'string' ? limpiar(x, SECRETOS) : x)))

mkdirSync(join(cfg.salida, 'capturas'), { recursive: true })
mkdirSync(join(cfg.salida, 'privado'), { recursive: true })
const rutaAppiumLog = join(cfg.salida, 'privado', 'appium.log')

// ───────────── resultado ─────────────
const R = {
  veredicto: 'EN CURSO',
  inicio: new Date().toISOString(),
  ejecucion: { sha: (env.GITHUB_SHA || '').slice(0, 7), rama: env.GITHUB_REF_NAME || null, run: env.GITHUB_RUN_ID || null, runner: env.ImageOS ? `${env.ImageOS} ${env.ImageVersion || ''}`.trim() : null },
  simulador: { udid: cfg.udid, dispositivo: cfg.dispositivo, ios: cfg.ios },
  pasos: [],
  umbralArranque: { s: UMBRAL.ms / 1000, motivo: UMBRAL.motivo },
  tiempo: {
    simuladorLento: cfg.simLento,
    topeRecorridoS: Math.round((PLAZO.hasta - T0) / 1000), por: PLAZO.por,
    inicioJob: JOB.ms ? new Date(JOB.ms).toISOString() : null, fuenteInicioJob: JOB.fuente, topeJobMin: cfg.topeJobMs / 60000,
  },
}
try { R.wda = JSON.parse(readFileSync(join(cfg.salida, 'wda.json'), 'utf8')) } catch { /* no se preparó (p. ej. fuera de macOS) */ }
const guardar = () => {
  try { writeFileSync(join(cfg.salida, 'resultado.json'), limpiar(JSON.stringify(R, null, 2), SECRETOS)) } catch (e) { console.error('no pude guardar resultado.json', e.message) }
}

// ───────────── simctl ─────────────
const simctl = (args, timeout) => new Promise(res => execFile('xcrun', ['simctl', ...args], { timeout, maxBuffer: 32 * 1024 * 1024, killSignal: 'SIGKILL' }, (e, stdout, stderr) => res({ e, stdout: String(stdout || ''), stderr: String(stderr || '') })))

/** En qué estado ve simctl el simulador (Booted, Shutdown…): dice si alguien lo apagó o reinició. */
async function estadoSimulador() {
  const { e, stdout } = await simctl(['list', '-j', 'devices'], 10_000)
  if (e) return `desconocido (simctl list: ${String(e.message).split('\n')[0].slice(0, 80)})`
  try { for (const l of Object.values(JSON.parse(stdout).devices)) for (const d of l) if (d.udid === cfg.udid) return d.state } catch { /* nada */ }
  return 'no aparece'
}

// Capturas. `simctl io screenshot` tarda 1-2 s… salvo con el simulador saturado: el 29-dic (Intel, video 1080p) se colgó 60 s cada vez
// y cada captura costó ~90 s con el respaldo. Tras el primer cuelgue se pasa a la captura de WebDriver (que WDA resuelve en
// segundos, o con CoreSimulator si él no puede) y ya no se vuelve a esperar a simctl.
let nCaptura = 0
let sesionActual = null // para la captura por WebDriver
let simctlColgado = false
const PLAZO_CAPTURA_MS = 25_000
const PLAZO_CAPTURA_WD_MS = 45_000
const captura = async nombre => {
  if (cfg.simulado) return
  const archivo = join(cfg.salida, 'capturas', `${String(++nCaptura).padStart(2, '0')}-${nombre.replace(/[^\w.-]+/g, '_')}.png`)
  // Sin tiempo, la captura no vale lo que cuesta: queda apuntada y se sigue (el video de pantalla sigue grabando).
  if (restante() < 45_000) { ;(R.capturasFallidas ??= []).push({ nombre, ms: Date.now() - T0, motivo: `omitida: quedan ${Math.round(restante() / 1000)} s de recorrido` }); return }
  const porWebDriver = async () => { writeFileSync(archivo, Buffer.from(await sesionActual.captura(PLAZO_CAPTURA_WD_MS), 'base64')) }
  if (simctlColgado && sesionActual) {
    try { await porWebDriver(); return } catch (e) {
      ;(R.capturasFallidas ??= []).push({ nombre, ms: Date.now() - T0, motivo: `WebDriver: ${limpiar(String(e?.message ?? e), SECRETOS).slice(0, 300)}`, via: 'webdriver' })
      guardar(); return
    }
  }
  const { e, stderr } = await simctl(['io', cfg.udid, 'screenshot', '--type=png', archivo], PLAZO_CAPTURA_MS)
  if (!e) return
  const fallo = { nombre, ms: Date.now() - T0, motivo: limpiar(motivoExec(e, stderr, PLAZO_CAPTURA_MS), SECRETOS), via: 'simctl' }
  if (e.killed || e.signal) { simctlColgado = true; fallo.cambio = 'simctl colgado: las siguientes capturas van por WebDriver' }
  if (!(R.capturasFallidas || []).some(c => c.estadoSimulador)) fallo.estadoSimulador = await estadoSimulador()
  if (sesionActual) {
    try { await porWebDriver(); fallo.respaldo = 'ok' } catch (e2) { fallo.respaldo = limpiar(String(e2?.message ?? e2), SECRETOS).slice(0, 200) }
  }
  ;(R.capturasFallidas ??= []).push(fallo)
  log(`captura falló: ${nombre}: ${fallo.motivo}${fallo.estadoSimulador ? ` · simulador ${fallo.estadoSimulador}` : ''}${fallo.respaldo ? ` · respaldo WebDriver: ${fallo.respaldo}` : ''}`)
  guardar()
}

let grabador = null
function empezarVideo() {
  if (cfg.simulado) return
  const archivo = join(cfg.salida, 'video.mp4')
  const lanzar = args => spawn('xcrun', ['simctl', 'io', cfg.udid, 'recordVideo', ...args, archivo], { stdio: ['ignore', 'pipe', 'pipe'] })
  grabador = lanzar(['--codec=h264', '--force'])
  let salio = false
  grabador.on('exit', c => { salio = true; if (c) log(`el grabador de video salió con código ${c}`) })
  grabador.stderr.on('data', d => appendFileSync(rutaAppiumLog, `[simctl recordVideo] ${d}`))
  // Si no arrancó (opción no admitida en este Xcode), un segundo intento sin códec.
  setTimeout(() => { if (salio) { log('reintento el video sin --codec'); grabador = lanzar(['--force']); grabador.on('exit', () => {}) } }, 3_000).unref()
}
async function pararVideo() {
  const g = grabador; grabador = null
  if (!g || g.exitCode !== null) return
  await new Promise(res => { const fin = setTimeout(() => { try { g.kill('SIGKILL') } catch { /* ya */ } res() }, 25_000); g.once('exit', () => { clearTimeout(fin); res() }); g.kill('SIGINT') })
}

// ───────────── Appium ─────────────
let servidor = null
let dirFiltros = null
/**
 * Reglas `--log-filters` de Appium: tapa la cuenta y la dirección EN ORIGEN. Hace falta porque el registro solo se limpia en
 * terminar(), y si GitHub corta el job antes (corrida del 29-dic 16:53) se sube tal cual: llevaba la clave de la cuenta de
 * prueba en claro (los argumentos de rellenarLogin). El archivo va al temporal del runner, nunca a salida/, y se borra al terminar.
 */
function filtrosLog() {
  const reglas = [...new Set(SECRETOS.flatMap(variantes))].sort((a, b) => b.length - a.length).map(text => ({ text, replacer: '***' }))
  if (!reglas.length) return []
  dirFiltros = mkdtempSync(join(env.RUNNER_TEMP || tmpdir(), 'filtros-'))
  const f = join(dirFiltros, 'log-filters.json')
  writeFileSync(f, JSON.stringify(reglas), { mode: 0o600 })
  return ['--log-filters', f]
}
async function arrancarAppium({ hasta = Infinity, cancelado = () => false } = {}) {
  // APPIUM_BIN: solo para probar el guion sin macOS (pruebas/dev/falso-appium.mjs).
  const [bin, previo] = env.APPIUM_BIN ? [process.execPath, [env.APPIUM_BIN]] : [join(process.cwd(), 'node_modules', '.bin', 'appium'), []]
  servidor = spawn(bin, [...previo, 'server', '--address', '127.0.0.1', '--port', new URL(cfg.appium).port, '--log', rutaAppiumLog, '--log-timestamp', '--log-no-colors', '--log-level', env.APPIUM_LOG || 'info', '--session-override',
    // Por defecto Appium cierra una conexión sin actividad a los 600 s: crear la sesión compilando WDA puede tardar más.
    '--keep-alive-timeout', String(Math.ceil(PLAZO_SESION_MS / 1000) + 300), ...filtrosLog()],
    { stdio: ['ignore', 'ignore', 'ignore'], env })
  servidor.on('exit', (c, sg) => log(`Appium salió con código ${c}${sg ? ` (${sg})` : ''}`))
  // En un Mac Intel saturado Appium tardó 78 s en abrir su puerto (29-dic): plazo por tiempo, no por vueltas (lib/esperar-appium.mjs).
  const plazoMs = Math.min(plazoAppium({ lento: cfg.simLento }), Math.max(10_000, hasta - Date.now()))
  log(`espero a Appium (hasta ${Math.round(plazoMs / 1000)} s${cfg.simLento ? ', Intel' : ''})`)
  try {
    R.appium = await esperarAppium({ url: cfg.appium, proceso: servidor, plazoMs, rutaLog: rutaAppiumLog, cancelado, log,
      pedir: (u, ms) => pedir('GET', u, undefined, ms) })
    log(`Appium listo a los ${Math.round(R.appium.ms / 1000)} s`)
  } catch (e) {
    R.appium = e.detalle ?? { listo: false, error: String(e?.message ?? e).slice(0, 300) }
    guardar()
    throw e
  }
}
async function pararAppium() {
  const p = servidor; servidor = null
  if (!p || p.exitCode !== null) return
  await new Promise(res => { const fin = setTimeout(() => { try { p.kill('SIGKILL') } catch { /* ya */ } res() }, 10_000); p.once('exit', () => { clearTimeout(fin); res() }); p.kill('SIGTERM') })
}

const appiumVivo = () => !!servidor && servidor.exitCode === null && servidor.signalCode === null
/** ¿Sigue Appium ahí? Tras un ECONNRESET el aviso de que su proceso salió puede llegar un poco después: se le pregunta. */
const appiumResponde = async () => { if (!appiumVivo()) return false; try { await pedir('GET', `${cfg.appium}/status`, undefined, 3_000); return appiumVivo() } catch { return false } }

const capacidades = ({ prebuilt = false, wdaUrl = null } = {}) => ({
  platformName: 'iOS',
  browserName: 'Safari',
  'appium:automationName': 'XCUITest',
  'appium:udid': cfg.udid,
  ...(cfg.dispositivo ? { 'appium:deviceName': cfg.dispositivo } : {}),
  ...(cfg.ios ? { 'appium:platformVersion': cfg.ios } : {}),
  'appium:orientation': 'PORTRAIT',
  'appium:noReset': true,
  'appium:isHeadless': true,
  'appium:nativeWebTap': true,          // el click de un elemento web es un TOQUE táctil: cuenta como gesto para Safari
  'appium:safariAllowPopups': true,
  'appium:safariIgnoreFraudWarning': true,
  'appium:showSafariConsoleLog': true,  // activa el registro `safariConsole`
  'appium:fullContextList': true,       // GET /contexts con la URL y el título de cada página: el paso 2 ve cuál tiene enganchada (lib/abrir.mjs)
  'appium:webviewConnectTimeout': 45_000,
  'appium:wdaLaunchTimeout': 360_000,
  'appium:wdaConnectionTimeout': 360_000,
  'appium:wdaStartupRetries': 2,
  'appium:simulatorStartupTimeout': 240_000,
  'appium:disableAutomaticScreenshots': true,
  'appium:newCommandTimeout': 300,
  ...(cfg.derivedData ? { 'appium:derivedDataPath': cfg.derivedData } : {}),
  // WDA ya compilado (preparar-wda.mjs o la caché): Appium solo lanza `xcodebuild test-without-building`, sin compilar.
  ...(prebuilt && !wdaUrl ? { 'appium:usePrebuiltWDA': true } : {}),
  // WDA ya en marcha (lo lanzó este guion): Appium no lanza nada, solo se conecta.
  ...(wdaUrl ? { 'appium:webDriverAgentUrl': wdaUrl } : {}),
})

/** Lo que se deja, al lanzar WDA, para crear la sesión después (Safari + conectar con su vista web). */
const MARGEN_SESION_MS = cfg.simLento ? 90_000 : 45_000
let wdaPropio = null // el lanzador de WDA: su xcodebuild es el servidor de WDA y sigue vivo durante todo el recorrido

/**
 * Crea la sesión, sin pasar de `hasta` (epoch ms) y dejándolo si `cancelado()`.
 *  1. WDA precompilado → lo lanza este guion (lib/lanzar-wda.mjs: ve la salida de xcodebuild, relanza al momento si XCTest se
 *     rinde) y la sesión se crea con `webDriverAgentUrl`. Solo si xcodebuild ni siquiera arranca se pasa al plan 2.
 *  2. Appium lanza el WDA precompilado (usePrebuiltWDA); si eso falla de verdad, una vez más dejando que Appium compile.
 * Nunca se reintenta con Appium ya apagado o con el paso abandonado: el 29-dic el «reintento» salió a los 0,2 s con
 * ECONNREFUSED porque el paso ya había agotado su presupuesto y el cierre había apagado Appium.
 * Cada intento queda en R.sesion (y el arranque de WDA, en R.wdaArranque).
 */
async function crearSesion({ hasta = Infinity, cancelado = () => false } = {}) {
  const t0 = Date.now()
  const plazo = () => Math.min(PLAZO_SESION_MS, Math.max(30_000, hasta - Date.now()))
  const wda = estadoWda({ derived: cfg.derivedData, ios: cfg.ios, appiumHome: cfg.appiumHome })
  R.sesion = { wdaPrecompilado: wda.listo, motivoWda: wda.motivo ?? null, intentos: [] }
  if (wda.listo && env.WDA_LANZAR !== '0') {
    const intento = { via: 'propio', prebuilt: true }
    R.sesion.intentos.push(intento); guardar()
    const { proyecto } = rutasWda({ appiumHome: cfg.appiumHome, derived: cfg.derivedData })
    log(`lanzo WDA yo (xcodebuild test-without-building; ${cfg.simLento ? 'Intel: hasta 7+3 min por intento' : 'hasta 4+2 min por intento'}, 3 intentos como mucho)`)
    wdaPropio = await lanzarWda({ udid: cfg.udid, ios: cfg.ios, proyecto, derived: cfg.derivedData, rutaLog: join(cfg.salida, 'privado', 'xcodebuild-wda-test.log'),
      hasta: hasta - MARGEN_SESION_MS, lento: cfg.simLento, cancelado, xcodebuild: cfg.xcodebuild, simctl: cfg.simctlBin, puerto: cfg.puertoWda, log,
      plazos: env.WDA_PLAZOS ? JSON.parse(env.WDA_PLAZOS) : undefined }) // WDA_PLAZOS: solo para las pruebas
    R.wdaArranque = { ok: wdaPropio.ok, ms: wdaPropio.ms, previo: wdaPropio.previo || undefined, intentos: wdaPropio.intentos, resumen: resumenLanzar(wdaPropio) }
    intento.wdaMs = wdaPropio.ms
    guardar()
    if (wdaPropio.ok) {
      const t = Date.now()
      log(`WDA contesta: creo la sesión con webDriverAgentUrl (plazo ${Math.round(plazo() / 1000)} s)`)
      try {
        const s = await Sesion.crear(cfg.appium, capacidades({ wdaUrl: wdaPropio.url }), plazo())
        intento.ms = Date.now() - t0; intento.sesionMs = Date.now() - t; R.sesion.ms = Date.now() - t0
        return s
      } catch (e) {
        Object.assign(intento, { ms: Date.now() - t0, sesionMs: Date.now() - t, error: limpiar(String(e?.message ?? e), SECRETOS).slice(0, 600) })
        R.sesion.ms = Date.now() - t0; guardar()
        throw e
      }
    }
    intento.ms = Date.now() - t0
    intento.error = motivoLanzar(wdaPropio).slice(0, 600)
    R.sesion.ms = Date.now() - t0; guardar()
    if (!wdaPropio.intentos.length || !wdaPropio.intentos.every(i => i.fin === 'no_arranco') || cancelado()) throw new Error(intento.error)
    log('no pude ni lanzar xcodebuild: dejo que Appium lance WDA')
  }
  const planes = wda.listo ? [true, false] : [false]
  for (const prebuilt of planes) {
    const t = Date.now()
    const intento = { via: 'appium', prebuilt }
    R.sesion.intentos.push(intento); guardar()
    log(`creando la sesión ${prebuilt ? 'con WDA precompilado' : 'dejando que Appium compile WDA'} (plazo ${Math.round(plazo() / 1000)} s)`)
    try {
      const s = await Sesion.crear(cfg.appium, capacidades({ prebuilt }), plazo())
      intento.ms = Date.now() - t; R.sesion.ms = Date.now() - t0
      return s
    } catch (e) {
      intento.ms = Date.now() - t
      intento.error = limpiar(String(e?.message ?? e), SECRETOS).slice(0, 600)
      R.sesion.ms = Date.now() - t0
      guardar()
      if (!prebuilt || e?.codigo === 'plazo') throw e
      if (cancelado() || !(await appiumResponde())) { intento.sinReintento = cancelado() ? 'paso abandonado' : 'Appium ya no está'; guardar(); throw e }
      log(`la sesión con WDA precompilado falló (${intento.error.slice(0, 200)}): reintento compilando`)
    }
  }
}

// ───────────── pasos ─────────────
class Abortar extends Error {}
const esperarHasta = (promesa, ms) => Promise.race([promesa.then(() => true, () => true), new Promise(r => setTimeout(() => r(false), ms).unref())])
const paso = crearPaso({ R, restante, reservaFinalMs: RESERVA_FINAL_MS, log, captura, guardar, sesion: () => sesionActual, limpiar: t => limpiar(t, SECRETOS), Abortar })

// ───────────── resumen ─────────────
function resumen() {
  const l = [`## iPhone simulado — ${R.veredicto}`, '', `${R.simulador.dispositivo || 'iPhone'} · iOS ${R.simulador.ios || '?'} · ${R.ejecucion.runner || 'runner'} · commit ${R.ejecucion.sha || '?'}`, '']
  if (R.wda || R.sesion) l.push(`WebDriverAgent: ${R.wda ? `${R.wda.estado}${R.wda.ms != null ? ` (${Math.round(R.wda.ms / 1000)} s)` : ''}${R.wda.motivo ? ` — ${R.wda.motivo}` : ''}` : '—'} · sesión de Appium: ${R.sesion?.ms != null ? `${Math.round(R.sesion.ms / 1000)} s` : '—'}${R.sesion?.intentos?.length > 1 ? ` (${R.sesion.intentos.length} intentos)` : ''}${R.sesion?.wdaPrecompilado ? ', con WDA precompilado' : ''}`, '')
  if (R.wdaArranque) l.push(`Arranque de WDA (lanzado por el guion): ${R.wdaArranque.resumen}`, '')
  if (R.appium) l.push(`Appium: ${R.appium.listo ? `contestó a los ${Math.round(R.appium.ms / 1000)} s` : `no contestó (${R.appium.fin ?? '?'}, ${R.appium.ms != null ? Math.round(R.appium.ms / 1000) : '?'} s de ${R.appium.plazoS ?? '?'} s; ${R.appium.vivo ? 'proceso vivo' : 'proceso muerto'})`}`, '')
  if (R.entorno) l.push(`Xcode activo: ${R.entorno.xcode || `? (${R.entorno.xcodeError || 'sin respuesta'})`}${R.entorno.instalados?.length ? ` · instalados: ${R.entorno.instalados.join(', ')}` : ''}`, '')
  if (R.abrir) l.push(`Carga de la PWA: ${R.abrir.enNuestraMs != null ? `la página de la app respondió a los ${Math.round(R.abrir.enNuestraMs / 1000)} s` : 'la página de la app nunca respondió'}${R.abrir.colgadas ? ` · ${R.abrir.colgadas} lecturas de WebDriver sin respuesta` : ''}${R.abrir.cambioContexto ? ` · cambio de contexto a ${R.abrir.cambioContexto.a} (${R.abrir.cambioContexto.ok ? 'hecho' : 'falló'})` : ''}${R.abrir.renavegado ? ' · se navegó otra vez' : ''}`, '')
  const globo = R.globos?.find(g => g.visto)
  if (globo) l.push(`Globo de Safari: ${globo.cerrado ? 'cerrado con su X' : `no se pudo cerrar (${globo.motivo})`} ${globo.momento}${globo.texto ? ` — «${globo.texto.slice(0, 80)}»` : ''}`, '')
  if (R.navegador) l.push(`Safari: ${R.navegador.ua.replace(/^Mozilla\/5.0 /, '')} · HLS nativo: \`${R.navegador.hlsNativo || 'no'}\``, '')
  l.push(`Tope del recorrido: ${R.tiempo.topeRecorridoS} s (${R.tiempo.por}) · umbral de arranque: ${R.umbralArranque.s} s (${R.umbralArranque.motivo})`, '')
  const icono = { ok: '✅', fallo: '❌', aviso: '⚠️ aviso:', no_verificable: '❔ no verificable en este simulador:', saltado: '⏭️ saltado:' }
  l.push('| # | Paso | Resultado | Tiempo |', '|---|---|---|---|')
  for (const p of R.pasos) l.push(`| ${p.n} | ${p.nombre} | ${p.ok ? '✅' : `${icono[p.estado] || '❌'} ${(p.error || '').replace(/\|/g, '/').slice(0, 220)}`} | ${p.ms != null ? Math.round(p.ms / 100) / 10 + ' s' : '—'} |`)
  const v = R.pasos.find(p => /^Ver:/.test(p.nombre))?.detalle
  if (v?.pregunta) l.push('', `Pregunta de idioma: salió a los **${v.pregunta.ms ?? '—'} ms** del toque («${v.pregunta.texto || '?'}»), opciones ${(v.pregunta.opciones || []).map(o => `«${o.texto}»`).join(' / ') || '—'}; la prueba contestó ${v.pregunta.eleccion ?? '—'}${v.pregunta.respuestaMs != null ? ` a los ${v.pregunta.respuestaMs} ms` : ''}${v.pregunta.otraVez ? ' y volvió a salir' : ''}`)
  if (v) l.push('', `Arranque (medido en ${v.medida ?? 'sondeo'}): primer avance a los **${v.primerAvanceMs ?? '—'} ms**, 5 s de video a los **${v.cincoSegundosMs ?? '—'} ms** (umbral ${R.umbralArranque.s} s) · audio: ${v.audio ? 'sí' : 'no'}${v.audioVerificable ? '' : ' (no verificable)'} · formato ${v.final?.formato ?? '?'} ${v.final?.ancho ?? '?'}×${v.final?.alto ?? '?'} · fuente ${v.fuente ? (v.fuente.web ? 'web' : 'torrent') + ' ' + (v.fuente.proveedor || '') : '?'}`)
  const cont = R.pasos.filter(esPasoDeContenido)
  if (cont.length) {
    l.push('', '### Series, TV en vivo y canales 24/7', '')
    if (R.contenidos?.series) l.push(`Series probadas: ${R.contenidos.series.probadas.map(x => `${x.titulo} (${(x.estados || []).join(' / ') || x.motivo || '?'})`).join(' · ')}`, '')
    for (const p of cont) {
      const d = p.detalle || {}
      const o = d.observado
      l.push(`- ${p.ok ? '✅' : icono[p.estado] || '❌'} **${p.nombre}**${d.nombre ? ` — «${d.nombre}»` : ''}: 5 s a **${d.cincoSegundosMs ?? '—'} ms**${o ? ` · ${o.reproducidoS} s de video en ${o.paredS ?? '?'} s reales (ritmo ${o.ritmo ?? '?'}×, ${o.saltos?.length ?? 0} salto(s) atrás)` : ''}${d.sesion?.stream ? ` · emisión «${d.sesion.stream}»` : ''}${(d.candidatos || []).filter(c => c.clase !== 'ok').length ? ` · saltadas: ${d.candidatos.filter(c => c.clase !== 'ok').map(c => `${c.nombre} (${c.clase}: ${String(c.motivo ?? '').slice(0, 90)})`).join('; ')}` : ''}`)
    }
  }
  if (R.error) l.push('', `**Error general:** ${R.error}`)
  return limpiar(l.join('\n'), SECRETOS) + '\n'
}

// ───────────── principal ─────────────
let terminando = false
let entornoP = null // lectura de Xcode en curso (va en paralelo con el arranque)
async function terminar(codigo) {
  if (terminando) return; terminando = true
  R.fin = new Date().toISOString(); R.duracionS = Math.round((Date.now() - T0) / 1000)
  for (const p of R.pasos) if (p.estado === 'en curso') { p.estado = 'fallo'; p.error ??= 'sin terminar (tope del recorrido)' }
  if (R.veredicto === 'EN CURSO') R.veredicto = veredictoDe(R)
  await pararVideo().catch(() => {})
  if (existsSync(join(cfg.salida, 'video.mp4'))) R.videoBytes = statSync(join(cfg.salida, 'video.mp4')).size
  await pararAppium().catch(() => {})
  await wdaPropio?.parar().catch(() => {})
  if (entornoP) await esperarHasta(entornoP, 5_000)
  if (dirFiltros) { try { rmSync(dirFiltros, { recursive: true, force: true }) } catch { /* nada */ } }
  // Registro de Appium: se guarda limpio de secretos (la cuenta de prueba pasa por sus peticiones) y solo en privado/.
  try {
    if (existsSync(rutaAppiumLog)) {
      const t = limpiar(readFileSync(rutaAppiumLog, 'utf8'), SECRETOS)
      writeFileSync(rutaAppiumLog, t)
      if (R.veredicto !== 'OK') R.appiumCola = compactar(t.split('\n')).slice(-80) // las repetidas, juntas: si no, 80 «ECONNREFUSED 8100» tapan el error
    }
  } catch { /* nada */ }
  // El de xcodebuild del lanzador de WDA, igual (no debería llevar nada de la cuenta, pero va a privado/ y se sube).
  try { const f = join(cfg.salida, 'privado', 'xcodebuild-wda-test.log'); if (existsSync(f)) writeFileSync(f, limpiar(readFileSync(f, 'utf8'), SECRETOS)) } catch { /* nada */ }
  guardar()
  const md = resumen()
  writeFileSync(join(cfg.salida, 'resumen.md'), md)
  if (env.GITHUB_STEP_SUMMARY) { try { appendFileSync(env.GITHUB_STEP_SUMMARY, md) } catch { /* nada */ } }
  // Lo único que se puede leer sin iniciar sesión en GitHub (API pública de anotaciones): veredicto, pasos, video y error.
  if (env.GITHUB_ACTIONS === 'true' || env.ANOTAR === '1') { try { for (const a of anotaciones(R, SECRETOS)) console.log(a) } catch (e) { console.log(`::warning::no pude escribir las anotaciones: ${String(e?.message ?? e).slice(0, 200)}`) } }
  log(`veredicto: ${R.veredicto}`)
  // PARCIAL sale con 0: la app no falló en nada que se pudiera comprobar (la anotación lo dice como aviso).
  process.exit(codigo ?? (R.veredicto === 'OK' || R.veredicto === 'PARCIAL' ? 0 : 1))
}
for (const sg of ['SIGTERM', 'SIGINT']) process.on(sg, () => { R.error = `cortado por ${sg}`; R.veredicto = 'CORTADO'; terminar(143) })
process.on('uncaughtException', e => { R.error = limpiar(String(e?.stack || e), SECRETOS).slice(0, 800); terminar(1) })
process.on('unhandledRejection', e => { R.error = limpiar(String(e?.stack || e), SECRETOS).slice(0, 800); terminar(1) })

/** Qué Xcode está activo y cuáles hay (en Intel el activo era el 16.4, con SDK 18.5, y el simulador iOS 26.2: dato para decidir). */
// El 29-dic (corrida 52641586445) `xcodebuild -version` pasó de 15 s en un Mac Intel saturado y salió «Xcode activo: ?» sin motivo:
// ahora va en paralelo con el arranque (no lo retrasa), con plazo de Intel, y si falla queda el porqué.
async function entornoXcode() {
  const plazo = cfg.simLento ? 60_000 : 20_000
  const ej = (bin, args) => new Promise(res => execFile(bin, args, { timeout: plazo, killSignal: 'SIGKILL' }, (e, o, er) => res({ o: String(o || ''), error: e ? limpiar(motivoExec(e, er, plazo), SECRETOS).slice(0, 200) : null })))
  const v = await ej(cfg.xcodebuild, ['-version'])
  const apps = (await ej('ls', ['/Applications'])).o.split('\n').filter(x => /^Xcode.*\.app$/.test(x))
  const xcode = v.error ? null : v.o.trim().split('\n').join(' ') || null
  return { xcode, ...(v.error ? { xcodeError: `xcodebuild -version: ${v.error}` } : {}), instalados: apps }
}

async function main() {
  if (!cfg.url) throw new Error('falta CZPLAY_URL')
  if (!cfg.simulado) entornoP = entornoXcode().then(e => { R.entorno = e }, () => {})
  let sesion = null
  const ctx = { cfg, R, paso, captura, guardar, log, s: null }
  log(`tope del recorrido: ${R.tiempo.topeRecorridoS} s (${PLAZO.por}; inicio del job ${JOB.fuente || 'desconocido'}) · umbral de arranque ${UMBRAL.ms / 1000} s (${UMBRAL.motivo})${cfg.simLento ? ' · simulador lento (Intel)' : ''}`)
  try {
    // Arranca el tope interno: acaba con gracia (video cerrado, JSON escrito) antes de que el runner mate el paso.
    const tope = new Promise((_, rej) => setTimeout(() => rej(new Abortar(`tope del recorrido agotado (${R.tiempo.topeRecorridoS} s, ${PLAZO.por})`)), Math.max(0, restante())).unref())
    const trabajo = (async () => {
      // El primer paso usa todo el tiempo que haya: sin sesión no hay pasos siguientes para los que guardar nada.
      const presupuesto1 = Math.max(30_000, restante() - 10_000)
      const hasta1 = Date.now() + presupuesto1
      await paso('arrancar Appium y abrir Safari en el simulador', async ctl => {
        await arrancarAppium({ hasta: hasta1, cancelado: () => terminando || !!ctl?.abandonado })
        sesion = await crearSesion({ hasta: hasta1, cancelado: () => terminando || !!ctl?.abandonado })
        ctx.s = sesion; sesionActual = sesion
        // WDA, para tocar globos nativos de Safari (lib/globos.mjs). El que lanzó el guion, o el de Appium (puerto 8100 por defecto).
        ctx.wdaUrl = env.WDA_GLOBOS_URL || (wdaPropio?.ok ? wdaPropio.url : (cfg.simulado ? null : 'http://127.0.0.1:8100'))
        const c = sesion.capacidades || {}
        R.simulador = { ...R.simulador, plataforma: c.platformVersion || null, dispositivo: c.deviceName || R.simulador.dispositivo, navegador: c.browserName || null }
        return { sesion: 'ok' }
      }, { critico: true, sinReserva: true, presupuestoMs: presupuesto1 })
      empezarVideo()
      await new Promise(r => setTimeout(r, 1500))
      await recorrido(ctx)
    })()
    await Promise.race([trabajo, tope])
  } catch (e) {
    R.error = limpiar(String(e?.message ?? e), SECRETOS).slice(0, 500)
    if (!(e instanceof Abortar)) log('error general:', R.error)
    if (e instanceof Abortar && /tope/.test(e.message)) R.veredicto = 'TIEMPO'
  } finally {
    if (ctx.s) {
      // El cierre también tiene tope: lo que no quepa en ~70 s se deja (el JSON, el video y las anotaciones importan más).
      const s = ctx.s; s.corte = null
      const cerrar = (async () => {
        try { if (!R.consolaSafari) R.consolaSafari = await leerConsola(s) } catch { /* nada */ }
        try { await cierre(ctx) } catch { /* nada */ }
        await captura('final').catch(() => {})
      })()
      if (!(await esperarHasta(cerrar, 70_000))) log('el cierre de la sesión no terminó en 70 s: sigo sin él')
      sesionActual = null
      await esperarHasta(s.cerrar(), 20_000)
    }
  }
  await terminar()
}
main().catch(e => { R.error = limpiar(String(e?.message ?? e), SECRETOS); terminar(1) })
