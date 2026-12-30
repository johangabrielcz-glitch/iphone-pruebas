// Globos nativos de Safari (TipKit) encima de la página. El 29-dic (21:42, iOS 26.2) salió, unos 10 s después de pintarse la app,
// «View Bookmarks, Share Menu, and Open Tabs… You can now view these items in the ⋯ menu», con su X, tapando el cuarto de abajo
// de la pantalla. No toca el JavaScript (es interfaz de Safari, no de la página) pero sí los toques que caigan debajo.
// Se cierra como lo haría una persona: tocando su X, por WebDriverAgent directamente (elementos nativos), sin cambiar el contexto
// de Appium (que es la vista web y así se queda). Nunca falla el paso: si no lo encuentra o no puede, lo deja apuntado.
import { http1 } from './webdriver.mjs'

/** Textos de los globos conocidos (inglés: el simulador de GitHub está en inglés; español por si acaso). */
// (Nada genérico como «Open Tabs»: podría ser la etiqueta de un botón de la barra.)
export const TEXTOS_GLOBO = ['View Bookmarks, Share Menu', 'You can now view these items', 'Ver marcadores, menú']
export const BOTONES_CERRAR = ['Close', 'Dismiss', 'Cerrar', 'Descartar']

const comillas = t => `'${String(t).replace(/'/g, "\\'")}'`
export const predicadoTexto = () => `(type == 'XCUIElementTypeStaticText' OR type == 'XCUIElementTypeOther') AND (${TEXTOS_GLOBO.map(t => `label CONTAINS[c] ${comillas(t)}`).join(' OR ')})`
export const predicadoCerrar = () => `type == 'XCUIElementTypeButton' AND (label IN {${BOTONES_CERRAR.map(comillas).join(', ')}} OR name IN {${BOTONES_CERRAR.map(comillas).join(', ')}})`

/** De los botones «cerrar», el que está junto al texto del globo (mismo bloque: como mucho 250 pt por arriba o por abajo). */
export function botonDelGlobo(texto, botones) {
  if (!texto || !botones.length) return null
  const cy = texto.y + texto.height / 2
  const cerca = botones.filter(b => Math.abs(b.y + b.height / 2 - cy) <= 250 && b.width > 0 && b.height > 0)
  cerca.sort((a, b) => Math.abs(a.y - texto.y) - Math.abs(b.y - texto.y))
  return cerca[0] || null
}

const ID = 'element-6066-11e4-a52e-4f735466cecf'

/** Cliente mínimo de WDA: su /status trae el sessionId de la sesión que abrió Appium. */
function clienteWda(base, plazoMs) {
  const pedir = async (metodo, ruta, cuerpo) => {
    const r = await http1(metodo, `${base.replace(/\/$/, '')}${ruta}`, cuerpo, plazoMs)
    let j = {}
    try { j = r.texto ? JSON.parse(r.texto) : {} } catch { throw new Error(`WDA: respuesta que no es JSON (${r.status})`) }
    if (!r.ok || (j.value && typeof j.value.error === 'string')) throw new Error(`WDA ${metodo} ${ruta.replace(/session\/[^/]+/, 'session/…')}: ${j.value?.error ?? r.status} ${String(j.value?.message ?? '').slice(0, 120)}`)
    return j
  }
  return { pedir }
}

/**
 * Busca un globo de Safari y lo cierra tocando su X. Devuelve qué pasó: { visto, cerrado, texto, motivo, ms }.
 * `base`: la URL de WDA (http://127.0.0.1:8100). `plazoMs`: por petición (el simulador Intel tarda varios segundos en cada una).
 */
export async function cerrarGlobo({ base, plazoMs = 20_000, ahora = Date.now } = {}) {
  const t0 = ahora()
  const r = { visto: false, cerrado: false, texto: null, motivo: null, ms: null }
  try {
    const { pedir } = clienteWda(base, plazoMs)
    const sid = (await pedir('GET', '/status')).sessionId
    if (!sid) { r.motivo = 'WDA no tiene sesión abierta'; return r }
    const textos = (await pedir('POST', `/session/${sid}/elements`, { using: 'predicate string', value: predicadoTexto() })).value || []
    if (!textos.length) { r.motivo = 'no hay globo'; return r }
    r.visto = true
    const caja = async el => ({ ...(await pedir('GET', `/session/${sid}/element/${el[ID] ?? el.ELEMENT}/rect`)).value, el })
    const texto = await caja(textos[0])
    try { r.texto = String((await pedir('GET', `/session/${sid}/element/${textos[0][ID] ?? textos[0].ELEMENT}/attribute/label`)).value || '').slice(0, 120) } catch { /* nada */ }
    const botones = []
    for (const b of ((await pedir('POST', `/session/${sid}/elements`, { using: 'predicate string', value: predicadoCerrar() })).value || []).slice(0, 6)) botones.push(await caja(b))
    const x = botonDelGlobo(texto, botones)
    if (!x) { r.motivo = `globo sin X reconocible (${botones.length} botones «cerrar» en pantalla, ninguno junto al texto)`; return r }
    await pedir('POST', `/session/${sid}/element/${x.el[ID] ?? x.el.ELEMENT}/click`, {})
    // ¿Se fue? (TipKit lo quita con una animación corta)
    for (let i = 0; i < 4 && !r.cerrado; i++) {
      await new Promise(res => setTimeout(res, 700))
      r.cerrado = !((await pedir('POST', `/session/${sid}/elements`, { using: 'predicate string', value: predicadoTexto() })).value || []).length
    }
    if (!r.cerrado) r.motivo = 'se tocó la X pero el globo sigue'
    return r
  } catch (e) {
    r.motivo = String(e?.message ?? e).slice(0, 200)
    return r
  } finally { r.ms = ahora() - t0 }
}
