// Quita de un texto los secretos (tal cual, codificados para URL y escapados para JSON) antes de guardarlo o subirlo.
// El repositorio es público: lo que sale de aquí (resumen, JSON, registro de Appium) no puede llevar la cuenta de prueba.

const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Todas las formas en que un secreto puede aparecer escrito en un registro. */
export function variantes(secreto) {
  const s = String(secreto ?? '')
  if (s.length < 3) return [] // un secreto de 1-2 caracteres taparía medio texto: mejor ni intentarlo
  const set = new Set([s, encodeURIComponent(s), JSON.stringify(s).slice(1, -1), encodeURI(s), s.replace(/'/g, "\\'")])
  return [...set].filter(x => x.length >= 3).sort((a, b) => b.length - a.length)
}

export function limpiar(texto, secretos) {
  let t = String(texto ?? '')
  for (const sec of secretos) for (const v of variantes(sec)) t = t.replace(new RegExp(escRe(v), 'g'), '***')
  return t
}
