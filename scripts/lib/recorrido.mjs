// El recorrido en Safari del simulador de iPhone, contra producción. Es el de pruebas/ios/arranque.spec.ts de la PWA
// (Ver → arranca → girar → Volver → Ver otra vez), pero con el Safari de verdad: HLS nativo, la regla del gesto de iPhone
// (los toques son táctiles reales: `appium:nativeWebTap`) y la rotación del dispositivo.
//
// Cada paso queda en `resultado.pasos` con su tiempo; un paso que falla no tumba los demás cuando se puede seguir.
import * as P from './pagina.mjs'

const dormir = ms => new Promise(r => setTimeout(r, ms))

/** Repite `fn` (en la página) hasta que devuelva algo verdadero; devuelve ese valor o null al agotar el plazo. */
export async function esperar(s, fn, { ms = 10_000, cada = 500, args = [] } = {}) {
  const fin = Date.now() + ms
  let v = null
  while (Date.now() < fin) {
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
export async function tocar(s, css, { efecto, ms = 5_000 } = {}) {
  const el = await s.elemento(css)
  await s.click(el)
  if (!efecto) return 'nativo'
  if (await esperar(s, efecto, { ms })) return 'nativo'
  await s.js(sel => { const e = document.querySelector(sel); if (e) e.click() }, css)
  if (await esperar(s, efecto, { ms })) return 'js'
  return null
}

export async function recorrido(ctx) {
  const { s, cfg, R, paso, captura, guardar } = ctx

  // ───── 1. Abrir la PWA ─────
  await paso('abrir la PWA en Safari', async () => {
    await s.ir(`${cfg.url}/?standalone=1`)
    const ok = await esperar(s, () => !!window.__cz && !!window.__cz.ctl, { ms: 45_000, cada: 1000 })
    if (!ok) throw new Error('la app no arrancó (no hay window.__cz) en 45 s')
    await s.js(P.instalarHooks)
    const e = await s.js(P.estadoApp)
    R.navegador = { ua: e.ua, hlsNativo: e.hlsNativo, standalone: e.standalone, viewport: e.viewport }
    await captura('01-arranque')
    return { fase: e.fase, hlsNativo: e.hlsNativo, viewport: e.viewport }
  }, { critico: true })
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
  }, { critico: true })

  // ───── 3. Elegir una película con fuente latino ─────
  const elegidas = []
  await paso('elegir películas con fuente latino', async () => {
    const hay = await esperar(s, () => { const c = window.__cz.ctl.catalogo.value; return ((c.peliculas || c.datos?.peliculas || []).length) > 5 }, { ms: 45_000, cada: 1000 })
    if (!hay) throw new Error('el catálogo no cargó películas en 45 s')
    const lista = await s.js(P.peliculas, 14)
    const probadas = []
    const desde = Date.now()
    for (const t of lista) {
      // Máximo 6 fichas y 2 minutos: cada una pone a la app a comprobar fuentes de verdad.
      if (elegidas.length >= 2 || probadas.length >= 6 || Date.now() - desde > 120_000) break
      await s.js(P.irFicha, t.id)
      const d = await esperar(s, id => { const x = window.__cz.ctl.disponibilidad.value[id]; return x && x.estado !== 'COMPROBANDO' ? { estado: x.estado, calidades: x.calidades || [], idiomas: x.idiomas || [] } : null }, { ms: 40_000, cada: 1000, args: [t.id] })
      probadas.push({ ...t, disp: d })
      if (d && (d.estado === 'LISTA' || d.estado === 'TARDA') && d.idiomas.includes('LATINO')) elegidas.push({ ...t, disp: d })
    }
    R.catalogo = { probadas, elegidas: elegidas.map(e => e.id) }
    if (!elegidas.length) throw new Error(`ninguna de las ${probadas.length} películas probadas dio LISTA/TARDA con latino`)
    return { elegidas: elegidas.map(e => `${e.titulo} (${e.disp.estado}, ${e.disp.calidades.join('/')}p)`), probadas: probadas.length }
  }, { critico: true })

  const verYMedir = async (peli, etiqueta) => {
    await s.js(P.irFicha, peli.id)
    await esperar(s, () => !!document.querySelector('button'), { ms: 5_000 })
    // La etiqueta de la ficha tiene que dejar ver («Ver», no «Comprobando…»).
    const hay = await esperar(s, () => { const hay = Array.prototype.some.call(document.querySelectorAll('button'), b => (b.textContent || '').trim() === 'Ver' && !b.disabled); return hay }, { ms: 30_000, cada: 700 })
    if (!hay) throw new Error('el botón «Ver» no apareció en la ficha (30 s)')
    await captura(`${etiqueta}-ficha`)
    await s.js(P.marcarBoton, 'Ver', 'ver')
    const t0 = Date.now()
    const gesto = await tocar(s, '[data-jt="ver"]', { efecto: () => !!(window.__cz.ctl.ver.value || window.__cz.ctl.espera.value), ms: 6_000 })
    if (!gesto) throw new Error('el toque en «Ver» no abrió el reproductor ni con toque táctil ni con JavaScript')
    // Medir 45 s como mucho: lo que importa es llegar a 5 s de reproducción antes de 30 s.
    const serie = []
    let aToques = 0, primer = null, cinco = null
    while (Date.now() - t0 < 45_000) {
      const [v, ver] = await Promise.all([s.js(P.video).catch(() => null), s.js(P.estadoVer).catch(() => null)])
      const ms = Date.now() - t0
      if (v) serie.push({ ms, t: v.t, p: v.pausado, rs: v.rs, ns: v.ns, e: v.err ? v.err.code : 0, w: v.ancho, bufs: v.buf })
      if (v?.existe && v.t > 0.5 && primer == null) primer = ms
      if (v?.existe && v.t >= 5 && cinco == null) { cinco = ms; break }
      if (ver?.pideToque && aToques < 2) { aToques++; await captura(`${etiqueta}-toca-para-ver`); await s.js(P.marcarCss, '[data-prueba="toca-para-ver"]', 'toca'); await tocar(s, '[data-jt="toca"]').catch(() => {}) }
      if (ver?.agotado) break
      await dormir(1000)
    }
    const v = await s.js(P.video)
    const ver = await s.js(P.estadoVer)
    const fuente = await s.js(P.fuenteActual).catch(() => null)
    const audioVerificable = v.bytesAudio != null
    const audio = !v.muted && v.vol > 0 && (!audioVerificable || v.bytesAudio > 0)
    await captura(`${etiqueta}-reproduciendo`)
    const m = { pelicula: peli.titulo, gesto, primerAvanceMs: primer, cincoSegundosMs: cinco, aToquesParaVer: aToques, final: v, fuente, audio, audioVerificable, estadoVer: ver, serie }
    if (cinco == null || cinco > 30_000) throw Object.assign(new Error(`el video no llegó a 5 s de reproducción en 30 s (primer avance: ${primer ?? 'nunca'} ms; t=${v.t}, rs=${v.rs}, ns=${v.ns}, err=${v.err ? v.err.code : '-'}, pideToque=${ver.pideToque}, agotado=${ver.agotado})`), { detalle: m })
    if (!audio) throw Object.assign(new Error(`el video avanza pero sin audio (muted=${v.muted}, vol=${v.vol}, bytesAudio=${v.bytesAudio})`), { detalle: m })
    return m
  }

  // ───── 4. Ver la primera ─────
  await paso('Ver: arranca (>5 s en ≤30 s) y con audio', () => verYMedir(elegidas[0], '03'))

  // ───── 5. Giro: vertical (reproductor girado) → horizontal real ─────
  await paso('vertical: el reproductor ocupa la pantalla', async () => {
    const g = await s.js(P.geometria)
    const llena = g.caja && Math.abs(g.caja.w - g.iw) <= 2 && Math.abs(g.caja.h - g.ih) <= 2
    R.geometria = { vertical: g }
    if (!(g.ih > g.iw)) throw new Error(`se esperaba el teléfono en vertical y es ${g.iw}×${g.ih}`)
    if (!g.girado) throw new Error(`en vertical el reproductor tendría que pintarse girado 90° y no lo está (caja ${JSON.stringify(g.caja)})`)
    if (!llena) throw new Error(`el reproductor girado no ocupa toda la pantalla: caja ${JSON.stringify(g.caja)} vs ${g.iw}×${g.ih}`)
    return g
  })
  await paso('girar a horizontal: ocupa la pantalla y sigue reproduciendo', async () => {
    const antes = await s.js(P.video)
    await s.orientacion('LANDSCAPE')
    const g = await esperar(s, () => (innerWidth > innerHeight ? true : null), { ms: 15_000, cada: 500 }).then(() => s.js(P.geometria))
    await dormir(2_500)
    const g2 = await s.js(P.geometria)
    const despues = await s.js(P.video)
    await captura('04-horizontal')
    R.geometria = { ...R.geometria, horizontal: g2 }
    if (!(g2.iw > g2.ih)) throw new Error(`no giró: la ventana sigue en ${g2.iw}×${g2.ih}`)
    if (g2.girado) throw new Error('en horizontal el reproductor sigue pintado girado 90°')
    if (!(g2.caja && Math.abs(g2.caja.w - g2.iw) <= 2 && Math.abs(g2.caja.h - g2.ih) <= 2)) throw new Error(`en horizontal no ocupa la pantalla: caja ${JSON.stringify(g2.caja)} vs ${g2.iw}×${g2.ih}`)
    if (!(despues.t > antes.t + 1)) throw new Error(`tras girar el video no avanzó (t ${antes.t} → ${despues.t})`)
    return { primeraLectura: g, horizontal: g2, t: [antes.t, despues.t] }
  })
  await paso('volver a vertical', async () => {
    await s.orientacion('PORTRAIT')
    const ok = await esperar(s, () => (innerHeight > innerWidth ? true : null), { ms: 15_000 })
    await dormir(1_500)
    await captura('05-vertical-otra-vez')
    if (!ok) throw new Error('no volvió a vertical')
    return { geometria: await s.js(P.geometria) }
  })

  // ───── 6. Volver ─────
  const volver = async nombre => {
    // Los controles se esconden: un toque en el video los saca; luego «Volver» (la flecha).
    if (!(await s.js(P.marcarCss, 'button[aria-label="ATRAS"]', 'atras'))) {
      await s.js(P.marcarCss, '[data-video]', 'pantalla')
      await tocar(s, '[data-jt="pantalla"]').catch(() => {})
      await esperar(s, () => !!document.querySelector('button[aria-label="ATRAS"]'), { ms: 4_000, cada: 400 })
      await s.js(P.marcarCss, 'button[aria-label="ATRAS"]', 'atras')
    }
    const gesto = await tocar(s, '[data-jt="atras"]', { efecto: () => !window.__cz.ctl.ver.value, ms: 6_000 })
    await dormir(800)
    const v = await s.js(P.video)
    await captura(nombre)
    if (!gesto) throw new Error('el botón Volver no cerró el reproductor')
    if (v.existe && v.tieneSrc) throw new Error('al volver el <video> sigue con fuente puesta')
    return { gesto, tieneSrc: !!v.tieneSrc }
  }
  await paso('Volver cierra el reproductor y suelta el video', () => volver('06-volver'))

  // ───── 7. Ver otra cosa ─────
  await paso('Ver otra película: arranca igual', async () => verYMedir(elegidas[1] ?? elegidas[0], '07'))
  await paso('Volver otra vez', () => volver('08-volver-2'))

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
  })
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
