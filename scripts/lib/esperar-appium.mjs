// Espera a que el servidor de Appium conteste a GET /status después de lanzarlo.
//
// Por qué (corrida 52641586445, Mac Intel, 29-dic): el guion esperaba 60 vueltas de 1 s y se rindió a los 67 s con «Appium no
// contestó en 60 s». Appium NO estaba roto: en ese Mac saturado (el simulador tardó 5,5 min en arrancar) Node tardó 50 s solo en
// cargar Appium (primera línea del registro) y su puerto se abrió a los 78 s, once segundos DESPUÉS de que el guion se rindiera.
// Ahora el plazo se cuenta en tiempo (no en vueltas), es más largo en Intel, se deja en cuanto el proceso muere (sin esperar
// a que se agote) y, si no contesta, el error dice si el proceso seguía vivo y por dónde iba su registro.
import { readFileSync, statSync } from 'node:fs'

/** Plazo de espera: Intel 240 s (78 s medidos en el peor Mac visto, con margen de sobra), Apple Silicon 90 s. APPIUM_ESPERA_S lo fija. */
export function plazoAppium({ lento, env = process.env } = {}) {
  if (env.APPIUM_ESPERA_S && +env.APPIUM_ESPERA_S > 0) return Math.round(+env.APPIUM_ESPERA_S * 1000)
  return lento ? 240_000 : 90_000
}

/** Las últimas líneas no vacías del registro de Appium (o [] si aún no existe) y hace cuánto se escribió por última vez. */
export function colaRegistro(ruta, n = 15, ahora = Date.now()) {
  try {
    const lineas = readFileSync(ruta, 'utf8').split('\n').filter(l => l.trim())
    return { lineas: lineas.slice(-n), total: lineas.length, quietoMs: ahora - statSync(ruta).mtimeMs }
  } catch { return { lineas: [], total: 0, quietoMs: null } }
}

const seg = ms => `${Math.round(ms / 1000)} s`
/** Quita la fecha del principio de una línea del registro de Appium («2026-12-30 00:12:11:831 [Appium] …» → «[Appium] …»). */
const sinFecha = l => String(l).replace(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d:\d+\s+/, '')

/**
 * Pregunta GET /status hasta que conteste, el proceso muera, se cancele o pase el plazo.
 * `proceso` es el ChildProcess de Appium; `pedir(url, plazoMs)` hace la petición (rechaza si falla).
 * Devuelve el detalle (para R.appium). Si no contestó, lanza un Error con `.detalle` y un mensaje que lo resume.
 */
export async function esperarAppium({ url, proceso, plazoMs, pedir, rutaLog, cancelado = () => false, intervaloMs = 1_000, peticionMs = 5_000, log = () => {} }) {
  const t0 = Date.now()
  const d = { listo: false, ms: null, plazoS: Math.round(plazoMs / 1000), intentos: 0, ultimoError: null }
  const vivo = () => proceso.exitCode === null && proceso.signalCode === null
  let avisado = 0
  while (true) {
    if (!vivo()) { d.fin = 'proceso_muerto'; break }
    if (cancelado()) { d.fin = 'cancelado'; break }
    d.intentos++
    try {
      await pedir(`${url}/status`, Math.min(peticionMs, Math.max(1_000, plazoMs - (Date.now() - t0))))
      d.listo = true; d.ms = Date.now() - t0
      return d
    } catch (e) { d.ultimoError = String(e?.message ?? e).slice(0, 200) }
    const pasado = Date.now() - t0
    if (pasado >= plazoMs) { d.fin = 'plazo'; break }
    // Cada 30 s, un rastro en el registro del job: que no parezca colgado.
    if (pasado - avisado >= 30_000) { avisado = pasado; log(`Appium aún no contesta (${seg(pasado)} de ${seg(plazoMs)}; ${vivo() ? 'el proceso sigue vivo' : 'el proceso salió'})`) }
    await new Promise(r => setTimeout(r, Math.min(intervaloMs, Math.max(0, plazoMs - pasado))))
  }
  d.ms = Date.now() - t0
  d.vivo = vivo()
  if (!d.vivo) { d.codigo = proceso.exitCode; d.senal = proceso.signalCode }
  const cola = colaRegistro(rutaLog)
  d.registro = { lineas: cola.total, quietoS: cola.quietoMs == null ? null : Math.round(cola.quietoMs / 1000), cola: cola.lineas }
  d.escuchando = cola.lineas.some(l => /listener started/i.test(l))
  const ultima = cola.lineas.length ? sinFecha(cola.lineas.at(-1)).slice(0, 160) : null
  const estado = d.vivo
    ? `el proceso sigue vivo${d.escuchando ? ' y su registro dice que ya escucha' : ''}`
    : `el proceso salió${d.codigo != null ? ` con código ${d.codigo}` : ''}${d.senal ? ` por ${d.senal}` : ''}`
  const registro = ultima
    ? `; su registro (${cola.total} ${cola.total === 1 ? 'línea' : 'líneas'}) va por «${ultima}»${d.registro.quietoS != null ? `, escrita hace ${d.registro.quietoS} s` : ''}`
    : '; su registro está vacío'
  const que = d.fin === 'proceso_muerto' ? `Appium salió antes de contestar (a los ${seg(d.ms)})`
    : d.fin === 'cancelado' ? `espera de Appium abandonada a los ${seg(d.ms)}`
    : `Appium no contestó en ${seg(plazoMs)}`
  const err = new Error(`${que}: ${estado}${registro}${d.ultimoError ? ` · última respuesta: ${d.ultimoError}` : ''}`)
  err.detalle = d
  throw err
}
