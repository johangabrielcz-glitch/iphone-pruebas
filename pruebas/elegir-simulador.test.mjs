import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { elegir } from '../scripts/elegir-simulador.mjs'

const f = n => JSON.parse(readFileSync(new URL(`./fixtures/${n}.json`, import.meta.url), 'utf8'))
const todo = { runtimes: f('runtimes'), devices: f('devices'), devicetypes: f('devicetypes') }

test('elige el iOS más nuevo (18.10 > 18.2: comparación numérica, no de texto) y crea el iPhone si el runtime no trae ninguno', () => {
  const e = elegir(todo)
  assert.equal(e.version, '18.10')
  assert.equal(e.nombre, 'iPhone 15') // 15 es preferido sobre «iPhone 16 Pro»
  assert.equal(e.udid, null)
  assert.match(e.tipo, /iPhone-15$/)
})

test('si el runtime más nuevo no existe, usa el siguiente y prefiere el iPhone 16 ya creado', () => {
  const sin = { ...todo, runtimes: { runtimes: todo.runtimes.runtimes.filter(r => r.version !== '18.10') } }
  const e = elegir(sin)
  assert.equal(e.version, '18.2')
  assert.equal(e.nombre, 'iPhone 16')
  assert.equal(e.udid, 'DDDD-16')
})

test('ignora iPad, SE y watchOS', () => {
  const soloSe = { runtimes: { runtimes: [todo.runtimes.runtimes[0]] }, devices: { devices: { 'com.apple.CoreSimulator.SimRuntime.iOS-17-5': [{ udid: 'S', name: 'iPhone SE (3rd generation)', isAvailable: true }] } }, devicetypes: todo.devicetypes }
  assert.equal(elegir(soloSe).nombre, 'iPhone 15')
})

test('sin runtimes de iOS falla con un mensaje claro', () => {
  assert.throws(() => elegir({ runtimes: { runtimes: [] }, devices: { devices: {} }, devicetypes: { devicetypes: [] } }), /ningún runtime de iOS/)
})
