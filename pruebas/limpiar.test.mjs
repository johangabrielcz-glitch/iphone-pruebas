import test from 'node:test'
import assert from 'node:assert/strict'
import { limpiar, variantes } from '../scripts/lib/limpiar.mjs'

test('quita el secreto tal cual, en URL y escapado para JSON', () => {
  const clave = 'p@ss "x"/1+2'
  const t = `clave=${clave} url=${encodeURIComponent(clave)} json=${JSON.stringify({ c: clave })}`
  const l = limpiar(t, [clave])
  assert.ok(!l.includes('p@ss'), l)
  assert.ok(!l.includes(encodeURIComponent(clave)), l)
  assert.match(l, /\*\*\*/)
})

test('el usuario también', () => assert.equal(limpiar('hola pruebapwa y pruebapwa', ['pruebapwa']), 'hola *** y ***'))

test('secretos vacíos o de 1-2 caracteres no tapan medio texto', () => {
  assert.equal(limpiar('abc ab a', ['', 'a', 'ab']), 'abc ab a')
  assert.deepEqual(variantes(undefined), [])
})

test('caracteres especiales de regex no rompen', () => assert.equal(limpiar('x(.*)+[y]', ['(.*)+[y]']), 'x***'))
