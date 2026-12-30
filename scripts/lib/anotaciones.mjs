// Anotaciones de GitHub (`::notice::` / `::warning::` / `::error::`) con el diagnóstico de la corrida.
//
// Por qué: el repositorio es público y sus anotaciones se leen por la API pública SIN iniciar sesión
// (GET /repos/{dueño}/{repo}/check-runs/{id}/annotations); los registros del job, no. Así que lo esencial para saber qué
// pasó tiene que caber aquí: veredicto, pasos con su tiempo, arranque y estado del <video> y el error exacto.
//
// GitHub admite 10 anotaciones de cada nivel por paso: esto emite 6 como mucho (con la de WebDriverAgent y la de la subida, 8 por corrida). Todo pasa por el filtro de secretos y,
// además, se tapan las direcciones que no sean locales (un error puede traer la URL de un vídeo con su token).
import { limpiar } from './limpiar.mjs'
import { SIMBOLO, estadoDe } from './estados.mjs'

export const MAX_ANOTACIONES = 7
export const MAX_TEXTO = 900

const escDatos = s => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')
const escProp = s => escDatos(s).replace(/:/g, '%3A').replace(/,/g, '%2C')
const seg = ms => (ms == null ? '—' : `${Math.round(ms / 100) / 10} s`)
const viaSesion = i => (i.via === 'propio' ? 'WDA lanzado por el guion' : i.prebuilt ? 'Appium con WDA precompilado' : 'Appium compilando WDA')

/** Cada intento de lanzar WDA que no llegó: cómo acabó, hasta qué hito llegó (segundo) y las líneas de xcodebuild que no repiten el motivo. */
function lineasWda(intentos) {
  return intentos.flatMap((i, k) => {
    const igual = k > 0 && intentos[k - 1].motivo === i.motivo
    const hitos = i.hitos && Object.keys(i.hitos).length ? ` · hitos ${Object.entries(i.hitos).map(([h, s]) => `${h} ${s} s`).join(', ')}` : ''
    const extra = (i.lineas || []).filter(l => !i.motivo || !l.includes(String(i.motivo).slice(0, 60))).slice(-2).map(l => `   ${l.slice(0, 200)}`)
    return [`WDA #${i.n} ${i.fin} en ${seg(i.ms)}${i.extendido ? ' (con prórroga)' : ''}${hitos}: ${igual ? 'igual que el anterior' : i.motivo ?? ''}`, ...extra]
  })
}

/**
 * Junta las líneas seguidas que dicen lo mismo (sin la hora): el 29-dic las 12 últimas del registro eran «connect ECONNREFUSED
 * 127.0.0.1:8100» y tapaban la que importaba («Failed to initialize for UI testing»).
 */
export function compactar(lineas) {
  const sinHora = l => String(l).replace(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d:\d+\s*/, '')
  const out = []
  for (const l of lineas) {
    const k = sinHora(l)
    const u = out[out.length - 1]
    if (u && u.k === k) { u.n++; continue }
    out.push({ l, k, n: 1 })
  }
  return out.map(x => (x.n > 1 ? `${x.l} (×${x.n})` : x.l))
}

/** Tapa las URL que no son de esta máquina (127.0.0.1 / localhost se quedan: dicen qué petición a Appium falló). */
export const taparUrls = t => String(t).replace(/\b(?:https?|wss?):\/\/[^\s"'<>)\]]+/gi, u => (/^\w+:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(u) ? u : '<url>'))

/** Texto seguro para publicar: sin secretos, sin URL ajenas y recortado. */
export function seguro(texto, secretos, max = MAX_TEXTO) {
  const t = taparUrls(limpiar(String(texto ?? ''), secretos))
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

/** Un comando de flujo de GitHub ya escapado. */
export function comando(nivel, titulo, texto, secretos = []) {
  return `::${nivel} title=${escProp(seguro(titulo, secretos, 120))}::${escDatos(seguro(texto, secretos))}`
}

function lineaVideo(p) {
  const d = p.detalle
  if (!d) return `${p.nombre}: sin medidas (${p.error ? 'falló antes de medir' : '—'})`
  const f = d.final || {}
  const err = f.err ? `${f.err.code}${f.err.msg ? ` «${f.err.msg}»` : ''}` : '-'
  return [
    `${SIMBOLO[estadoDe(p)] || '✖'} «${d.pelicula ?? '?'}»: primer avance ${d.primerAvanceMs ?? 'nunca'} ms, 5 s de video a ${d.cincoSegundosMs ?? 'nunca'} ms${d.umbralMs ? ` (umbral ${d.umbralMs / 1000} s)` : ''}${d.medida ? `, medido en ${d.medida}` : ''}, gesto ${d.gesto ?? '?'}${d.aToquesParaVer ? `, ${d.aToquesParaVer} «toca para ver»` : ''}`,
    `  <video> readyState=${f.rs ?? '?'} networkState=${f.ns ?? '?'} error=${err} currentTime=${f.t ?? '?'} pausado=${f.pausado ?? '?'} ${f.formato ?? '?'} ${f.ancho ?? '?'}×${f.alto ?? '?'} buffer=${f.buf ?? '?'}`,
    ...(d.pregunta ? [`  pregunta de idioma a los ${d.pregunta.ms ?? '?'} ms («${d.pregunta.texto || '?'}»): contestó ${d.pregunta.eleccion ?? '—'}${d.pregunta.respuestaMs != null ? ` a los ${d.pregunta.respuestaMs} ms` : ''}${d.pregunta.otraVez ? ', y volvió a salir' : ''}`] : []),
    `  audio: ${d.audio ? 'sí' : 'NO'}${d.audioVerificable ? '' : ' (no verificable)'} muted=${f.muted ?? '?'} volumen=${f.vol ?? '?'} bytesAudio=${f.bytesAudio ?? '?'}${d.fuente ? ` · fuente ${d.fuente.web ? 'web' : 'torrent'} ${d.fuente.proveedor ?? ''}` : ''}`,
  ].join('\n')
}

/** Los pasos de series, TV en vivo y canales 24/7 (pasos-contenidos.mjs): los que abren contenido y miden su avance. */
export const esPasoDeContenido = p => /^(serie: |TV en vivo: |canal 24\/7: )/.test(p.nombre) && !/^serie: elegir/.test(p.nombre)

function lineaContenido(p) {
  const d = p.detalle
  if (!d) return `${SIMBOLO[estadoDe(p)] || '✖'} ${p.n}. ${p.nombre}: sin medidas (${p.error ? 'falló antes de medir' : '—'})`
  const f = d.final || {}, o = d.observado
  const err = f.err ? `${f.err.code}${f.err.msg ? ` «${f.err.msg}»` : ''}` : '-'
  return [
    `${SIMBOLO[estadoDe(p)] || '✖'} ${p.n}. «${d.nombre ?? '?'}»: primer avance ${d.primerAvanceMs ?? 'nunca'} ms, 5 s de reproducción a ${d.cincoSegundosMs ?? 'nunca'} ms${d.umbralMs ? ` (umbral ${d.umbralMs / 1000} s)` : ''}, gesto ${d.gesto ?? '?'}${d.capituloAbierto ? `, capítulo ${d.capituloAbierto.capitulo} (esperado ${d.capituloAbierto.esperado})` : ''}`,
    `  <video> readyState=${f.rs ?? '?'} networkState=${f.ns ?? '?'} error=${err} currentTime=${f.t ?? '?'} pausado=${f.pausado ?? '?'} ${f.formato ?? '?'} ${f.ancho ?? '?'}×${f.alto ?? '?'} · audio ${d.audio ? 'sí' : 'NO'}${d.audioVerificable ? '' : ' (no verificable)'}${d.sesion?.stream ? ` · emisión «${d.sesion.stream}»` : ''}`,
    ...(o ? [`  observado: ${o.reproducidoS} s de video en ${o.paredS ?? '?'} s reales (ritmo ${o.ritmo ?? '?'}×), ${o.saltos?.length ?? 0} salto(s) atrás${o.saltos?.length ? ` (${o.saltos.slice(0, 2).map(x => `${x.de}→${x.a} s`).join(', ')})` : ''}, ${o.seeks ?? 0} seek(s)`] : []),
    ...((d.candidatos || []).filter(c => c.clase !== 'ok').slice(0, 3).map(c => `  saltado «${c.nombre}» (${c.clase === 'fuente' ? 'la fuente' : 'sin explicación de la fuente'}): ${String(c.motivo ?? '').slice(0, 160)}`)),
  ].join('\n')
}

/**
 * Las anotaciones de una corrida, a partir de `resultado.json` (R). Devuelve las líneas listas para imprimir.
 * `secretos`: lo que no puede salir (cuenta de prueba, dirección de CZ Play).
 */
export function anotaciones(R, secretos = []) {
  const ok = R.veredicto === 'OK'
  const parcial = R.veredicto === 'PARCIAL'
  const out = []
  const sim = R.simulador || {}
  const ses = R.sesion || {}
  const wda = R.wda ? `${R.wda.estado}${R.wda.ms != null ? ` ${seg(R.wda.ms)}` : ''}${R.wda.motivo ? ` (${R.wda.motivo})` : ''}` : 'sin datos'
  const giroNoVerificable = (R.pasos || []).some(p => estadoDe(p) === 'no_verificable' && /girar|vertical/.test(p.nombre))
  const sinTiempo = (R.pasos || []).filter(p => estadoDe(p) === 'saltado' && /sin tiempo/.test(p.error || '')).length
  const conAviso = (R.pasos || []).filter(p => estadoDe(p) === 'aviso').length
  const porque = [conAviso && `${conAviso} paso${conAviso > 1 ? 's' : ''} con aviso`, giroNoVerificable && 'giro no verificable en este simulador', sinTiempo && `${sinTiempo} paso${sinTiempo > 1 ? 's' : ''} sin tiempo`].filter(Boolean).join(', ')
  out.push(comando(ok ? 'notice' : parcial ? 'warning' : 'error', `iPhone: ${R.veredicto}${parcial && porque ? ` (${porque})` : ''}`, [
    `${R.veredicto} · ${sim.dispositivo || 'iPhone'} · iOS ${sim.ios || '?'} · ${R.duracionS ?? '?'} s · ${R.ejecucion?.runner || 'runner ?'} · commit ${R.ejecucion?.sha || '?'}`,
    `WebDriverAgent antes de la sesión: ${wda}`,
    `sesión de Appium: ${ses.ms != null ? seg(ses.ms) : '—'}${ses.intentos ? ` · intentos: ${ses.intentos.map(i => `${viaSesion(i)} ${seg(i.ms)}${i.error ? ' ✖' : ' ✔'}`).join(', ')}` : ''}`,
    R.wdaArranque ? `arranque de WDA: ${R.wdaArranque.resumen}` : null,
    R.entorno?.xcode ? `${R.entorno.xcode}${R.entorno.instalados?.length ? ` · instalados: ${R.entorno.instalados.join(' ')}` : ''}` : null,
    R.tiempo || R.umbralArranque ? `tope del recorrido ${R.tiempo?.topeRecorridoS ?? '?'} s (${R.tiempo?.por ?? '?'}) · umbral de arranque ${R.umbralArranque?.s ?? '?'} s (${R.umbralArranque?.motivo ?? '?'})${R.tiempo?.simuladorLento ? ' · simulador lento (Intel)' : ''}` : null,
    R.navegador ? `Safari: HLS nativo ${R.navegador.hlsNativo ? `«${R.navegador.hlsNativo}»` : 'NO'} · viewport ${R.navegador.viewport ? JSON.stringify(R.navegador.viewport) : '?'}` : null,
  ].filter(Boolean).join('\n'), secretos))

  if (R.pasos?.length) {
    const linea = p => {
      const e = estadoDe(p)
      return `${SIMBOLO[e] || '✖'} ${p.n}. ${p.nombre} · ${seg(p.ms)}${e === 'ok' ? '' : ` · ${e.replace('_', ' ')}${e === 'saltado' && p.error ? `: ${String(p.error).slice(0, 110)}` : ''}`}`
    }
    out.push(comando(ok ? 'notice' : 'warning', 'Pasos', R.pasos.map(linea).join('\n'), secretos))
  }

  const vers = (R.pasos || []).filter(p => /^Ver/.test(p.nombre))
  if (vers.length) out.push(comando(vers.every(p => p.ok) ? 'notice' : vers.some(p => estadoDe(p) === 'fallo') ? 'error' : 'warning', 'Video', vers.map(lineaVideo).join('\n'), secretos))

  const contenidos = (R.pasos || []).filter(esPasoDeContenido)
  if (contenidos.length) out.push(comando(contenidos.every(p => p.ok) ? 'notice' : contenidos.some(p => estadoDe(p) === 'fallo') ? 'error' : 'warning', 'Series, TV en vivo y 24/7', [R.contenidos?.series ? `series probadas: ${R.contenidos.series.probadas?.map(x => `${x.titulo} ${(x.estados || []).join('/') || x.motivo || '?'}`).join(' · ')}` : null, ...contenidos.map(lineaContenido)].filter(Boolean).join('\n'), secretos))

  if (!ok) {
    // Primero lo que falló de verdad; luego lo que el simulador no pudo comprobar (con los intentos de giro).
    const malos = (R.pasos || []).filter(p => estadoDe(p) === 'fallo' || estadoDe(p) === 'en curso')
    const avisos = (R.pasos || []).filter(p => estadoDe(p) === 'aviso')
    const noVer = (R.pasos || []).filter(p => estadoDe(p) === 'no_verificable')
    const giro = ['horizontal', 'vertical'].map(k => R.giro?.[k]).filter(g => g?.intentos?.length && !g.girado)
      .map(g => `giro a ${g.objetivo}: ${g.intentos.map(i => `${i.metodo}${i.pausado ? ' (en pausa)' : ''} → ${i.error ? String(i.error).slice(0, 140) : 'WDA ok'} en ${seg(i.ms)}, página ${i.paginaGiro ? 'giró' : i.lecturas ? 'no giró' : 'no contestó'}`).join(' | ')}${g.ajustes ? ` · ${g.ajustes}` : ''}`)
    const texto = [
      ...malos.slice(0, 3).map(p => `✖ ${p.n}. ${p.nombre}${p.ms != null ? ` (${seg(p.ms)})` : ''}: ${p.error ?? 'sin terminar'}`),
      ...avisos.slice(0, 2).map(p => `! ${p.n}. ${p.nombre}${p.ms != null ? ` (${seg(p.ms)})` : ''}: ${String(p.error ?? '').slice(0, 300)}`),
      ...noVer.slice(0, 2).map(p => `? ${p.n}. ${p.nombre}${p.ms != null ? ` (${seg(p.ms)})` : ''}: ${String(p.error ?? '').slice(0, 260)}`),
      ...giro,
      ...(R.pasos || []).filter(p => estadoDe(p) === 'saltado').slice(0, 4).map(p => `⤼ ${p.n}. ${p.nombre}: ${String(p.error ?? '').slice(0, 120)}`),
      // Si la sesión se intentó dos veces, el primer error (con WDA precompilado) también cuenta: el paso solo guarda el último.
      ...((R.sesion?.intentos?.length > 1) ? R.sesion.intentos.filter(i => i.error).slice(0, -1).map(i => `sesión ${viaSesion(i)}: ${i.error}`) : []),
      // Cada intento de lanzar WDA que no llegó, con las líneas de xcodebuild que lo explican.
      ...(R.wdaArranque && !R.wdaArranque.ok ? lineasWda(R.wdaArranque.intentos || []) : []),
      R.error ? `general: ${R.error}` : null,
    ].filter(Boolean).join('\n')
    out.push(comando(parcial ? 'warning' : 'error', parcial ? (avisos.length ? 'Con aviso' : 'No verificable') : 'Error', texto || 'sin detalle (mira veredicto)', secretos))
  }

  if (R.capturasFallidas?.length) {
    out.push(comando('warning', 'Capturas', R.capturasFallidas.slice(0, 5).map(c => `${c.nombre}: ${c.motivo}${c.estadoSimulador ? ` · simulador ${c.estadoSimulador}` : ''}${c.respaldo ? ` · respaldo WebDriver: ${c.respaldo}` : ''}${c.cambio ? ` · ${c.cambio}` : ''}`).join('\n'), secretos))
  }

  if (!ok && R.appiumCola?.length) {
    // Solo lo que explica un fallo, y sin tiras largas (llaves, identificadores de sesión).
    const utiles = R.appiumCola.filter(l => /error|fail|exception|timed? ?out|xcodebuild|WebDriverAgent|WDA|unable|cannot|could not|refused|orientation|rotation/i.test(l))
    const cola = compactar(utiles.length ? utiles : R.appiumCola).slice(-12).map(l => l.replace(/[A-Za-z0-9+/_=-]{40,}/g, '…').slice(0, 220))
    out.push(comando('warning', 'Appium (final del registro)', cola.join('\n'), secretos))
  }
  return out.slice(0, MAX_ANOTACIONES)
}
