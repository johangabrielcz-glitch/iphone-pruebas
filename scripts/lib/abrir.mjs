// Paso «abrir la PWA en Safari»: navegar y esperar a que la app esté (window.__cz.ctl), sabiendo en todo momento QUÉ página
// tiene enganchada WebDriver.
//
// Por qué no basta con «esperar 45 s a que exista window.__cz» (29-dic 21:42, Mac Intel, run 52656693545): Appium mandó la
// navegación y contestó a los 6 s, pero Safari siguió 73 s en su página de inicio (about:blank) sin pedir NADA al servidor (el
// registro de Caddy: la primera petición llegó 73 s después y la app entera se sirvió en 4 s). La primera lectura por WebDriver se
// quedó colgada 65 s esperando a esa carga; la espera de 45 s se agotó durante esa ÚNICA lectura y el paso falló con la app a
// punto de pintarse. Era la misma página: dos minutos después, la misma sesión, sin cambiar de contexto, vio window.__cz.
//
// Aquí: el plazo es por tiempo y largo en Intel; cada lectura tiene su propio plazo y una lectura colgada no se come la espera;
// cada sondeo apunta dónde está la página (URL, readyState, título); y si la página enganchada está quieta en otro sitio
// (about:blank ya cargada), se miran los contextos de Appium y se cambia al de nuestra URL si existe, o se navega otra vez.

/** En la página: dónde está y si la app ya arrancó. Autocontenida (se manda como texto). */
export function sondaCarga() {
  let cz = false
  try { cz = !!(window.__cz && window.__cz.ctl) } catch (e) { /* nada */ }
  return { href: String(location.href), ready: document.readyState, titulo: String(document.title || '').slice(0, 80), cz }
}

/** Plazos del paso según el simulador. Intel: la primera carga tardó 73 s en empezar (29-dic). */
export function plazosAbrir(lento) {
  return lento
    ? { totalMs: 240_000, lecturaMs: 60_000, cadaMs: 1_500, quietoMs: 60_000, navegarMs: 150_000 }
    : { totalMs: 75_000, lecturaMs: 20_000, cadaMs: 1_000, quietoMs: 20_000, navegarMs: 90_000 }
}

/** ¿La URL es la de la app? Se compara por origen (la app puede cambiar la ruta o la consulta al arrancar). */
export function esNuestra(href, url) {
  try { return new URL(href).origin === new URL(url).origin } catch { return false }
}

/** Lo que devuelve Appium en GET /contexts, en una forma: con `appium:fullContextList` son objetos {id, url, title}; sin él, textos. */
export function normalizarContextos(v) {
  return (Array.isArray(v) ? v : []).map(c => (typeof c === 'string' ? { id: c } : { id: c?.id ?? null, url: c?.url ?? null, titulo: c?.title ?? null })).filter(c => c.id)
}

/** Entre los contextos, el WEBVIEW con nuestra URL (si hay más de uno, el último: la pestaña más nueva). */
export function contextoNuestro(contextos, url) {
  const web = contextos.filter(c => /^WEBVIEW/.test(c.id) && c.url && esNuestra(c.url, url))
  return web.length ? web[web.length - 1] : null
}

const dormir = ms => new Promise(r => setTimeout(r, ms))
const recorta = (s, n = 160) => { s = String(s ?? ''); return s.length > n ? `${s.slice(0, n)}…` : s }

/** Una URL sin datos: solo esquema y host abreviado (el resultado va a un repo público; limpiar() hace el resto). */
const dondeCorto = href => { try { const u = new URL(href); return u.protocol === 'about:' ? href : `${u.protocol}//${u.host}${u.pathname}` } catch { return recorta(href, 60) } }

/**
 * Navega a `url` y espera a la app. `s` es la sesión (Sesion de webdriver.mjs o un doble con la misma forma: ir, jsPlazo,
 * contextos, contexto, cambiarContexto). Devuelve el detalle; si no arranca, lanza un Error con el diagnóstico en `detalle`.
 */
export async function abrirPwa({ s, url, lento = false, plazos = plazosAbrir(lento), log = () => {}, ahora = Date.now } = {}) {
  const t0 = ahora()
  const d = { ms: null, navegar: null, lecturas: 0, colgadas: 0, primeraRespuestaMs: null, enNuestraMs: null, intentos: [], contextos: null, cambioContexto: null, renavegado: false, ultimo: null }
  const anotar = x => { d.intentos.push(x); if (d.intentos.length > 40) d.intentos.splice(1, 1) } // el primero se queda: es el que más dice

  const navegar = async motivo => {
    const t = ahora()
    try { await s.ir(url, plazos.navegarMs); return { ms: ahora() - t, ok: true, motivo } } catch (e) { return { ms: ahora() - t, ok: false, motivo, error: recorta(e?.message) } }
  }
  d.navegar = await navegar('inicio')
  if (!d.navegar.ok) log(`  la navegación no contestó bien (${d.navegar.error}): sigo mirando la página`)

  let quietoDesde = null // desde cuándo la página enganchada está cargada y en otro sitio
  let mirados = false
  while (true) {
    const pasado = ahora() - t0
    if (pasado >= plazos.totalMs) break
    if (s.corte?.()) break
    const t = ahora()
    let v = null, err = null
    try { v = await s.jsPlazo(Math.min(plazos.lecturaMs, Math.max(5_000, plazos.totalMs - pasado)), sondaCarga) } catch (e) { err = e }
    const dur = ahora() - t
    d.lecturas++
    if (err) {
      if (err.codigo === 'plazo') d.colgadas++
      anotar({ ms: t - t0, dur, error: recorta(`${err.codigo ?? ''} ${err.message ?? err}`, 120) })
      if (err.codigo === 'plazo') log(`  la lectura de la página no contestó en ${Math.round(dur / 1000)} s (a los ${Math.round((ahora() - t0) / 1000)} s): sigo`)
    } else if (v) {
      if (d.primeraRespuestaMs == null) d.primeraRespuestaMs = ahora() - t0
      const nuestra = esNuestra(v.href, url)
      if (nuestra && d.enNuestraMs == null) d.enNuestraMs = ahora() - t0
      d.ultimo = { donde: dondeCorto(v.href), ready: v.ready, titulo: v.titulo, cz: v.cz }
      anotar({ ms: t - t0, dur, donde: d.ultimo.donde, ready: v.ready, cz: v.cz })
      if (v.cz) { d.ms = ahora() - t0; return d }
      quietoDesde = !nuestra && v.ready === 'complete' ? (quietoDesde ?? ahora()) : null
    }
    // La página enganchada lleva rato cargada en otro sitio (o WebDriver no contesta nada): ¿qué páginas ve Appium?
    const atascado = (quietoDesde != null && ahora() - quietoDesde >= plazos.quietoMs) || (d.primeraRespuestaMs == null && ahora() - t0 >= plazos.quietoMs)
    if (atascado && !mirados) {
      mirados = true
      d.contextos = await mirarContextos(s, url)
      log(`  contextos de Appium: ${d.contextos.lista ? d.contextos.lista.map(c => `${c.id}${c.url ? ` (${dondeCorto(c.url)})` : ''}`).join(', ') : d.contextos.error} · actual ${d.contextos.actual ?? '?'}`)
      const bueno = d.contextos.lista ? contextoNuestro(d.contextos.lista, url) : null
      if (bueno && bueno.id !== d.contextos.actual) {
        try { await s.cambiarContexto(bueno.id); d.cambioContexto = { a: bueno.id, desde: d.contextos.actual, ok: true } } catch (e) { d.cambioContexto = { a: bueno.id, desde: d.contextos.actual, ok: false, error: recorta(e?.message) } }
        log(`  cambio al contexto con la app (${bueno.id}): ${d.cambioContexto.ok ? 'hecho' : d.cambioContexto.error}`)
        quietoDesde = null
        continue
      }
      if (quietoDesde != null && !bueno) {
        // Nadie tiene nuestra página: la navegación se perdió. Una vez más, y desde aquí el mismo margen.
        d.renavegado = await navegar('la página enganchada seguía quieta en otro sitio')
        log(`  navego otra vez (${d.renavegado.ok ? `contestó en ${Math.round(d.renavegado.ms / 1000)} s` : d.renavegado.error})`)
        quietoDesde = null
        continue
      }
    }
    await dormir(plazos.cadaMs)
  }
  d.ms = ahora() - t0
  throw Object.assign(new Error(motivoNoArranco(d, plazos)), { detalle: d })
}

/** GET /context y /contexts, sin que un fallo tumbe el paso. */
async function mirarContextos(s, url) {
  const r = { actual: null, lista: null, error: null }
  try { r.actual = await s.contexto() } catch (e) { r.error = recorta(e?.message, 120) }
  try { r.lista = normalizarContextos(await s.contextos()); r.nuestro = contextoNuestro(r.lista, url)?.id ?? null } catch (e) { r.error = recorta(e?.message, 120) }
  return r
}

/** El porqué, en una frase que se entienda sin abrir el JSON. */
export function motivoNoArranco(d, plazos) {
  const s = Math.round(plazos.totalMs / 1000)
  if (d.primeraRespuestaMs == null) return `la app no arrancó en ${s} s: WebDriver no contestó ninguna lectura de la página (${d.lecturas} lecturas, ${d.colgadas} sin respuesta en ${Math.round(plazos.lecturaMs / 1000)} s)`
  const u = d.ultimo
  if (u && !u.cz && d.enNuestraMs == null) return `la app no arrancó en ${s} s: la página enganchada por WebDriver nunca llegó a la app (última: ${u.donde}, ${u.ready})${d.renavegado ? '; se navegó otra vez' : ''}${d.contextos?.lista ? `; contextos: ${d.contextos.lista.map(c => c.id).join(', ')}` : ''}`
  return `la app no arrancó en ${s} s: la página de la app cargó (${u?.ready ?? '?'}) pero no hay window.__cz${d.colgadas ? ` (${d.colgadas} lecturas sin respuesta)` : ''}`
}
