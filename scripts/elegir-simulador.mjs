#!/usr/bin/env node
// Elige un iPhone del simulador (el iOS más nuevo que haya en la imagen del runner; iPhone 16 o 15 si están), lo crea si
// el runtime no trae ninguno, lo arranca y deja UDID / DEVICE_NAME / IOS_VERSION en $GITHUB_ENV para los pasos siguientes.
// Mientras el simulador arranca (bootstatus, ~2 min la primera vez) compila WebDriverAgent si no está en la caché
// (scripts/preparar-wda.mjs): así la sesión de Appium no tiene que compilarlo. PREPARAR_WDA=0 lo salta.
//
//   node scripts/elegir-simulador.mjs            elige, arranca y exporta
//   node scripts/elegir-simulador.mjs --solo-elegir   solo imprime la elección (JSON), sin tocar nada
//   SIMCTL_DEVICES / SIMCTL_RUNTIMES / SIMCTL_DEVICETYPES=<archivo.json>   usa esos JSON en vez de llamar a simctl (pruebas)
import { execFileSync, spawn } from 'node:child_process'
import { readFileSync, appendFileSync } from 'node:fs'
import { prepararDesdeEntorno } from './preparar-wda.mjs'

const PREFERIDOS = ['iPhone 16', 'iPhone 15', 'iPhone 17', 'iPhone 16e', 'iPhone 14']

const version = v => String(v).split('.').map(n => parseInt(n, 10) || 0)
const comparar = (a, b) => { const x = version(a), y = version(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (y[i] || 0) - (x[i] || 0); if (d) return d } return 0 }
const esIphone = n => /^iPhone\b/.test(n) && !/\bSE\b/.test(n)
/** Puntúa un nombre de modelo: menor = mejor (los preferidos primero; luego el número más alto). */
const rango = n => { const i = PREFERIDOS.indexOf(n); if (i >= 0) return i; const m = /^iPhone (\d+)\s*(.*)$/.exec(n); return 100 - (m ? +m[1] : 0) + (m && m[2] ? 0.5 : 0) }

/**
 * Entrada: los JSON de `simctl list -j runtimes|devices|devicetypes available`.
 * Salida: { runtime, version, nombre, udid | null, tipo } (udid null = hay que crearlo con `simctl create`).
 */
export function elegir({ runtimes, devices, devicetypes }) {
  const rts = (runtimes?.runtimes ?? []).filter(r => r.isAvailable !== false && (r.platform === 'iOS' || /SimRuntime\.iOS-/.test(r.identifier))).sort((a, b) => comparar(a.version, b.version))
  const tipos = new Map((devicetypes?.devicetypes ?? []).map(t => [t.name, t.identifier]))
  for (const rt of rts) {
    const existentes = (devices?.devices?.[rt.identifier] ?? []).filter(d => d.isAvailable !== false && esIphone(d.name))
    const soportados = (rt.supportedDeviceTypes ?? []).filter(t => esIphone(t.name)).map(t => ({ name: t.name, identifier: t.identifier }))
    const candidatos = [
      ...existentes.map(d => ({ nombre: d.name, udid: d.udid, tipo: d.deviceTypeIdentifier, estado: d.state })),
      ...soportados.filter(t => !existentes.some(d => d.name === t.name)).map(t => ({ nombre: t.name, udid: null, tipo: t.identifier || tipos.get(t.name) })),
    ].sort((a, b) => rango(a.nombre) - rango(b.nombre) || (b.udid ? 1 : 0) - (a.udid ? 1 : 0))
    if (candidatos[0]) return { runtime: rt.identifier, version: rt.version, ...candidatos[0] }
  }
  throw new Error(`No hay ningún runtime de iOS con iPhones en este runner (runtimes vistos: ${rts.map(r => r.name || r.identifier).join(', ') || 'ninguno'})`)
}

const simctl = (...a) => execFileSync('xcrun', ['simctl', ...a], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 120_000 })
const leer = (variable, args) => process.env[variable] ? JSON.parse(readFileSync(process.env[variable], 'utf8')) : JSON.parse(simctl('list', '-j', ...args, 'available'))

if (import.meta.url === `file://${process.argv[1]}`) {
  const e = elegir({ runtimes: leer('SIMCTL_RUNTIMES', ['runtimes']), devices: leer('SIMCTL_DEVICES', ['devices']), devicetypes: leer('SIMCTL_DEVICETYPES', ['devicetypes']) })
  if (process.argv.includes('--solo-elegir')) { console.log(JSON.stringify(e, null, 2)); process.exit(0) }
  let udid = e.udid
  if (!udid) {
    console.log(`El runtime ${e.runtime} no trae ${e.nombre}: lo creo`)
    udid = simctl('create', `iphone-pruebas ${e.nombre}`, e.tipo, e.runtime).trim()
  }
  console.log(`Simulador elegido: ${e.nombre} · iOS ${e.version} · ${udid}`)
  try { simctl('boot', udid) } catch (err) { if (!/current state: Booted|Unable to boot device in current state: Booted/i.test(String(err.stderr || err.message))) throw err }
  console.log('Esperando a que arranque del todo (bootstatus)…')
  const t0 = Date.now()
  const arranque = new Promise((res, rej) => {
    const p = spawn('xcrun', ['simctl', 'bootstatus', udid, '-b'], { stdio: 'inherit' })
    const reloj = setTimeout(() => { p.kill('SIGKILL'); rej(new Error('el simulador no terminó de arrancar en 7 min')) }, 420_000)
    p.on('error', err => { clearTimeout(reloj); rej(err) })
    p.on('exit', c => { clearTimeout(reloj); if (c === 0) { console.log(`Simulador arrancado en ${Math.round((Date.now() - t0) / 1000)} s`); res() } else rej(new Error(`simctl bootstatus salió con ${c}`)) })
  })
  const wda = process.env.PREPARAR_WDA === '0' ? Promise.resolve() : prepararDesdeEntorno({ ...process.env, UDID: udid, IOS_VERSION: e.version }).catch(err => console.log(`[WDA] error inesperado: ${err.message}`))
  const [a] = await Promise.allSettled([arranque, wda])
  if (a.status === 'rejected') throw a.reason
  const salida = { UDID: udid, DEVICE_NAME: e.nombre, IOS_VERSION: e.version }
  console.log(JSON.stringify(salida))
  if (process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, Object.entries(salida).map(([k, v]) => `${k}=${v}\n`).join(''))
}
