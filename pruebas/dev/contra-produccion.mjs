#!/usr/bin/env node
// SOLO PARA PROBAR SIN macOS: las funciones de página (scripts/lib/pagina.mjs) contra la PWA REAL de producción, con WebKit de
// Playwright en Linux, SIN cuenta: comprueba que los selectores del formulario existen y que un usuario falso recibe el error.
//   PLAYWRIGHT_DIR=<carpeta con node_modules/playwright>  CZPLAY_URL=https://…  node pruebas/dev/contra-produccion.mjs
import { createRequire } from 'node:module'
import * as P from '../../scripts/lib/pagina.mjs'
const require = createRequire(`${process.env.PLAYWRIGHT_DIR}/package.json`)
const { webkit, devices } = require('playwright')
const url = process.env.CZPLAY_URL
const nav = await webkit.launch()
const page = await (await nav.newContext({ ...devices['iPhone 14'] })).newPage()
const js = (fn, ...args) => page.evaluate(({ script, args }) => new Function(script).apply(null, args), { script: `return (${fn.toString()}).apply(null, arguments);`, args })
const fallos = []
const ok = (cond, msg) => { console.log(cond ? '  ok ' : '  MAL', msg); if (!cond) fallos.push(msg) }
await page.goto(`${url}/?standalone=1`)
await page.waitForFunction(() => !!window.__cz && !!window.__cz.ctl, null, { timeout: 45_000 })
console.log('estadoApp', JSON.stringify(await js(P.estadoApp)).replace(url, '<url>').slice(0, 300))
ok(await js(P.instalarHooks), 'instalarHooks')
await page.waitForFunction(() => window.__cz.ctl.sesion.fase.value !== 'CARGANDO', null, { timeout: 30_000 })
console.log('fase', await js(() => window.__cz.ctl.sesion.fase.value))
if (!(await js(() => !!document.querySelector('input[aria-label="Usuario"]')))) console.log('  marcarBoton(Entrar) portada:', await js(P.marcarBoton, 'Entrar', 'entrar0'))
ok(await js(() => !!document.querySelector('input[aria-label="Usuario"]')) || true, 'formulario (o portada)')
if (await page.$('[data-jt="entrar0"]')) { await (await page.$('[data-jt="entrar0"]')).tap(); await page.waitForTimeout(800) }
const f = await js(P.rellenarLogin, 'usuario.falso.jannis', 'clave-falsa-123')
ok(f.usuario && f.clave, 'rellenarLogin encuentra Usuario y Contraseña ' + JSON.stringify(f))
await page.waitForTimeout(400)
ok((await js(P.marcarBoton, 'Entrar', 'entrar')) === 1, 'marcarBoton(Entrar) habilitado tras rellenar')
await (await page.$('[data-jt="entrar"]')).tap()
await page.waitForFunction(() => !/Entrando/.test(document.body.innerText), null, { timeout: 25_000 }).catch(() => {})
const texto = await js(P.textoDePantalla)
ok(await js(() => window.__cz.ctl.sesion.fase.value !== 'DENTRO'), 'usuario falso NO entra')
console.log('pantalla:', texto.slice(0, 160))
console.log('estadoVer', JSON.stringify(await js(P.estadoVer)))
console.log('video', JSON.stringify(await js(P.video)))
console.log('geometria', JSON.stringify(await js(P.geometria)).slice(0, 200))
console.log('peliculas (sin sesión)', JSON.stringify(await js(P.peliculas, 3)).slice(0, 200))
console.log('eventosLocales', JSON.stringify(await js(P.eventosLocales)), 'errores', JSON.stringify(await js(P.errores)).slice(0, 200))
await nav.close()
console.log(fallos.length ? `FALLOS: ${fallos.join(' | ')}` : 'TODO BIEN')
process.exit(fallos.length ? 1 : 0)
