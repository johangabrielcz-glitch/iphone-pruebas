// Los pasos de series, TV en vivo y canales 24/7 del recorrido (30-dic, a pedido de Johan: «en iPhone está bien una película, ¿pero
// y una serie? ¿Canales de TV? ¿Los 24/7?»). Van después de las dos películas y antes del cierre.
//
// Cada contenido se abre con un TOQUE TÁCTIL REAL sobre lo que toca una persona (la tarjeta del capítulo en la ficha, la fila del
// canal en «TV en vivo», el botón «Siguiente capítulo» del reproductor), porque la regla del gesto de iPhone (play() con sonido solo
// dentro de un toque) es justo lo que esta prueba existe para comprobar. Lo que se mide viene de la propia página (pagina.mjs
// marcarAvance): 5 s de REPRODUCCIÓN desde el primer `playing`, no currentTime absoluto (un canal en vivo no empieza en 0).
//
// Si una señal cae por la fuente (la app agotó sus opciones, Safari no puede decodificarla, la app seguía probando otras), el paso
// lo dice y prueba otra: `contenidos.mjs` decide de quién es cada fallo.
import * as P from './pagina.mjs'
import { elegirRespuesta, juzgarArranque } from './arranque.mjs'
import {
  CANALES_247_PREFERIDOS, CANALES_TV_PREFERIDOS, ESPN_LATAM_PREFERIDOS, ESPN_MINIMO, ESPN_ROTULOS, SERIES_PREFERIDAS, clasificarIntento, decidirCandidatos, elegirParCapitulos, fuerzaPar,
  juzgarSostenido, ordenarPorPreferencia, ordenarSeriesProbadas, textoOmitidos,
} from './contenidos.mjs'

const dormir = ms => new Promise(r => setTimeout(r, ms))
/** Cuánto duran los controles del reproductor sostenidos por la prueba (la app los esconde a los 4 s; un toque de Appium tardó hasta 20 s). */
const SOSTENER_MS = 60_000

/**
 * `h` = lo que el recorrido ya tiene hecho: { esperar, tocar, volver, quitarGlobo, noVerificable, saltado }.
 * Devuelve el resumen para `R.contenidos`.
 */
export async function pasosContenidos(ctx, h) {
  const { s, cfg, R, paso, captura, guardar } = ctx
  const log = ctx.log || (() => {})
  const { esperar, tocar, volver, quitarGlobo, noVerificable, saltado } = h
  const lento = !!cfg.simLento
  const umbral = cfg.umbralArranqueMs || 30_000
  const umbralS = Math.round(umbral / 1000)
  const seg = ms => (ms == null ? '—' : `${Math.round(ms / 100) / 10} s`)
  const info = (R.contenidos = {})

  /** Cierra lo que haya abierto, para pasar a otro candidato sin dejar el reproductor encima. */
  const cerrar = async () => {
    await s.js(P.cerrarYSalir).catch(() => {})
    await esperar(s, () => !window.__cz.ctl.ver.value && !window.__cz.ctl.espera.value, { ms: 5_000, cada: 300 })
    await dormir(400)
  }

  /**
   * Saca el control del reproductor (los controles se esconden a los 4 s; se tocan fuera del centro, como en «Volver») y lo toca.
   * El reloj de la medición (P.marcarAvance) se arranca justo antes del toque que de verdad cuenta.
   */
  const tocarControl = async (css, { efecto, args = [], intentos = 5 }) => {
    const rastro = []
    for (let i = 1; i <= intentos; i++) {
      if (s.corte?.()) break
      const r = { n: i }
      rastro.push(r)
      if (!(await s.js(c => !!document.querySelector(c), css).catch(() => false))) {
        r.punto = await s.js(P.marcarPuntoLibre, 'punto').catch(() => null)
        // Los controles se esconden a los 4 s y el toque de Appium en el simulador lento tarda más que eso (ver P.sostenerControles).
        await s.js(P.sostenerControles, true, SOSTENER_MS).catch(() => {})
        try {
          try { await s.click(await s.elemento('[data-jt="punto"]')); r.toquePunto = 'ok' } catch (e) { r.toquePunto = String(e?.message ?? e).slice(0, 100) }
          r.controles = !!(await esperar(s, c => !!document.querySelector(c), { ms: 3_000, cada: 250, args: [css] }))
          // Que la app haya programado ya su temporizador de esconder (lo hace en un efecto, después de pintar) antes de soltar.
          if (r.controles) await esperar(s, P.controlesSostenidos, { ms: 1_500, cada: 150 })
        } finally {
          r.sostenidos = await s.js(P.sostenerControles, false).catch(() => null)
        }
        if (!r.controles) continue
      }
      await s.js(P.marcarAvance).catch(() => {})
      try { await s.click(await s.elemento(css)); r.toque = 'ok' } catch (e) { r.toque = String(e?.message ?? e).slice(0, 100); continue }
      if (await esperar(s, efecto, { ms: 6_000, args })) { await s.js(P.quitarPuntoLibre).catch(() => {}); return { gesto: 'nativo', intentos: rastro } }
    }
    // Último recurso: un click por JavaScript con el botón en pantalla (queda como aviso: el toque táctil no lo abrió).
    if (await s.js(c => !!document.querySelector(c), css).catch(() => false)) {
      await s.js(P.marcarAvance).catch(() => {})
      await s.js(c => { const b = document.querySelector(c); if (b) b.click() }, css).catch(() => {})
      if (await esperar(s, efecto, { ms: 6_000, args })) { await s.js(P.quitarPuntoLibre).catch(() => {}); return { gesto: 'js', intentos: rastro } }
    }
    await s.js(P.quitarPuntoLibre).catch(() => {})
    return { gesto: null, intentos: rastro }
  }

  /**
   * Del toque (o de la orden que lo da) hasta que el video lleva 5 s reproduciéndose: la misma regla del paso de las películas, con la
   * medida de pagina.marcarAvance. `observarS` > 0 (24/7 y TV): sigue mirando hasta ese tiempo de reproducción y juzga que avance a
   * ritmo real y no se repita. → { clase: 'ok'|'fuente'|'app', motivo, aviso, m }
   */
  const medir = async ({ etiqueta, nombre, hacerToque, observarS = 0, es247 = false }) => {
    await s.js(P.marcarAvance).catch(() => {})
    const t0 = Date.now()
    const toque = await hacerToque()
    const gesto = toque && typeof toque === 'object' ? toque.gesto : toque
    const m = { nombre, gesto, umbralMs: umbral }
    if (toque && typeof toque === 'object') m.intentosToque = toque.intentos
    if (!gesto) return { clase: 'app', motivo: 'el toque no abrió el contenido ni con toque táctil ni con JavaScript', m }
    const margen = Math.max(45_000, umbral + 15_000)
    let fin = t0 + margen
    const serie = []
    let aToques = 0, pregunta = null, v = null, ses = null, a = null, ver = null
    while (Date.now() < fin) {
      if (s.corte?.()) break
      ;[v, ses, a, ver] = await Promise.all([s.js(P.video).catch(() => null), s.js(P.estadoSesion).catch(() => null), s.js(P.leerAvance).catch(() => null), s.js(P.estadoVer).catch(() => null)])
      const ms = Date.now() - t0
      if (v) serie.push({ ms, t: v.t, p: v.pausado, rs: v.rs, ns: v.ns, e: v.err ? v.err.code : 0, w: v.ancho })
      if (a?.cinco != null) break
      if (ver?.pideToque && aToques < 2) { aToques++; await captura(`${etiqueta}-toca-para-ver`); await s.js(P.marcarCss, '[data-prueba="toca-para-ver"]', 'toca'); await tocar(s, '[data-jt="toca"]').catch(() => {}) }
      if (ses?.agotado) break
      if (ver?.pregunta) {
        if (!pregunta) {
          pregunta = { msSondeo: ms, texto: ver.pregunta.texto, pregunta: ver.pregunta.pregunta, opciones: ver.pregunta.opciones, eleccion: elegirRespuesta(ver.pregunta.opciones), gesto: null }
          log(`  pregunta de idioma a los ${ms} ms: «${pregunta.texto}» → ${pregunta.eleccion ?? 'sin respuesta posible'}`)
          await captura(`${etiqueta}-pregunta-idioma`)
          if (!pregunta.eleccion) break
          await s.js(P.marcarRespuestaAvance).catch(() => {})
          pregunta.gesto = await tocar(s, `[data-prueba="idioma-${pregunta.eleccion.toLowerCase()}"]`, { efecto: () => !document.querySelector('[data-prueba="pregunta-idioma"]'), ms: 6_000 })
            .catch(e => { pregunta.errorRespuesta = String(e?.message ?? e).slice(0, 160); return null })
          pregunta.respondidaSondeoMs = Date.now() - t0
          if (!pregunta.gesto) break
          fin = Math.max(fin, Date.now() + margen)
          continue
        }
        pregunta.otraVez = ms
        await captura(`${etiqueta}-pregunta-otra-vez`)
        break
      }
      await dormir(1000)
    }
    v = await s.js(P.video).catch(() => v)
    ses = await s.js(P.estadoSesion).catch(() => ses)
    ver = await s.js(P.estadoVer).catch(() => ver)
    a = (await s.js(P.leerAvance).catch(() => null)) || a
    const cinco = a?.cinco ?? null
    const audioVerificable = v?.bytesAudio != null
    const audio = !!v && !v.muted && v.vol > 0 && (!audioVerificable || v.bytesAudio > 0)
    Object.assign(m, { primerAvanceMs: a?.primer ?? null, cincoSegundosMs: cinco, medida: a ? `página (desde el ${a.desde})` : 'sin medida', reproducidoS: a?.reproducidoS ?? 0, avance: a ? { base: a.base, tUltimo: a.tUltimo, saltos: a.saltos, adelantos: a.adelantos, seeks: a.seeks, muestras: a.muestras } : null, final: v, sesion: ses, audio, audioVerificable, estadoVer: ver, serie: serie.slice(-40) })
    if (pregunta) m.pregunta = { ms: a?.pregunta ?? pregunta.msSondeo, texto: pregunta.texto, opciones: pregunta.opciones, eleccion: pregunta.eleccion, gesto: pregunta.gesto, respuestaMs: pregunta.gesto ? (a?.respuesta ?? pregunta.respondidaSondeoMs) : null, otraVez: pregunta.otraVez ?? null, errorRespuesta: pregunta.errorRespuesta ?? null }
    const clasif = clasificarIntento({ cinco, umbral, audio, ses, pideToque: !!ver?.pideToque, video: v, empezo: !!a?.empezo, agotadoPagina: !!ver?.agotado, preguntaIdioma: !!pregunta && cinco == null, bloqueo: ver?.bloqueo ?? null })
    await captura(clasif.clase === 'ok' ? `${etiqueta}-reproduciendo` : `${etiqueta}-sin-arrancar`)
    if (clasif.clase !== 'ok') return { ...clasif, m }
    let aviso = null
    if (pregunta) {
      const j = juzgarArranque({ cinco, umbral, pregunta: m.pregunta.ms, respuesta: m.pregunta.respuestaMs, eleccion: pregunta.eleccion, textoPregunta: pregunta.texto, otraVez: !!pregunta.otraVez, audio })
      if (j.estado === 'fallo') return { clase: 'fuente', motivo: j.mensaje, m }
      aviso = j.mensaje
    }
    if (toque && typeof toque === 'object' && gesto === 'js') aviso = `${aviso ? aviso + ' · ' : ''}el toque táctil no abrió el contenido; solo un click por JavaScript`
    // Sigue mirando: el tiempo tiene que avanzar a ritmo real y sin repetirse.
    if (observarS > 0) {
      const hasta = Date.now() + (observarS * 1.7 + 8) * 1000
      while (Date.now() < hasta) {
        if (s.corte?.()) break
        a = (await s.js(P.leerAvance).catch(() => null)) || a
        if (a && a.reproducidoS >= observarS) break
        await dormir(1000)
      }
      v = await s.js(P.video).catch(() => v)
      // Un reajuste del punto al arrancar (antes de los 5 s) se apunta pero no se juzga; lo que retrocede después sí.
      const saltos = (a?.saltos ?? []).filter(x => x.despuesDeCinco), saltosInicio = (a?.saltos ?? []).filter(x => !x.despuesDeCinco)
      m.observado = { reproducidoS: a?.reproducidoS ?? 0, paredS: a?.paredS ?? null, ritmo: a?.ritmo ?? null, saltos, saltosInicio, adelantos: a?.adelantos ?? 0, seeks: a?.seeks ?? 0, muestras: a?.muestras ?? [], tFinal: v?.t ?? null }
      const j = juzgarSostenido({ reproducidoS: a?.reproducidoS ?? 0, saltos, ritmo: a?.ritmo ?? null, minS: Math.min(observarS, 10), es247 })
      if (j.estado === 'fallo') return { clase: j.quien === 'fuente' ? 'fuente' : 'app', firme: j.quien !== 'fuente', motivo: j.mensaje, m }
      if (j.estado === 'aviso') aviso = `${aviso ? aviso + ' · ' : ''}${j.mensaje}`
    }
    return { clase: 'ok', motivo: null, aviso, m }
  }

  /** Junta lo que dejaron los candidatos para el detalle del paso. */
  // Lo del candidato que sirvió va al nivel de arriba; de los que no, lo justo para entender por qué (series de t, avance y estado de la sesión).
  const resumenIntento = m => m && { cincoSegundosMs: m.cincoSegundosMs, primerAvanceMs: m.primerAvanceMs, reproducidoS: m.reproducidoS, avance: m.avance, sesion: m.sesion, final: m.final && { t: m.final.t, rs: m.final.rs, ns: m.final.ns, err: m.final.err, pausado: m.final.pausado, ancho: m.final.ancho }, serie: m.serie?.slice(-14), observado: m.observado && { ...m.observado, muestras: undefined } }
  const detalle = (d, intentos) => ({ ...(d.ganador ? d.ganador.m : {}), candidatos: intentos.map(i => ({ nombre: i.nombre, clase: i.clase, motivo: i.motivo, aviso: i.aviso ?? undefined, ...(i.clase !== 'ok' ? { m: resumenIntento(i.m) } : {}) })) })
  const cerrarPaso = (d, intentos, textoOk) => {
    const det = detalle(d, intentos)
    if (d.estado === 'fallo') throw Object.assign(new Error(d.mensaje), { detalle: det })
    if (d.estado === 'aviso') throw Object.assign(new Error(d.mensaje), { aviso: true, detalle: det })
    if (d.omitidos?.length) det.saltadas = textoOmitidos(d.omitidos)
    return { ...det, texto: textoOk }
  }

  // ───────────────────────────── SERIE ─────────────────────────────
  const probadas = []
  let seriesBuenas = []
  await paso('elegir una serie con los capítulos 1 y 2 listos', async ctl => {
    const lista = await s.js(P.seriesCatalogo, 40)
    if (!lista.length) throw saltado('el catálogo no trajo series')
    const orden = ordenarPorPreferencia(lista, SERIES_PREFERIDAS)
    const desde = Date.now()
    for (const t of orden) {
      if (ctl.abandonado || probadas.length >= 5 || Date.now() - desde > (lento ? 220 : 130) * 1000) break
      if (probadas.filter(x => fuerzaPar(x.disp?.[0], x.disp?.[1]) >= 2).length >= 2) break
      await s.js(P.irFicha, t.id)
      const caps = await esperar(s, P.capitulosDe, { ms: 30_000, cada: 700, args: [t.id] })
      const par = caps ? elegirParCapitulos(caps) : null
      if (!par) { probadas.push({ ...t, par: null, disp: [], motivo: caps ? 'sin dos capítulos seguidos' : 'la ficha no trajo capítulos en 30 s' }); continue }
      await s.js(P.consultarCapitulos, t.id, [par.a.i, par.b.i])
      const claves = [par.a, par.b].map(c => `${t.id}:${c.t}:${c.e}`)
      const disp = await Promise.all(claves.map(k => esperar(s, P.dispDe, { ms: 40_000, cada: 800, args: [k] })))
      probadas.push({ ...t, par, disp })
    }
    seriesBuenas = ordenarSeriesProbadas(probadas)
    info.series = { probadas: probadas.map(p => ({ id: p.id, titulo: p.titulo, par: p.par && [`T${p.par.a.t}E${p.par.a.e}`, `T${p.par.b.t}E${p.par.b.e}`], estados: (p.disp || []).map(d => d && `${d.estado}/${(d.idiomas || []).join('+')}`), motivo: p.motivo })), elegidas: seriesBuenas.map(x => x.id) }
    guardar?.()
    if (!seriesBuenas.length) throw Object.assign(new Error(`ninguna de las ${probadas.length} series probadas tiene sus capítulos 1 y 2 en estado LISTA/TARDA hoy (es de la fuente, no de la app): ${probadas.map(p => `${p.titulo}: ${p.motivo ?? (p.disp || []).map(d => d?.estado ?? 'sin respuesta').join('/')}`).join(' · ')}`), { aviso: true, detalle: info.series })
    const sinLatino = seriesBuenas.filter(x => x.fuerza < 1)
    const msg = `${seriesBuenas.length} servible(s): ${seriesBuenas.map(x => `${x.titulo} T${x.par.a.t}E${x.par.a.e}+E${x.par.b.e} (fuerza ${x.fuerza})`).join(', ')}`
    if (sinLatino.length === seriesBuenas.length) throw Object.assign(new Error(`ninguna serie tiene hoy latino listo en sus capítulos 1 y 2; solo en otro idioma: ${msg}`), { aviso: true, detalle: info.series })
    return { elegidas: msg, probadas: probadas.length }
  }, { presupuestoMs: (lento ? 330 : 190) * 1000, minimoMs: 100_000 })

  let serieViva = null // { sr, claveA, claveB } la que arrancó, para el «Siguiente capítulo»
  await paso(`serie: el capítulo 1 arranca (>5 s en ≤${umbralS} s) y con audio`, async ctl => {
    if (!seriesBuenas.length) throw saltado('no hay serie elegida')
    const intentos = []
    for (const sr of seriesBuenas.slice(0, 3)) {
      if (ctl.abandonado) break
      const nombre = `${sr.titulo} T${sr.par.a.t}E${sr.par.a.e}`
      let r
      try {
        await cerrar()
        await s.js(P.irFicha, sr.id)
        await esperar(s, P.capitulosDe, { ms: 15_000, cada: 500, args: [sr.id] })
        await s.js(P.ponerTemporada, sr.id, sr.par.a.t)
        const hay = await esperar(s, P.marcarTarjetaCapitulo, { ms: 15_000, cada: 600, args: [sr.id, sr.par.a.i, 'cap'] })
        if (!hay) throw new Error(`la ficha no mostró la tarjeta del capítulo T${sr.par.a.t}E${sr.par.a.e}`)
        await dormir(500)
        await captura('serie-ficha')
        await quitarGlobo(`antes de abrir ${nombre}`)
        r = await medir({ etiqueta: 'serie-cap1', nombre, hacerToque: () => tocar(s, '[data-jt="cap"]', { efecto: P.abiertoEn, args: [sr.id, sr.par.a.i], ms: 6_000 }) })
      } catch (e) { r = { clase: 'app', motivo: String(e?.message ?? e).slice(0, 300), m: { nombre } } }
      intentos.push({ nombre, ...r })
      if (r.clase === 'ok') { serieViva = { sr } ; break }
      log(`  serie ${nombre}: ${r.clase}: ${r.motivo}`)
      await cerrar()
    }
    const d = decidirCandidatos(intentos)
    if (d.ganador) info.serie = { id: serieViva.sr.id, titulo: serieViva.sr.titulo, capitulo1: d.ganador.m.nombre, cincoSegundosMs: d.ganador.m.cincoSegundosMs }
    return cerrarPaso(d, intentos)
  }, { presupuestoMs: (lento ? 540 : 270) * 1000, minimoMs: 90_000 })

  await paso(`serie: «Siguiente capítulo» abre el capítulo 2 y arranca (>5 s en ≤${umbralS} s)`, async () => {
    if (!serieViva) throw saltado('el capítulo 1 no arrancó: no hay reproductor de serie abierto')
    const { sr } = serieViva
    const nombre = `${sr.titulo} T${sr.par.b.t}E${sr.par.b.e}`
    const ses0 = await s.js(P.estadoSesion)
    if (!ses0 || ses0.titulo !== sr.id) throw saltado(`el reproductor no tiene abierta la serie elegida (${ses0?.titulo ?? 'nada'})`)
    // El botón existe cuando hay capítulo siguiente: que no esté es un fallo de la app (lo calcula siguienteCapitulo(titulo, capitulo)).
    if (!ses0.hayCapituloSiguiente) throw Object.assign(new Error('el reproductor no ofrece «Siguiente capítulo» con otro capítulo después en la serie'), { detalle: { sesion: ses0 } })
    const SIG = 'button[aria-label="Siguiente capítulo"]'
    const r = await medir({
      etiqueta: 'serie-cap2', nombre,
      hacerToque: () => tocarControl(SIG, { efecto: (i) => { const e = window.__czSes && window.__czSes.estado; return !!e && e.capitulo === i }, args: [sr.par.b.i] }),
    })
    const sesDespues = await s.js(P.estadoSesion).catch(() => null)
    r.m.capituloAbierto = sesDespues && { capitulo: sesDespues.capitulo, esperado: sr.par.b.i, titulo: sesDespues.titulo }
    const abrio = !!r.m.gesto
    if (!abrio) throw Object.assign(new Error('«Siguiente capítulo» no cambió al capítulo siguiente tras tocarlo (el reproductor sigue en el capítulo 1)'), { detalle: r.m })
    if (r.clase === 'ok') return { ...r.m, texto: r.aviso ?? undefined }
    // El botón funcionó (abrió el capítulo 2); si la señal de ese capítulo no responde, es de la fuente.
    if (r.clase === 'fuente') throw Object.assign(new Error(`el botón abrió el capítulo 2 pero su señal no respondió (fuente, no la app): ${r.motivo}`), { aviso: true, detalle: r.m })
    throw Object.assign(new Error(r.motivo), { detalle: r.m })
  }, { presupuestoMs: (lento ? 240 : 150) * 1000, minimoMs: 60_000 })
  await paso('Volver (serie): cierra el reproductor', () => volver('serie-volver'), { presupuestoMs: (lento ? 120 : 75) * 1000, minimoMs: 30_000 })
  if (serieViva) serieViva = null

  // ───────────────────────── TV EN VIVO y 24/7 ─────────────────────────
  /** Abre «TV en vivo», busca el canal por su nombre y lo abre con un toque en su fila. → intento (clase, motivo, m) */
  const intentarCanal = async (c, { etiqueta, observarS, es247, esperaListaMs = 60_000, faltaEsDeLaApp = false }) => {
    const nombre = c.nombre || c.id
    try {
      await cerrar()
      await s.js(() => { const e = window.__cz.e; if (e.actual !== 'live') e.ir('live'); return true })
      const tiene = await esperar(s, P.tieneCanal, { ms: esperaListaMs, cada: 1000, args: [c.id] })
      // Un canal que el catálogo del addon trae pero la PWA no muestra es un HALLAZGO (de la app o de su filtro), no una señal caída.
      if (!tiene) return faltaEsDeLaApp
        ? { clase: 'app', motivo: `HALLAZGO: la PWA no muestra «${nombre}» en su lista de «TV en vivo» (el catálogo del addon sí lo trae)`, m: { nombre, id: c.id } }
        : { clase: 'fuente', motivo: 'la lista de canales de la app no trae ese canal hoy', m: { nombre } }
      const q = await s.js(P.irACanal, c.id)
      await s.js(P.consultarCanal, c.id)
      const d = await esperar(s, P.dispDe, { ms: 30_000, cada: 800, args: [c.id] })
      if (d && (d.estado === 'NO_DISPONIBLE' || d.estado === 'NO_CABE')) return { clase: 'fuente', motivo: `la app lo marca «${d.estado}» antes de abrirlo`, m: { nombre, disp: d } }
      const fila = await esperar(s, P.marcarFilaCanal, { ms: 20_000, cada: 700, args: [c.id, 'canal'] })
      if (!fila) return { clase: 'app', motivo: `la lista de «TV en vivo» no mostró la fila de ${nombre} tras buscarlo (${q?.nombre})`, m: { nombre, disp: d } }
      await dormir(500)
      await captura(`${etiqueta}-lista`)
      await quitarGlobo(`antes de abrir ${nombre}`)
      const r = await medir({ etiqueta, nombre, observarS, es247, hacerToque: () => tocar(s, '[data-jt="canal"]', { efecto: P.abiertoEn, args: [c.id], ms: 6_000 }) })
      r.m.dispAntes = d
      return r
    } catch (e) { return { clase: 'app', motivo: String(e?.message ?? e).slice(0, 300), m: { nombre } } }
  }
  const probarCanales = async (ctl, candidatos, opciones, max = 4) => {
    const intentos = []
    for (const c of candidatos.slice(0, max)) {
      if (ctl.abandonado) break
      const r = await intentarCanal(c, opciones)
      intentos.push({ nombre: c.nombre || c.id, id: c.id, ...r })
      if (r.clase === 'ok') break
      log(`  ${opciones.etiqueta} ${c.nombre || c.id}: ${r.clase}: ${r.motivo}`)
      await cerrar()
    }
    return intentos
  }
  const candidatos = async (ids, categoria) => {
    // Los preferidos que existen (aunque la lista completa tarde en llegar) y, tras ellos, los primeros de la categoría.
    const c = await s.js(P.canalesDeCategoria, categoria, 12).catch(() => [])
    const pref = ids.map(id => ({ id, nombre: null }))
    const resto = c.filter(x => !ids.includes(x.id))
    return [...pref, ...resto]
  }

  await paso(`TV en vivo: un canal arranca y avanza (>5 s en ≤${umbralS} s)`, async ctl => {
    await s.js(() => { const e = window.__cz.e; if (e.actual !== 'live') e.ir('live'); return true })
    await esperar(s, P.tieneCanal, { ms: 60_000, cada: 1000, args: [CANALES_TV_PREFERIDOS[0]] }) // la lista completa llega tras abrir «TV en vivo»
    const cand = await candidatos(CANALES_TV_PREFERIDOS, 'Venezuela')
    const nombres = await s.js(ids => ids.map(id => { const c = window.__cz.ctl.catalogo.value.canal(id); return c ? c.nombre : null }), cand.map(x => x.id)).catch(() => [])
    cand.forEach((x, i) => { if (nombres[i]) x.nombre = nombres[i] })
    const intentos = await probarCanales(ctl, cand.filter(x => x.nombre), { etiqueta: 'tv', observarS: 10, es247: false })
    const d = decidirCandidatos(intentos)
    if (d.ganador) info.tv = { canal: d.ganador.nombre, id: d.ganador.id, cincoSegundosMs: d.ganador.m.cincoSegundosMs, reproducidoS: d.ganador.m.observado?.reproducidoS, ritmo: d.ganador.m.observado?.ritmo }
    return cerrarPaso(d, intentos)
  }, { presupuestoMs: (lento ? 600 : 330) * 1000, minimoMs: 100_000 })
  await paso('Volver (TV en vivo): cierra el reproductor', () => volver('tv-volver'), { presupuestoMs: (lento ? 120 : 75) * 1000, minimoMs: 30_000 })

  // ───────────────────── ESPN Latinoamérica (30-dic 2:51 a. m.) ─────────────────────
  // Johan: «quiero ver algunos de esos ESPN nuevos en el iPhone»: al menos ESPN_MINIMO distintos, cada uno con su Volver. Una señal que cae por
  // la fuente se dice y se pasa al siguiente de la lista; uno que la PWA no muestra es un hallazgo (queda dicho y se pasa al siguiente).
  const espnCola = [...ESPN_LATAM_PREFERIDOS]
  info.espn = []
  let espnListaLista = false
  for (let k = 1; k <= ESPN_MINIMO; k++) {
    const et = `espn${k}`
    await paso(`TV en vivo: ESPN Latinoamérica ${k} de ${ESPN_MINIMO} arranca (>5 s en ≤${umbralS} s), con audio y sin saltos atrás`, async ctl => {
      await s.js(() => { const e = window.__cz.e; if (e.actual !== 'live') e.ir('live'); return true })
      // La lista completa de canales llega tras abrir «TV en vivo»: se espera una vez; luego, cada canal se busca con poca espera.
      if (!espnListaLista) { await esperar(s, ids => ids.some(id => !!window.__cz?.ctl?.catalogo?.value?.canal?.(id)), { ms: 60_000, cada: 1000, args: [ESPN_LATAM_PREFERIDOS] }); espnListaLista = true }
      const intentos = []
      while (espnCola.length && intentos.length < 3) {
        if (ctl.abandonado) break
        const id = espnCola.shift()
        const nombre = (await s.js(i => { const c = window.__cz?.ctl?.catalogo?.value?.canal?.(i); return c ? c.nombre : null }, id).catch(() => null)) || ESPN_ROTULOS[id] || id
        const r = await intentarCanal({ id, nombre }, { etiqueta: et, observarS: 10, es247: false, esperaListaMs: 4_000, faltaEsDeLaApp: true })
        intentos.push({ nombre, id, ...r })
        if (r.clase === 'ok') break
        log(`  ${et} ${nombre}: ${r.clase}: ${r.motivo}`)
        await cerrar()
      }
      const d = decidirCandidatos(intentos)
      if (d.ganador) info.espn.push({ canal: d.ganador.nombre, id: d.ganador.id, cincoSegundosMs: d.ganador.m.cincoSegundosMs, reproducidoS: d.ganador.m.observado?.reproducidoS, ritmo: d.ganador.m.observado?.ritmo, saltos: d.ganador.m.observado?.saltos?.length ?? 0, audio: d.ganador.m.audio })
      guardar?.()
      return cerrarPaso(d, intentos)
    }, { presupuestoMs: (lento ? 420 : 230) * 1000, minimoMs: 90_000 })
    await paso(`Volver (ESPN ${k} de ${ESPN_MINIMO}): cierra el reproductor`, () => volver(`${et}-volver`), { presupuestoMs: (lento ? 120 : 75) * 1000, minimoMs: 30_000 })
  }

  await paso(`canal 24/7: arranca (>5 s en ≤${umbralS} s), el tiempo avanza y no se repite`, async ctl => {
    await s.js(() => { const e = window.__cz.e; if (e.actual !== 'live') e.ir('live'); return true })
    await esperar(s, P.tieneCanal, { ms: 60_000, cada: 1000, args: [CANALES_247_PREFERIDOS[0]] })
    const cand = await candidatos(CANALES_247_PREFERIDOS, 'Series 24/7')
    const nombres = await s.js(ids => ids.map(id => { const c = window.__cz.ctl.catalogo.value.canal(id); return c ? c.nombre : null }), cand.map(x => x.id)).catch(() => [])
    cand.forEach((x, i) => { if (nombres[i]) x.nombre = nombres[i] })
    const intentos = await probarCanales(ctl, cand.filter(x => x.nombre), { etiqueta: '247', observarS: 20, es247: true })
    const d = decidirCandidatos(intentos)
    if (d.ganador) info.canal247 = { canal: d.ganador.nombre, id: d.ganador.id, cincoSegundosMs: d.ganador.m.cincoSegundosMs, reproducidoS: d.ganador.m.observado?.reproducidoS, ritmo: d.ganador.m.observado?.ritmo, saltos: d.ganador.m.observado?.saltos?.length ?? 0, emision: d.ganador.m.sesion?.stream }
    return cerrarPaso(d, intentos)
  }, { presupuestoMs: (lento ? 660 : 360) * 1000, minimoMs: 120_000 })
  await paso('Volver (24/7): cierra el reproductor', () => volver('247-volver'), { presupuestoMs: (lento ? 120 : 75) * 1000, minimoMs: 30_000 })
  return info
}
