// Girar el iPhone del simulador sin que un simulador saturado tumbe la prueba ni se confunda con un fallo de la app.
//
// Qué pasó el 29-dic (Mac Intel, La Odisea 1080p decodificándose por software): POST /appium/device/orientation LANDSCAPE →
// nuestro plazo de 30 s cortó, WDA siguió ocupado ~2 min y acabó en 500 «Unable To Rotate Device»; mientras, las capturas de WDA
// («Cannot take a screenshot within 20000 ms») y `simctl` hacían cola. En WDA (XCUIDevice+FBRotation.m) ese error sale cuando
// Safari no informa la orientación nueva a tiempo: primero espera a que la app esté «quieta» (animationCoolOffTimeout, que con un
// video reproduciéndose no llega nunca) y luego 2 s más.
//
// Qué se hace aquí:
//   · animationCoolOffTimeout = 0 durante el giro (se restaura después): WDA no espera una quietud que no va a llegar;
//   · el video se pausa antes de girar si el simulador va por software (o en el segundo intento) y se reanuda después;
//   · dos maneras de girar (orientation y rotation por ángulos, otra dirección) y, tras CADA una, la página es quien dice si giró
//     (innerWidth > innerHeight): la respuesta de WDA es orientativa, Safari pudo girar aunque WDA se rindiera;
//   · todo dentro de un presupuesto; si no giró por culpa del simulador queda «no_verificable», distinto de un fallo de la app.
import * as P from './pagina.mjs'

const dormirReal = ms => new Promise(r => setTimeout(r, ms))

/** ¿La página está ya en esa orientación? (función de página: autocontenida). */
export function enOrientacion(objetivo) {
  return objetivo === 'LANDSCAPE' ? innerWidth > innerHeight : innerHeight > innerWidth
}

export const METODOS = {
  LANDSCAPE: [
    { metodo: 'orientation LANDSCAPE', hacer: (s, plazo) => s.orientacion('LANDSCAPE', plazo) },
    { metodo: 'rotation z=90 (horizontal a la derecha)', hacer: (s, plazo) => s.rotacion(90, plazo) },
  ],
  PORTRAIT: [
    { metodo: 'orientation PORTRAIT', hacer: (s, plazo) => s.orientacion('PORTRAIT', plazo) },
    { metodo: 'rotation z=0', hacer: (s, plazo) => s.rotacion(0, plazo) },
  ],
}

const msj = e => String(e?.message ?? e).slice(0, 300)

/** Repite `fn` en la página hasta que dé verdadero o se acabe `ms`. `cuenta.leidas`: cuántas lecturas contestaron. */
async function sondear(s, fn, args, ms, { cada = 700, ahora = Date.now, dormir = dormirReal, cuenta = {} } = {}) {
  const fin = ahora() + ms
  cuenta.leidas ??= 0
  do {
    if (s.corte?.()) return null
    try { const v = await s.js(fn, ...args); cuenta.leidas++; if (v) return v } catch { /* la página puede estar girando */ }
    if (ahora() >= fin) break
    await dormir(cada)
  } while (ahora() < fin)
  return null
}

/**
 * Gira a `objetivo` ('LANDSCAPE' | 'PORTRAIT'). Nunca lanza: devuelve lo que pasó.
 *   { girado, yaEstaba, intentos: [{ metodo, ms, respuesta | error, codigo, paginaGiro }], pausado: { t } | null, ajustes, sinTiempo, ms }
 */
export async function girar(s, objetivo, { presupuestoMs, pausar = false, forzar = false, esperarPaginaMs = 20_000, log = () => {}, ahora = Date.now, dormir = dormirReal } = {}) {
  const t0 = ahora(), fin = t0 + presupuestoMs
  const quedan = () => fin - ahora()
  const r = { objetivo, girado: false, intentos: [], pausado: null, ajustes: null, sinTiempo: false }
  try {
    // `forzar`: girar aunque la página ya esté así (p. ej. dejar el dispositivo en vertical tras un giro a medias de WDA).
    r.yaEstaba = !!(await s.js(enOrientacion, objetivo).catch(() => false))
    if (r.yaEstaba && !forzar) { r.girado = true; return r }
    try { await s.ajustes({ animationCoolOffTimeout: 0 }, Math.min(20_000, Math.max(quedan() - 10_000, 1_000))); r.ajustes = 'animationCoolOffTimeout=0' } catch (e) { r.ajustes = `no se pudo: ${msj(e).slice(0, 120)}` }
    const metodos = METODOS[objetivo]
    for (let i = 0; i < metodos.length; i++) {
      if (quedan() < 15_000) { r.sinTiempo = true; break }
      if ((pausar || i > 0) && !r.pausado) {
        try { r.pausado = { t: await s.js(P.pausarVideo) } } catch (e) { r.pausado = { error: msj(e).slice(0, 120) } }
      }
      const m = metodos[i]
      const intento = { metodo: m.metodo, pausado: !!r.pausado }
      r.intentos.push(intento)
      const t = ahora()
      log(`girando a ${objetivo}: ${m.metodo}${r.pausado ? ' (video en pausa)' : ''}`)
      try { await m.hacer(s, Math.max(5_000, Math.min(150_000, quedan() - 5_000))); intento.respuesta = 'ok' } catch (e) { intento.error = msj(e); intento.codigo = e?.codigo ?? null }
      intento.ms = ahora() - t
      // La página manda: Safari puede haber girado aunque WDA se rindiera (o tardar unos segundos más en hacerlo).
      const cuenta = {}
      intento.paginaGiro = !!(await sondear(s, enOrientacion, [objetivo], Math.max(0, Math.min(esperarPaginaMs, quedan())), { ahora, dormir, cuenta }))
      intento.lecturas = cuenta.leidas
      if (intento.paginaGiro) { r.girado = true; break }
    }
  } finally {
    if (r.ajustes === 'animationCoolOffTimeout=0') { try { await s.ajustes({ animationCoolOffTimeout: 2 }, 20_000) } catch { r.ajustes += ' (no se restauró)' } }
    r.ms = ahora() - t0
  }
  return r
}

/** Errores que dicen «el simulador no pudo», no «la app falló». */
const DEL_SIMULADOR = /Unable To Rotate|plazo|sin respuesta|cancelado|red:|ECONN|socket hang up|unknown error|timed? ?out|Cannot take a screenshot/i

/**
 * ¿Qué significa un giro que no se consiguió?
 *   ok              la página giró;
 *   no_verificable  WDA/el simulador no pudo girar (o se acabó el tiempo): no dice nada de la app;
 *   fallo           WDA dice que giró y la página sigue igual: hay que mirarlo.
 */
export function clasificarGiro(r) {
  if (r.girado) return { estado: 'ok', motivo: r.yaEstaba ? 'ya estaba en esa orientación' : `giró con ${r.intentos.at(-1)?.metodo}` }
  const errores = r.intentos.filter(i => i.error)
  const resumen = r.intentos.map(i => `${i.metodo} → ${i.error ? i.error.slice(0, 160) : 'WDA dijo ok'} (${Math.round((i.ms ?? 0) / 1000)} s; la página ${i.paginaGiro ? 'giró' : i.lecturas ? 'no giró' : 'no contestó'})`).join(' · ')
  const ciego = r.intentos.length && r.intentos.every(i => !i.lecturas) // ni una lectura de la página contestó
  if (!r.intentos.length || ciego || errores.length === r.intentos.length || errores.some(i => DEL_SIMULADOR.test(i.error)) || (r.sinTiempo && errores.length)) {
    return { estado: 'no_verificable', motivo: `no verificable en este simulador: no pudo girar a ${r.objetivo}${r.sinTiempo ? ' (sin tiempo para más intentos)' : ''}. ${resumen || 'ningún intento'}` }
  }
  return { estado: 'fallo', motivo: `WebDriverAgent dice que el iPhone giró a ${r.objetivo} y la página no cambió de orientación. ${resumen}` }
}

/**
 * Tras girar con el video en pausa: lo reanuda (play() por JavaScript; el <video> ya arrancó con un toque, así que Safari lo
 * permite) y comprueba que avanza más de 1 s. Devuelve { reanudar, tAntes, tDespues, avanza }.
 */
export async function reanudarYComprobar(s, tAntes, { ms = 20_000, ahora = Date.now, dormir = dormirReal } = {}) {
  const r = { tAntes, reanudar: null, tDespues: null, avanza: false }
  for (let vez = 0; vez < 2 && !r.avanza; vez++) {
    try { await s.js(P.reanudarVideo) } catch (e) { r.reanudar = `error: ${msj(e).slice(0, 120)}`; continue }
    r.reanudar = await sondear(s, () => { const x = window.__reanudar; return x && x !== 'pendiente' ? x : null }, [], 5_000, { ahora, dormir }) || 'sin respuesta de play()'
    const v = await sondear(s, t0 => { const v = document.querySelector('video'); return v && v.currentTime > t0 + 1 ? +v.currentTime.toFixed(2) : null }, [tAntes ?? 0], ms, { cada: 1000, ahora, dormir })
    if (v != null) { r.tDespues = v; r.avanza = true }
    else { try { r.tDespues = (await s.js(P.video)).t } catch { /* nada */ } }
  }
  return r
}
