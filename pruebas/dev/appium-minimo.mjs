#!/usr/bin/env node
// SOLO PARA PRUEBAS: un «Appium» mínimo (sin Playwright) para probar crearSesion() de correr.mjs.
// Apunta las capacidades de cada POST /session en $APPIUM_MINIMO_CAPS (una línea JSON por petición) y contesta según
// APPIUM_MINIMO_SESION:
//   error   500 «session not created» (por defecto: así correr.mjs acaba tras el paso 1, que es lo que se prueba)
//   morir   se muere a mitad de la petición (como cuando el cierre del guion apaga Appium): el cliente ve ECONNRESET
// Y para probar la espera del arranque (lib/esperar-appium.mjs), APPIUM_MINIMO_ARRANQUE:
//   lento   abre el puerto a los APPIUM_MINIMO_TARDA_MS (como en el Mac Intel saturado del 29-dic: 78 s)
//   morir   escribe en el registro y sale con código 3 sin abrir el puerto
//   mudo    escribe en el registro y no abre el puerto nunca
import http from 'node:http'
import { appendFileSync } from 'node:fs'

const puerto = Number(process.argv[process.argv.indexOf('--port') + 1] || 4723)
const modo = process.env.APPIUM_MINIMO_SESION || 'error'
const arranque = process.env.APPIUM_MINIMO_ARRANQUE || ''
const rutaLog = process.argv.includes('--log') ? process.argv[process.argv.indexOf('--log') + 1] : null
const anotar = t => { if (rutaLog) appendFileSync(rutaLog, `2026-12-30 00:12:11:831 [Appium] ${t}\n`) }
anotar('Attempting to load driver xcuitest...')
if (arranque === 'morir') process.exit(3)
const servidor = http.createServer((req, res) => {
  let c = ''
  req.on('data', d => (c += d))
  req.on('end', () => {
    const json = (estado, value) => { res.writeHead(estado, { 'content-type': 'application/json' }); res.end(JSON.stringify({ value })) }
    if (req.method === 'GET' && req.url === '/status') return json(200, { ready: true })
    if (req.method === 'POST' && req.url === '/session') {
      appendFileSync(process.env.APPIUM_MINIMO_CAPS, `${JSON.stringify(JSON.parse(c).capabilities.alwaysMatch)}\n`)
      if (modo === 'morir') { req.socket.destroy(); process.exit(0) }
      return json(500, { error: 'session not created', message: 'falso: sin Safari aquí' })
    }
    json(404, { error: 'unknown command', message: req.url })
  })
})
const escuchar = () => servidor.listen(puerto, '127.0.0.1', () => anotar(`[HTTP] Appium REST http interface listener started on http://127.0.0.1:${puerto}`))
if (arranque === 'lento') setTimeout(escuchar, Number(process.env.APPIUM_MINIMO_TARDA_MS || 3000))
else if (arranque === 'mudo') setInterval(() => {}, 1 << 30) // vivo, sin puerto
else escuchar()
process.on('SIGTERM', () => process.exit(0))
