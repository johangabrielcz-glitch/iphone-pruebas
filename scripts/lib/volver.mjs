// «Volver» del reproductor: dónde cayó el toque y de quién es la culpa si no cerró.
//
// 29-dic (Mac Intel, run 52645478009): cada toque de Appium tardaba 4-6 s entre pedirlo y llegar a Safari, y los controles de la
// PWA se esconden a los 4 s de verse si el video avanza. El toque en la flecha llegaba cuando ya no estaba (o el elemento ya no
// existía: «stale element»), caía sobre el video y volvía a sacar los controles. La página apunta cada toque (pagina.mjs
// registrarToques) y aquí se clasifica, para no confundir un simulador lento con una flecha que no recibe toques.
//
// Lo que es de la APP (fallo): la flecha recibió el toque y no cerró; o algo la tapa (elementFromPoint en su centro no es ella).
// Lo que es del ENTORNO (no verificable): el toque llegó tarde (sin controles), cayó fuera de una flecha que sí recibe toques
// (la conversión de coordenadas de Appium), o no llegó.

/**
 * Un intento: `toques` son los que vio la página desde justo antes de tocar la flecha (registrarToques/leerToques), `golpe` lo
 * que hay en el centro de la flecha según la página (golpeAtras), `cerro` si el reproductor se cerró.
 * → 'cerro' | 'en_atras_sin_efecto' | 'tapada' | 'tarde' | 'fuera' | 'sin_toque'
 */
export function clasificarToqueVolver({ toques = [], golpe = null, cerro = false } = {}) {
  if (cerro) return 'cerro'
  const reales = toques.filter(t => t.tipo === 'touchstart' && t.confiable !== false)
  if (reales.some(t => t.enAtras)) return 'en_atras_sin_efecto'
  if (golpe && golpe.golpe === false) return 'tapada'
  const t = reales[0]
  if (!t) return 'sin_toque'
  if (!t.atras) return 'tarde'
  return 'fuera'
}

const TEXTO = {
  cerro: 'cerró',
  en_atras_sin_efecto: 'el toque cayó en la flecha y no cerró',
  tapada: 'algo tapa la flecha',
  tarde: 'el toque llegó con los controles ya escondidos',
  fuera: 'el toque cayó fuera de la flecha',
  sin_toque: 'la página no vio el toque',
}
export const textoToque = c => TEXTO[c] ?? c

/** ¿Hay que pausar para que los controles no se escondan antes de que llegue el toque? Tras un intento que llegó tarde. */
export function hayQuePausar(intento) {
  if (!intento) return false
  return intento.clase === 'tarde' || /stale element|no such element/i.test(String(intento.atras ?? ''))
}

/**
 * El veredicto del paso cuando la flecha no cerró: 'fallo' (es de la app) o 'no_verificable' (es del simulador), con el motivo.
 * Si en algún intento el toque cayó en la flecha y no cerró, o la flecha estaba tapada, es de la app aunque otros fueran tarde.
 */
export function veredictoVolver(intentos) {
  const enAtras = intentos.find(i => i.clase === 'en_atras_sin_efecto')
  if (enAtras) return { estado: 'fallo', motivo: enAtras.dedo?.js ? 'un click por JavaScript en la flecha no cerró el reproductor' : `el toque cayó en la flecha (${enAtras.dedo?.x},${enAtras.dedo?.y}) y el reproductor no se cerró` }
  const tapada = intentos.find(i => i.clase === 'tapada')
  if (tapada) return { estado: 'fallo', motivo: `la flecha está tapada: en su centro la página tiene ${tapada.golpe?.encima ?? '?'}` }
  const fuera = intentos.find(i => i.clase === 'fuera')
  if (fuera) return { estado: 'no_verificable', motivo: `Appium tocó fuera de la flecha (toque en ${fuera.dedo?.x},${fuera.dedo?.y}; flecha en ${JSON.stringify(fuera.dedo?.atras)}), y la flecha sí recibe toques en su centro` }
  const lat = intentos.map(i => i.latenciaMs).filter(x => x != null)
  const peor = lat.length ? `; el toque tardó hasta ${Math.round(Math.max(...lat) / 100) / 10} s en llegar a Safari` : ''
  return { estado: 'no_verificable', motivo: `ningún toque llegó a la flecha (${intentos.map(i => `#${i.n} ${textoToque(i.clase ?? i.atras ?? 'sin toque')}`).join(' · ')})${peor}` }
}
