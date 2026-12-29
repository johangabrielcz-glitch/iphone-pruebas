// Tiempos de la corrida: cuánto le queda al job, el tope del recorrido y el umbral de arranque del video según el Mac.
//
// Por qué: el 29-dic (Mac Intel) el job llegó a su tope de 25 min con el recorrido a medias y GitHub lo canceló sin dejar
// veredicto ni anotaciones (y el video quedó sin cerrar). El tope interno del recorrido no puede contar solo desde que él
// arrancó: tiene que acabar antes de que se acabe el JOB, dejando tiempo para subir los resultados.
import { execFileSync } from 'node:child_process'

/** «[[dd-]hh:]mm:ss» (columna etime de ps) → milisegundos. null si no se entiende. */
export function parseEtime(s) {
  const m = /^\s*(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)\s*$/.exec(String(s ?? ''))
  if (!m) return null
  const [, d = 0, h = 0, mi, se] = m
  return (((+d * 24 + +h) * 60 + +mi) * 60 + +se) * 1000
}

/**
 * Cuándo empezó el job, a partir de `ps -A -o etime=,command=`: el proceso Runner.Worker del runner de GitHub nace al empezar el job.
 * Devuelve epoch ms o null.
 */
export function inicioJobDesdePs(salidaPs, ahora = Date.now()) {
  let mayor = null
  for (const l of String(salidaPs || '').split('\n')) {
    const m = /^\s*(\S+)\s+(.*)$/.exec(l)
    if (!m || !/Runner\.Worker\b/.test(m[2])) continue
    const ms = parseEtime(m[1])
    if (ms != null && (mayor == null || ms > mayor)) mayor = ms
  }
  return mayor == null ? null : ahora - mayor
}

export function inicioJob(env = process.env, ahora = Date.now()) {
  if (env.JOB_INICIO_MS && Number.isFinite(+env.JOB_INICIO_MS)) return { ms: +env.JOB_INICIO_MS, fuente: 'JOB_INICIO_MS' }
  try {
    const t = inicioJobDesdePs(execFileSync('ps', ['-A', '-o', 'etime=,command='], { encoding: 'utf8', timeout: 5_000 }), ahora)
    if (t != null) return { ms: t, fuente: 'Runner.Worker' }
  } catch { /* sin ps */ }
  return { ms: null, fuente: null }
}

/**
 * Hasta cuándo puede correr el recorrido (epoch ms): lo que antes llegue de
 *   · su propio tope (`limiteMs` desde `t0`), y
 *   · el tope del job (`topeJobMs` desde `inicioJobMs`) menos la reserva para cerrar el video, subir resultados y guardar caché.
 */
export function plazoRecorrido({ t0, limiteMs, inicioJobMs, topeJobMs, reservaMs }) {
  const propio = t0 + limiteMs
  if (inicioJobMs == null || !topeJobMs) return { hasta: propio, por: 'tope del recorrido' }
  const job = inicioJobMs + topeJobMs - reservaMs
  return job < propio ? { hasta: Math.max(job, t0 + 60_000), por: 'tope del job' } : { hasta: propio, por: 'tope del recorrido' }
}

/** ¿Mac Intel? Ahí el simulador de iPhone corre por software (sin GPU de Apple) y todo va varias veces más lento. */
export const esIntel = (env = process.env, arch = process.arch) => {
  const a = String(env.RUNNER_ARCH || arch || '').toUpperCase()
  return a === 'X64' || a === 'X86' || a === 'IA32'
}

/** Umbral de «5 s de video reproducidos»: 30 s en Apple Silicon, 45 s en Intel. UMBRAL_ARRANQUE_S lo fija a mano. */
export function umbralArranque(env = process.env, arch = process.arch) {
  if (env.UMBRAL_ARRANQUE_S && +env.UMBRAL_ARRANQUE_S > 0) return { ms: Math.round(+env.UMBRAL_ARRANQUE_S * 1000), motivo: 'UMBRAL_ARRANQUE_S' }
  return esIntel(env, arch)
    ? { ms: 45_000, motivo: 'Mac Intel: el simulador decodifica el video por software' }
    : { ms: 30_000, motivo: 'Apple Silicon' }
}
