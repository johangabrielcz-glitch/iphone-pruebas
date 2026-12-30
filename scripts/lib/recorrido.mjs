// El recorrido en Safari del simulador de iPhone, contra producción. Es el de pruebas/ios/arranque.spec.ts de la PWA
// (Ver → arranca → girar → Volver → Ver otra vez), pero con el Safari de verdad: HLS nativo, la regla del gesto de iPhone
// (los toques son táctiles reales: `appium:nativeWebTap`) y la rotación del dispositivo.
//
// Cada paso queda en `resultado.pasos` con su tiempo; un paso que falla no tumba los demás cuando se puede seguir.
import * as P from './pagina.mjs'
import { girar, clasificarGiro, reanudarYComprobar } from './giro.mjs'
import { ordenarCandidatas, bastantes, elegirRespuesta, juzgarArranque } from './arranque.mjs'
import { clasificarToqueVolver, hayQuePausar, veredictoVolver, textoToque } from './volver.mjs'
import { abrirPwa } from './abrir.mjs'
import { cerrarGlobo } from './globos.mjs'
import { pasosContenidos } from './pasos-contenidos.mjs'

const dormir = ms => new Promise(r => setTimeout(r, ms))

/** Repite `fn` (en la página) hasta que devuelva algo verdadero; devuelve ese valor o null al agotar el plazo. */
export async function esperar(s, fn, { ms = 10_000, cada = 500, args = [] } = {}) {
  const fin = Date.now() + ms
  let v = null
  while (Date.now() < fin) {
    if (s.corte?.()) return null // el paso se quedó sin presupuesto: que se deshaga ya
    try { v = await s.js(fn, ...args); if (v) return v } catch { /* la página puede estar cambiando */ }
    await dormir(cada)
  }
  return null
}

/**
 * Toque real sobre un elemento (por selector CSS). Primero el toque táctil de Appium (`nativeWebTap`): cuenta como gesto
 * para Safari. Si la app no reaccionó, un click por JavaScript, y queda apuntado cuál hizo falta (`gesto`).
 * `efecto` es una función de la página que dice si el toque surtió efecto.
 */
export async function tocar(s, css, { efecto, ms = 5_000, args = [], sinRespuesta = null } = {}) {
  const el = await s.elemento(css)
  try { await s.click(el) } catch (e) {
    // El toque se dio pero Appium no contestó a tiempo (29-dic, Intel: «Ver» abrió la película a los 9 s y la respuesta no llegó
    // en 30 s porque Safari iba ahogado arrancando el video). Si hay con qué comprobarlo, manda lo que pasó en la página.
    if (!(efecto && e?.codigo === 'plazo')) throw e
    if (sinRespuesta) sinRespuesta.error = String(e.message).slice(0, 200)
    if (await esperar(s, efecto, { ms: Math.max(ms, 30_000), args })) return 'nativo'
    throw e
  }
  if (!efecto) return 'nativo'
  if (await esperar(s, efecto, { ms, args })) return 'nativo'
  await s.js(sel => { const e = document.querySelector(sel); if (e) e.click() }, css)
  if (await esperar(s, efecto, { ms, args })) return 'js'
  return null
}

/** Un error de paso que NO es un fallo de la app: el simulador no pudo comprobarlo, o no hacía falta. */
const noVerificable = (mensaje, detalle) => Object.assign(new Error(mensaje), { noVerificable: true, detalle })
/** Lo del arranque de la página que va al detalle del paso (lo entero, en R.abrir). */
const resumenAbrir = d => ({ cargaMs: d.ms, primeraRespuestaMs: d.primeraRespuestaMs, enLaAppMs: d.enNuestraMs, lecturasSinRespuesta: d.colgadas || undefined,
  cambioContexto: d.cambioContexto || undefined, renavegado: d.renavegado || undefined, ultima: d.ultimo || undefined })
const saltado = (mensaje, detalle) => Object.assign(new Error(mensaje), { saltado: true, detalle })

export async function recorrido(ctx) {
  const { s, cfg, R, paso, captura, guardar } = ctx
  const log = ctx.log || (() => {})
  const lento = !!cfg.simLento // Mac Intel: simulador por software, todo va varias veces más lento
  const umbral = cfg.umbralArranqueMs || 30_000
  const umbralS = Math.round(umbral / 1000)
  // Globo nativo de Safari encima de la página (lib/globos.mjs): se mira antes de los toques importantes hasta cerrarlo una vez.
  R.globos = R.globos || []
  const quitarGlobo = async momento => {
    if (!ctx.wdaUrl || R.globos.some(g => g.cerrado) || R.globos.length >= 4) return
    const g = await cerrarGlobo({ base: ctx.wdaUrl, plazoMs: lento ? 30_000 : 15_000 })
    if (g.visto || !R.globos.length) { R.globos.push({ momento, ...g }); guardar?.() }
    if (g.visto) log(`  globo de Safari (${momento}): ${g.cerrado ? 'cerrado con su X' : g.motivo}${g.texto ? ` «${g.texto.slice(0, 60)}»` : ''} (${Math.round(g.ms / 1000)} s)`)
  }

  // ───── 1. Abrir la PWA ─────
  // lib/abrir.mjs: plazo por tiempo (240 s en Intel), cada lectura con el suyo, y apuntado qué página tiene enganchada WebDriver.
  await paso('abrir la PWA en Safari', async () => {
    let carga
    try { carga = await abrirPwa({ s, url: `${cfg.url}/?standalone=1`, lento, log }) } catch (e) { R.abrir = e.detalle ?? null; throw Object.assign(e, { detalle: e.detalle && resumenAbrir(e.detalle) }) }
    R.abrir = carga
    await s.js(P.instalarHooks)
    const e = await s.js(P.estadoApp)
    R.navegador = { ua: e.ua, hlsNativo: e.hlsNativo, standalone: e.standalone, viewport: e.viewport }
    await captura('01-arranque')
    return { fase: e.fase, hlsNativo: e.hlsNativo, viewport: e.viewport, ...resumenAbrir(carga) }
  }, { critico: true, presupuestoMs: lento ? 330_000 : 180_000 })
  // El motivo de existir de esta prueba: el Safari de iPhone reproduce HLS por sí solo (en Linux, WebKit no).
  await paso('Safari con reproductor HLS nativo', async () => {
    if (!R.navegador?.hlsNativo) {
      if (cfg.permitirSinHls) return { aviso: 'sin HLS nativo, permitido por PERMITIR_SIN_HLS (solo pruebas fuera de macOS)' }
      throw new Error('este Safari no dice poder reproducir HLS (canPlayType vacío): no es el Safari de iPhone que se quería probar')
    }
    return { canPlayType: R.navegador.hlsNativo }
  })

  // ───── 2. Entrar con la cuenta de prueba ─────
  await paso('entrar con la cuenta de prueba', async () => {
    const fase = await esperar(s, () => { const f = window.__cz.ctl.sesion.fase.value; return f !== 'CARGANDO' ? f : null }, { ms: 30_000 })
    if (fase === 'DENTRO') return { yaDentro: true }
    if (!cfg.usuario || !cfg.clave) throw new Error('faltan los secretos CZPLAY_USUARIO / CZPLAY_CLAVE')
    await quitarGlobo('antes de entrar')
    // «Entrar» de la portada abre el formulario si aún no se ve.
    if (!(await s.js(() => !!document.querySelector('input[aria-label="Usuario"]')))) {
      if (await s.js(P.marcarBoton, 'Entrar', 'entrar0')) await tocar(s, '[data-jt="entrar0"]', { efecto: () => !!document.querySelector('input[aria-label="Usuario"]') })
    }
    const f = await s.js(P.rellenarLogin, cfg.usuario, cfg.clave)
    if (!f.usuario || !f.clave) throw new Error('no encontré los campos Usuario/Contraseña')
    await dormir(400)
    if (!(await s.js(P.marcarBoton, 'Entrar', 'entrar'))) throw new Error('el botón Entrar no está habilitado')
    const gesto = await tocar(s, '[data-jt="entrar"]', { efecto: () => window.__cz.ctl.sesion.fase.value === 'DENTRO' || /Entrando/.test(document.body.innerText), ms: 6_000 })
    const dentro = await esperar(s, () => window.__cz.ctl.sesion.fase.value === 'DENTRO', { ms: 25_000, cada: 1000 })
    if (!dentro) {
      const t = await s.js(P.textoDePantalla)
      throw new Error(`no entró (¿usuario o clave mal puestos en los secretos?). Pantalla: ${t.slice(0, 200)}`)
    }
    await captura('02-dentro')
    return { gesto }
  }, { critico: true, presupuestoMs: 150_000 })

  // ───── 3. Elegir una película con fuente latino ─────
  // Las que elegiría un usuario normal mirando la ficha: «Listo para ver» con el chip «Latino» y sin «En latino puede tardar».
  // La app pone «LISTA» después de pedir desde este mismo iPhone la lista y el primer trozo de cada opción (arranque.mjs).
  const elegidas = []
  await paso('elegir películas con fuente latino', async () => {
    const hay = await esperar(s, () => { const c = window.__cz.ctl.catalogo.value; return ((c.peliculas || c.datos?.peliculas || []).length) > 5 }, { ms: 45_000, cada: 1000 })
    if (!hay) throw new Error('el catálogo no cargó películas en 45 s')
    const lista = await s.js(P.peliculas, 14)
    const probadas = []
    const desde = Date.now()
    for (const t of lista) {
      // Hasta tener dos «fuertes», con un máximo de 6 fichas y 2 minutos: cada una pone a la app a comprobar fuentes de verdad.
      if (bastantes(probadas) || probadas.length >= 6 || Date.now() - desde > 120_000) break
      await s.js(P.irFicha, t.id)
      const d = await esperar(s, id => { const x = window.__cz.ctl.disponibilidad.value[id]; return x && x.estado !== 'COMPROBANDO' ? { estado: x.estado, calidades: x.calidades || [], idiomas: x.idiomas || [], enDuda: x.enDuda || null, buscando: x.buscando || null } : null }, { ms: 40_000, cada: 1000, args: [t.id] })
      probadas.push({ ...t, disp: d })
    }
    elegidas.push(...ordenarCandidatas(probadas).slice(0, 2))
    R.catalogo = { probadas, elegidas: elegidas.map(e => e.id) }
    if (!elegidas.length) throw new Error(`ninguna de las ${probadas.length} películas probadas dio LISTA/TARDA con latino`)
    return { elegidas: elegidas.map(e => `${e.titulo} (${e.disp.estado}, ${e.disp.calidades.join('/')}p${e.fuerza === 2 ? '' : ', latino en duda o tarda'})`), probadas: probadas.length }
  }, { critico: true, presupuestoMs: 240_000 })

  const verYMedir = async (peli, etiqueta) => {
    // Un reproductor que siguió abierto (el Volver anterior no lo cerró) taparía este «Ver»: la app solo pasa a la pantalla del
    // reproductor cuando antes no había nada abierto (29-dic: la ficha nueva se quedó con «Ver» y sin <video>). Una persona no
    // llega a otra ficha sin cerrarlo; la prueba lo cierra por JavaScript y lo deja apuntado (el paso de Volver ya falló aparte).
    const previo = await s.js(P.tituloAbierto).catch(() => null)
    let cierreForzado = null
    if (previo && (previo.ver || previo.espera)) {
      await s.js(() => { const c = window.__cz.ctl; try { c.cerrarReproductor() } catch (e) { /* nada */ } try { c.cancelarEspera && c.cancelarEspera() } catch (e) { /* nada */ } return true }).catch(() => {})
      const cerrado = await esperar(s, () => { const c = window.__cz.ctl; return !c.ver.value && !c.espera.value }, { ms: 5_000 })
      cierreForzado = `la prueba cerró por JavaScript el reproductor que seguía abierto (${previo.ver ?? previo.espera})${cerrado ? '' : ' y no se cerró'}`
      log(`  ${cierreForzado}`)
    }
    await s.js(P.irFicha, peli.id)
    await esperar(s, () => !!document.querySelector('button'), { ms: 5_000 })
    // La etiqueta de la ficha tiene que dejar ver («Ver», no «Comprobando…»).
    const hay = await esperar(s, () => { const hay = Array.prototype.some.call(document.querySelectorAll('button'), b => (b.textContent || '').trim() === 'Ver' && !b.disabled); return hay }, { ms: 30_000, cada: 700 })
    if (!hay) throw new Error('el botón «Ver» no apareció en la ficha (30 s)')
    await captura(`${etiqueta}-ficha`)
    await quitarGlobo(`antes de «Ver» (${etiqueta})`)
    await s.js(P.marcarBoton, 'Ver', 'ver')
    await s.js(P.marcarArranque).catch(() => {}) // la página apunta sus propios tiempos (sondear por WebDriver es lento)
    const t0 = Date.now()
    // Que el toque abra ESTA película (no basta con que haya algo abierto).
    const abreEsta = id => { const c = window.__cz.ctl; const v = c.ver.value, e = c.espera.value; return !!((v && v.titulo && v.titulo.id === id) || (e && e.titulo && e.titulo.id === id)) }
    const sinRespuesta = {}
    const gesto = await tocar(s, '[data-jt="ver"]', { efecto: abreEsta, args: [peli.id], ms: 6_000, sinRespuesta })
    if (!gesto) throw Object.assign(new Error('el toque en «Ver» no abrió el reproductor ni con toque táctil ni con JavaScript'), { detalle: { pelicula: peli.titulo, cierreForzado } })
    // Medir hasta 15 s más que el umbral: lo que importa es llegar a 5 s de reproducción antes del umbral (30 s; 45 s en Intel).
    const margen = Math.max(45_000, umbral + 15_000)
    let ventanaFin = t0 + margen
    const serie = []
    let aToques = 0, primer = null, cinco = null, pagina = null, pregunta = null
    while (Date.now() < ventanaFin) {
      if (s.corte?.()) break
      const [v, ver, a] = await Promise.all([s.js(P.video).catch(() => null), s.js(P.estadoVer).catch(() => null), s.js(P.leerArranque).catch(() => null)])
      const ms = Date.now() - t0
      if (a) pagina = a
      if (v) serie.push({ ms, t: v.t, p: v.pausado, rs: v.rs, ns: v.ns, e: v.err ? v.err.code : 0, w: v.ancho, bufs: v.buf })
      if (v?.existe && v.t > 0.5 && primer == null) primer = ms
      if (v?.existe && v.t >= 5 && cinco == null) cinco = ms
      if (cinco != null || pagina?.cinco != null) break
      if (ver?.pideToque && aToques < 2) { aToques++; await captura(`${etiqueta}-toca-para-ver`); await s.js(P.marcarCss, '[data-prueba="toca-para-ver"]', 'toca'); await tocar(s, '[data-jt="toca"]').catch(() => {}) }
      if (ver?.agotado) break
      // «El latino no está respondiendo ahora. ¿Seguir en inglés?»: queda apuntado cuándo salió y se contesta como una persona
      // que quiere ver la película ya (arranque.elegirRespuesta), con un toque real; desde ahí, el mismo margen para arrancar.
      if (ver?.pregunta) {
        if (!pregunta) {
          pregunta = { msSondeo: ms, texto: ver.pregunta.texto, pregunta: ver.pregunta.pregunta, opciones: ver.pregunta.opciones, eleccion: elegirRespuesta(ver.pregunta.opciones), gesto: null }
          log(`  pregunta de idioma a los ${ms} ms: «${pregunta.texto}» → ${pregunta.eleccion ?? 'sin respuesta posible'}`)
          await captura(`${etiqueta}-pregunta-idioma`)
          if (!pregunta.eleccion) break
          await s.js(P.marcarRespuesta).catch(() => {})
          pregunta.gesto = await tocar(s, `[data-prueba="idioma-${pregunta.eleccion.toLowerCase()}"]`, { efecto: () => !document.querySelector('[data-prueba="pregunta-idioma"]'), ms: 6_000 })
            .catch(e => { pregunta.errorRespuesta = String(e?.message ?? e).slice(0, 160); return null })
          pregunta.respondidaSondeoMs = Date.now() - t0
          if (!pregunta.gesto) break
          ventanaFin = Math.max(ventanaFin, Date.now() + margen)
          continue
        }
        // Volvió a salir después de contestar: el otro idioma tampoco arrancó.
        pregunta.otraVez = ms
        await captura(`${etiqueta}-pregunta-otra-vez`)
        break
      }
      await dormir(1000)
    }
    const v = await s.js(P.video)
    const ver = await s.js(P.estadoVer)
    const fuente = await s.js(P.fuenteActual).catch(() => null)
    // Si la página lo midió, manda su reloj (no depende de lo que tarde cada lectura por WebDriver); si no, el del sondeo.
    pagina = (await s.js(P.leerArranque).catch(() => null)) || pagina
    const sondeo = { primerAvanceMs: primer, cincoSegundosMs: cinco }
    if (pagina?.primer != null) primer = pagina.primer
    if (pagina?.cinco != null) cinco = pagina.cinco
    const medida = pagina?.cinco != null || pagina?.primer != null ? `página (desde el ${pagina.desde})` : 'sondeo'
    const audioVerificable = v.bytesAudio != null
    const audio = !v.muted && v.vol > 0 && (!audioVerificable || v.bytesAudio > 0)
    await captura(`${etiqueta}-reproduciendo`)
    const m = { pelicula: peli.titulo, gesto, ...(sinRespuesta.error ? { toqueSinRespuesta: `abrió igual; Appium no contestó al toque: ${sinRespuesta.error}` } : {}), primerAvanceMs: primer, cincoSegundosMs: cinco, medida, sondeo, umbralMs: umbral, aToquesParaVer: aToques, final: v, fuente, audio, audioVerificable, estadoVer: ver, serie }
    if (cierreForzado) m.cierreForzado = cierreForzado
    if (pregunta) {
      // Con el reloj de la página si lo hubo (el sondeo por WebDriver la ve segundos tarde en el simulador).
      m.pregunta = {
        ms: pagina?.pregunta ?? pregunta.msSondeo, texto: pregunta.texto, pregunta: pregunta.pregunta, opciones: pregunta.opciones,
        eleccion: pregunta.eleccion, gesto: pregunta.gesto, respuestaMs: pregunta.gesto ? (pagina?.respuesta ?? pregunta.respondidaSondeoMs) : null,
        otraVez: pregunta.otraVez ?? null, errorRespuesta: pregunta.errorRespuesta ?? null,
      }
    }
    const j = juzgarArranque({ cinco, umbral, pregunta: m.pregunta?.ms ?? null, respuesta: m.pregunta?.respuestaMs ?? null, eleccion: pregunta?.eleccion, textoPregunta: pregunta?.texto, otraVez: !!pregunta?.otraVez, audio })
    const foto = `primer avance: ${primer ?? 'nunca'} ms; t=${v.t}, rs=${v.rs}, ns=${v.ns}, err=${v.err ? v.err.code : '-'}, pideToque=${ver.pideToque}, agotado=${ver.agotado}${audio ? '' : `, muted=${v.muted}, vol=${v.vol}, bytesAudio=${v.bytesAudio}`}`
    if (j.estado === 'fallo') throw Object.assign(new Error(`${j.mensaje} (${foto})`), { detalle: m })
    if (j.estado === 'aviso') throw Object.assign(new Error(j.mensaje), { aviso: true, detalle: m })
    return m
  }

  // ───── 4. Ver la primera ─────
  await paso(`Ver: arranca (>5 s en ≤${umbralS} s) y con audio`, () => verYMedir(elegidas[0], '03'), { presupuestoMs: (lento ? 240 : 150) * 1000 })

  // ───── 5. Giro: vertical (reproductor girado) → horizontal real ─────
  await paso('vertical: el reproductor ocupa la pantalla', async () => {
    const g = await s.js(P.geometria)
    const llena = g.caja && Math.abs(g.caja.w - g.iw) <= 2 && Math.abs(g.caja.h - g.ih) <= 2
    R.geometria = { vertical: g }
    if (!(g.ih > g.iw)) throw new Error(`se esperaba el teléfono en vertical y es ${g.iw}×${g.ih}`)
    if (!g.girado) throw new Error(`en vertical el reproductor tendría que pintarse girado 90° y no lo está (caja ${JSON.stringify(g.caja)})`)
    if (!llena) throw new Error(`el reproductor girado no ocupa toda la pantalla: caja ${JSON.stringify(g.caja)} vs ${g.iw}×${g.ih}`)
    return g
  }, { presupuestoMs: 60_000, minimoMs: 15_000 })
  await paso('girar a horizontal: ocupa la pantalla y sigue reproduciendo', async () => {
    const antes = await s.js(P.video)
    // En Intel se pausa el video para girar: decodificar 1080p por software dejó al simulador sin aire para girar (29-dic).
    const g = await girar(s, 'LANDSCAPE', { presupuestoMs: (lento ? 240 : 150) * 1000, pausar: lento || process.env.GIRO_PAUSAR === '1', log })
    R.giro = { horizontal: g }
    const c = clasificarGiro(g)
    if (c.estado !== 'ok') {
      // Si se pausó para girar, se reanuda igual: los pasos siguientes no tienen que heredar un video parado por la prueba.
      const rep = g.pausado?.t != null ? await reanudarYComprobar(s, g.pausado.t, { ms: 10_000 }).catch(() => null) : null
      await captura('04-sin-girar')
      const d = { giro: g, reproduccion: rep }
      throw c.estado === 'no_verificable' ? noVerificable(c.motivo, d) : Object.assign(new Error(c.motivo), { detalle: d })
    }
    await dormir(1_500)
    const g2 = await s.js(P.geometria)
    R.geometria = { ...R.geometria, horizontal: g2 }
    let rep
    if (g.pausado?.t != null) rep = await reanudarYComprobar(s, g.pausado.t, { ms: (lento ? 30 : 15) * 1000 })
    else { await dormir(2_500); const despues = await s.js(P.video); rep = { tAntes: antes.t, tDespues: despues.t, avanza: despues.t > antes.t + 1 } }
    await captura('04-horizontal')
    const d = { giro: g, horizontal: g2, reproduccion: rep }
    const falla = msj => Object.assign(new Error(msj), { detalle: d })
    if (!(g2.iw > g2.ih)) throw falla(`no giró: la ventana sigue en ${g2.iw}×${g2.ih}`)
    if (g2.girado) throw falla('en horizontal el reproductor sigue pintado girado 90°')
    if (!(g2.caja && Math.abs(g2.caja.w - g2.iw) <= 2 && Math.abs(g2.caja.h - g2.ih) <= 2)) throw falla(`en horizontal no ocupa la pantalla: caja ${JSON.stringify(g2.caja)} vs ${g2.iw}×${g2.ih}`)
    if (!rep.avanza) throw falla(`tras girar el video no avanzó (t ${rep.tAntes} → ${rep.tDespues})${g.pausado ? `; se pausó para girar y al reanudar play() dio «${rep.reanudar}»` : ''}`)
    return d
  }, { presupuestoMs: (lento ? 330 : 220) * 1000, minimoMs: 60_000, siAgota: 'no_verificable' })
  await paso('volver a vertical', async () => {
    const horizontalVerificado = !!R.giro?.horizontal?.girado
    // Aunque Safari no girara, WDA pudo dejar el dispositivo «en horizontal»: se fuerza vertical para que no gire más tarde.
    const g = await girar(s, 'PORTRAIT', { presupuestoMs: (horizontalVerificado ? (lento ? 150 : 90) : (lento ? 90 : 60)) * 1000, forzar: !horizontalVerificado, log })
    ;(R.giro ??= {}).vertical = g
    await dormir(1_000)
    await captura('05-vertical-otra-vez')
    const enVertical = g.girado || !!(await s.js(() => innerHeight > innerWidth).catch(() => false))
    if (!horizontalVerificado && enVertical) throw saltado('no hacía falta: el giro a horizontal no se pudo verificar y Safari sigue en vertical', { giro: g })
    const c = clasificarGiro(g)
    if (c.estado === 'no_verificable') throw noVerificable(c.motivo, { giro: g })
    if (c.estado !== 'ok') throw Object.assign(new Error(c.motivo), { detalle: { giro: g } })
    return { giro: g, geometria: await s.js(P.geometria) }
  }, { presupuestoMs: (lento ? 170 : 110) * 1000, minimoMs: 30_000, siAgota: 'no_verificable' })

  // ───── 6. Volver ─────
  // «Volver» es la flecha de arriba del reproductor: <Ctl i="ATRAS"> → button[aria-label="ATRAS"] (Reproductor.tsx de la PWA).
  // Solo existe mientras se ven los controles, que se esconden a los 4 s si el video avanza; en el simulador cada lectura por
  // WebDriver puede tardar varios segundos, así que entre verla y tocarla puede desaparecer: se reintenta. Para sacarlos se toca
  // FUERA del centro: la pregunta de idioma va centrada y se come los toques de su cuadro (29-dic: el toque en el centro cayó
  // en ella y los controles nunca salieron).
  const ATRAS = 'button[aria-label="ATRAS"]'
  // La página apunta cada toque (P.registrarToques): así se sabe si el de la flecha llegó tarde, cayó fuera o cayó en ella y no
  // cerró (volver.mjs). Si llegó tarde, desde el intento siguiente se pausa el video: con la PWA en pausa los controles no se
  // esconden, y el toque llega con la flecha en pantalla (29-dic: en Intel cada toque tardaba 4-6 s; los controles viven 4 s).
  const volver = async nombre => {
    // Sin reproductor abierto (el «Ver» de antes se saltó o no llegó a abrirlo) no hay nada que comprobar aquí.
    if (!(await s.js(() => !!(window.__cz && window.__cz.ctl.ver.value)).catch(() => true))) throw saltado('no hay reproductor abierto que cerrar (el «Ver» anterior no lo abrió o se saltó)')
    const preguntaEnPantalla = await s.js(P.estadoVer).then(x => x.pregunta, () => null)
    await s.js(P.registrarToques).catch(() => null)
    const intentos = []
    let gesto = null, pausa = null
    for (let i = 1; i <= 4 && !gesto; i++) {
      if (s.corte?.()) break
      const it = { n: i }
      intentos.push(it)
      if (!pausa && hayQuePausar(intentos[i - 2])) {
        const r = await s.js(P.pausarParaVolver).catch(() => null)
        pausa = r == null ? 'no se pudo pausar' : r ? 'pausó el video para que los controles no se escondan' : 'el video ya estaba en pausa'
        it.pausa = pausa
      }
      if (!(await s.js(c => !!document.querySelector(c), ATRAS).catch(() => false))) {
        it.punto = await s.js(P.marcarPuntoLibre, 'punto').catch(() => null)
        const tp = await s.js(P.registrarToques).catch(() => null)
        try { await s.click(await s.elemento('[data-jt="punto"]')); it.toque = 'ok' } catch (e) { it.toque = String(e?.message ?? e).slice(0, 120) }
        it.controles = !!(await esperar(s, c => !!document.querySelector(c), { ms: 4_000, cada: 300, args: [ATRAS] }))
        // Cuánto tardó el toque en llegar a Safari desde que se decidió darlo (buscar el elemento + el toque de Appium).
        if (tp != null) { const t1 = (await s.js(P.leerToques, tp).catch(() => [])).find(x => x.tipo === 'touchstart'); if (t1) it.latenciaMs = t1.t - tp }
        if (!it.controles) continue
      }
      it.golpe = await s.js(P.golpeAtras).catch(() => null)
      // El dedo de Appium cayó fuera de una flecha que sí recibe toques (y ese toque escondió los controles): con la flecha otra vez en
      // pantalla, un click por JavaScript dice si la app cierra cuando se la alcanza. Queda como aviso, no como ok.
      if (intentos[i - 2]?.clase === 'fuera') {
        const clic = await s.js(c => { const b = document.querySelector(c); if (b) b.click(); return !!b }, ATRAS).catch(() => false)
        it.clicJs = clic ? 'no cerró' : 'sin flecha en pantalla'
        if (clic && await esperar(s, () => !window.__cz.ctl.ver.value, { ms: 6_000 })) { gesto = 'js'; it.clicJs = 'cerró' }
        it.clase = gesto ? 'cerro' : 'en_atras_sin_efecto'
        if (!gesto && clic) it.dedo = { js: true }
        break
      }
      const ta = await s.js(P.registrarToques).catch(() => null)
      try { await s.click(await s.elemento(ATRAS)); it.atras = 'tocado' } catch (e) { it.atras = String(e?.message ?? e).slice(0, 120) }
      const cerro = it.atras === 'tocado' && !!(await esperar(s, () => !window.__cz.ctl.ver.value, { ms: 6_000 }))
      const toques = ta != null ? await s.js(P.leerToques, ta).catch(() => []) : []
      const dedo = toques.find(x => x.tipo === 'touchstart' && x.confiable !== false)
      if (dedo) { it.dedo = { x: dedo.x, y: dedo.y, en: dedo.en, enAtras: dedo.enAtras, atras: dedo.atras }; if (ta != null) it.latenciaMs = dedo.t - ta }
      // La flecha desapareció entre encontrarla y tocarla: los controles se escondieron (llegó tarde).
      it.clase = it.atras !== 'tocado' && /stale element|no such element/i.test(it.atras) ? 'tarde' : clasificarToqueVolver({ toques, golpe: it.golpe, cerro })
      if (cerro) { gesto = 'nativo'; break }
      // Si el dedo cayó en la flecha y no cerró, o la flecha está tapada, es de la app: un click por JavaScript lo taparía.
      if (it.clase === 'en_atras_sin_efecto' || it.clase === 'tapada') break
      // Llegó tarde o no llegó: el siguiente intento pausa y vuelve a tocar con el dedo. Cayó fuera: el siguiente prueba por JavaScript.
    }
    await s.js(P.quitarPuntoLibre).catch(() => {})
    await dormir(800)
    const v = await s.js(P.video)
    await captura(nombre)
    const d = { gesto, intentos, preguntaEnPantalla, pausa }
    const resumen = () => intentos.map(x => `#${x.n} ${x.toque ? `toque fuera ${x.toque}, controles ${x.controles ? 'sí' : 'no'}` : 'controles ya visibles'}${x.latenciaMs != null ? ` (toque a ${Math.round(x.latenciaMs / 100) / 10} s)` : ''}${x.clase ? `, Volver: ${textoToque(x.clase)}` : x.atras ? `, Volver ${x.atras}` : ''}`).join(' · ')
    if (!gesto) {
      const ver = veredictoVolver(intentos)
      throw Object.assign(new Error(`el botón Volver no cerró el reproductor: ${ver.motivo}${pausa ? ` [${pausa}]` : ''} (${resumen()})${preguntaEnPantalla ? `; con la pregunta de idioma en pantalla («${preguntaEnPantalla.texto}»)` : ''}`), { detalle: d, noVerificable: ver.estado === 'no_verificable' })
    }
    if (v.existe && v.tieneSrc) throw Object.assign(new Error('al volver el <video> sigue con fuente puesta'), { detalle: d })
    if (gesto === 'js') throw Object.assign(new Error(`Volver cerró, pero solo con click por JavaScript: el toque de Appium no llegó a la flecha (${resumen()})`), { aviso: true, detalle: d })
    return { ...d, tieneSrc: !!v.tieneSrc }
  }
  await paso('Volver cierra el reproductor y suelta el video', () => volver('06-volver'), { presupuestoMs: (lento ? 120 : 75) * 1000, minimoMs: 30_000 })

  // ───── 7. Ver otra cosa ─────
  await paso('Ver otra película: arranca igual', async () => verYMedir(elegidas[1] ?? elegidas[0], '07'), { presupuestoMs: (lento ? 240 : 150) * 1000, minimoMs: (lento ? 120 : 75) * 1000 })
  await paso('Volver otra vez', () => volver('08-volver-2'), { presupuestoMs: (lento ? 120 : 75) * 1000, minimoMs: 30_000 })

  // ───── 7b. Series, TV en vivo y canales 24/7 (pasos-contenidos.mjs) ─────
  // Un toque táctil real en la tarjeta del capítulo, el botón «Siguiente capítulo», la fila del canal y Volver de cada uno.
  await pasosContenidos(ctx, { esperar, tocar, volver, quitarGlobo, noVerificable, saltado })

  // ───── 8. Lo que dejó la app ─────
  await paso('errores y eventos de la app', async () => {
    R.eventosApp = await s.js(P.eventosLocales)
    R.erroresPagina = await s.js(P.errores)
    R.traza = await s.js(P.traza)
    const malos = R.eventosApp.filter(e => e.clase === 'no_arranca')
    R.consolaSafari = await leerConsola(s)
    guardar()
    if (malos.length) throw new Error(`la app anotó ${malos.length} evento(s) no_arranca: ${malos.map(e => e.motivo).join(' | ').slice(0, 300)}`)
    return { eventos: R.eventosApp.length, erroresPagina: R.erroresPagina.length, consola: R.consolaSafari.length }
  }, { presupuestoMs: 60_000, minimoMs: 10_000, final: true })
}

/** Registro de consola de Safari que Appium recoge (si el tipo existe en este driver). */
export async function leerConsola(s) {
  try {
    const tipos = await s.tiposDeLog().catch(() => [])
    if (!tipos.includes('safariConsole')) return []
    const l = await s.log('safariConsole')
    return (l || []).map(x => ({ nivel: x.level, texto: String(x.message || '').slice(0, 300) })).slice(-80)
  } catch { return [] }
}

export async function cierre(ctx) {
  const { s } = ctx
  try { await s.js(P.cerrarTodo, false) } catch { /* nada */ }
  await dormir(2_500)
  try { await s.js(P.cerrarTodo, true) } catch { /* nada */ }
  await dormir(2_000)
}
