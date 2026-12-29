// Cliente mínimo de WebDriver (W3C) para hablar con Appium. Sin dependencias: Node 22 trae fetch.
// Solo usa rutas estándar de W3C y dos de Appium (orientación y registros), comprobadas contra @appium/base-driver 4.x.

export class ErrorWebDriver extends Error {
  constructor(codigo, mensaje, estado) { super(`${codigo}: ${mensaje}`); this.codigo = codigo; this.estado = estado }
}

const recorta = (s, n = 400) => { s = String(s ?? ''); return s.length > n ? `${s.slice(0, n)}…` : s }

export class Sesion {
  constructor(base, id, capacidades) { this.base = base.replace(/\/$/, ''); this.id = id; this.capacidades = capacidades }

  /** Crea la sesión. Appium tarda minutos la primera vez (compila WebDriverAgent): el plazo es largo a propósito. */
  static async crear(base, caps, plazoMs = 600_000) {
    const r = await pedir('POST', `${base.replace(/\/$/, '')}/session`, { capabilities: { alwaysMatch: caps, firstMatch: [{}] } }, plazoMs)
    const id = r?.sessionId
    if (!id) throw new ErrorWebDriver('sin sesión', recorta(JSON.stringify(r)))
    return new Sesion(base, id, r.capabilities ?? {})
  }

  req(metodo, ruta, cuerpo, plazoMs = 60_000) { return pedir(metodo, `${this.base}/session/${this.id}${ruta}`, cuerpo, plazoMs) }

  ir(url, plazoMs = 90_000) { return this.req('POST', '/url', { url }, plazoMs) }
  url() { return this.req('GET', '/url') }

  /** Ejecuta una función en la página. La función debe ser autocontenida (se manda como texto). */
  js(fn, ...args) {
    const script = typeof fn === 'function' ? `return (${fn.toString()}).apply(null, arguments);` : String(fn)
    return this.req('POST', '/execute/sync', { script, args }, 60_000)
  }

  async elemento(css) {
    const r = await this.req('POST', '/element', { using: 'css selector', value: css }, 30_000)
    return r['element-6066-11e4-a52e-4f735466cecf'] ?? r.ELEMENT ?? Object.values(r)[0]
  }
  click(id) { return this.req('POST', `/element/${id}/click`, {}, 30_000) }

  orientacion(o) { return this.req('POST', '/appium/device/orientation', { orientation: o }, 30_000) }
  async tiposDeLog() { return this.req('GET', '/se/log/types', undefined, 20_000) }
  async log(tipo) { return this.req('POST', '/se/log', { type: tipo }, 30_000) }

  async cerrar() { try { await pedir('DELETE', `${this.base}/session/${this.id}`, undefined, 60_000) } catch { /* ya no estaba */ } }
}

export async function pedir(metodo, url, cuerpo, plazoMs = 60_000) {
  const ac = new AbortController()
  const t = setTimeout(() => ac.abort(), plazoMs)
  let resp, texto
  try {
    resp = await fetch(url, { method: metodo, headers: { 'content-type': 'application/json; charset=utf-8' }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo), signal: ac.signal })
    texto = await resp.text()
  } catch (e) {
    throw new ErrorWebDriver(e?.name === 'AbortError' ? 'plazo' : 'red', `${metodo} ${url.replace(/\/session\/[^/]+/, '/session/…')} → ${recorta(e?.message ?? e)}`)
  } finally { clearTimeout(t) }
  let j
  try { j = texto ? JSON.parse(texto) : {} } catch { throw new ErrorWebDriver('respuesta', `no es JSON (${resp.status}): ${recorta(texto)}`, resp.status) }
  const v = j?.value
  if (!resp.ok || (v && typeof v === 'object' && typeof v.error === 'string')) throw new ErrorWebDriver(v?.error ?? `http ${resp.status}`, recorta(v?.message ?? texto), resp.status)
  // W3C: todo viene en { value }; en /session, value = { sessionId, capabilities }.
  return v
}
