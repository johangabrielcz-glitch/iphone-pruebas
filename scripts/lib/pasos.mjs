// Los pasos del recorrido: estado, tiempo, presupuesto y salto por falta de tiempo (los estados, en estados.mjs).
import { SIMBOLO } from './estados.mjs'

const AGOTADO = Symbol('agotado')
const esperarHasta = (promesa, ms) => Promise.race([promesa.then(() => true, () => true), new Promise(r => setTimeout(() => r(false), ms).unref())])

/**
 * Devuelve `paso(nombre, fn, opciones)`. Dependencias:
 *   R (resultado), restante() (ms que le quedan al recorrido), reservaFinalMs, log, captura, guardar,
 *   sesion() (la sesión de WebDriver, para cortar sus peticiones), limpiar (filtro de secretos), Abortar (clase), graciaMs.
 *
 * Opciones de cada paso:
 *   critico        si falla, se corta el resto (no tiene sentido seguir sin haber entrado, por ejemplo);
 *   presupuestoMs  tiempo máximo; si se agota, el paso queda en `siAgota` (fallo por defecto) y se sigue con el siguiente;
 *   minimoMs       si al recorrido le queda menos que esto (sin contar la reserva del final), el paso se salta;
 *   final          el último paso: puede usar la reserva del final;
 *   sinReserva     tampoco guarda la reserva del final (el primero: si no arranca, no hay pasos siguientes para los que guardarla).
 * `fn` puede lanzar un error con `noVerificable` (el simulador no pudo comprobarlo), `saltado` (no hacía falta) o `aviso`
 * (funcionó con un tropiezo que un usuario notaría).
 * `fn` recibe `{ abandonado }`: pasa a verdadero cuando se agota el presupuesto, para que lo que siga corriendo por dentro
 * (reintentos, esperas) lo vea y no empiece nada nuevo.
 */
export function crearPaso({ R, restante, reservaFinalMs = 0, log = () => {}, captura = async () => {}, guardar = () => {}, sesion = () => null, limpiar = t => t, Abortar = Error, graciaMs = 20_000 }) {
  return async function paso(nombre, fn, { critico = false, presupuestoMs = Infinity, minimoMs = 0, siAgota = 'fallo', final = false, sinReserva = false } = {}) {
    const p = { n: R.pasos.length + 1, nombre, ok: false, estado: 'en curso' }
    R.pasos.push(p)
    const disponible = restante() - (final || sinReserva ? 0 : reservaFinalMs)
    if (minimoMs && disponible < minimoMs) {
      Object.assign(p, { estado: 'saltado', error: `sin tiempo: quedan ${Math.max(0, Math.round(disponible / 1000))} s y el paso necesita ${Math.round(minimoMs / 1000)} s`, ms: 0 })
      log(`⤼ ${p.n}. ${nombre}: ${p.error}`); guardar(); return false
    }
    const presupuesto = Math.max(5_000, Math.min(presupuestoMs, disponible))
    guardar()
    const t = Date.now()
    log(`▶ ${p.n}. ${nombre} (presupuesto ${Math.round(presupuesto / 1000)} s)`)
    const ctl = { abandonado: false }
    const trabajo = Promise.resolve().then(() => fn(ctl))
    let reloj
    const agotado = new Promise(r => { reloj = setTimeout(() => r(AGOTADO), presupuesto); reloj.unref?.() })
    try {
      const v = await Promise.race([trabajo, agotado])
      if (v === AGOTADO) {
        ctl.abandonado = true
        Object.assign(p, { estado: siAgota, error: `presupuesto de ${Math.round(presupuesto / 1000)} s agotado${siAgota === 'no_verificable' ? ' (no verificable en este simulador)' : ''}` })
        // Que lo abandonado se deshaga antes de seguir: sus peticiones NUEVAS a Appium fallan al momento (las que ya iban, acaban).
        const s = sesion()
        if (s) s.corte = () => true
        p.deshecho = await esperarHasta(trabajo, graciaMs)
        if (s) s.corte = null
        trabajo.then(d => { p.detalleTardio = d }, e => { if (e?.detalle) p.detalle ??= e.detalle })
      } else { p.detalle = v; p.estado = 'ok' }
    } catch (e) {
      p.error = limpiar(String(e?.message ?? e)).slice(0, 1500)
      if (e?.detalle) p.detalle = e.detalle
      p.estado = e?.saltado ? 'saltado' : e?.noVerificable ? 'no_verificable' : e?.aviso ? 'aviso' : 'fallo'
    } finally { clearTimeout(reloj) }
    p.ok = p.estado === 'ok'
    p.ms = Date.now() - t
    if (p.ok) log(`✔ ${p.n}. ${nombre} (${Math.round(p.ms / 100) / 10}s)`)
    else {
      log(`${SIMBOLO[p.estado] || '✖'} ${p.n}. ${nombre} [${p.estado}]: ${p.error}`)
      if (p.estado === 'fallo') await captura(`fallo-${p.n}`).catch(() => {})
    }
    guardar()
    if (!p.ok && critico) throw new Abortar(`paso crítico fallido: ${nombre}`)
    return p.ok
  }
}
