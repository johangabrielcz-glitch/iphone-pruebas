#!/usr/bin/env node
// Deja WebDriverAgent (WDA) compilado en la carpeta de la caché ($WDA_DERIVED) ANTES de crear la sesión de Appium.
//
// Por qué: sin WDA compilado, Appium lo compila dentro de «crear sesión» (POST /session) y eso tarda más de 5 min en un Mac
// gratuito de GitHub; en la primera corrida real (29-dic) esa petición se cortó a los 314 s. Compilado aquí, Appium arranca
// con `usePrebuiltWDA` (solo `xcodebuild test-without-building`) y la sesión sale en ~1 min.
//
// Lo llama elegir-simulador.mjs EN PARALELO con el arranque del simulador (bootstatus tarda ~2 min la primera vez), así que
// funciona con el workflow tal cual. También se puede correr solo:
//   UDID=… IOS_VERSION=26.5 WDA_DERIVED=.wda APPIUM_HOME=.appium node scripts/preparar-wda.mjs
//
// Hace lo mismo que el driver (appium-webdriveragent, xcodebuild.ts → getCommand): build-for-testing del esquema
// WebDriverAgentRunner del proyecto que trae el propio driver, con -derivedDataPath, -destination id=<UDID>,
// IPHONEOS_DEPLOYMENT_TARGET=<mayor.menor>, GCC_TREAT_WARNINGS_AS_ERRORS=0 y COMPILER_INDEX_STORE_ENABLE=NO.
// Nunca hace fallar el paso: si no compila, Appium lo intentará él mismo al crear la sesión (con plazo largo).
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, readdirSync, mkdirSync, openSync, closeSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { tmpdir } from 'node:os'

export const ESQUEMA = 'WebDriverAgentRunner'
export const PLAZO_COMPILAR_MS = 15 * 60_000

const version = v => String(v ?? '').split('.').map(n => parseInt(n, 10) || 0)
/** a < b → negativo; compara números, no texto (26.10 > 26.5). */
export function compararVersion(a, b) {
  const x = version(a), y = version(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d }
  return 0
}

/** Rutas: el proyecto de WDA que trae el driver instalado y lo que deja la compilación. */
export function rutasWda({ appiumHome, derived }) {
  const driver = join(appiumHome, 'node_modules', 'appium-xcuitest-driver')
  // El driver trae appium-webdriveragent en bundleDependencies (va dentro de su node_modules); por si npm lo subiera de nivel:
  const candidatos = [join(driver, 'node_modules', 'appium-webdriveragent'), join(appiumHome, 'node_modules', 'appium-webdriveragent')]
  const raizWda = candidatos.find(d => existsSync(join(d, 'WebDriverAgent.xcodeproj'))) ?? candidatos[0]
  const productos = join(derived, 'Build', 'Products')
  return { proyecto: join(raizWda, 'WebDriverAgent.xcodeproj'), productos, app: join(productos, 'Debug-iphonesimulator', `${ESQUEMA}-Runner.app`) }
}

const minOSReal = app => {
  try { return execFileSync('plutil', ['-extract', 'MinimumOSVersion', 'raw', '-o', '-', join(app, 'Info.plist')], { encoding: 'utf8', timeout: 10_000 }).trim() || null } catch { return null }
}

/**
 * ¿Hay un WDA compilado que sirva para este iOS? Hace falta la app del runner, el .xctestrun que usa `test-without-building`
 * y que su MinimumOSVersion no sea mayor que el iOS del simulador (la caché no lleva el iOS en la clave: si la imagen del runner
 * cambia a un iOS más viejo, un WDA de la caché no se podría instalar).
 */
export function estadoWda({ derived, ios, appiumHome = '', leerMinOS = minOSReal }) {
  if (!derived) return { listo: false, motivo: 'sin WDA_DERIVED' }
  const { app, productos } = rutasWda({ appiumHome, derived })
  if (!existsSync(app)) return { listo: false, motivo: 'no hay WDA compilado' }
  let xctestrun = null
  try { xctestrun = readdirSync(productos).find(f => f.startsWith(`${ESQUEMA}_`) && f.endsWith('.xctestrun')) ?? null } catch { /* nada */ }
  if (!xctestrun) return { listo: false, motivo: 'falta el .xctestrun' }
  const minOS = leerMinOS(app)
  if (minOS && ios && compararVersion(minOS, ios) > 0) return { listo: false, motivo: `el WDA de la caché pide iOS ${minOS} y el simulador es ${ios}`, minOS, xctestrun }
  return { listo: true, minOS, xctestrun }
}

/** Los argumentos de xcodebuild, como los arma el driver para compilar (buildOnly). */
export function argsCompilar({ proyecto, derived, udid, ios }) {
  const a = ['build-for-testing', '-project', proyecto, '-scheme', ESQUEMA, '-derivedDataPath', derived, '-destination', `id=${udid}`]
  const m = /^(\d+)\.(\d+)/.exec(String(ios ?? ''))
  if (m) a.push(`IPHONEOS_DEPLOYMENT_TARGET=${m[1]}.${m[2]}`)
  a.push('GCC_TREAT_WARNINGS_AS_ERRORS=0', 'COMPILER_INDEX_STORE_ENABLE=NO')
  return a
}

/** Las líneas que explican un fallo de xcodebuild (errores y el BUILD FAILED), sin el ruido. */
export function erroresXcode(texto, n = 12) {
  const l = String(texto).split('\n').filter(x => /(^|\s)error:|\*\* (BUILD|TEST BUILD) FAILED \*\*|xcodebuild: error|Unable to find a destination|Testing failed/i.test(x))
  return [...new Set(l.map(x => x.trim()))].slice(-n)
}

/** Compila si hace falta. Nunca lanza: devuelve { estado: 'cache'|'compilado'|'fallo'|'omitido', ms, motivo?, errores? }. */
export async function prepararWda({ udid, ios, appiumHome, derived, rutaLog, plazoMs = PLAZO_COMPILAR_MS, xcodebuild = 'xcodebuild', leerMinOS = minOSReal, log = console.log }) {
  const t0 = Date.now()
  const r = extra => ({ ms: Date.now() - t0, ...extra })
  if (!derived || !appiumHome || !udid) return r({ estado: 'omitido', motivo: 'faltan WDA_DERIVED, APPIUM_HOME o UDID' })
  const antes = estadoWda({ derived, ios, appiumHome, leerMinOS })
  if (antes.listo) { log(`[WDA] ya compilado (caché): ${antes.xctestrun}, iOS mínimo ${antes.minOS ?? '?'}`); return r({ estado: 'cache', xctestrun: antes.xctestrun }) }
  const { proyecto } = rutasWda({ appiumHome, derived })
  if (!existsSync(proyecto)) return r({ estado: 'fallo', motivo: `no encuentro el proyecto de WDA del driver (${proyecto})` })
  mkdirSync(derived, { recursive: true })
  mkdirSync(dirname(rutaLog), { recursive: true })
  const args = argsCompilar({ proyecto, derived, udid, ios })
  log(`[WDA] ${antes.motivo}: compilo (xcodebuild build-for-testing, registro en ${rutaLog})`)
  const fd = openSync(rutaLog, 'w')
  const codigo = await new Promise(res => {
    const p = spawn(xcodebuild, args, { stdio: ['ignore', fd, fd], cwd: dirname(proyecto) })
    const reloj = setTimeout(() => { log(`[WDA] xcodebuild pasó de ${Math.round(plazoMs / 60000)} min: lo corto`); p.kill('SIGKILL') }, plazoMs)
    p.on('error', e => { clearTimeout(reloj); res(`no arrancó: ${e.message}`) })
    p.on('exit', (c, sg) => { clearTimeout(reloj); res(sg ? `señal ${sg}` : c) })
  })
  closeSync(fd)
  const despues = estadoWda({ derived, ios, appiumHome, leerMinOS })
  if (codigo === 0 && despues.listo) { log(`[WDA] compilado en ${Math.round((Date.now() - t0) / 1000)} s`); return r({ estado: 'compilado', xctestrun: despues.xctestrun }) }
  let errores = []
  try { errores = erroresXcode(readFileSync(rutaLog, 'utf8')) } catch { /* nada */ }
  return r({ estado: 'fallo', motivo: codigo === 0 ? `xcodebuild terminó bien pero ${despues.motivo}` : `xcodebuild salió con ${codigo}`, errores })
}

/** Escapa un texto para un comando de flujo de GitHub (`::notice::…`). */
export const escaparAnotacion = s => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')

/** La anotación de GitHub con el resultado (se lee por la API pública sin iniciar sesión). */
export function anotacionWda(res) {
  const s = Math.round(res.ms / 1000)
  const texto = res.estado === 'fallo' ? `no compiló (${res.motivo}, ${s} s): Appium lo intentará al crear la sesión.\n${(res.errores || []).join('\n')}`.slice(0, 900)
    : res.estado === 'compilado' ? `compilado en ${s} s` : res.estado === 'cache' ? 'de la caché' : `omitido: ${res.motivo}`
  return `::${res.estado === 'fallo' ? 'warning' : 'notice'} title=WebDriverAgent::${escaparAnotacion(texto)}`
}

/** Lo que hace el CLI (y elegir-simulador.mjs en paralelo con el arranque): compila, guarda $SALIDA/wda.json y anota. */
export async function prepararDesdeEntorno(env = process.env) {
  const derived = env.WDA_DERIVED ? resolve(env.WDA_DERIVED) : ''
  const salida = env.SALIDA ? resolve(env.SALIDA) : join(tmpdir(), 'iphone-pruebas')
  const res = await prepararWda({ udid: env.UDID, ios: env.IOS_VERSION, appiumHome: env.APPIUM_HOME ? resolve(env.APPIUM_HOME) : '', derived, rutaLog: join(salida, 'privado', 'xcodebuild-wda.log') })
  try { mkdirSync(salida, { recursive: true }); writeFileSync(join(salida, 'wda.json'), JSON.stringify(res, null, 2)) } catch { /* nada */ }
  console.log(anotacionWda(res))
  return res
}

if (import.meta.url === `file://${process.argv[1]}`) await prepararDesdeEntorno()
