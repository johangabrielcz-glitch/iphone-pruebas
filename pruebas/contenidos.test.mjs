import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ordenarPorPreferencia, elegirParCapitulos, fuerzaCapitulo, fuerzaPar, ordenarSeriesProbadas, clasificarIntento, juzgarSostenido, decidirCandidatos,
  SERIES_PREFERIDAS, CANALES_247_PREFERIDOS, ESPN_LATAM, ESPN_LATAM_PREFERIDOS, ESPN_ROTULOS, ESPN_MINIMO,
} from '../scripts/lib/contenidos.mjs'

const lista = [{ id: 'a' }, { id: 'tt0903747' }, { id: 'b' }, { id: 'tt9813792' }]

test('preferidos primero y en su orden, luego el resto sin repetir', () => {
  assert.deepEqual(ordenarPorPreferencia(lista, SERIES_PREFERIDAS).map(x => x.id), ['tt0903747', 'tt9813792', 'a', 'b'])
  assert.deepEqual(ordenarPorPreferencia(lista, ['zzz', 'b', 'b']).map(x => x.id), ['b', 'a', 'tt0903747', 'tt9813792'])
})

test('Big Bang 24/7 es el primer preferido de los 24/7 (el del bucle del 29-dic)', () => {
  assert.equal(CANALES_247_PREFERIDOS[0], 'cz247:tt0898266')
})

test('el par de capítulos son dos seguidos de la temporada más baja, sin especiales', () => {
  const caps = [{ i: 0, t: 0, e: 1 }, { i: 1, t: 1, e: 1 }, { i: 2, t: 1, e: 2 }, { i: 3, t: 2, e: 1 }]
  assert.deepEqual(elegirParCapitulos(caps), { a: caps[1], b: caps[2] })
  // el especial T0 no cuenta aunque sea el primero de la lista
  assert.deepEqual(elegirParCapitulos([{ i: 0, t: 0, e: 1 }, { i: 1, t: 0, e: 2 }, { i: 2, t: 1, e: 1 }]), null)
  // sin dos seguidos (saltos en la lista) no hay par
  assert.equal(elegirParCapitulos([{ i: 1, t: 1, e: 1 }, { i: 3, t: 1, e: 2 }]), null)
  assert.equal(elegirParCapitulos([]), null)
  assert.equal(elegirParCapitulos(null), null)
  // prefiere la temporada más baja aunque otra aparezca antes en la lista
  const orden = [{ i: 0, t: 2, e: 1 }, { i: 1, t: 2, e: 2 }, { i: 2, t: 1, e: 1 }, { i: 3, t: 1, e: 2 }]
  assert.equal(elegirParCapitulos(orden).a.t, 1)
})

test('fuerza de un capítulo: latino sin duda 2, latino 1, sin latino 0,5, no se puede 0', () => {
  assert.equal(fuerzaCapitulo({ estado: 'LISTA', idiomas: ['LATINO', 'INGLES'] }), 2)
  assert.equal(fuerzaCapitulo({ estado: 'TARDA', idiomas: ['LATINO'] }), 1)
  assert.equal(fuerzaCapitulo({ estado: 'LISTA', idiomas: ['LATINO'], enDuda: 'LATINO' }), 1)
  assert.equal(fuerzaCapitulo({ estado: 'LISTA', idiomas: ['INGLES'] }), 0.5)
  assert.equal(fuerzaCapitulo({ estado: 'NO_DISPONIBLE', idiomas: ['LATINO'] }), 0)
  assert.equal(fuerzaCapitulo(null), 0)
  assert.equal(fuerzaPar({ estado: 'LISTA', idiomas: ['LATINO'] }, { estado: 'TARDA', idiomas: ['LATINO'] }), 1)
  assert.equal(fuerzaPar({ estado: 'LISTA', idiomas: ['LATINO'] }, null), 0)
})

test('las series probadas se ordenan por fuerza y se descartan las que no se pueden ver', () => {
  const ok = { estado: 'LISTA', idiomas: ['LATINO'] }, tarda = { estado: 'TARDA', idiomas: ['LATINO'] }
  const o = ordenarSeriesProbadas([{ id: 'x', disp: [tarda, ok] }, { id: 'y', disp: [ok, ok] }, { id: 'z', disp: [ok, null] }, { id: 'w', disp: [ok, ok] }])
  assert.deepEqual(o.map(x => [x.id, x.fuerza]), [['y', 2], ['w', 2], ['x', 1]])
})

test('un arranque que llega a 5 s dentro del umbral con audio es ok', () => {
  assert.equal(clasificarIntento({ cinco: 3200, umbral: 30000, audio: true }).clase, 'ok')
  assert.equal(clasificarIntento({ cinco: 3200, umbral: 30000, audio: false }).clase, 'app')
})

test('de quién es el fallo: la fuente (agotó opciones, error de media, probando otras) o la app (toque, nada)', () => {
  const c = o => clasificarIntento({ umbral: 30000, ...o })
  assert.equal(c({ ses: { agotado: true, aviso: 'Este canal no está disponible ahora.' } }).clase, 'fuente')
  assert.equal(c({ video: { err: { code: 4, msg: 'x' } } }).clase, 'fuente')
  assert.equal(c({ ses: { cargando: true, mensaje: 'Probando la opción 2 de 3…' } }).clase, 'fuente')
  assert.equal(c({ preguntaIdioma: true }).clase, 'fuente')
  assert.equal(c({ pideToque: true }).clase, 'app')
  assert.equal(c({ ses: { pideToque: true } }).clase, 'app')
  assert.equal(c({ bloqueo: 'Tus pantallas están ocupadas' }).clase, 'app')
  assert.equal(c({ empezo: false, ses: { cargando: true } }).clase, 'app')
  assert.equal(c({ empezo: true }).clase, 'app')
  // llegó, pero tarde y sin que la app avisara de nada: de la app; con opciones fallidas anunciadas: de la fuente
  assert.equal(c({ cinco: 41000, empezo: true }).clase, 'app')
  assert.equal(c({ cinco: 41000, empezo: true, ses: { cargando: false, mensaje: 'Probando la opción 2 de 3…', agotado: false } }).clase, 'app')
  assert.match(c({ pideToque: true }).motivo, /Toca para ver/)
})

test('sostenido: el tiempo que retrocede es fallo en un 24/7 y aviso en una serie o un canal; ritmo anómalo es aviso', () => {
  const saltos = [{ msDesdeBase: 12000, de: 40.2, a: 3.1 }]
  assert.equal(juzgarSostenido({ reproducidoS: 20, saltos, ritmo: 1, minS: 10, es247: true }).estado, 'fallo')
  assert.equal(juzgarSostenido({ reproducidoS: 20, saltos, ritmo: 1, minS: 10, es247: false }).estado, 'aviso')
  assert.equal(juzgarSostenido({ reproducidoS: 20, saltos: [], ritmo: 1, minS: 10, es247: true }).estado, 'ok')
  const corta = juzgarSostenido({ reproducidoS: 4, saltos: [], ritmo: 1, minS: 10 }); assert.equal(corta.estado, 'fallo'); assert.equal(corta.quien, 'fuente')
  assert.equal(juzgarSostenido({ reproducidoS: 20, saltos, ritmo: 1, minS: 10, es247: true }).quien, 'app')
  assert.equal(juzgarSostenido({ reproducidoS: 20, saltos: [], ritmo: 0.3, minS: 10 }).estado, 'aviso')
  assert.equal(juzgarSostenido({ reproducidoS: 20, saltos: [], ritmo: null, minS: 10 }).estado, 'ok')
})

test('decidir con varios candidatos: fuente caída se salta; falla sin explicación degrada a aviso; todos de la fuente no es fallo de la app', () => {
  const ok = { nombre: 'B', clase: 'ok', motivo: null }, f = { nombre: 'A', clase: 'fuente', motivo: 'agotó las opciones' }, a = { nombre: 'A', clase: 'app', motivo: 'sin avance' }
  assert.equal(decidirCandidatos([ok]).estado, 'ok')
  const d1 = decidirCandidatos([f, ok]); assert.equal(d1.estado, 'ok'); assert.equal(d1.omitidos.length, 1)
  const d2 = decidirCandidatos([a, ok]); assert.equal(d2.estado, 'aviso'); assert.match(d2.mensaje, /sirvió «B»/)
  assert.equal(decidirCandidatos([f, { ...ok, aviso: 'tropiezo' }]).estado, 'aviso')
  const d3 = decidirCandidatos([f, { ...f, nombre: 'C' }]); assert.equal(d3.estado, 'aviso'); assert.match(d3.mensaje, /es de la fuente, no de la app/)
  assert.equal(decidirCandidatos([f, a]).estado, 'fallo')
  assert.equal(decidirCandidatos([a]).estado, 'fallo')
  assert.equal(decidirCandidatos([]).estado, 'fallo')
  // evidencia firme de la app: otra señal que sí sirve no la borra (el 24/7 que se repite, el toque que no arranca)
  const firme = { nombre: 'Big Bang', clase: 'app', firme: true, motivo: 'el tiempo retrocedió' }
  const d4 = decidirCandidatos([firme, ok]); assert.equal(d4.estado, 'fallo'); assert.match(d4.mensaje, /otra señal sí sirvió/)
  assert.equal(decidirCandidatos([f, firme]).estado, 'fallo')
})

test('lo que es evidencia firme de la app', () => {
  const c = o => clasificarIntento({ umbral: 30000, ...o })
  assert.equal(c({ pideToque: true }).firme, true)
  assert.equal(c({ cinco: 3000, audio: false }).firme, true)
  assert.equal(c({ bloqueo: 'x' }).firme, true)
  assert.equal(c({ empezo: false }).firme, undefined)
})

test('ESPN Latinoamérica: primero los que pidió Johan (3, 7, Premium), sin repetidos y con reserva de sobra', () => {
  assert.deepEqual(ESPN_LATAM_PREFERIDOS.slice(0, 3), ['cztv:ESPN3LatinAmerica.us', 'cztv:ESPN7LatinAmerica.us', 'cztv:ESPNPremium.ar'])
  assert.equal(new Set(ESPN_LATAM_PREFERIDOS).size, ESPN_LATAM.length)
  assert.ok(ESPN_MINIMO >= 3 && ESPN_LATAM.length >= ESPN_MINIMO + 3, 'hay reservas suficientes si cae alguna señal')
  assert.equal(ESPN_ROTULOS['cztv:ESPNPremium.ar'], 'ESPN Premium')
  for (const id of ESPN_LATAM_PREFERIDOS) assert.match(id, /^cztv:ESPN/)
})

test('ESPN: un canal que la PWA no muestra es un hallazgo de la app, no una señal caída: con otro que sirva queda en aviso y dicho', () => {
  const falta = { nombre: 'ESPN 7 Latin America', clase: 'app', motivo: 'HALLAZGO: la PWA no muestra «ESPN 7 Latin America»' }
  const ok = { nombre: 'ESPN Premium', clase: 'ok', motivo: null }
  const d = decidirCandidatos([falta, ok])
  assert.equal(d.estado, 'aviso'); assert.match(d.mensaje, /HALLAZGO/); assert.equal(d.ganador.nombre, 'ESPN Premium')
  // una señal caída por la fuente, en cambio, se salta sin tocar el resultado
  const caida = { nombre: 'ESPN 3 Latin America', clase: 'fuente', motivo: 'la app agotó todas las opciones' }
  assert.equal(decidirCandidatos([caida, ok]).estado, 'ok')
  // todo hallazgo y nada que sirva: fallo
  assert.equal(decidirCandidatos([falta]).estado, 'fallo')
})
