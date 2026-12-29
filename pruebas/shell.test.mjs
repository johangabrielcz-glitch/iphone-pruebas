// El fallo de la primera corrida («NOMBRE\xc2: unbound variable»): en el bash de macOS, «$VAR» pegado a un carácter no ASCII
// (», …, ó) se come el primer byte de ese carácter como parte del nombre. Aquí se busca en TODO el shell del repositorio:
// los .sh y los bloques `run:` del workflow (y su copia). Hay que escribir ${VAR}.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const RAIZ = new URL('..', import.meta.url).pathname
const archivos = [
  ...['scripts', 'pruebas/dev'].flatMap(d => readdirSync(join(RAIZ, d)).filter(f => f.endsWith('.sh')).map(f => join(d, f))),
  '.github/workflows/iphone.yml', 'para-johan/iphone.yml',
].filter(f => existsSync(join(RAIZ, f)))

/** `$NOMBRE` (sin llaves) seguido de un byte ≥ 0x80. */
export const peligrosos = texto => String(texto).split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => /\$[A-Za-z_][A-Za-z0-9_]*[^\x00-\x7f]/.test(l))

test('el detector ve el caso de la primera corrida y no el bueno', () => {
  assert.equal(peligrosos('echo "Subiendo «$NOMBRE» (intento $n de $INTENTOS)…"').length, 1)
  assert.equal(peligrosos('echo "Subiendo «${NOMBRE}» (intento $n de $INTENTOS)…"').length, 0)
  assert.equal(peligrosos('echo "$HOME/año"').length, 0)
})

for (const f of archivos) {
  test(`sin «$VAR» pegado a un carácter no ASCII: ${f}`, () => {
    const malos = peligrosos(readFileSync(join(RAIZ, f), 'utf8'))
    assert.deepEqual(malos, [], `${f}: ${malos.map(([n, l]) => `línea ${n}: ${l.trim()}`).join(' | ')}`)
  })
}
