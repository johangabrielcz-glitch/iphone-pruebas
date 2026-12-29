// Decisiones del paso «Ver» que no dependen del simulador (se prueban en Node): qué películas elegir, qué contestar a la
// pregunta de idioma y cómo juzgar el arranque cuando la hubo.

/**
 * Lo que una persona ve en la ficha antes de tocar «Ver»: «Listo para ver» y el chip «Latino», sin el aviso «En latino puede
 * tardar» (enDuda) ni «Buscando en latino…». La app llega a «LISTA» después de pedir, DESDE EL PROPIO iPhONE, la lista y el
 * primer trozo de cada opción (las peticiones 206 de la comprobación): una «fuerte» es una cuyo latino acaba de responder de
 * verdad. «TARDA» o con el latino en duda también se puede ver, pero un usuario normal elegiría antes las otras.
 *   fuerza 2 = LISTA, latino y sin duda · 1 = LISTA o TARDA con latino · 0 = no sirve (sin latino, o no se puede ver).
 */
export function fuerzaLatino(d) {
  if (!d || !Array.isArray(d.idiomas) || !d.idiomas.includes('LATINO')) return 0
  if (d.estado !== 'LISTA' && d.estado !== 'TARDA') return 0
  const enDuda = d.enDuda === 'LATINO' || d.buscando === 'LATINO'
  return d.estado === 'LISTA' && !enDuda ? 2 : 1
}

/** Ordena las películas probadas por `fuerzaLatino` (las de 0 fuera), conservando el orden del catálogo entre iguales. */
export function ordenarCandidatas(probadas) {
  return probadas
    .map((t, i) => ({ t, i, f: fuerzaLatino(t.disp) }))
    .filter(x => x.f > 0)
    .sort((a, b) => b.f - a.f || a.i - b.i)
    .map(x => ({ ...x.t, fuerza: x.f }))
}

/** ¿Ya hay bastantes para dejar de abrir fichas? Dos fuertes; las flojas solo sirven de reserva. */
export const bastantes = candidatas => candidatas.filter(c => fuerzaLatino(c.disp) === 2).length >= 2

/**
 * Qué contesta la prueba a la pregunta «El latino no está respondiendo ahora. ¿Seguir en inglés?». Lo que haría quien quiere
 * ver la película ya: «Seguir en Inglés» (OTRO). Si la app no ofrece otro idioma, solo queda «Esperar» (ESPERAR).
 * Esperar en latino sería repetir las mismas opciones que la app acaba de descartar, y probar otra película escondería la
 * pregunta; con «Seguir en Inglés» se mide además el cambio de idioma de la app, que también es de cara al usuario.
 */
export function elegirRespuesta(opciones = []) {
  const r = opciones.map(o => o.respuesta)
  if (r.includes('OTRO')) return 'OTRO'
  if (r.includes('ESPERAR')) return 'ESPERAR'
  return r[0] ?? null
}

const seg = ms => (ms == null ? '—' : `${Math.round(ms / 100) / 10} s`)

/**
 * Juzga el arranque. Tiempos en ms desde el toque de «Ver» (reloj de la página si lo hubo):
 *   cinco      5 s de video reproducidos (null = nunca);
 *   pregunta   cuándo salió la pregunta de idioma (null = no salió);
 *   respuesta  cuándo se contestó (null = no se contestó);
 *   otraVez    la pregunta volvió a salir después de contestar.
 * Sin pregunta: ok si llega a 5 s dentro del umbral. Con pregunta: el idioma pedido NO arrancó, y eso un usuario lo nota aunque
 * después se vea: «aviso» (no es ok) si tras contestar llega a 5 s dentro del umbral contado desde la respuesta; si no, fallo.
 */
export function juzgarArranque({ cinco, umbral, pregunta = null, respuesta = null, eleccion = null, textoPregunta = '', otraVez = false, audio = true }) {
  const umbralS = Math.round(umbral / 1000)
  if (pregunta == null) {
    if (cinco == null || cinco > umbral) return { estado: 'fallo', mensaje: `el video no llegó a 5 s de reproducción en ${umbralS} s` }
    if (!audio) return { estado: 'fallo', mensaje: 'el video avanza pero sin audio' }
    return { estado: 'ok', mensaje: null }
  }
  const que = `salió la pregunta de idioma a los ${seg(pregunta)}${textoPregunta ? ` («${textoPregunta}»)` : ''}`
  if (respuesta == null) return { estado: 'fallo', mensaje: `${que} y no se pudo contestar` }
  const r = eleccion === 'OTRO' ? '«Seguir en Inglés»' : eleccion === 'ESPERAR' ? '«Esperar»' : `«${eleccion ?? '?'}»`
  if (otraVez) return { estado: 'fallo', mensaje: `${que}; se contestó ${r} y la pregunta volvió a salir` }
  const tras = cinco == null ? null : cinco - respuesta
  if (tras == null || tras < 0 || tras > umbral) return { estado: 'fallo', mensaje: `${que}; se contestó ${r} a los ${seg(respuesta)} y el video no llegó a 5 s en ${umbralS} s` }
  if (!audio) return { estado: 'fallo', mensaje: `${que}; tras ${r} el video avanza pero sin audio` }
  return { estado: 'aviso', mensaje: `${que}; con ${r} llegó a 5 s de video ${seg(tras)} después (${seg(cinco)} desde el toque de «Ver»)` }
}
