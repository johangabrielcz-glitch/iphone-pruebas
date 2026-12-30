// lib/globos.mjs contra un WebDriverAgent de mentira (HTTP): el globo de Safari del 29-dic y sus variantes.
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { cerrarGlobo, botonDelGlobo, predicadoTexto, predicadoCerrar } from '../scripts/lib/globos.mjs'

const ID = 'element-6066-11e4-a52e-4f735466cecf'

/** WDA falso. `globo`: si hay globo; `xLejos`: la única X está lejos del texto (p. ej. otra cosa de Safari); `xMuda`: tocarla no hace nada. */
function wdaFalso({ globo = true, xLejos = false, xMuda = false, sinSesion = false } = {}) {
  const st = { globo, toques: [], predicados: [] }
  const rects = { t1: { x: 40, y: 1160, width: 300, height: 60 }, x1: { x: 360, y: xLejos ? 100 : 1150, width: 30, height: 30 } }
  const srv = http.createServer((req, res) => {
    let c = ''; req.on('data', d => (c += d)); req.on('end', () => {
      const b = c ? JSON.parse(c) : {}
      const env = (v, extra = {}) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ value: v, ...extra })) }
      if (req.url === '/status') return env({ ready: true }, sinSesion ? {} : { sessionId: 'S1' })
      let m
      if ((m = /^\/session\/S1\/elements$/.exec(req.url))) {
        st.predicados.push(b.value)
        if (b.value === predicadoTexto()) return env(st.globo ? [{ [ID]: 't1' }] : [])
        if (b.value === predicadoCerrar()) return env(st.globo ? [{ [ID]: 'x1' }] : [])
        return env([])
      }
      if ((m = /^\/session\/S1\/element\/(\w+)\/rect$/.exec(req.url))) return env(rects[m[1]])
      if ((m = /^\/session\/S1\/element\/(\w+)\/attribute\/label$/.exec(req.url))) return env('View Bookmarks, Share Menu, and Open Tabs')
      if ((m = /^\/session\/S1\/element\/(\w+)\/click$/.exec(req.url))) { st.toques.push(m[1]); if (!xMuda) st.globo = false; return env(null) }
      res.writeHead(404); res.end(JSON.stringify({ value: { error: 'unknown command', message: req.url } }))
    })
  })
  return new Promise(r => srv.listen(0, '127.0.0.1', () => r({ st, base: `http://127.0.0.1:${srv.address().port}`, cerrar: () => srv.close() })))
}

test('globo «View Bookmarks…» de iOS 26.2: lo cierra tocando su X por WDA', async () => {
  const w = await wdaFalso()
  try {
    const r = await cerrarGlobo({ base: w.base, plazoMs: 2_000 })
    assert.equal(r.visto, true); assert.equal(r.cerrado, true)
    assert.match(r.texto, /View Bookmarks/)
    assert.deepEqual(w.st.toques, ['x1'])
  } finally { w.cerrar() }
})

test('sin globo: no toca nada', async () => {
  const w = await wdaFalso({ globo: false })
  try {
    const r = await cerrarGlobo({ base: w.base, plazoMs: 2_000 })
    assert.equal(r.visto, false); assert.equal(r.motivo, 'no hay globo'); assert.deepEqual(w.st.toques, [])
  } finally { w.cerrar() }
})

test('la única X está lejos del globo: no la toca (podría ser otra cosa de Safari)', async () => {
  const w = await wdaFalso({ xLejos: true })
  try {
    const r = await cerrarGlobo({ base: w.base, plazoMs: 2_000 })
    assert.equal(r.visto, true); assert.equal(r.cerrado, false); assert.match(r.motivo, /sin X reconocible/); assert.deepEqual(w.st.toques, [])
  } finally { w.cerrar() }
})

test('se toca la X y el globo sigue: queda dicho, sin fallar', async () => {
  const w = await wdaFalso({ xMuda: true })
  try {
    const r = await cerrarGlobo({ base: w.base, plazoMs: 2_000 })
    assert.equal(r.cerrado, false); assert.equal(r.motivo, 'se tocó la X pero el globo sigue')
  } finally { w.cerrar() }
})

test('WDA sin sesión o que no está: nunca lanza', async () => {
  const w = await wdaFalso({ sinSesion: true })
  try { assert.equal((await cerrarGlobo({ base: w.base, plazoMs: 2_000 })).motivo, 'WDA no tiene sesión abierta') } finally { w.cerrar() }
  const r = await cerrarGlobo({ base: 'http://127.0.0.1:1', plazoMs: 1_000 })
  assert.equal(r.cerrado, false); assert.ok(r.motivo)
})

test('botonDelGlobo elige la X más cercana al texto y descarta las lejanas', () => {
  const t = { x: 40, y: 1160, width: 300, height: 60 }
  assert.equal(botonDelGlobo(t, [{ x: 360, y: 90, width: 30, height: 30, n: 'lejos' }, { x: 360, y: 1150, width: 30, height: 30, n: 'cerca' }]).n, 'cerca')
  assert.equal(botonDelGlobo(t, [{ x: 360, y: 90, width: 30, height: 30 }]), null)
  assert.equal(botonDelGlobo(null, [{ x: 1, y: 1, width: 1, height: 1 }]), null)
})
