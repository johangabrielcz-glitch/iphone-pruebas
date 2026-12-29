import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { Sesion, ErrorWebDriver } from '../scripts/lib/webdriver.mjs'

function servidor(manejar) {
  return new Promise(res => {
    const s = http.createServer((req, resp) => {
      let c = ''; req.on('data', d => (c += d)); req.on('end', () => {
        const r = manejar(req.method, req.url, c ? JSON.parse(c) : undefined)
        resp.writeHead(r.estado ?? 200, { 'content-type': 'application/json' }); resp.end(JSON.stringify(r.cuerpo))
      })
    }).listen(0, '127.0.0.1', () => res({ s, base: `http://127.0.0.1:${s.address().port}` }))
  })
}

test('crear sesión, ejecutar una función de la página y cerrar', async () => {
  const vistas = []
  const { s, base } = await servidor((m, u, b) => {
    vistas.push([m, u, b])
    if (m === 'POST' && u === '/session') return { cuerpo: { value: { sessionId: 'abc', capabilities: { browserName: 'Safari' } } } }
    if (u === '/session/abc/execute/sync') return { cuerpo: { value: 42 } }
    if (u === '/session/abc/element') return { cuerpo: { value: { 'element-6066-11e4-a52e-4f735466cecf': 'el1' } } }
    if (m === 'DELETE') return { cuerpo: { value: null } }
    return { estado: 404, cuerpo: { value: { error: 'unknown command', message: 'no' } } }
  })
  try {
    const ses = await Sesion.crear(base, { browserName: 'Safari' })
    assert.equal(ses.id, 'abc')
    assert.equal(await ses.js((a, b) => a + b, 40, 2), 42)
    const ejec = vistas.find(v => v[1].endsWith('/execute/sync'))[2]
    assert.match(ejec.script, /^return \(\(a, b\) => a \+ b\)\.apply\(null, arguments\);$/)
    assert.deepEqual(ejec.args, [40, 2])
    assert.equal(await ses.elemento('#x'), 'el1')
    await ses.cerrar()
    assert.ok(vistas.some(v => v[0] === 'DELETE'))
  } finally { s.close() }
})

test('un error W3C se convierte en ErrorWebDriver con código y mensaje', async () => {
  const { s, base } = await servidor(() => ({ estado: 500, cuerpo: { value: { error: 'session not created', message: 'Xcode no está' } } }))
  try { await assert.rejects(Sesion.crear(base, {}), e => e instanceof ErrorWebDriver && e.codigo === 'session not created' && /Xcode/.test(e.message)) } finally { s.close() }
})

test('si Appium no contesta, falla con «plazo» y no se cuelga', async () => {
  const { s, base } = await servidor(() => new Promise(() => {}))
  s.closeAllConnections?.()
  const s2 = http.createServer(() => {}).listen(0, '127.0.0.1')
  await new Promise(r => s2.once('listening', r))
  try { await assert.rejects(Sesion.crear(`http://127.0.0.1:${s2.address().port}`, {}, 300), e => e.codigo === 'plazo') } finally { s.close(); s2.closeAllConnections?.(); s2.close() }
})

// ───── Plazo de crear la sesión (primera corrida real, 29-dic: «POST /session → fetch failed» a los 314 s) ─────
// El fetch de Node corta a los 300 s (undici headersTimeout, UND_ERR_HEADERS_TIMEOUT) sin que se le haya pedido. El cliente
// ya no usa fetch: el único plazo es el que se pasa, y el de crear la sesión es de 15 min.
import { pedir, PLAZO_SESION_MS } from '../scripts/lib/webdriver.mjs'

test('crear la sesión espera 15 min por defecto (más que los 300 s de undici y que los 600 s de Appium)', () => {
  assert.ok(PLAZO_SESION_MS >= 15 * 60_000, `PLAZO_SESION_MS=${PLAZO_SESION_MS}`)
})

test('el cliente no usa fetch (ni su headersTimeout de 300 s escondido)', async () => {
  const { s, base } = await servidor(() => ({ cuerpo: { value: { sessionId: 'x', capabilities: {} } } }))
  const original = globalThis.fetch
  globalThis.fetch = () => { throw new Error('se usó fetch') }
  try { assert.equal((await Sesion.crear(base, {})).id, 'x') } finally { globalThis.fetch = original; s.close() }
})

test('una respuesta lenta (cabeceras a los 2,5 s) llega si el plazo es mayor; el plazo pedido sí corta y dice cuánto esperó', async () => {
  const lento = http.createServer((req, resp) => { req.resume(); setTimeout(() => { resp.writeHead(200, { 'content-type': 'application/json' }); resp.end('{"value":{"sessionId":"lenta","capabilities":{}}}') }, 2_500) })
  await new Promise(r => lento.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${lento.address().port}`
  try {
    assert.equal((await Sesion.crear(base, {}, 10_000)).id, 'lenta')
    await assert.rejects(pedir('POST', `${base}/session`, {}, 500), e => e.codigo === 'plazo' && /sin respuesta en 1 s|a los \d+ s/.test(e.message))
  } finally { lento.closeAllConnections?.(); lento.close() }
})

test('un error de red dice la causa, no solo «fetch failed»', async () => {
  const s2 = http.createServer(() => {}); await new Promise(r => s2.listen(0, '127.0.0.1', r)); const p = s2.address().port; s2.close()
  await new Promise(r => s2.once('close', r))
  await assert.rejects(pedir('POST', `http://127.0.0.1:${p}/session`, {}, 5_000), e => e.codigo === 'red' && /ECONNREFUSED/.test(e.message))
})

// Lenta de verdad (5 min 10 s): PRUEBA_LENTA=1 npm test. Demuestra que pasado el corte de undici la sesión sigue llegando.
test('cabeceras a los 310 s: con fetch fallaría (UND_ERR_HEADERS_TIMEOUT), aquí llega', { skip: process.env.PRUEBA_LENTA !== '1', timeout: 400_000 }, async () => {
  const lento = http.createServer((req, resp) => { req.resume(); setTimeout(() => { resp.writeHead(200, { 'content-type': 'application/json' }); resp.end('{"value":{"sessionId":"tarde","capabilities":{}}}') }, 310_000) })
  await new Promise(r => lento.listen(0, '127.0.0.1', r))
  try { assert.equal((await Sesion.crear(`http://127.0.0.1:${lento.address().port}`, {})).id, 'tarde') } finally { lento.closeAllConnections?.(); lento.close() }
})
