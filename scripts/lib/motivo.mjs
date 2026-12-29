// Motivos legibles de fallos de procesos hijos, para el JSON y las anotaciones.

/** El motivo completo de un fallo de execFile: si se agotó el plazo (y lo matamos), el código, la señal y lo que dijo. */
export function motivoExec(e, stderr, plazoMs) {
  if (!e) return null
  const partes = []
  if (e.killed || e.signal === 'SIGKILL' || e.signal === 'SIGTERM') partes.push(`sin respuesta en ${plazoMs / 1000} s (cortado con ${e.signal || 'señal'})`)
  else if (e.code != null) partes.push(`código ${e.code}`)
  const err = String(stderr || '').trim() || String(e.message || '').split('\n').slice(1).join(' ').trim()
  if (err) partes.push(`stderr: ${err.slice(0, 400)}`)
  if (!partes.length) partes.push(String(e.message || e).slice(0, 300))
  return partes.join(' · ')
}
