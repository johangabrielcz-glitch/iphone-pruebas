// P.sostenerControles: los controles del reproductor se esconden con setTimeout(…, 4_000) y en el simulador lento el toque de
// Appium llegaba después (corrida 52704604580, paso 15: «stale element» en los 5 intentos). Se ejecuta en la página: aquí
// se le da un `window` falso con un setTimeout que apunta lo que recibe.
import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { controlesSostenidos, sostenerControles } from '../scripts/lib/pagina.mjs'

let llamadas
beforeEach(() => {
  llamadas = []
  const w = {}
  w.setTimeout = function (f, t, ...a) { assert.equal(this, w, 'setTimeout se llama con window de this (Safari da «Illegal invocation» si no)'); llamadas.push({ t, a }); return llamadas.length }
  globalThis.window = w
})
afterEach(() => { delete globalThis.window })

test('con los controles sostenidos, el temporizador de 4 s de la app dura lo pedido y los demás no cambian', () => {
  const original = window.setTimeout
  assert.equal(sostenerControles(true, 60_000), true)
  window.setTimeout(() => {}, 4000) // Reproductor.tsx: esconder controles
  window.setTimeout(() => {}, 300, 'x') // alTocar: espera del doble toque
  window.setTimeout(() => {}, 100) // efectos de Preact
  assert.deepEqual(llamadas.map(l => l.t), [60_000, 300, 100])
  assert.deepEqual(llamadas[1].a, ['x'])
  assert.equal(controlesSostenidos(), 1)
  assert.equal(sostenerControles(false), 1)
  assert.equal(window.setTimeout, original, 'al soltar vuelve el setTimeout original')
  window.setTimeout(() => {}, 4000)
  assert.equal(llamadas.at(-1).t, 4000, 'después de soltar, el de 4 s vuelve a durar 4 s')
})

test('activarlo dos veces no envuelve setTimeout dos veces y soltar sin activar no rompe nada', () => {
  const original = window.setTimeout
  assert.equal(sostenerControles(false), 0)
  assert.equal(window.setTimeout, original)
  sostenerControles(true, 30_000)
  const envuelto = window.setTimeout
  sostenerControles(true, 90_000)
  assert.equal(window.setTimeout, envuelto)
  window.setTimeout(() => {}, 4000)
  assert.equal(llamadas.at(-1).t, 30_000)
  sostenerControles(false)
  assert.equal(window.setTimeout, original)
})

test('sin plazo dado, sostiene 60 s', () => {
  sostenerControles(true)
  window.setTimeout(() => {}, 4000)
  assert.equal(llamadas.at(-1).t, 60_000)
  sostenerControles(false)
})
