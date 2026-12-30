// Cliente mínimo de WebDriver (W3C) para hablar con Appium. Sin dependencias.
// Solo usa rutas estándar de W3C y dos de Appium (orientación y registros), comprobadas contra @appium/base-driver 4.x.
//
// Va con node:http y NO con fetch a propósito: el fetch de Node (undici) corta cualquier petición cuyas cabeceras tarden más de
// 300 s (headersTimeout) con un «fetch failed» pelado, y crear la sesión tarda más que eso cuando WebDriverAgent se compila
// (primera corrida real, 29-dic: «POST /session → fetch failed» a los 314 s). Aquí el único plazo es el que se pide.
import http from 'node:http'
import https from 'node:https'

export class ErrorWebDriver extends Error {
  constructor(codigo, mensaje, estado) { super(`${codigo}: ${mensaje}`); this.codigo = codigo; this.estado = estado }
}

const recorta = (s, n = 400) => { s = String(s ?? ''); return s.length > n ? `${s.slice(0, n)}…` : s }

export class Sesion {
  constructor(base, id, capacidades) {
    this.base = base.replace(/\/$/, ''); this.id = id; this.capacidades = capacidades
    /** Si devuelve verdadero, toda petición nueva falla al momento: deja que un paso abandonado por su presupuesto se deshaga. */
    this.corte = null
  }

  /** Crea la sesión. Appium tarda minutos la primera vez (compila WebDriverAgent): el plazo es largo a propósito (15 min). */
  static async crear(base, caps, plazoMs = PLAZO_SESION_MS) {
    const r = await pedir('POST', `${base.replace(/\/$/, '')}/session`, { capabilities: { alwaysMatch: caps, firstMatch: [{}] } }, plazoMs)
    const id = r?.sessionId
    if (!id) throw new ErrorWebDriver('sin sesión', recorta(JSON.stringify(r)))
    return new Sesion(base, id, r.capabilities ?? {})
  }

  req(metodo, ruta, cuerpo, plazoMs = 60_000) {
    if (this.corte?.()) return Promise.reject(new ErrorWebDriver('cancelado', `${metodo} ${ruta}: el paso se quedó sin presupuesto`))
    return pedir(metodo, `${this.base}/session/${this.id}${ruta}`, cuerpo, plazoMs)
  }

  ir(url, plazoMs = 90_000) { return this.req('POST', '/url', { url }, plazoMs) }
  url() { return this.req('GET', '/url') }

  /** Ejecuta una función en la página. La función debe ser autocontenida (se manda como texto). */
  js(fn, ...args) { return this.jsPlazo(60_000, fn, ...args) }
  /** Lo mismo con su propio plazo (lib/abrir.mjs: una lectura colgada mientras Safari carga no debe comerse toda la espera). */
  jsPlazo(plazoMs, fn, ...args) {
    const script = typeof fn === 'function' ? `return (${fn.toString()}).apply(null, arguments);` : String(fn)
    return this.req('POST', '/execute/sync', { script, args }, plazoMs)
  }

  /** Contextos de Appium (NATIVE_APP y un WEBVIEW_… por página de Safari). Con `appium:fullContextList`, objetos con url y title. */
  contextos(plazoMs = 30_000) { return this.req('GET', '/contexts', undefined, plazoMs) }
  contexto(plazoMs = 30_000) { return this.req('GET', '/context', undefined, plazoMs) }
  cambiarContexto(nombre, plazoMs = 30_000) { return this.req('POST', '/context', { name: nombre }, plazoMs) }

  async elemento(css) {
    const r = await this.req('POST', '/element', { using: 'css selector', value: css }, 30_000)
    return r['element-6066-11e4-a52e-4f735466cecf'] ?? r.ELEMENT ?? Object.values(r)[0]
  }
  click(id) { return this.req('POST', `/element/${id}/click`, {}, 30_000) }

  /**
   * Gira el dispositivo (XCUIDevice.orientation en WebDriverAgent). WDA no contesta hasta que Safari termina de girar o se rinde
   * («Unable To Rotate Device»): en un simulador saturado eso tardó ~2 min (29-dic, Intel). El plazo es largo para no dejar a WDA
   * ocupado con una petición abandonada que haga cola delante de las siguientes.
   */
  orientacion(o, plazoMs = 150_000) { return this.req('POST', '/appium/device/orientation', { orientation: o }, plazoMs) }
  /** Lo mismo por ángulos (ruta /rotation, la sirve WDA tal cual): z 0 = vertical, 270 = LANDSCAPE (izquierda), 90 = horizontal derecha. */
  rotacion(z, plazoMs = 150_000) { return this.req('POST', '/rotation', { x: 0, y: 0, z }, plazoMs) }
  /** Ajustes de la sesión (los de WDA, como animationCoolOffTimeout, se le reenvían). */
  ajustes(settings, plazoMs = 30_000) { return this.req('POST', '/appium/settings', { settings }, plazoMs) }
  async tiposDeLog() { return this.req('GET', '/se/log/types', undefined, 20_000) }
  async log(tipo) { return this.req('POST', '/se/log', { type: tipo }, 30_000) }

  /** Captura de pantalla por WebDriver (PNG en base64): respaldo cuando `simctl io screenshot` no contesta. */
  captura(plazoMs = 60_000) { return this.req('GET', '/screenshot', undefined, plazoMs) }

  async cerrar() { try { await pedir('DELETE', `${this.base}/session/${this.id}`, undefined, 60_000) } catch { /* ya no estaba */ } }
}

/** Plazo de crear la sesión: 15 min. El servidor de Appium tiene que aguantar lo mismo (`--keep-alive-timeout`, ver correr.mjs). */
export const PLAZO_SESION_MS = 15 * 60_000

/** Una petición HTTP con un único plazo total (`plazoMs`): ni headersTimeout ni bodyTimeout escondidos. */
export function http1(metodo, url, cuerpo, plazoMs) {
  return new Promise((resolver, rechazar) => {
    const u = new URL(url)
    const datos = cuerpo === undefined ? undefined : Buffer.from(JSON.stringify(cuerpo), 'utf8')
    let hecho = false
    const fin = (f, v) => { if (hecho) return; hecho = true; clearTimeout(reloj); f(v) }
    const req = (u.protocol === 'https:' ? https : http).request(u, {
      method: metodo,
      agent: false, // una conexión por petición: nada de sockets reutilizados que Appium ya cerró (ECONNRESET al azar)
      headers: { 'content-type': 'application/json; charset=utf-8', ...(datos ? { 'content-length': datos.length } : {}) },
    }, resp => {
      const trozos = []
      resp.on('data', d => trozos.push(d))
      resp.on('end', () => fin(resolver, { status: resp.statusCode, ok: resp.statusCode >= 200 && resp.statusCode < 300, texto: Buffer.concat(trozos).toString('utf8') }))
      resp.on('error', e => fin(rechazar, e))
    })
    const reloj = setTimeout(() => { const e = Object.assign(new Error(`sin respuesta en ${Math.round(plazoMs / 1000)} s`), { name: 'AbortError' }); fin(rechazar, e); req.destroy(e) }, plazoMs)
    req.on('error', e => fin(rechazar, e))
    req.end(datos)
  })
}

/** Texto legible de un error de red: código y causa, no solo «fetch failed». */
export function motivoRed(e) {
  const partes = [e?.message ?? String(e)]
  if (e?.code && !String(e.message).includes(e.code)) partes.push(`(${e.code})`)
  if (e?.cause) partes.push(`causa: ${e.cause.code ? `${e.cause.code} ` : ''}${e.cause.message ?? e.cause}`)
  return partes.join(' ')
}

export async function pedir(metodo, url, cuerpo, plazoMs = 60_000) {
  const t0 = Date.now()
  let resp
  try {
    resp = await http1(metodo, url, cuerpo, plazoMs)
  } catch (e) {
    const s = Math.round((Date.now() - t0) / 1000)
    throw new ErrorWebDriver(e?.name === 'AbortError' ? 'plazo' : 'red', `${metodo} ${url.replace(/\/session\/[^/]+/, '/session/…')} → ${recorta(motivoRed(e))} (a los ${s} s)`)
  }
  const texto = resp.texto
  let j
  try { j = texto ? JSON.parse(texto) : {} } catch { throw new ErrorWebDriver('respuesta', `no es JSON (${resp.status}): ${recorta(texto)}`, resp.status) }
  const v = j?.value
  if (!resp.ok || (v && typeof v === 'object' && typeof v.error === 'string')) throw new ErrorWebDriver(v?.error ?? `http ${resp.status}`, recorta(v?.message ?? texto), resp.status)
  // W3C: todo viene en { value }; en /session, value = { sessionId, capabilities }.
  return v
}
