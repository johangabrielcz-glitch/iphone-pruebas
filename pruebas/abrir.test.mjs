// lib/abrir.mjs: el paso «abrir la PWA» con una sesión de mentira que imita lo visto el 29-dic en el Mac Intel.
import test from 'node:test'
import assert from 'node:assert/strict'
import { abrirPwa, esNuestra, normalizarContextos, contextoNuestro, motivoNoArranco, plazosAbrir } from '../scripts/lib/abrir.mjs'
import { ErrorWebDriver } from '../scripts/lib/webdriver.mjs'

const URL_APP = 'https://203-0-113-7.sslip.io/?standalone=1'
const P = { totalMs: 1_500, lecturaMs: 200, cadaMs: 20, quietoMs: 250, navegarMs: 200 }
const dormir = ms => new Promise(r => setTimeout(r, ms))

/**
 * Sesión falsa. `cargaMs`: cuándo pasa la página de about:blank a la app (desde la navegación). `colgadaHastaCarga`: las
 * lecturas no contestan mientras carga (como Appium esperando a la carga de Safari). `contextos`: lo que dice GET /contexts.
 */
function sesionFalsa({ cargaMs = 0, colgadaHastaCarga = false, sinCz = false, perderNavegacion = false, contextos = null, otraPagina = null } = {}) {
  const st = { navegaciones: 0, cargadaEn: null, contexto: 'WEBVIEW_1', cambios: [] }
  const pagina = () => {
    if (st.contexto !== 'WEBVIEW_1' && otraPagina) return otraPagina
    if (st.cargadaEn == null || Date.now() < st.cargadaEn) return { href: 'about:blank', ready: 'complete', titulo: '', cz: false }
    return { href: URL_APP, ready: 'complete', titulo: 'CZ Play', cz: !sinCz }
  }
  return {
    st,
    async ir() { st.navegaciones++; if (!(perderNavegacion && st.navegaciones === 1)) st.cargadaEn = Date.now() + cargaMs },
    async jsPlazo(plazo) {
      if (colgadaHastaCarga && st.cargadaEn != null && Date.now() < st.cargadaEn) {
        const falta = st.cargadaEn - Date.now()
        if (falta > plazo) { await dormir(plazo); throw new ErrorWebDriver('plazo', `sin respuesta en ${plazo} ms`) }
        await dormir(falta)
      }
      return pagina()
    },
    async contexto() { return st.contexto },
    async contextos() { return contextos ?? [{ id: 'NATIVE_APP' }, { id: 'WEBVIEW_1', url: 'about:blank', title: '' }] },
    async cambiarContexto(n) { st.cambios.push(n); st.contexto = n },
  }
}

test('29-dic Intel: la primera lectura se cuelga mientras Safari carga; ya no se rinde con esa única lectura', async () => {
  // Antes: espera de 45 s < una lectura colgada de 65 s → fallo con la app a punto de pintarse. Aquí, en escala: carga 600 ms,
  // lectura de 200 ms → 2 lecturas sin respuesta y después la app.
  const s = sesionFalsa({ cargaMs: 600, colgadaHastaCarga: true })
  const d = await abrirPwa({ s, url: URL_APP, plazos: P })
  assert.ok(d.ms >= 600, `esperó a la carga (${d.ms} ms)`)
  assert.ok(d.colgadas >= 2, `apuntó las lecturas sin respuesta (${d.colgadas})`)
  assert.equal(d.ultimo.cz, true)
  assert.equal(d.cambioContexto, null)
  assert.equal(d.renavegado, false)
  assert.equal(s.st.navegaciones, 1, 'no navega otra vez si la página solo iba lenta')
})

test('carga normal: arranca a la primera, sin mirar contextos', async () => {
  const s = sesionFalsa()
  const d = await abrirPwa({ s, url: URL_APP, plazos: P })
  assert.equal(d.lecturas, 1)
  assert.equal(d.contextos, null)
})

test('la página enganchada se queda en about:blank y la app está en otro WEBVIEW: cambia a ese contexto', async () => {
  const s = sesionFalsa({ cargaMs: 0, perderNavegacion: true,
    contextos: [{ id: 'NATIVE_APP' }, { id: 'WEBVIEW_1', url: 'about:blank', title: '' }, { id: 'WEBVIEW_2', url: URL_APP, title: 'CZ Play' }],
    otraPagina: { href: URL_APP, ready: 'complete', titulo: 'CZ Play', cz: true } })
  const d = await abrirPwa({ s, url: URL_APP, plazos: P })
  assert.deepEqual(s.st.cambios, ['WEBVIEW_2'])
  assert.equal(d.cambioContexto.ok, true)
  assert.equal(d.cambioContexto.desde, 'WEBVIEW_1')
  assert.equal(d.ultimo.cz, true)
  assert.equal(s.st.navegaciones, 1)
})

test('nadie tiene la página de la app (navegación perdida): navega una vez más y arranca', async () => {
  const s = sesionFalsa({ perderNavegacion: true })
  const d = await abrirPwa({ s, url: URL_APP, plazos: P })
  assert.equal(s.st.navegaciones, 2)
  assert.equal(d.renavegado.ok, true)
  assert.equal(d.ultimo.cz, true)
})

test('no arranca nunca: el error dice dónde se quedó la página y lleva el detalle', async () => {
  const s = sesionFalsa({ sinCz: true })
  await assert.rejects(abrirPwa({ s, url: URL_APP, plazos: P }), e => {
    assert.match(e.message, /la página de la app cargó \(complete\) pero no hay window.__cz/)
    assert.equal(e.detalle.ultimo.cz, false)
    assert.ok(e.detalle.enNuestraMs != null)
    return true
  })
})

test('WebDriver no contesta nada: lo dice así, no «no hay window.__cz»', async () => {
  const s = sesionFalsa({ cargaMs: 60_000, colgadaHastaCarga: true })
  await assert.rejects(abrirPwa({ s, url: URL_APP, plazos: { ...P, totalMs: 700 } }), e => {
    assert.match(e.message, /WebDriver no contestó ninguna lectura de la página/)
    assert.ok(e.detalle.contextos, 'miró los contextos para el diagnóstico')
    return true
  })
})

test('el corte del presupuesto del paso para la espera enseguida', async () => {
  const s = sesionFalsa({ sinCz: true }); let n = 0; s.corte = () => ++n > 3
  const t = Date.now()
  await assert.rejects(abrirPwa({ s, url: URL_APP, plazos: { ...P, totalMs: 10_000 } }))
  assert.ok(Date.now() - t < 2_000)
})

test('ayudas: origen, contextos de Appium en las dos formas, elección del WEBVIEW, plazos de Intel', () => {
  assert.equal(esNuestra('https://203-0-113-7.sslip.io/inicio', URL_APP), true)
  assert.equal(esNuestra('about:blank', URL_APP), false)
  assert.deepEqual(normalizarContextos(['NATIVE_APP', 'WEBVIEW_9']), [{ id: 'NATIVE_APP' }, { id: 'WEBVIEW_9' }])
  assert.deepEqual(normalizarContextos([{ id: 'WEBVIEW_3', url: URL_APP, title: 'x' }]), [{ id: 'WEBVIEW_3', url: URL_APP, titulo: 'x' }])
  assert.equal(contextoNuestro(normalizarContextos([{ id: 'WEBVIEW_1', url: URL_APP }, { id: 'WEBVIEW_2', url: URL_APP }]), URL_APP).id, 'WEBVIEW_2')
  assert.equal(contextoNuestro(normalizarContextos(['WEBVIEW_1']), URL_APP), null)
  assert.ok(plazosAbrir(true).totalMs >= 180_000, 'Intel: más que los 73 s que tardó en empezar la carga + la app')
  assert.ok(plazosAbrir(true).lecturaMs < plazosAbrir(true).totalMs)
  assert.match(motivoNoArranco({ primeraRespuestaMs: 5, enNuestraMs: null, ultimo: { donde: 'about:blank', ready: 'complete', cz: false }, renavegado: { ok: true }, lecturas: 3, colgadas: 0 }, P), /nunca llegó a la app \(última: about:blank, complete\); se navegó otra vez/)
})
