// Arranca WebDriverAgent (WDA) NOSOTROS, antes de crear la sesión de Appium, y la sesión se crea con `appium:webDriverAgentUrl`.
//
// Por qué (corrida 52623046448, Mac Intel, 29-dic): con `usePrebuiltWDA` Appium lanzó `xcodebuild test-without-building`, el runner
// de WDA arrancó en el simulador y a los 134 s XCTest se rindió: «Failed to initialize for UI testing: … Timed out waiting for AX
// loaded notification». El puerto 8100 no se abrió nunca, pero Appium no se entera de eso: sigue preguntando por /status hasta
// agotar `wdaLaunchTimeout` (y, por cómo cuenta los reintentos, unas dos veces ese plazo: ~12 min con 360 s) antes de reintentar.
// La corrida anterior (misma imagen, mismo Xcode 16.4, mismo WDA precompilado) arrancó en 171 s: es un fallo intermitente del
// simulador por software, y lo que lo cura es relanzar enseguida. Aquí se ve la salida de xcodebuild línea a línea, así que un
// fallo así se detecta en el momento, se mata y se relanza; y un arranque que sigue avanzando no se corta antes de tiempo.
//
// El comando es el mismo que arma Appium con usePrebuiltWDA (appium-webdriveragent 17.7.4, xcodebuild.js → getCommand), sin la
// marca APPIUM_XCODEBUILD_WDA_MARKER: así Appium sabe que este xcodebuild no es suyo y no lo mata.
import { spawn, execFile } from 'node:child_process'
import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { ESQUEMA } from '../preparar-wda.mjs'
import { http1 } from './webdriver.mjs'

export const PUERTO_WDA = 8100
export const BUNDLE_RUNNER = 'com.facebook.WebDriverAgentRunner.xctrunner'
export const TOPE_LOG = 8_000_000

/** Líneas de xcodebuild que dicen que ESTE intento ya no va a levantar el servidor. */
export const FALLO_INTENTO = [
  /Failed to initialize for UI testing/i,
  /Timed out waiting for AX loaded notification/i,
  /\*\* TEST EXECUTE FAILED \*\*/,
  /Testing failed:/,
  /Early unexpected exit|Test runner exited before starting|The test runner (?:failed|exited|hung)|Lost connection to the test manager/i,
  /xcodebuild: error:/,
]
/** Hitos de la salida, para saber hasta dónde llegó un intento (quedan en el resultado con su segundo). */
export const HITOS = {
  testing: /Testing started|Test Suite .* started/,
  caso: /Test Case .* started/,
  servidor: /ServerURLHere->/,
}

/** Los argumentos de xcodebuild para lanzar el WDA ya compilado, como los arma el driver con usePrebuiltWDA. */
export function argsLanzar({ proyecto, derived, udid, ios }) {
  const a = ['test-without-building', '-project', proyecto, '-scheme', ESQUEMA, '-derivedDataPath', derived, '-destination', `id=${udid}`]
  const m = /^(\d+)\.(\d+)/.exec(String(ios ?? ''))
  if (m) a.push(`IPHONEOS_DEPLOYMENT_TARGET=${m[1]}.${m[2]}`)
  a.push('GCC_TREAT_WARNINGS_AS_ERRORS=0', 'COMPILER_INDEX_STORE_ENABLE=NO')
  return a
}

/** Plazos según el Mac: en Intel el simulador va por software y el primer arranque del runner pasó de 2,5 min (171 s, 29-dic). */
export function plazosLanzar(lento) {
  return lento
    // por intento: 7 min; si sigue saliendo algo de xcodebuild al llegar ahí, hasta 3 min más; no se empieza uno con menos de 3 min.
    // «Avanzando» = xcodebuild sacó algo en el último minuto (silencioMs).
    ? { intentoMs: 420_000, extraMs: 180_000, minimoMs: 180_000, silencioMs: 60_000, intentos: 3 }
    : { intentoMs: 240_000, extraMs: 120_000, minimoMs: 90_000, silencioMs: 60_000, intentos: 3 }
}

const dormir = ms => new Promise(r => setTimeout(r, ms))

/** ¿Contesta el servidor de WDA? (GET /status; 200 con JSON). */
export async function wdaListo(url, plazoMs = 2_000) {
  try {
    const r = await http1('GET', `${url}/status`, undefined, plazoMs)
    if (!r.ok) return null
    const j = JSON.parse(r.texto || '{}')
    return j?.value ?? j ?? {}
  } catch { return null }
}

/**
 * Lanza WDA y espera a que conteste /status. Nunca lanza: devuelve
 *   { ok, url, ms, intentos: [{ n, ms, fin: 'listo'|'fallo'|'salio'|'plazo'|'corte'|'no_arranco', motivo, hitos, lineas }], parar() }
 * `parar()` mata el xcodebuild que quedó vivo (el bueno se deja corriendo durante el recorrido: es el servidor de WDA).
 *
 * Opciones: udid, ios, proyecto, derived, rutaLog, hasta (epoch ms: ningún intento pasa de ahí), lento (Mac Intel),
 *   cancelado() (si devuelve verdadero se deja todo), xcodebuild/simctl (binarios, para las pruebas), sondeoMs, log.
 */
export async function lanzarWda({ udid, ios, proyecto, derived, rutaLog, hasta = Infinity, lento = false, cancelado = () => false,
  xcodebuild = 'xcodebuild', simctl = 'xcrun', puerto = PUERTO_WDA, plazos = plazosLanzar(lento), sondeoMs = 1_000, log = () => {} }) {
  const t0 = Date.now()
  const url = `http://127.0.0.1:${puerto}`
  const intentos = []
  let vivo = null // el proceso del intento en curso (o el bueno)
  const parar = async () => {
    const p = vivo; vivo = null
    if (!p || p.exitCode !== null || p.signalCode !== null) return
    await new Promise(res => {
      const fin = setTimeout(() => { matar(p, 'SIGKILL'); res() }, 5_000)
      p.once('exit', () => { clearTimeout(fin); res() })
      matar(p, 'SIGTERM')
    })
  }
  const terminarRunner = () => new Promise(res => execFile(simctl, [...(simctl === 'xcrun' ? ['simctl'] : []), 'terminate', udid, BUNDLE_RUNNER], { timeout: 15_000 }, () => res()))
  // Con WDA en marcha, xcodebuild sigue sacando lo que registra el runner durante todo el recorrido: el archivo tiene tope.
  let escritos = 0
  const escribir = t => {
    if (!rutaLog || escritos > TOPE_LOG) return
    escritos += t.length
    try { appendFileSync(rutaLog, escritos > TOPE_LOG ? `${t}\n===== (registro cortado a los ${TOPE_LOG / 1e6} MB)\n` : t) } catch { /* nada */ }
  }
  if (rutaLog) { try { mkdirSync(dirname(rutaLog), { recursive: true }) } catch { /* nada */ } }

  // Por si quedó uno de antes (otro intento, otra herramienta): si ya contesta, se usa tal cual.
  const previo = await wdaListo(url)
  if (previo) return { ok: true, url, ms: Date.now() - t0, intentos, previo: true, parar }

  for (let n = 1; n <= plazos.intentos; n++) {
    const queda = hasta - Date.now()
    if (cancelado()) break
    if (queda < plazos.minimoMs) {
      intentos.push({ n, ms: 0, fin: 'corte', motivo: `sin tiempo para otro intento: quedan ${Math.max(0, Math.round(queda / 1000))} s y uno necesita ${plazos.minimoMs / 1000} s` })
      break
    }
    const ti = Date.now()
    const it = { n, hitos: {}, lineas: [] }
    intentos.push(it)
    const args = argsLanzar({ proyecto, derived, udid, ios })
    escribir(`\n===== intento ${n} · ${new Date().toISOString()} · ${xcodebuild} ${args.join(' ')}\n`)
    log(`[WDA] intento ${n}: xcodebuild test-without-building (plazo ${Math.round(Math.min(plazos.intentoMs, queda) / 1000)} s)`)
    let p
    try {
      p = spawn(xcodebuild, args, { cwd: dirname(proyecto), detached: true, stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, USE_PORT: String(puerto), WDA_PRODUCT_BUNDLE_IDENTIFIER: 'com.facebook.WebDriverAgentRunner' } })
    } catch (e) {
      Object.assign(it, { ms: Date.now() - ti, fin: 'no_arranco', motivo: `xcodebuild no arrancó: ${e.message}` }); break
    }
    vivo = p
    let ultimaSalida = Date.now()
    let fallo = null, salida = null, errorSpawn = null
    const anotarLinea = l => {
      if (!l.trim()) return
      ultimaSalida = Date.now()
      const s = Math.round((Date.now() - ti) / 1000)
      for (const [k, re] of Object.entries(HITOS)) if (it.hitos[k] == null && re.test(l)) it.hitos[k] = s
      if (/\berror\b|\bfail|timed out|unable|exited/i.test(l)) { it.lineas.push(`[${s}s] ${l.trim().slice(0, 300)}`); if (it.lineas.length > 8) it.lineas.shift() }
      if (!fallo) { const re = FALLO_INTENTO.find(r => r.test(l)); if (re) fallo = l.slice(l.search(re)).trim().slice(0, 300) } // sin la hora ni el proceso
    }
    for (const flujo of [p.stdout, p.stderr]) {
      let resto = ''
      flujo.on('data', d => {
        const t = String(d); escribir(t)
        const partes = (resto + t).split('\n'); resto = partes.pop()
        partes.forEach(anotarLinea)
      })
      flujo.on('end', () => { if (resto) anotarLinea(resto) })
    }
    p.on('error', e => { errorSpawn = e })
    p.on('exit', (c, sg) => { salida = sg ? `señal ${sg}` : `código ${c}` })

    let limite = ti + Math.min(plazos.intentoMs, queda)
    let extendido = false
    for (;;) {
      await dormir(sondeoMs)
      if (await wdaListo(url)) {
        Object.assign(it, { ms: Date.now() - ti, fin: 'listo' })
        log(`[WDA] listo en ${Math.round(it.ms / 1000)} s (intento ${n})`)
        escribir(`\n===== WDA contesta en ${url}/status a los ${Math.round(it.ms / 1000)} s\n`)
        return { ok: true, url, ms: Date.now() - t0, intentos, parar }
      }
      if (errorSpawn) { Object.assign(it, { fin: 'no_arranco', motivo: `xcodebuild no arrancó: ${errorSpawn.message}` }); break }
      if (salida) { Object.assign(it, { fin: 'salio', motivo: `xcodebuild terminó (${salida}) sin abrir el ${puerto}${fallo ? `: ${fallo}` : ''}` }); break }
      if (fallo) { Object.assign(it, { fin: 'fallo', motivo: fallo }); break }
      if (cancelado()) { Object.assign(it, { fin: 'corte', motivo: 'cancelado (el paso se quedó sin presupuesto)' }); break }
      const ahora = Date.now()
      if (ahora >= limite) {
        // Un arranque que sigue sacando cosas por xcodebuild está avanzando: se le da un poco más (una vez, y sin pasar de `hasta`).
        if (!extendido && ahora - ultimaSalida < (plazos.silencioMs ?? 60_000) && hasta - ahora > Math.min(30_000, plazos.extraMs)) {
          extendido = true; limite = Math.min(ahora + plazos.extraMs, hasta); it.extendido = true
          log(`[WDA] intento ${n}: sigue avanzando a los ${Math.round((ahora - ti) / 1000)} s, le doy hasta ${Math.round((limite - ti) / 1000)} s`)
          continue
        }
        Object.assign(it, { fin: 'plazo', motivo: `el ${puerto} no se abrió en ${Math.round((ahora - ti) / 1000)} s (última salida de xcodebuild hace ${Math.round((ahora - ultimaSalida) / 1000)} s)` })
        break
      }
    }
    it.ms = Date.now() - ti
    log(`[WDA] intento ${n} sin servidor (${it.fin}): ${String(it.motivo).slice(0, 200)}`)
    escribir(`\n===== intento ${n}: ${it.fin} — ${it.motivo}\n`)
    await parar()
    if (it.fin === 'no_arranco' || cancelado()) break
    await terminarRunner() // que el siguiente intento no choque con un runner a medio morir
    await dormir(3_000)
  }
  await parar()
  return { ok: false, url, ms: Date.now() - t0, intentos, parar }
}

/** Mata el grupo entero (xcodebuild y lo que lanzó). */
function matar(p, senal) {
  try { process.kill(-p.pid, senal) } catch { try { p.kill(senal) } catch { /* ya */ } }
}

/** Lo esencial de un arranque fallido, en una línea: cuántos intentos, cómo acabó cada uno y el primer motivo. */
export function motivoLanzar(l) {
  const its = (l?.intentos || []).filter(i => i.fin !== 'corte' || !l.intentos.some(j => j.fin !== 'corte'))
  const motivos = [...new Set(its.map(i => String(i.motivo ?? '').slice(0, 200)).filter(Boolean))]
  return `WDA no arrancó en ${its.length} intento${its.length === 1 ? '' : 's'} (${its.map(i => `${i.fin} ${Math.round((i.ms ?? 0) / 1000)} s`).join(', ')}): ${motivos.slice(0, 2).join(' / ') || 'sin motivo'}`
}

/** Una línea para el resumen y las anotaciones. */
export function resumenLanzar(l) {
  if (!l) return null
  const its = (l.intentos || []).map((i, k, todos) => {
    const igual = k > 0 && todos[k - 1].motivo === i.motivo
    return `#${i.n} ${i.fin}${i.ms != null ? ` ${Math.round(i.ms / 1000)} s` : ''}${i.extendido ? ' (extendido)' : ''}${i.fin !== 'listo' && i.motivo ? (igual ? ' (igual)' : `: ${String(i.motivo).slice(0, 160)}`) : ''}`
  })
  return `${l.ok ? (l.previo ? 'ya estaba en marcha' : `listo en ${Math.round(l.ms / 1000)} s`) : `no arrancó (${Math.round(l.ms / 1000)} s)`}${its.length ? ` · ${its.join(' | ')}` : ''}`
}
