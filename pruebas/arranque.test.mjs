import test from 'node:test'
import assert from 'node:assert/strict'
import { fuerzaLatino, ordenarCandidatas, bastantes, elegirRespuesta, juzgarArranque } from '../scripts/lib/arranque.mjs'

const lista = (extra = {}) => ({ estado: 'LISTA', calidades: [1080], idiomas: ['LATINO', 'INGLES'], enDuda: null, buscando: null, ...extra })

test('fuerza del latino: lo que ve un usuario en la ficha', () => {
  assert.equal(fuerzaLatino(lista()), 2)
  assert.equal(fuerzaLatino(lista({ enDuda: 'LATINO' })), 1, '«En latino puede tardar»')
  assert.equal(fuerzaLatino(lista({ buscando: 'LATINO' })), 1, '«Buscando en latino…»')
  assert.equal(fuerzaLatino(lista({ enDuda: 'INGLES' })), 2, 'la duda es del otro idioma')
  assert.equal(fuerzaLatino(lista({ estado: 'TARDA' })), 1)
  assert.equal(fuerzaLatino(lista({ idiomas: ['INGLES'] })), 0)
  assert.equal(fuerzaLatino(lista({ estado: 'NO_DISPONIBLE' })), 0)
  assert.equal(fuerzaLatino(null), 0)
})

test('candidatas: primero las fuertes, en el orden del catálogo; sin latino, fuera', () => {
  const probadas = [
    { id: 'a', titulo: 'A', disp: lista({ estado: 'TARDA' }) },
    { id: 'b', titulo: 'B', disp: lista({ idiomas: ['INGLES'] }) },
    { id: 'c', titulo: 'C', disp: lista() },
    { id: 'd', titulo: 'D', disp: null },
    { id: 'e', titulo: 'E', disp: lista() },
  ]
  assert.deepEqual(ordenarCandidatas(probadas).map(t => [t.id, t.fuerza]), [['c', 2], ['e', 2], ['a', 1]])
  assert.equal(bastantes(probadas), true)
  assert.equal(bastantes(probadas.slice(0, 4)), false, 'una fuerte y una floja no bastan: se sigue mirando fichas')
})

test('respuesta a la pregunta de idioma: «Seguir en Inglés» si la hay; si no, esperar', () => {
  assert.equal(elegirRespuesta([{ respuesta: 'ESPERAR', texto: 'Esperar en Latino' }, { respuesta: 'OTRO', texto: 'Seguir en Inglés' }]), 'OTRO')
  assert.equal(elegirRespuesta([{ respuesta: 'ESPERAR', texto: 'Esperar' }]), 'ESPERAR')
  assert.equal(elegirRespuesta([]), null)
})

test('juicio del arranque sin pregunta: como antes', () => {
  assert.deepEqual(juzgarArranque({ cinco: 20_000, umbral: 45_000 }), { estado: 'ok', mensaje: null })
  assert.equal(juzgarArranque({ cinco: null, umbral: 45_000 }).estado, 'fallo')
  assert.equal(juzgarArranque({ cinco: 50_000, umbral: 45_000 }).estado, 'fallo')
  assert.match(juzgarArranque({ cinco: 20_000, umbral: 45_000, audio: false }).mensaje, /sin audio/)
})

test('juicio con pregunta: aviso si tras contestar arranca dentro del umbral (contado desde la respuesta); si no, fallo', () => {
  const base = { umbral: 45_000, pregunta: 43_000, respuesta: 50_000, eleccion: 'OTRO', textoPregunta: 'El latino no está respondiendo ahora.' }
  const a = juzgarArranque({ ...base, cinco: 80_000 })
  assert.equal(a.estado, 'aviso', 'el latino no arrancó: no es ok aunque después se vea')
  assert.match(a.mensaje, /pregunta de idioma a los 43 s .*«Seguir en Inglés».* 30 s después \(80 s desde el toque/)
  assert.equal(juzgarArranque({ ...base, cinco: 96_000 }).estado, 'fallo', '46 s después de contestar: pasa del umbral')
  assert.equal(juzgarArranque({ ...base, cinco: null }).estado, 'fallo')
  assert.equal(juzgarArranque({ ...base, cinco: 40_000 }).estado, 'fallo', 'un «cinco» de antes de contestar no cuenta como arranque tras la respuesta')
  assert.match(juzgarArranque({ ...base, respuesta: null, cinco: 80_000 }).mensaje, /no se pudo contestar/)
  assert.match(juzgarArranque({ ...base, otraVez: 70_000, cinco: null }).mensaje, /volvió a salir/)
  assert.equal(juzgarArranque({ ...base, cinco: 80_000, audio: false }).estado, 'fallo')
})
