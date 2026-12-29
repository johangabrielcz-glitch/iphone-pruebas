// subir-resultados.sh EJECUTADO de verdad (bash -n no ve el fallo de la primera corrida: «NOMBRE\xc2: unbound variable»),
// con un sftp falso en PATH, LC_ALL=C y un nombre de carpeta como los reales.
// En Linux con LC_ALL=C el fallo no se ve (glibc no da los bytes ≥ 0x80 por letras). Para reproducirlo como en el Mac:
//   LOCALE_PRUEBA=en_US.ISO-8859-1 LOCPATH=<carpeta de localedef> node --test pruebas/subir.test.mjs
// (con ese locale isalnum(0xC2) es verdadero, igual que en macOS, y el script viejo da «NOMBRE\xc2: unbound variable»).
// BASH_PRUEBA=/ruta/a/otro/bash cambia de bash.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { rmSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const temporales = []
test.after(() => { for (const d of temporales) rmSync(d, { recursive: true, force: true }) })

const SCRIPT = new URL('../scripts/subir-resultados.sh', import.meta.url).pathname
const BASH = process.env.BASH_PRUEBA || 'bash'
const NOMBRE = '20261229-1547-3fad484'

function preparar({ sftpFalla = false } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'subir-'))
  temporales.push(d)
  const bin = join(d, 'bin'); mkdirSync(bin)
  const res = join(d, 'salida', NOMBRE); mkdirSync(join(res, 'capturas'), { recursive: true })
  writeFileSync(join(res, 'resultado.json'), '{"veredicto":"FALLO"}'); writeFileSync(join(res, 'capturas', '01-x.png'), 'png')
  // sftp falso: apunta sus argumentos y el lote, y contesta como el de verdad al «ls -l».
  writeFileSync(join(bin, 'sftp'), `#!/bin/sh
printf '%s\\n' "$@" > "${d}/sftp-args"
while [ $# -gt 0 ]; do [ "$1" = "-b" ] && cp "$2" "${d}/sftp-lote"; shift; done
${sftpFalla ? 'echo "Connection refused by 10.9.8.7" >&2; exit 255' : `echo "drwxr-xr-x    2 1001 1001 4096 Dec 29 15:58 capturas"; echo "-rw-r--r--    1 1001 1001   21 Dec 29 15:58 resultado.json"; exit 0`}
`)
  chmodSync(join(bin, 'sftp'), 0o755)
  writeFileSync(join(bin, 'sleep'), '#!/bin/sh\nexit 0\n'); chmodSync(join(bin, 'sleep'), 0o755) // los reintentos no esperan
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'prueba', '-f', join(d, 'llave')])
  return { d, bin, res, llave: readFileSync(join(d, 'llave'), 'utf8') }
}

const correr = (p, extraEnv = {}) => spawnSync(BASH, [SCRIPT, p.res], {
  encoding: 'utf8',
  env: { PATH: `${p.bin}:${process.env.PATH}`, HOME: p.d, LC_ALL: process.env.LOCALE_PRUEBA || 'C', ...(process.env.LOCPATH ? { LOCPATH: process.env.LOCPATH } : {}), CZ_SUBIDA_LLAVE: p.llave, CZ_SUBIDA_HOST_KEY: '10.9.8.7 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIprueba', CZ_SUBIDA_INTENTOS: '2', ...extraEnv },
})

test('sube con LC_ALL=C y un NOMBRE real: sin «unbound variable», el lote correcto y la anotación sin el servidor', { skip: !existsSync('/usr/bin/ssh-keygen') && !process.env.PATH.split(':').some(x => existsSync(join(x, 'ssh-keygen'))) }, () => {
  const p = preparar()
  const r = correr(p)
  const todo = r.stdout + r.stderr
  assert.equal(r.status, 0, todo)
  assert.doesNotMatch(todo, /unbound variable/)
  assert.match(r.stdout, new RegExp(`Subiendo «${NOMBRE}» \\(intento 1 de 2, `))
  assert.match(r.stdout, new RegExp(`^::notice title=Resultados::Subidos al servidor de CZ Play: resultados/${NOMBRE} \\(`, 'm'))
  assert.doesNotMatch(r.stdout, /10\.9\.8\.7/) // el destino nunca se imprime
  const lote = readFileSync(join(p.d, 'sftp-lote'), 'utf8')
  assert.equal(lote, `-mkdir /resultados/${NOMBRE}\nput -r ${p.res} /resultados/\nls -l /resultados/${NOMBRE}\n`)
  assert.match(readFileSync(join(p.d, 'sftp-args'), 'utf8'), /^iphsub@10\.9\.8\.7$/m)
})

test('si sftp falla: reintenta, tapa el servidor y sale con error', () => {
  const p = preparar({ sftpFalla: true })
  const r = correr(p)
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.doesNotMatch(r.stdout + r.stderr, /unbound variable/)
  assert.match(r.stdout, /Falló el intento 2:/)
  assert.match(r.stdout, /refused by <servidor>/)
  assert.doesNotMatch(r.stdout, /10\.9\.8\.7/)
  assert.match(r.stdout, /::error::No se pudo subir/)
})

test('sin secretos no falla: avisa y sale con 0', () => {
  const p = preparar()
  const r = correr(p, { CZ_SUBIDA_LLAVE: '' })
  assert.equal(r.status, 0)
  assert.match(r.stdout, /::warning::Faltan los secretos/)
})
