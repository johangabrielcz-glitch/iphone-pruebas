#!/usr/bin/env node
// SOLO PARA PRUEBAS: un `xcodebuild test-without-building` falso para lib/lanzar-wda.mjs y correr.mjs.
// Cada llamada es un «intento»; FALSO_WDA_GUION dice qué hace cada uno, separado por comas (el último se repite):
//   ok      a los FALSO_WDA_MS abre el servidor de WDA (GET /status) en $USE_PORT y saca «ServerURLHere->…<-ServerURLHere»
//   lento   saca una línea cada 300 ms y abre el servidor a los FALSO_WDA_MS
//   ax      a los FALSO_WDA_MS saca el error del 29-dic («Failed to initialize for UI testing … AX loaded») y se queda colgado
//   salir   a los FALSO_WDA_MS sale con 65 y «Testing failed:»
//   mudo    no saca nada y no abre nada (colgado)
//   charla  saca una línea cada 300 ms y no abre nada nunca
// FALSO_WDA_ESTADO: carpeta donde cuenta los intentos y apunta los argumentos (args-<n>) y el entorno (USE_PORT).
import http from 'node:http'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const dir = process.env.FALSO_WDA_ESTADO
const contador = join(dir, 'n')
const n = (existsSync(contador) ? Number(readFileSync(contador, 'utf8')) : 0) + 1
writeFileSync(contador, String(n))
writeFileSync(join(dir, `args-${n}`), process.argv.slice(2).join('\n'))
writeFileSync(join(dir, `env-${n}`), `USE_PORT=${process.env.USE_PORT}\nWDA_PRODUCT_BUNDLE_IDENTIFIER=${process.env.WDA_PRODUCT_BUNDLE_IDENTIFIER}`)
const guion = String(process.env.FALSO_WDA_GUION || 'ok').split(',')
const modo = guion[Math.min(n, guion.length) - 1]
const ms = Number(process.env.FALSO_WDA_MS || 200)
const puerto = Number(process.env.USE_PORT || 8100)

console.log('Command line invocation:')
console.log(`    xcodebuild ${process.argv.slice(2).join(' ')}`)
const charlar = () => setInterval(() => console.log(`${new Date().toISOString()} WebDriverAgentRunner-Runner[1:2] cargando…`), 300)
const servir = () => {
  http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ value: { ready: true, build: { version: 'falso' } }, sessionId: null }))
  }).listen(puerto, '127.0.0.1', () => console.log(`ServerURLHere->http://127.0.0.1:${puerto}<-ServerURLHere`))
}
console.log("Test Suite 'All tests' started")
if (modo === 'ok') setTimeout(servir, ms)
else if (modo === 'lento') { charlar(); setTimeout(servir, ms) }
else if (modo === 'ax') setTimeout(() => console.error('2026-12-29 22:19:50.890977+0000 WebDriverAgentRunner-Runner[25942:67016] [Default] Failed to initialize for UI testing: Error Domain=XCTDaemonErrorDomain Code=18 "Timed out waiting for AX loaded notification"'), ms)
else if (modo === 'salir') setTimeout(() => { console.error('Testing failed:\n\tWebDriverAgentRunner-Runner encountered an error'); process.exit(65) }, ms)
else if (modo === 'charla') charlar()
setInterval(() => {}, 1 << 30) // vivo hasta que lo maten
process.on('SIGTERM', () => process.exit(143))
