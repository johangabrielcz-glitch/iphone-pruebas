// Decisiones de los pasos de series, TV en vivo y canales 24/7 que no dependen del simulador (se prueban en Node):
// qué títulos y canales probar y en qué orden, cuándo una serie sirve, y de quién es la culpa de un fallo (de la app o de la fuente).
//
// Regla de Johan (30-dic): «si uno falla por la fuente, la prueba debe decirlo claro y probar otro, no dar FALLO de la app».
// Una fuente caída (la app agotó sus opciones, Safari no puede decodificar la señal, la app seguía probando otras opciones) se
// cuenta como «fuente» y se pasa al siguiente candidato. Lo que sí es de la app: el toque real que no arranca el video sin que
// la app diga nada («Toca para ver» que no se va, o ni un fotograma sin error ni aviso), el video que avanza sin audio y un
// 24/7 que repite el tiempo.
import { fuerzaLatino } from './arranque.mjs'

/** Series con web latina que hoy funcionan (30-dic: Breaking Bad, From, El mentalista, Big Bang, Friends, Juego de Tronos). */
export const SERIES_PREFERIDAS = ['tt0903747', 'tt9813792', 'tt1196946', 'tt0898266', 'tt0108778', 'tt0944947']
/** TV en vivo: los que el vigía de ESPN tiene en verde (ESPN, ESPN 2, The Ocho), Globovisión y un canal de Pluto. */
export const CANALES_TV_PREFERIDOS = ['cztv:ESPN.us', 'cztv:ESPN2.us', 'cztv:ESPN8TheOcho.us', 'cztv:Globovision.ve', 'czfast:pluto:5e82bb378601b80007b4bd78']
/**
 * ESPN Latinoamérica nuevos en producción desde el 30-dic 2:51 a. m. (cada uno con varias señales). Orden de prueba: el que pidió Johan primero
 * (ESPN 3, ESPN 7, ESPN Premium) y luego el resto, que sirve de reserva cuando una señal cae por la fuente.
 */
export const ESPN_LATAM = [
  ['cztv:ESPN3LatinAmerica.us', 'ESPN 3 Latin America'], ['cztv:ESPN7LatinAmerica.us', 'ESPN 7 Latin America'], ['cztv:ESPNPremium.ar', 'ESPN Premium'],
  ['cztv:ESPNLatinAmerica.us', 'ESPN Latin America'], ['cztv:ESPN2LatinAmerica.us', 'ESPN 2 Latin America'], ['cztv:ESPN4LatinAmerica.us', 'ESPN 4 Latin America'],
  ['cztv:ESPN5LatinAmerica.us', 'ESPN 5 Latin America'], ['cztv:ESPN6LatinAmerica.us', 'ESPN 6 Latin America'], ['cztv:ESPNDeportes.us', 'ESPN Deportes'],
]
export const ESPN_LATAM_PREFERIDOS = ESPN_LATAM.map(([id]) => id)
export const ESPN_ROTULOS = Object.fromEntries(ESPN_LATAM)
/** Cuántos ESPN distintos tiene que ver la prueba (Johan: al menos 3). */
export const ESPN_MINIMO = 3

/** 24/7: Big Bang primero (el bucle de hls.js que se arregló el 29-dic), luego otros propios. */
export const CANALES_247_PREFERIDOS = ['cz247:tt0898266', 'cz247:tt0108778', 'cz247:tt0096697', 'cz247:tt6226232']

/** Los preferidos que existen, en su orden, y después el resto del catálogo, sin repetir. */
export function ordenarPorPreferencia(lista, preferidos) {
  const vistos = new Set(), r = []
  const ids = new Map(lista.map(x => [x.id, x]))
  for (const id of preferidos) if (ids.has(id) && !vistos.has(id)) { vistos.add(id); r.push(ids.get(id)) }
  for (const x of lista) if (!vistos.has(x.id)) { vistos.add(x.id); r.push(x) }
  return r
}

/**
 * Los dos primeros capítulos de verdad de la serie, CONSECUTIVOS en la lista de la app (el «Siguiente capítulo» del reproductor pasa
 * de `i` a `i + 1`): el que se ve y el que sigue. Prefiere la temporada más baja. null si no hay dos seguidos.
 * `caps` = [{ i, t, e }] con `i` = posición en titulo.capitulos (P.capitulosDe).
 */
export function elegirParCapitulos(caps) {
  const l = [...(caps || [])].filter(c => c.t > 0 && c.e > 0).sort((a, b) => a.i - b.i)
  const pares = []
  for (let j = 0; j + 1 < l.length; j++) if (l[j + 1].i === l[j].i + 1) pares.push({ a: l[j], b: l[j + 1] })
  if (!pares.length) return null
  const t = Math.min(...pares.map(p => p.a.t))
  return pares.find(p => p.a.t === t) ?? pares[0]
}

/**
 * Qué tan seguro es ver un capítulo (o una película) por su etiqueta: 2 = lista y con latino sin duda, 1 = lista o tarda con latino,
 * 0,5 = se puede ver pero sin latino (solo inglés, castellano), 0 = no se puede.
 */
export function fuerzaCapitulo(d) {
  const f = fuerzaLatino(d)
  if (f > 0) return f
  return d && (d.estado === 'LISTA' || d.estado === 'TARDA') ? 0.5 : 0
}

/** Una serie sirve si sus dos primeros capítulos se pueden ver; vale lo más débil de los dos. */
export const fuerzaPar = (dispA, dispB) => Math.min(fuerzaCapitulo(dispA), fuerzaCapitulo(dispB))

/** De las series probadas ([{id,titulo,par,disp:[a,b]}]) la mejor primero (la más fuerte; entre iguales, la primera). */
export function ordenarSeriesProbadas(probadas) {
  return probadas
    .map((s, i) => ({ s, i, f: fuerzaPar(s.disp?.[0], s.disp?.[1]) }))
    .filter(x => x.f > 0)
    .sort((a, b) => b.f - a.f || a.i - b.i)
    .map(x => ({ ...x.s, fuerza: x.f }))
}

/**
 * De quién es un arranque que no salió. Entradas (todo lo que la página dijo al terminar la espera):
 *   cinco     ms desde el toque a 5 s de reproducción (null = nunca) · umbral ms · audio (¿con sonido?)
 *   ses       estadoSesion(): agotado, aviso, mensaje, cargando, pideToque
 *   pideToque «Toca para ver» sigue en pantalla · video.err {code,msg} · empezo (hubo un `playing`)
 * → { clase: 'ok' | 'fuente' | 'app', motivo, firme? }. `firme` = la app falló con evidencia propia (el toque real no arranca, sin audio, cuenta sin pantalla):
 *   ningún otro candidato que sirva lo borra; sin `firme` (nada arrancó y nadie dijo por qué) otra señal que sí sirve lo deja en aviso.
 */
export function clasificarIntento({ cinco = null, umbral, audio = true, ses = null, pideToque = false, video = null, empezo = false, agotadoPagina = false, preguntaIdioma = false, bloqueo = null } = {}) {
  const dentro = cinco != null && cinco <= umbral
  if (dentro) return audio ? { clase: 'ok', motivo: null } : { clase: 'app', firme: true, motivo: 'el video avanza pero sin audio (muted, volumen 0 o sin bytes de audio decodificados)' }
  const seg = ms => `${Math.round(ms / 100) / 10} s`
  if (bloqueo) return { clase: 'app', firme: true, motivo: `la app dice que la cuenta de prueba no tiene pantalla libre («${bloqueo}»): una sesión anterior no se soltó` }
  if (pideToque || ses?.pideToque) return { clase: 'app', firme: true, motivo: 'tras un toque táctil real la app sigue mostrando «Toca para ver»: Safari negó el play() dentro del gesto' }
  if (preguntaIdioma) return { clase: 'fuente', motivo: 'la app preguntó si seguir en otro idioma: el que se pidió no respondió' }
  if (ses?.agotado || agotadoPagina) return { clase: 'fuente', motivo: `la app agotó todas las opciones («${ses?.aviso ?? 'No disponible'}»): la señal no respondió` }
  if (video?.err) return { clase: 'fuente', motivo: `Safari no pudo reproducir la señal (MEDIA_ERR ${video.err.code}${video.err.msg ? `: ${video.err.msg}` : ''})` }
  if (ses?.cargando && ses?.mensaje) return { clase: 'fuente', motivo: `la app seguía probando opciones («${ses.mensaje}») cuando se acabó el plazo: señal lenta o caída` }
  if (cinco != null) return { clase: 'app', motivo: `llegó a 5 s de video a los ${seg(cinco)} (umbral ${seg(umbral)}) sin que la app avisara de ninguna opción fallida` }
  if (!empezo) return { clase: 'app', motivo: `el video no empezó a reproducir en ${seg(umbral)} y la app no dio ni error ni aviso${ses?.cargando ? ' (seguía en «Cargando»)' : ''}` }
  return { clase: 'app', motivo: 'empezó a reproducir pero no llegó a 5 s de avance' }
}

/**
 * Tras arrancar, ¿el tiempo avanza de verdad? `saltos` = veces que currentTime retrocedió más de 1 s; `ritmo` = segundos de video por
 * segundo real (≈1). Un 24/7 que se repite es un fallo de la app (el bucle del 29-dic); en vivo y en una serie solo un aviso. Que se
 * pare tras los 5 s es de la señal (`quien: 'fuente'`).
 */
export function juzgarSostenido({ reproducidoS, saltos = [], ritmo = null, minS, es247 = false }) {
  if (saltos.length) {
    const s = saltos[0]
    const msj = `el tiempo retrocedió ${saltos.length} vez/veces (de ${s.de} s a ${s.a} s a los ${Math.round(s.msDesdeBase / 100) / 10} s): el video se repite`
    return es247 ? { estado: 'fallo', quien: 'app', mensaje: msj } : { estado: 'aviso', mensaje: `${msj} (en una señal en vivo puede ser un salto de la línea de tiempo del propio canal y no una repetición)` }
  }
  // Llegó a 5 s y se paró: la señal es inestable (se corta), no una repetición de la app.
  if (reproducidoS < minS) return { estado: 'fallo', quien: 'fuente', mensaje: `el video llegó a 5 s pero no se mantuvo: solo ${reproducidoS} s de reproducción en la observación (mínimo ${minS} s): la señal se corta` }
  if (ritmo != null && ritmo < 0.5) return { estado: 'aviso', mensaje: `el video avanza a ${ritmo}× el tiempo real: va a trompicones` }
  if (ritmo != null && ritmo > 1.6) return { estado: 'aviso', mensaje: `el video avanza a ${ritmo}× el tiempo real: más rápido que la hora` }
  return { estado: 'ok', mensaje: null }
}

/** Texto corto de los candidatos que no sirvieron (para el detalle y el mensaje del paso). */
export const textoOmitidos = om => om.map(o => `${o.nombre} → ${o.clase}: ${o.motivo}`).join(' · ')

/**
 * Con todos los candidatos intentados, qué dice el paso. `intentos` = [{ nombre, clase: 'ok'|'fuente'|'app', motivo, aviso? }] en el orden en
 * que se probaron (el primero 'ok' gana y es el último). `aviso` = el candidato que sirvió lo hizo con un tropiezo (pregunta de
 * idioma, 24/7 que retrocede…).
 *   · gana uno y antes solo hubo fuentes caídas → ok (queda dicho cuáles se saltaron);
 *   · gana uno pero antes alguno falló SIN explicación de la fuente → aviso (puede ser de la app o de esa señal);
 *   · nadie gana y alguno falló por la app → fallo; nadie gana y todos fueron la fuente → aviso («no es un fallo de la app»).
 */
export function decidirCandidatos(intentos) {
  const ganador = intentos.find(i => i.clase === 'ok') ?? null
  const antes = ganador ? intentos.slice(0, intentos.indexOf(ganador)) : intentos
  const deLaFuente = antes.filter(i => i.clase === 'fuente'), deLaApp = antes.filter(i => i.clase === 'app')
  const firme = intentos.find(i => i.clase === 'app' && i.firme)
  // Una evidencia firme de la app (el 24/7 que se repite, el toque que no arranca, sin audio) no se compensa con otra señal que sí sirvió.
  if (firme) return { estado: 'fallo', mensaje: `${firme.nombre}: ${firme.motivo}${ganador ? ` (otra señal sí sirvió: «${ganador.nombre}»)` : ''}`, ganador, omitidos: antes }
  if (ganador) {
    if (ganador.aviso) return { estado: 'aviso', mensaje: ganador.aviso, ganador, omitidos: antes }
    if (deLaApp.length) return { estado: 'aviso', mensaje: `sirvió «${ganador.nombre}», pero antes ${deLaApp.length === 1 ? 'falló' : 'fallaron'} sin que la fuente lo explicara (¿la app o esa señal?): ${textoOmitidos(deLaApp)}`, ganador, omitidos: antes }
    return { estado: 'ok', mensaje: null, ganador, omitidos: deLaFuente }
  }
  if (!intentos.length) return { estado: 'fallo', mensaje: 'no había ningún candidato que probar', ganador: null, omitidos: [] }
  if (deLaApp.length) return { estado: 'fallo', mensaje: `${deLaApp[0].nombre}: ${deLaApp[0].motivo}${intentos.length > 1 ? ` (se probaron ${intentos.length}: ${textoOmitidos(intentos)})` : ''}`, ganador: null, omitidos: intentos }
  return { estado: 'aviso', mensaje: `ninguna de las ${intentos.length} señales probadas respondió (es de la fuente, no de la app): ${textoOmitidos(intentos)}`, ganador: null, omitidos: intentos }
}
