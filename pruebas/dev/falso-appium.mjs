#!/usr/bin/env node
// SOLO PARA PROBAR SIN macOS (se corre en Linux, no en CI): un «Appium» falso que habla WebDriver W3C y lo traduce a
// Playwright (WebKit con perfil de iPhone) contra una página local. Sirve para comprobar el guion entero (correr.mjs → recorrido.mjs →
// pagina.mjs), no a Safari de iOS. Uso: PLAYWRIGHT_DIR=<carpeta con node_modules/playwright> node falso-appium.mjs server --port 4723 …
import http from 'node:http'
import { createRequire } from 'node:module'
const puerto = Number(process.argv[process.argv.indexOf('--port') + 1] || 4723)
const require = createRequire(`${process.env.PLAYWRIGHT_DIR}/package.json`)
const { webkit, chromium, devices } = require('playwright')
let nav, ctx, page, handles = new Map(), n = 0
const ok = value => ({ estado: 200, cuerpo: { value } })
const mal = (estado, error, message) => ({ estado, cuerpo: { value: { error, message } } })
const lee = req => new Promise(r => { let c = ''; req.on('data', d => (c += d)); req.on('end', () => r(c ? JSON.parse(c) : {})) })

async function manejar(m, u, b) {
  if (m === 'GET' && u === '/status') return ok({ ready: true })
  if (m === 'POST' && u === '/session') {
    const motor = process.env.MOTOR === 'chromium' ? chromium : webkit
    nav = await motor.launch()
    ctx = await nav.newContext({ ...devices['iPhone 14'] })
    page = await ctx.newPage()
    return ok({ sessionId: 'falso', capabilities: { browserName: 'Safari', platformVersion: 'falso', deviceName: 'iPhone falso (Playwright)', fallosCaps: Object.keys(b.capabilities.alwaysMatch).length } })
  }
  const r = /^\/session\/falso(\/.*)?$/.exec(u)
  if (!r) return mal(404, 'unknown command', u)
  const ruta = r[1] || ''
  if (m === 'DELETE' && ruta === '') { await nav?.close(); return ok(null) }
  if (m === 'POST' && ruta === '/url') { await page.goto(b.url); return ok(null) }
  if (m === 'GET' && ruta === '/url') return ok(page.url())
  if (m === 'POST' && ruta === '/execute/sync') {
    try { return ok(await page.evaluate(({ script, args }) => new Function(script).apply(null, args), b)) } catch (e) { return mal(500, 'javascript error', String(e.message).slice(0, 200)) }
  }
  if (m === 'POST' && ruta === '/element') {
    const h = await page.$(b.value); if (!h) return mal(404, 'no such element', b.value)
    const id = `e${++n}`; handles.set(id, h); return ok({ 'element-6066-11e4-a52e-4f735466cecf': id })
  }
  const c = /^\/element\/(e\d+)\/click$/.exec(ruta)
  if (m === 'POST' && c) {
    // nativeWebTap toca en las COORDENADAS del elemento: si el elemento no recibe toques (pointer-events: none, como el punto
    // libre de la prueba), el toque cae sobre lo que haya debajo. Playwright se negaría a tocarlo; aquí se toca el punto.
    const h = handles.get(c[1])
    if (await h.evaluate(e => getComputedStyle(e).pointerEvents === 'none')) {
      const b = await h.boundingBox(); if (!b) return mal(404, 'no such element', 'sin caja')
      await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); return ok(null)
    }
    await h.tap({ timeout: 5000 }); return ok(null)
  }
  // Giro. FALSO_GIRO=falla: como el Mac Intel del 29-dic (tarda y da «Unable To Rotate Device» sin girar).
  // FALSO_GIRO=tarde: gira, pero WDA contesta 500 igual. FALSO_GIRO_MS: cuánto tarda en contestar (por defecto 3 s).
  const girarA = async horizontal => {
    const v = page.viewportSize(); const largo = Math.max(v.width, v.height), corto = Math.min(v.width, v.height)
    await page.setViewportSize(horizontal ? { width: largo, height: corto } : { width: corto, height: largo })
  }
  const giro = async horizontal => {
    const modo = process.env.FALSO_GIRO || ''
    await new Promise(r => setTimeout(r, Number(process.env.FALSO_GIRO_MS || 3000)))
    if (modo === 'falla' && horizontal) return mal(500, 'unknown error', 'Unable To Rotate Device')
    await girarA(horizontal)
    return modo === 'tarde' && horizontal ? mal(500, 'unknown error', 'Unable To Rotate Device') : ok(null)
  }
  if (m === 'POST' && ruta === '/appium/device/orientation') return giro(b.orientation === 'LANDSCAPE')
  if (m === 'POST' && ruta === '/rotation') return giro(b.z === 90 || b.z === 270)
  if (m === 'POST' && ruta === '/appium/settings') return ok(null)
  if (m === 'GET' && ruta === '/screenshot') return ok((await page.screenshot()).toString('base64'))
  if (m === 'GET' && ruta === '/se/log/types') return ok(['syslog', 'safariConsole'])
  if (m === 'POST' && ruta === '/se/log') return ok([{ level: 'INFO', message: 'registro falso' }])
  return mal(404, 'unknown command', `${m} ${ruta}`)
}
http.createServer(async (req, resp) => {
  const b = await lee(req)
  let r; try { r = await manejar(req.method, req.url, b) } catch (e) { r = mal(500, 'unknown error', String(e.message).slice(0, 300)) }
  resp.writeHead(r.estado, { 'content-type': 'application/json' }); resp.end(JSON.stringify(r.cuerpo))
}).listen(puerto, '127.0.0.1')
process.on('SIGTERM', async () => { await nav?.close().catch(() => {}); process.exit(0) })
