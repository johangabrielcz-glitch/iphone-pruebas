#!/usr/bin/env node
// SOLO PARA PRUEBAS: un «Appium» mínimo (sin Playwright) para probar crearSesion() de correr.mjs.
// Apunta las capacidades de cada POST /session en $APPIUM_MINIMO_CAPS (una línea JSON por petición) y contesta según
// APPIUM_MINIMO_SESION:
//   error   500 «session not created» (por defecto: así correr.mjs acaba tras el paso 1, que es lo que se prueba)
//   morir   se muere a mitad de la petición (como cuando el cierre del guion apaga Appium): el cliente ve ECONNRESET
import http from 'node:http'
import { appendFileSync } from 'node:fs'

const puerto = Number(process.argv[process.argv.indexOf('--port') + 1] || 4723)
const modo = process.env.APPIUM_MINIMO_SESION || 'error'
http.createServer((req, res) => {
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
}).listen(puerto, '127.0.0.1')
process.on('SIGTERM', () => process.exit(0))
