// Volver del reproductor: dónde cayó el toque y de quién es la culpa (scripts/lib/volver.mjs).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clasificarToqueVolver, hayQuePausar, veredictoVolver } from '../scripts/lib/volver.mjs'

const CAJA = [329, 16, 43, 43] // la flecha arriba a la derecha (reproductor girado)
const dedo = (o = {}) => ({ t: 1000, tipo: 'touchstart', confiable: true, x: 350, y: 37, en: 'button[ATRAS]', enAtras: true, atras: CAJA, ...o })

test('clasificar: cerró manda sobre todo lo demás', () => {
  assert.equal(clasificarToqueVolver({ cerro: true, toques: [] }), 'cerro')
})

test('clasificar: el dedo cayó en la flecha y no cerró → de la app', () => {
  assert.equal(clasificarToqueVolver({ toques: [dedo()], golpe: { golpe: true } }), 'en_atras_sin_efecto')
})

test('clasificar: el dedo llegó con los controles escondidos → tarde (lo del 29-dic en Intel)', () => {
  assert.equal(clasificarToqueVolver({ toques: [dedo({ en: 'div', enAtras: false, atras: null })], golpe: { golpe: true } }), 'tarde')
})

test('clasificar: flecha en pantalla y el dedo en otro sitio → fuera; si la flecha está tapada → tapada', () => {
  const fuera = dedo({ x: 350, y: 120, en: 'div', enAtras: false })
  assert.equal(clasificarToqueVolver({ toques: [fuera], golpe: { golpe: true } }), 'fuera')
  assert.equal(clasificarToqueVolver({ toques: [fuera], golpe: { golpe: false, encima: 'div' } }), 'tapada')
})

test('clasificar: sin touchstart de verdad (solo el click por JavaScript) → sin_toque', () => {
  assert.equal(clasificarToqueVolver({ toques: [dedo({ tipo: 'click', confiable: false })], golpe: { golpe: true } }), 'sin_toque')
  assert.equal(clasificarToqueVolver({ toques: [dedo({ confiable: false })], golpe: { golpe: true } }), 'sin_toque')
})

test('pausar: tras un intento tarde o con la flecha desaparecida, no tras uno que cayó fuera', () => {
  assert.equal(hayQuePausar(undefined), false)
  assert.equal(hayQuePausar({ clase: 'tarde' }), true)
  assert.equal(hayQuePausar({ atras: 'stale element reference: Element is no longer attached to the DOM' }), true)
  assert.equal(hayQuePausar({ atras: 'no such element: An element could not be located' }), true)
  assert.equal(hayQuePausar({ clase: 'fuera', atras: 'tocado' }), false)
})

test('veredicto: dedo en la flecha sin efecto o flecha tapada = fallo de la app, aunque otros intentos llegaran tarde', () => {
  const v = veredictoVolver([{ n: 1, clase: 'tarde' }, { n: 2, clase: 'en_atras_sin_efecto', dedo: { x: 350, y: 37 } }])
  assert.equal(v.estado, 'fallo'); assert.match(v.motivo, /cayó en la flecha \(350,37\)/)
  assert.equal(veredictoVolver([{ n: 1, clase: 'tapada', golpe: { encima: 'div' } }]).estado, 'fallo')
  assert.match(veredictoVolver([{ n: 1, clase: 'fuera' }, { n: 2, clase: 'en_atras_sin_efecto', dedo: { js: true } }]).motivo, /click por JavaScript en la flecha no cerró/)
})

test('veredicto: solo tarde / fuera / sin toque = no verificable (simulador), con la latencia peor', () => {
  const v = veredictoVolver([{ n: 1, clase: 'tarde', latenciaMs: 5200 }, { n: 2, atras: 'stale element reference: x', clase: 'tarde', latenciaMs: 4400 }])
  assert.equal(v.estado, 'no_verificable'); assert.match(v.motivo, /5\.2 s/)
  const f = veredictoVolver([{ n: 1, clase: 'fuera', dedo: { x: 1, y: 2, atras: CAJA } }])
  assert.equal(f.estado, 'no_verificable'); assert.match(f.motivo, /Appium tocó fuera de la flecha \(toque en 1,2; flecha en \[329,16,43,43\]\)/)
})
