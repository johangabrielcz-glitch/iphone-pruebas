// Funciones que se EJECUTAN DENTRO DE LA PÁGINA (Safari del simulador). Cada una es autocontenida: se manda como texto
// por WebDriver (`sesion.js(fn, ...args)`), así que no puede usar nada de fuera. Solo leen o tocan lo que expone la PWA
// en producción (`window.__cz = { ctl, e }`, el mismo que usan las pruebas de Playwright del repo de la PWA).

/** Datos del navegador y de la app para el JSON. */
export function estadoApp() {
  const v = document.createElement('video')
  const cz = window.__cz
  return {
    cz: !!cz,
    fase: cz?.ctl?.sesion?.fase?.value ?? null,
    ua: navigator.userAgent,
    hlsNativo: v.canPlayType('application/vnd.apple.mpegurl') || '',
    standalone: navigator.standalone === true,
    viewport: [innerWidth, innerHeight],
    url: location.pathname + location.search.replace(/[?&](clave|token)=[^&]*/g, ''),
  }
}

/** Engancha los errores de consola y de página (desde aquí: lo anterior lo da el registro `safariConsole` de Appium). Idempotente. */
export function instalarHooks() {
  if (window.__hooksJt) return true
  window.__hooksJt = true
  window.__errores = window.__errores || []
  window.__czTraza = window.__czTraza || [] // activa `window.__czSes` (la sesión del reproductor) para leerla desde fuera
  const anotar = (tipo, x) => { try { window.__errores.push({ tipo, t: Math.round(performance.now()), texto: String(x).slice(0, 300) }) } catch (e) { /* nada */ } }
  for (const nivel of ['error', 'warn']) {
    const orig = console[nivel]
    console[nivel] = function () { anotar(`console.${nivel}`, Array.prototype.map.call(arguments, a => (a && a.message) || a).join(' ')); return orig.apply(console, arguments) }
  }
  window.addEventListener('error', e => anotar('error', (e.message || '') + (e.filename ? ` @${String(e.filename).split('/').pop()}:${e.lineno}` : '')))
  window.addEventListener('unhandledrejection', e => anotar('promesa', e.reason && (e.reason.message || e.reason)))
  return true
}

/** Escribe usuario y contraseña como lo haría el teclado (valor nativo + evento input, que es lo que oye la app). */
export function rellenarLogin(usuario, clave) {
  const poner = (etiqueta, valor) => {
    const el = document.querySelector(`input[aria-label="${etiqueta}"]`)
    if (!el) return false
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    set.call(el, valor)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  }
  return { usuario: poner('Usuario', usuario), clave: poner('Contraseña', clave) }
}

/** Marca con data-jt=<marca> el primer botón visible y habilitado cuyo texto sea EXACTAMENTE `texto`. Devuelve cuántos había. */
export function marcarBoton(texto, marca) {
  for (const x of document.querySelectorAll('[data-jt="' + marca + '"]')) x.removeAttribute('data-jt')
  const ok = []
  for (const b of document.querySelectorAll('button')) {
    const t = (b.textContent || '').replace(/\s+/g, ' ').trim()
    if (t === texto && !b.disabled && b.getClientRects().length) ok.push(b)
  }
  if (ok[0]) ok[0].setAttribute('data-jt', marca)
  return ok.length
}

/** Marca el primer elemento visible que cumpla el selector CSS. */
export function marcarCss(css, marca) {
  for (const x of document.querySelectorAll('[data-jt="' + marca + '"]')) x.removeAttribute('data-jt')
  for (const el of document.querySelectorAll(css)) {
    if (el.getClientRects().length) { el.setAttribute('data-jt', marca); return true }
  }
  return false
}

/** ¿Hay un mensaje de error del formulario de entrada? */
export function textoDePantalla() {
  return (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 600)
}

/** Los primeros títulos de películas del catálogo (ids y nombres: es contenido público de la app). */
export function peliculas(max) {
  const c = window.__cz?.ctl?.catalogo?.value
  const l = (c && (c.peliculas || c.datos?.peliculas)) || []
  return l.slice(0, max).map(t => ({ id: t.id, titulo: String(t.titulo || '').slice(0, 60) }))
}

export function irFicha(id) { window.__cz.e.ir('ficha:' + id); return true }

/** Lo que la app sabe de la fuente de ese título (etiqueta Listo/Tarda, idiomas, calidades). */
export function disponibilidad(id) {
  const d = window.__cz?.ctl?.disponibilidad?.value?.[id]
  return d ? { estado: d.estado, calidades: d.calidades || [], idiomas: d.idiomas || [], subsEs: !!d.subsEs } : null
}

/** Estado de «ver» en la app: reproductor abierto, espera, avisos y si pide un toque. */
export function estadoVer() {
  const ctl = window.__cz?.ctl
  const aviso = ctl?.avisos?.value?.texto ?? null
  return {
    fase: ctl?.sesion?.fase?.value ?? null,
    ver: !!ctl?.ver?.value,
    espera: !!ctl?.espera?.value,
    aviso,
    bloqueo: ctl?.bloqueo?.value ? String(ctl.bloqueo.value.titulo || 'bloqueo').slice(0, 80) : null,
    pideToque: !!document.querySelector('[data-prueba="toca-para-ver"]'),
    agotado: /No disponible por ahora|Prueba en unos minutos|Sin conexi/.test(document.body.innerText || ''),
    botones: !!document.querySelector('button[aria-label="ATRAS"]'),
    pregunta: preguntaVisible(),
  }
  // La pregunta de idioma del reproductor («El latino no está respondiendo ahora. ¿Seguir en inglés?»): texto y respuestas.
  function preguntaVisible() {
    const q = document.querySelector('[data-prueba="pregunta-idioma"]')
    if (!q || !q.getClientRects().length) return null
    const opciones = Array.prototype.map.call(q.querySelectorAll('button[data-prueba^="idioma-"]'), b => ({
      respuesta: String(b.getAttribute('data-prueba')).slice(7).toUpperCase(), texto: (b.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40),
    }))
    const t = Array.prototype.map.call(q.querySelectorAll('div'), d => (d.childElementCount ? '' : (d.textContent || '').replace(/\s+/g, ' ').trim())).filter(Boolean)
    return { texto: (t[0] || '').slice(0, 120), pregunta: (t[1] || '').slice(0, 80), opciones }
  }
}

/**
 * Marca un punto del reproductor que NO cae sobre la pregunta de idioma ni sobre los botones del centro: a media altura y al
 * 12 % del borde izquierdo DEL REPRODUCTOR (en vertical el reproductor va girado 90°, así que en la pantalla es arriba, en el
 * centro). Es un div transparente sin eventos (`pointer-events: none`): el toque táctil de Appium cae en sus coordenadas, sobre
 * lo que la app tenga ahí (la capa que muestra/oculta los controles), como el dedo de una persona que toca fuera del cuadro.
 */
export function marcarPuntoLibre(marca) {
  for (const x of document.querySelectorAll('[data-jt="' + marca + '"]')) x.removeAttribute('data-jt')
  let p = document.getElementById('jt-punto-libre')
  if (!p) {
    p = document.createElement('div'); p.id = 'jt-punto-libre'; p.setAttribute('data-jt-punto', '')
    p.style.cssText = 'position:fixed;width:12px;height:12px;margin:-6px 0 0 -6px;pointer-events:none;background:transparent;z-index:2147483647'
    document.body.appendChild(p)
  }
  const girado = !!document.querySelector('[data-girado]')
  const x = girado ? innerWidth * 0.5 : innerWidth * 0.12
  const y = girado ? innerHeight * 0.12 : innerHeight * 0.5
  p.style.left = Math.round(x) + 'px'; p.style.top = Math.round(y) + 'px'
  p.setAttribute('data-jt', marca)
  return { x: Math.round(x), y: Math.round(y), girado }
}
export function quitarPuntoLibre() { const p = document.getElementById('jt-punto-libre'); if (p) p.remove(); return true }

/**
 * Sostiene los controles del reproductor mientras la prueba llega a tocarlos (30-dic, corrida 52704604580). La PWA los esconde
 * 4 s después del toque que los saca (`setTimeout(…, 4_000)` en Reproductor.tsx); una persona toca el botón en un segundo,
 * pero en el simulador cada toque de Appium tardó de 4 a 20 s en llegar, así que el botón ya no estaba (stale element) y el
 * paso daba por roto un «Siguiente capítulo» que funciona. Con `activo`, los temporizadores de EXACTAMENTE 4000 ms que la página
 * programe a partir de ahora duran `ms`; sin `activo`, se restaura `setTimeout` y devuelve cuántos se alargaron. Se activa solo
 * entre el toque que saca los controles y el momento en que aparecen: el toque del botón ya va con el setTimeout original, y
 * ese toque llama a `tocar()` de la app, que vuelve a programar el de 4 s normal.
 */
export function sostenerControles(activo, ms) {
  const w = window
  if (activo) {
    if (!w.__jtSetTimeout) {
      const orig = w.setTimeout
      w.__jtSetTimeout = orig
      w.__jtSostenidos = 0
      w.setTimeout = function (f, t, ...a) {
        if (t === 4000) { w.__jtSostenidos++; t = ms || 60000 }
        return orig.call(w, f, t, ...a)
      }
    }
    return true
  }
  const orig = w.__jtSetTimeout
  if (orig) { w.setTimeout = orig; delete w.__jtSetTimeout }
  return w.__jtSostenidos || 0
}
/** Cuántos temporizadores de 4 s se alargaron desde el último `sostenerControles(true)`. */
export function controlesSostenidos() { return window.__jtSostenidos || 0 }

/**
 * Apunta en la página cada toque que llega (touchstart y click, en captura: antes que la app): dónde cayó, sobre qué, si la
 * flecha ATRAS estaba en pantalla en ese momento (y su caja) y si el toque cayó en ella. Es lo único que dice si un toque de
 * Appium llegó tarde, cayó fuera o cayó en la flecha (volver.mjs). Devuelve la hora de la página (performance.now) para leer
 * desde ahí con leerToques. Se instala una vez.
 */
export function registrarToques() {
  if (!window.__jtToques) {
    window.__jtToques = []
    const SEL = 'button[aria-label="ATRAS"]'
    const desc = el => {
      if (!el || !el.tagName) return null
      const t = (el.closest && el.closest('button')) || el
      const l = t.getAttribute && t.getAttribute('aria-label'), j = t.getAttribute && t.getAttribute('data-jt')
      return t.tagName.toLowerCase() + (l ? '[' + l + ']' : '') + (j ? '{' + j + '}' : '')
    }
    const apunta = tipo => ev => {
      const p = (ev.touches && ev.touches[0]) || (ev.changedTouches && ev.changedTouches[0]) || ev
      const a = document.querySelector(SEL)
      let caja = null
      if (a) { const r = a.getBoundingClientRect(); caja = [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] }
      window.__jtToques.push({ t: Math.round(performance.now()), tipo, confiable: ev.isTrusted, x: Math.round(p.clientX), y: Math.round(p.clientY), en: desc(ev.target), enAtras: !!(ev.target && ev.target.closest && ev.target.closest(SEL)), atras: caja })
      if (window.__jtToques.length > 80) window.__jtToques.shift()
    }
    document.addEventListener('touchstart', apunta('touchstart'), { capture: true, passive: true })
    document.addEventListener('click', apunta('click'), true)
  }
  return Math.round(performance.now())
}
export function leerToques(desde) { return (window.__jtToques || []).filter(x => x.t >= desde) }

/** El centro de la flecha ATRAS y lo que la página tiene ahí (elementFromPoint: el mismo cálculo que decide quién recibe el dedo). */
export function golpeAtras() {
  const b = document.querySelector('button[aria-label="ATRAS"]')
  if (!b) return null
  const r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2
  const e = document.elementFromPoint(x, y)
  return { x: Math.round(x), y: Math.round(y), golpe: !!(e && e.closest && e.closest('button[aria-label="ATRAS"]')), encima: e ? e.tagName.toLowerCase() + (e.getAttribute('aria-label') ? '[' + e.getAttribute('aria-label') + ']' : '') : null }
}

/** Pausa el video (los controles de la PWA no se esconden con el video en pausa). true si estaba avanzando. */
export function pausarParaVolver() { const v = document.querySelector('video'); if (v && !v.paused) { v.pause(); return true } return false }

/** El título que la app tiene abierto (o esperando) en el reproductor, o null. */
export function tituloAbierto() {
  const ctl = window.__cz && window.__cz.ctl
  const v = ctl && ctl.ver && ctl.ver.value
  const e = ctl && ctl.espera && ctl.espera.value
  return { ver: v ? (v.titulo && v.titulo.id) || (v.canal && v.canal.id) || '?' : null, espera: e ? (e.titulo && e.titulo.id) || e.id || '?' : null, pantalla: !!document.querySelector('[data-video]') }
}

/** Foto del <video> único de la app. */
export function video() {
  const v = document.querySelector('video')
  if (!v) return { existe: false }
  let buf = null
  try { if (v.buffered.length) buf = +(v.buffered.end(v.buffered.length - 1)).toFixed(1) } catch (e) { /* nada */ }
  const src = v.currentSrc || v.getAttribute('src') || ''
  let calidad = null
  try { const q = v.getVideoPlaybackQuality && v.getVideoPlaybackQuality(); if (q) calidad = { total: q.totalVideoFrames, perdidos: q.droppedVideoFrames } } catch (e) { /* nada */ }
  return {
    existe: true,
    t: +(v.currentTime || 0).toFixed(2),
    dur: isFinite(v.duration) ? +v.duration.toFixed(1) : null,
    pausado: v.paused, terminado: v.ended,
    rs: v.readyState, ns: v.networkState,
    err: v.error ? { code: v.error.code, msg: String(v.error.message || '').slice(0, 80) } : null,
    muted: v.muted, vol: v.volume,
    tieneSrc: !!v.getAttribute('src'),
    formato: /\.m3u8|mpegurl/i.test(src) ? 'hls' : /\.mp4/i.test(src) ? 'mp4' : src ? 'otro' : null,
    ancho: v.videoWidth, alto: v.videoHeight,
    buf,
    bytesAudio: typeof v.webkitAudioDecodedByteCount === 'number' ? v.webkitAudioDecodedByteCount : null,
    bytesVideo: typeof v.webkitVideoDecodedByteCount === 'number' ? v.webkitVideoDecodedByteCount : null,
    calidad,
  }
}

/** Cuánto ocupa el reproductor y si está girado (iPhone en vertical lo pinta girado 90°). */
export function geometria() {
  const g = document.querySelector('[data-girado]')
  const raiz = g || (document.querySelector('[data-video]') || document.body).closest('div[style*="fixed"]')
  const r = raiz && raiz.getBoundingClientRect()
  const v = document.querySelector('video')
  const rv = v && v.getBoundingClientRect()
  const vv = window.visualViewport
  return {
    iw: innerWidth, ih: innerHeight, vw: vv ? Math.round(vv.width) : null, vh: vv ? Math.round(vv.height) : null,
    girado: !!g,
    caja: r ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } : null,
    video: rv ? { w: Math.round(rv.width), h: Math.round(rv.height) } : null,
    orientacion: (screen.orientation && screen.orientation.type) || null,
    anguloVentana: typeof window.orientation === 'number' ? window.orientation : null,
  }
}

/** Qué fuente está sonando según la sesión del reproductor (sin URLs). */
export function fuenteActual() {
  const s = window.__czSes
  if (!s) return null
  const f = s.actualF
  return {
    opcion: typeof s.actual === 'number' ? s.actual + 1 : null,
    web: f ? !!f.web : null,
    proveedor: f ? String(f.proveedor || '').slice(0, 30) : null,
    idiomas: f ? f.idiomas || [] : null,
    calidad: f ? f.calidad : null,
    opciones: s.estado && s.estado.fuentes ? s.estado.fuentes.map(o => o.texto + (o.fallida ? ' (falló)' : '')).slice(0, 8) : null,
  }
}

/** Eventos de fallo que la app guardó para mandar al panel (clase, código, motivo). */
export function eventosLocales() {
  try {
    return JSON.parse(localStorage.getItem('czplay.eventos') || '[]').map(x => x.evento || x).map(e => ({ clase: e.clase, codigo: e.codigo, motivo: String(e.motivo || '').slice(0, 300) })).slice(-20)
  } catch (e) { return [] }
}

export function traza() { return (window.__czTraza || []).slice(-40) }
export function errores() { return window.__errores || [] }

/** Cierra el reproductor y la sesión (suelta la «pantalla» de la cuenta). */
export function cerrarTodo(cerrarSesion) {
  const ctl = window.__cz?.ctl
  if (!ctl) return false
  try { ctl.cerrarReproductor() } catch (e) { /* nada */ }
  if (cerrarSesion) { try { ctl.cerrarSesion() } catch (e) { /* nada */ } }
  return true
}

/**
 * Mide el arranque DESDE LA PÁGINA: apunta (reloj de la página) cuándo el <video> pasa de 0,5 s y de 5 s. Sondear por WebDriver no
 * basta en un simulador lento: el 29-dic (Intel) cada lectura tardó 5-10 s y el primer avance solo se pudo acotar a «antes de 29 s».
 * Los eventos de <video> no burbujean, pero un oyente en fase de captura en `document` los ve igual.
 */
export function marcarArranque() {
  window.__arranque = { t0: performance.now(), toque: null, primer: null, cinco: null, pregunta: null, esperaRespuesta: false, respuesta: null }
  if (!window.__arranqueOido) {
    window.__arranqueOido = true
    // El reloj empieza en el toque de «Ver» (el táctil de Appium llega como touchstart; el de JavaScript, como click). Si se
    // espera la respuesta a la pregunta de idioma (marcarRespuesta), el toque siguiente es esa respuesta.
    const toque = () => {
      const x = window.__arranque
      if (!x) return
      if (x.toque == null) x.toque = performance.now()
      else if (x.esperaRespuesta && x.respuesta == null) { x.respuesta = performance.now(); x.esperaRespuesta = false }
    }
    document.addEventListener('touchstart', toque, true)
    document.addEventListener('click', toque, true)
    // Cuándo sale la pregunta de idioma, con el reloj de la página (sondear por WebDriver la vería segundos tarde).
    try {
      new MutationObserver(() => {
        const x = window.__arranque
        if (x && x.pregunta == null && document.querySelector('[data-prueba="pregunta-idioma"]')) x.pregunta = performance.now()
      }).observe(document.body, { childList: true, subtree: true })
    } catch (e) { /* sin MutationObserver: queda la hora del sondeo */ }
    document.addEventListener('timeupdate', e => {
      const x = window.__arranque, v = e.target
      if (!x || !v || typeof v.currentTime !== 'number') return
      if (x.primer == null && v.currentTime > 0.5) x.primer = performance.now()
      if (x.cinco == null && v.currentTime >= 5) x.cinco = performance.now()
    }, true)
  }
  return true
}
/** Milisegundos desde el toque (o desde marcarArranque si el toque no se vio) hasta 0,5 s y 5 s de video. */
export function leerArranque() {
  const a = window.__arranque
  if (!a) return null
  const base = a.toque != null ? a.toque : a.t0
  const d = t => (t == null ? null : Math.round(t - base))
  return { primer: d(a.primer), cinco: d(a.cinco), pregunta: d(a.pregunta), respuesta: d(a.respuesta), desde: a.toque != null ? 'toque' : 'marca' }
}
/** El próximo toque es la respuesta a la pregunta de idioma: queda su hora en el reloj de la página. */
export function marcarRespuesta() { const a = window.__arranque; if (a) { a.esperaRespuesta = true; a.respuesta = null } return !!a }

/** Pausa el <video> (para girar sin que el simulador esté decodificando 1080p). Devuelve currentTime. */
export function pausarVideo() {
  const v = document.querySelector('video')
  if (!v) return null
  v.pause()
  return +(v.currentTime || 0).toFixed(2)
}

/** Reanuda el <video>: el resultado de play() queda en window.__reanudar (ok o el nombre del error, p. ej. NotAllowedError). */
export function reanudarVideo() {
  const v = document.querySelector('video')
  if (!v) return 'sin video'
  window.__reanudar = 'pendiente'
  try {
    const p = v.play()
    if (p && p.then) p.then(() => { window.__reanudar = 'ok' }, e => { window.__reanudar = (e && e.name) || 'error' })
    else window.__reanudar = 'ok'
  } catch (e) { window.__reanudar = (e && e.name) || 'error' }
  return true
}
export function resultadoReanudar() { return window.__reanudar || null }

// ───────────── Series, TV en vivo y canales 24/7 (30-dic) ─────────────
// Lo que toca la PWA: `ctl.catalogo.value.series/titulo(id)/canal(id)` (el Catalogo de src/ui/dominio/catalogo.ts), `ctl.consultarCapitulos`,
// `ctl.consultarCanales`, `e.ir('ficha:<id>')` / `e.ir('live')`, `e.categoria/e.buscaCanal` (las señales de EstadoMovil) y, en el
// reproductor, `window.__czSes.estado` (EstadoReproductor de sesionVer.ts: capitulo, canal, enVivo, agotado, aviso, mensaje…).

/** Los primeros títulos de series del catálogo (ids y nombres: es contenido público de la app). */
export function seriesCatalogo(max) {
  const c = window.__cz?.ctl?.catalogo?.value
  const l = (c && (c.series || c.datos?.series)) || []
  return l.slice(0, max).map(t => ({ id: t.id, titulo: String(t.titulo || '').slice(0, 60) }))
}

/** Los capítulos de una serie ya con su ficha completa (la lista llega con la meta: `prepararTitulo`). Sin los especiales (T0). */
export function capitulosDe(id, max = 60) {
  const t = window.__cz?.ctl?.catalogo?.value?.titulo?.(id)
  const cs = (t && t.capitulos) || []
  const l = cs.map((c, i) => ({ i, t: c.t, e: c.e })).filter(x => x.t > 0 && x.e > 0).slice(0, max)
  return l.length ? l : null
}

/** Pide a la app que compruebe esos capítulos (lo mismo que hace la ficha con los que se ven). */
export function consultarCapitulos(id, indices) {
  const cz = window.__cz, t = cz?.ctl?.catalogo?.value?.titulo?.(id)
  if (!t) return false
  cz.ctl.consultarCapitulos(t, indices)
  return true
}

/** La etiqueta que la app tiene de cada clave («id:t:e» o «id» de canal): estado, idiomas, calidades y si el latino está en duda. */
export function dispDe(clave) {
  const x = window.__cz?.ctl?.disponibilidad?.value?.[clave]
  return x && x.estado !== 'COMPROBANDO' ? { estado: x.estado, calidades: x.calidades || [], idiomas: x.idiomas || [], enDuda: x.enDuda || null, buscando: x.buscando || null } : null
}

/** Pone la temporada de esa serie como la que ve la ficha (el chip «Temporada N»). */
export function ponerTemporada(id, temporada) { window.__cz.e.ponerTemporada(id, temporada); return true }

/**
 * Marca con data-jt=<marca> la tarjeta del capítulo `indice` (posición en titulo.capitulos) en la fila de su temporada de la ficha
 * (`[data-lista="eps:<id>:<temporada>"]`, hijos en el mismo orden que los capítulos de esa temporada) y la trae a la vista.
 * Devuelve cuántas tarjetas tiene la fila (0 = no está), o null si la fila no existe.
 */
export function marcarTarjetaCapitulo(id, indice, marca) {
  for (const x of document.querySelectorAll('[data-jt="' + marca + '"]')) x.removeAttribute('data-jt')
  const t = window.__cz?.ctl?.catalogo?.value?.titulo?.(id)
  const cs = (t && t.capitulos) || []
  const c = cs[indice]
  if (!c) return null
  const fila = document.querySelector('[data-lista="eps:' + id + ':' + c.t + '"]')
  if (!fila) return null
  const idx = []
  cs.forEach((x, i) => { if (x.t === c.t) idx.push(i) })
  const el = fila.children[idx.indexOf(indice)]
  if (!el) return 0
  try { el.scrollIntoView({ inline: 'center', block: 'nearest' }) } catch (e) { /* nada */ }
  el.setAttribute('data-jt', marca)
  return fila.children.length
}

/** Abre «TV en vivo» (si no está) y deja el buscador en el nombre del canal: así su fila es de las primeras. null = la app no tiene ese canal. */
export function irACanal(id) {
  const cz = window.__cz
  const c = cz?.ctl?.catalogo?.value?.canal?.(id)
  if (!c) return null
  if (cz.e.actual !== 'live') cz.e.ir('live')
  cz.e.buscaCanal.value = c.nombre
  cz.e.canal.value = 0
  return { id: c.id, nombre: c.nombre, cat: c.cat || null }
}
/** ¿La app ya tiene en su lista completa ese canal? (la lista de miles llega después de abrir «TV en vivo»). */
export function tieneCanal(id) { return !!window.__cz?.ctl?.catalogo?.value?.canal?.(id) }
/** Los primeros ids de canales de una categoría («Venezuela», «Series 24/7»…). */
export function canalesDeCategoria(cat, max) {
  const l = window.__cz?.ctl?.catalogo?.value?.canales?.(cat) || []
  return l.slice(0, max).map(c => ({ id: c.id, nombre: String(c.nombre || '').slice(0, 50) }))
}
/** Pide a la app que compruebe ese canal (como hace la lista con los que se ven). */
export function consultarCanal(id) {
  const cz = window.__cz, c = cz?.ctl?.catalogo?.value?.canal?.(id)
  if (!c) return false
  cz.ctl.consultarCanales([c])
  return true
}
/** Marca la fila de ese canal en la lista de «TV en vivo» y la trae a la vista. */
export function marcarFilaCanal(id, marca) {
  for (const x of document.querySelectorAll('[data-jt="' + marca + '"]')) x.removeAttribute('data-jt')
  const el = Array.prototype.find.call(document.querySelectorAll('[data-canal]'), e => e.getAttribute('data-canal') === id)
  if (!el) return false
  try { el.scrollIntoView({ block: 'center' }) } catch (e) { /* nada */ }
  el.setAttribute('data-jt', marca)
  return true
}

/** El reproductor tal como lo ve su sesión (sesionVer.ts): qué capítulo o canal tiene, si agotó las opciones y qué avisa. */
export function estadoSesion() {
  const e = window.__czSes && window.__czSes.estado
  if (!e) return null
  return {
    titulo: e.titulo ? e.titulo.id : null, capitulo: e.capitulo, canal: e.canal ? e.canal.id : null, enVivo: !!e.enVivo,
    cargando: !!e.cargando, reproduciendo: !!e.reproduciendo, agotado: !!e.agotado, pideToque: !!e.pideToque, terminado: !!e.terminado,
    aviso: e.aviso ? String(e.aviso).slice(0, 120) : null, mensaje: e.mensaje ? String(e.mensaje).slice(0, 120) : null,
    hayCapituloSiguiente: !!e.hayCapituloSiguiente, buffer: e.buffer ?? null,
    stream: window.__czSes.actualF && window.__czSes.actualF.stream ? String(window.__czSes.actualF.stream.name || '').replace(/\s+/g, ' ').slice(0, 60) : null,
  }
}

/** ¿Está el reproductor abierto en ese contenido? (serie: título y capítulo; canal: su id.) */
export function abiertoEn(id, capitulo) {
  const c = window.__cz && window.__cz.ctl
  const v = c && c.ver && c.ver.value, e = c && c.espera && c.espera.value
  if (capitulo == null) return !!((v && v.canal && v.canal.id === id) || (v && v.titulo && v.titulo.id === id))
  return !!((v && v.titulo && v.titulo.id === id && v.capitulo === capitulo) || (e && e.titulo && e.titulo.id === id && e.capitulo === capitulo))
}

/** El título (de la sesión del reproductor) en pantalla: «T1 · E2 · nombre» o «En vivo · …», para el informe. */
export function lineaReproductor() {
  const el = document.querySelector('[data-video]')
  const raiz = el && el.parentElement
  if (!raiz) return null
  const t = Array.prototype.map.call(raiz.querySelectorAll('div'), d => (d.childElementCount ? '' : (d.textContent || '').replace(/\s+/g, ' ').trim())).filter(Boolean)
  return t.slice(0, 3).join(' | ').slice(0, 200)
}

/**
 * Mide el avance del <video> DESDE LA PÁGINA, en tiempo de reproducción y no en el currentTime absoluto (un canal en vivo o un
 * capítulo con punto de retoma no empiezan en 0, y un 24/7 puede reajustar su punto al arrancar). `progreso` suma los avances
 * normales entre dos `timeupdate` (más de 0 y menos de 2,5 s): los saltos, hacia atrás o hacia delante, no cuentan como avance.
 * «5 s» = 5 s de progreso desde el primer `playing` tras marcar. Cada salto hacia atrás de más de 1 s (un bucle o una repetición: el
 * 29-dic Big Bang 24/7 volvía a empezar) queda apuntado con si ocurrió antes o después de los 5 s; las muestras (~1 por segundo);
 * y los toques (el primero, `toque`, es el que abrió el contenido).
 */
export function marcarAvance() {
  window.__avance = { t0: performance.now(), toque: null, base: null, baseWall: null, srcBase: null, primer: null, cinco: null, ultimoT: null, maxT: null, ultimoWall: null, progreso: 0, adelantos: 0, saltos: [], muestras: [], seeks: 0, pregunta: null, esperaRespuesta: false, respuesta: null }
  if (!window.__avanceOido) {
    window.__avanceOido = true
    const toque = () => {
      const x = window.__avance
      if (!x) return
      if (x.toque == null) x.toque = performance.now()
      else if (x.esperaRespuesta && x.respuesta == null) { x.respuesta = performance.now(); x.esperaRespuesta = false }
    }
    document.addEventListener('touchstart', toque, true)
    document.addEventListener('click', toque, true)
    try {
      new MutationObserver(() => {
        const x = window.__avance
        if (x && x.pregunta == null && document.querySelector('[data-prueba="pregunta-idioma"]')) x.pregunta = performance.now()
      }).observe(document.body, { childList: true, subtree: true })
    } catch (e) { /* sin MutationObserver: queda la hora del sondeo */ }
    document.addEventListener('playing', e => {
      const x = window.__avance, v = e.target
      if (!x || x.base != null || !v || typeof v.currentTime !== 'number') return
      x.base = v.currentTime; x.baseWall = performance.now(); x.srcBase = (v.currentSrc || '').slice(-40)
      x.ultimoT = v.currentTime; x.ultimoWall = x.baseWall
    }, true)
    document.addEventListener('seeking', () => { const x = window.__avance; if (x && x.base != null) x.seeks++ }, true)
    document.addEventListener('timeupdate', e => {
      const x = window.__avance, v = e.target
      if (!x || x.base == null || !v || typeof v.currentTime !== 'number') return
      const t = v.currentTime, ahora = performance.now()
      const dt = t - x.ultimoT
      if (dt > 0 && dt < 2.5) x.progreso += dt
      else if (dt <= -1) { if (x.saltos.length < 20) x.saltos.push({ msDesdeBase: Math.round(ahora - x.baseWall), de: +x.ultimoT.toFixed(1), a: +t.toFixed(1), despuesDeCinco: x.cinco != null }) }
      else if (dt >= 2.5) x.adelantos++
      x.ultimoT = t; x.ultimoWall = ahora
      if (x.maxT == null || t > x.maxT) x.maxT = t
      if (x.primer == null && x.progreso > 0.5) x.primer = ahora
      if (x.cinco == null && x.progreso >= 5) x.cinco = ahora
      const m = x.muestras
      if (!m.length || ahora - m[m.length - 1].w >= 1000) { m.push({ w: ahora, t: +t.toFixed(2), p: +x.progreso.toFixed(2) }); if (m.length > 120) m.shift() }
    }, true)
  }
  return true
}
/** Lo medido desde marcarAvance: ms desde el toque a 0,5 s y 5 s de reproducción, lo reproducido, los saltos y el ritmo. */
export function leerAvance() {
  const a = window.__avance
  if (!a) return null
  const base = a.toque != null ? a.toque : a.t0
  const d = t => (t == null ? null : Math.round(t - base))
  const ahora = performance.now()
  const reproducidoS = +a.progreso.toFixed(2)
  const pared = a.baseWall != null && a.ultimoWall != null ? (a.ultimoWall - a.baseWall) / 1000 : 0
  return {
    primer: d(a.primer), cinco: d(a.cinco), pregunta: d(a.pregunta), respuesta: d(a.respuesta), desde: a.toque != null ? 'toque' : 'marca',
    empezo: a.base != null, base: a.base != null ? +a.base.toFixed(2) : null, tUltimo: a.ultimoT != null ? +a.ultimoT.toFixed(2) : null, reproducidoS, paredS: +pared.toFixed(2),
    ritmo: pared > 3 ? +(reproducidoS / pared).toFixed(2) : null,
    saltos: a.saltos, adelantos: a.adelantos, seeks: a.seeks, hace: Math.round(ahora - (a.ultimoWall ?? a.t0)),
    muestras: a.muestras.slice(-12).map(m => [Math.round(m.w - (a.baseWall ?? a.t0)), m.t, m.p]),
  }
}
/** El próximo toque es la respuesta a la pregunta de idioma. */
export function marcarRespuestaAvance() { const a = window.__avance; if (a) { a.esperaRespuesta = true; a.respuesta = null } return !!a }

/** Cierra el reproductor (y una espera de «Un momento…») y saca su pantalla de la pila, como lo haría «Volver»: para pasar a otro candidato. */
export function cerrarYSalir() {
  const cz = window.__cz
  if (!cz) return false
  try { cz.ctl.cancelarEspera() } catch (e) { /* nada */ }
  try { cz.ctl.cerrarReproductor() } catch (e) { /* nada */ }
  if (cz.e.actual === 'player') cz.e.volver()
  return true
}
