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
