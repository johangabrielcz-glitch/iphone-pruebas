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
