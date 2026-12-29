// Estados de un paso y veredicto de la corrida.
//   ok              comprobado y bien;
//   fallo           comprobado y mal (de la app, o del guion);
//   aviso           funcionó, pero con un tropiezo que un usuario notaría (p. ej. la app preguntó el idioma porque el pedido no
//                   arrancó, y se vio en el otro): no es ok, deja la corrida en PARCIAL;
//   no_verificable  el simulador no pudo hacer la comprobación (p. ej. girar con el Mac Intel saturado): no dice nada de la app;
//   saltado         no se hizo (sin tiempo, o no hacía falta).

export const SIMBOLO = { ok: '✔', fallo: '✖', aviso: '!', no_verificable: '?', saltado: '⤼', 'en curso': '…' }

/** Estado de un paso, también de los JSON viejos (solo con `ok`). */
export const estadoDe = p => p.estado || (p.ok ? 'ok' : 'fallo')

/** OK · PARCIAL (nada falló, pero algo no se pudo comprobar, se saltó o salió con aviso) · FALLO. */
export function veredictoDe(R) {
  const pasos = R.pasos || []
  if (R.error || !pasos.length || pasos.some(p => ['fallo', 'en curso'].includes(estadoDe(p)))) return 'FALLO'
  return pasos.every(p => estadoDe(p) === 'ok') ? 'OK' : 'PARCIAL'
}
