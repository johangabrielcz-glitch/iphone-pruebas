#!/usr/bin/env node
// Orquesta la prueba en el runner de macOS: Appium → sesión de Safari en el simulador ya arrancado → video de pantalla →
// recorrido → cierre. Siempre deja `salida/resultado.json`, `salida/resumen.md`, el video y las capturas, también si algo falla
// o se agota el tiempo (el JSON se reescribe tras cada paso y el video se cierra con SIGINT, que es como simctl lo finaliza).
//
// Entorno: CZPLAY_URL, CZPLAY_USUARIO, CZPLAY_CLAVE (secretos), UDID, DEVICE_NAME, IOS_VERSION (los pone elegir-simulador.mjs),
// SALIDA (carpeta), WDA_DERIVED (caché de WebDriverAgent), APPIUM_HOME, LIMITE_MIN (tope interno, 13 por defecto).
import { spawn, execFile, execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync, existsSync, appendFileSync, copyFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Sesion, pedir } from './lib/webdriver.mjs'
import { recorrido, cierre, leerConsola } from './lib/recorrido.mjs'
import { limpiar } from './lib/limpiar.mjs'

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
  appium: `http://127.0.0.1:${env.APPIUM_PUERTO || 4723}`,
  limiteMs: Math.round(Number(env.LIMITE_MIN || 13) * 60_000),
  permitirSinHls: env.PERMITIR_SIN_HLS === '1', // solo para probar el guion fuera de macOS
  simulado: env.SIN_SIMULADOR === '1', // solo para probar el orquestador fuera de macOS (no graba ni hace capturas)
}
// Todo lo que sale de aquí es público: además de la cuenta, la dirección de CZ Play tampoco se escribe.
const SECRETOS = [cfg.usuario, cfg.clave, cfg.url, (() => { try { return new URL(cfg.url).host } catch { return '' } })()].filter(Boolean)
const T0 = Date.now()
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
}
const guardar = () => {
  try { writeFileSync(join(cfg.salida, 'resultado.json'), limpiar(JSON.stringify(R, null, 2), SECRETOS)) } catch (e) { console.error('no pude guardar resultado.json', e.message) }
}

// ───────────── simctl ─────────────
let nCaptura = 0
const captura = async nombre => {
  if (cfg.simulado) return
  const archivo = join(cfg.salida, 'capturas', `${String(++nCaptura).padStart(2, '0')}-${nombre.replace(/[^\w.-]+/g, '_')}.png`)
  await new Promise(res => execFile('xcrun', ['simctl', 'io', cfg.udid, 'screenshot', '--type=png', archivo], { timeout: 30_000 }, e => { if (e) log('captura falló:', nombre, e.message.slice(0, 120)); res() }))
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
async function arrancarAppium() {
  // APPIUM_BIN: solo para probar el guion sin macOS (pruebas/dev/falso-appium.mjs).
  const [bin, previo] = env.APPIUM_BIN ? [process.execPath, [env.APPIUM_BIN]] : [join(process.cwd(), 'node_modules', '.bin', 'appium'), []]
  servidor = spawn(bin, [...previo, 'server', '--address', '127.0.0.1', '--port', new URL(cfg.appium).port, '--log', rutaAppiumLog, '--log-timestamp', '--log-no-colors', '--log-level', env.APPIUM_LOG || 'info', '--session-override'],
    { stdio: ['ignore', 'ignore', 'ignore'], env })
  servidor.on('exit', c => log(`Appium salió con código ${c}`))
  for (let i = 0; i < 60; i++) {
    try { await pedir('GET', `${cfg.appium}/status`, undefined, 3_000); log('Appium listo'); return } catch { await new Promise(r => setTimeout(r, 1000)) }
  }
  throw new Error('Appium no contestó en 60 s')
}
async function pararAppium() {
  const p = servidor; servidor = null
  if (!p || p.exitCode !== null) return
  await new Promise(res => { const fin = setTimeout(() => { try { p.kill('SIGKILL') } catch { /* ya */ } res() }, 10_000); p.once('exit', () => { clearTimeout(fin); res() }); p.kill('SIGTERM') })
}

const capacidades = () => ({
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
  'appium:webviewConnectTimeout': 45_000,
  'appium:wdaLaunchTimeout': 360_000,
  'appium:wdaConnectionTimeout': 360_000,
  'appium:wdaStartupRetries': 2,
  'appium:simulatorStartupTimeout': 240_000,
  'appium:disableAutomaticScreenshots': true,
  'appium:newCommandTimeout': 300,
  ...(cfg.derivedData ? { 'appium:derivedDataPath': cfg.derivedData } : {}),
})

// ───────────── pasos ─────────────
class Abortar extends Error {}
/** Un paso del recorrido. Con `critico`, si falla se corta el resto (no tiene sentido seguir sin haber entrado, por ejemplo). */
async function paso(nombre, fn, { critico = false } = {}) {
  const p = { n: R.pasos.length + 1, nombre, ok: false }
  R.pasos.push(p); guardar()
  const t = Date.now()
  log(`▶ ${p.n}. ${nombre}`)
  try {
    p.detalle = await fn(); p.ok = true
  } catch (e) {
    p.error = limpiar(String(e?.message ?? e), SECRETOS).slice(0, 600)
    if (e?.detalle) p.detalle = e.detalle
    log(`✖ ${p.n}. ${nombre}: ${p.error}`)
    await captura(`fallo-${p.n}`).catch(() => {})
  }
  p.ms = Date.now() - t
  if (p.ok) log(`✔ ${p.n}. ${nombre} (${Math.round(p.ms / 100) / 10}s)`)
  guardar()
  if (!p.ok && critico) throw new Abortar(`paso crítico fallido: ${nombre}`)
  return p.ok
}

// ───────────── resumen ─────────────
function resumen() {
  const l = [`## iPhone simulado — ${R.veredicto}`, '', `${R.simulador.dispositivo || 'iPhone'} · iOS ${R.simulador.ios || '?'} · ${R.ejecucion.runner || 'runner'} · commit ${R.ejecucion.sha || '?'}`, '']
  if (R.navegador) l.push(`Safari: ${R.navegador.ua.replace(/^Mozilla\/5.0 /, '')} · HLS nativo: \`${R.navegador.hlsNativo || 'no'}\``, '')
  l.push('| # | Paso | Resultado | Tiempo |', '|---|---|---|---|')
  for (const p of R.pasos) l.push(`| ${p.n} | ${p.nombre} | ${p.ok ? '✅' : '❌ ' + (p.error || '').replace(/\|/g, '/').slice(0, 220)} | ${p.ms != null ? Math.round(p.ms / 100) / 10 + ' s' : '—'} |`)
  const v = R.pasos.find(p => /^Ver:/.test(p.nombre))?.detalle
  if (v) l.push('', `Arranque: primer avance a los **${v.primerAvanceMs ?? '—'} ms**, 5 s de video a los **${v.cincoSegundosMs ?? '—'} ms** · audio: ${v.audio ? 'sí' : 'no'}${v.audioVerificable ? '' : ' (no verificable)'} · formato ${v.final?.formato ?? '?'} ${v.final?.ancho ?? '?'}×${v.final?.alto ?? '?'} · fuente ${v.fuente ? (v.fuente.web ? 'web' : 'torrent') + ' ' + (v.fuente.proveedor || '') : '?'}`)
  if (R.error) l.push('', `**Error general:** ${R.error}`)
  return limpiar(l.join('\n'), SECRETOS) + '\n'
}

// ───────────── principal ─────────────
let terminando = false
async function terminar(codigo) {
  if (terminando) return; terminando = true
  R.fin = new Date().toISOString(); R.duracionS = Math.round((Date.now() - T0) / 1000)
  if (R.veredicto === 'EN CURSO') R.veredicto = !R.error && R.pasos.length && R.pasos.every(p => p.ok) ? 'OK' : 'FALLO'
  await pararVideo().catch(() => {})
  if (existsSync(join(cfg.salida, 'video.mp4'))) R.videoBytes = statSync(join(cfg.salida, 'video.mp4')).size
  await pararAppium().catch(() => {})
  // Registro de Appium: se guarda limpio de secretos (la cuenta de prueba pasa por sus peticiones) y solo en privado/.
  try {
    if (existsSync(rutaAppiumLog)) {
      const t = limpiar(readFileSync(rutaAppiumLog, 'utf8'), SECRETOS)
      writeFileSync(rutaAppiumLog, t)
      if (R.veredicto !== 'OK') R.appiumCola = t.split('\n').slice(-60)
    }
  } catch { /* nada */ }
  guardar()
  const md = resumen()
  writeFileSync(join(cfg.salida, 'resumen.md'), md)
  if (env.GITHUB_STEP_SUMMARY) { try { appendFileSync(env.GITHUB_STEP_SUMMARY, md) } catch { /* nada */ } }
  log(`veredicto: ${R.veredicto}`)
  process.exit(codigo ?? (R.veredicto === 'OK' ? 0 : 1))
}
for (const sg of ['SIGTERM', 'SIGINT']) process.on(sg, () => { R.error = `cortado por ${sg}`; R.veredicto = 'CORTADO'; terminar(143) })
process.on('uncaughtException', e => { R.error = limpiar(String(e?.stack || e), SECRETOS).slice(0, 800); terminar(1) })
process.on('unhandledRejection', e => { R.error = limpiar(String(e?.stack || e), SECRETOS).slice(0, 800); terminar(1) })

async function main() {
  if (!cfg.url) throw new Error('falta CZPLAY_URL')
  let sesion = null
  const ctx = { cfg, R, paso, captura, guardar, s: null }
  try {
    // Arranca el tope interno: acaba con gracia (video cerrado, JSON escrito) antes de que el runner mate el paso.
    const tope = new Promise((_, rej) => setTimeout(() => rej(new Abortar(`tope de ${Math.round(cfg.limiteMs / 60000)} min agotado`)), cfg.limiteMs).unref())
    const trabajo = (async () => {
      await paso('arrancar Appium y abrir Safari en el simulador', async () => {
        await arrancarAppium()
        sesion = await Sesion.crear(cfg.appium, capacidades())
        ctx.s = sesion
        const c = sesion.capacidades || {}
        R.simulador = { ...R.simulador, plataforma: c.platformVersion || null, dispositivo: c.deviceName || R.simulador.dispositivo, navegador: c.browserName || null }
        return { sesion: 'ok' }
      }, { critico: true })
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
      try { if (!R.consolaSafari) R.consolaSafari = await leerConsola(ctx.s) } catch { /* nada */ }
      try { await cierre(ctx) } catch { /* nada */ }
      await captura('final').catch(() => {})
      await ctx.s.cerrar().catch(() => {})
    }
  }
  await terminar()
}
main().catch(e => { R.error = limpiar(String(e?.message ?? e), SECRETOS); terminar(1) })
