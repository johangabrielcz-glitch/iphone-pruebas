import test from 'node:test'
import assert from 'node:assert/strict'
import { rmSync, mkdtempSync, mkdirSync, writeFileSync, chmodSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { estadoWda, argsCompilar, prepararWda, erroresXcode, compararVersion, rutasWda, anotacionWda } from '../scripts/preparar-wda.mjs'

const temporales = []
test.after(() => { for (const d of temporales) rmSync(d, { recursive: true, force: true }) })

/** Un APPIUM_HOME con el driver y su WDA (como lo deja `appium driver install`), y una carpeta de caché vacía. */
function entorno() {
  const d = mkdtempSync(join(tmpdir(), 'wda-'))
  temporales.push(d)
  const appiumHome = join(d, '.appium'), derived = join(d, '.wda')
  mkdirSync(join(appiumHome, 'node_modules', 'appium-xcuitest-driver', 'node_modules', 'appium-webdriveragent', 'WebDriverAgent.xcodeproj'), { recursive: true })
  return { d, appiumHome, derived }
}
const compilado = derived => {
  mkdirSync(join(derived, 'Build', 'Products', 'Debug-iphonesimulator', 'WebDriverAgentRunner-Runner.app'), { recursive: true })
  writeFileSync(join(derived, 'Build', 'Products', 'WebDriverAgentRunner_iphonesimulator26.5-arm64.xctestrun'), '<plist/>')
}
/** xcodebuild falso: apunta sus argumentos; si `crea`, deja los productos en -derivedDataPath. */
function xcodebuildFalso(d, { crea = true, codigo = 0, salida = '' } = {}) {
  const f = join(d, 'xcodebuild')
  writeFileSync(f, `#!/bin/sh
printf '%s\\n' "$@" > "${d}/xcodebuild-args"
${salida ? `printf '%b\\n' ${JSON.stringify(salida)}` : ''}
if [ "${crea ? 1 : 0}" = 1 ]; then
  while [ $# -gt 0 ]; do [ "$1" = "-derivedDataPath" ] && DD="$2"; shift; done
  mkdir -p "$DD/Build/Products/Debug-iphonesimulator/WebDriverAgentRunner-Runner.app" && : > "$DD/Build/Products/WebDriverAgentRunner_iphonesimulator26.5-arm64.xctestrun"
fi
exit ${codigo}
`)
  chmodSync(f, 0o755)
  return f
}

test('compararVersion es numérica', () => {
  assert.ok(compararVersion('26.10', '26.5') > 0)
  assert.ok(compararVersion('26.4', '26.5') < 0)
  assert.equal(compararVersion('26.5', '26.5.0'), 0)
})

test('encuentra el proyecto de WDA dentro del driver', () => {
  const { appiumHome, derived } = entorno()
  assert.match(rutasWda({ appiumHome, derived }).proyecto, /appium-xcuitest-driver\/node_modules\/appium-webdriveragent\/WebDriverAgent\.xcodeproj$/)
})

test('estado: sin compilar, sin .xctestrun, listo, y un WDA de la caché para un iOS más nuevo no sirve', () => {
  const { appiumHome, derived } = entorno()
  assert.equal(estadoWda({ derived, ios: '26.5', appiumHome }).listo, false)
  mkdirSync(join(derived, 'Build', 'Products', 'Debug-iphonesimulator', 'WebDriverAgentRunner-Runner.app'), { recursive: true })
  assert.match(estadoWda({ derived, ios: '26.5', appiumHome, leerMinOS: () => null }).motivo, /xctestrun/)
  compilado(derived)
  assert.equal(estadoWda({ derived, ios: '26.5', appiumHome, leerMinOS: () => '26.5' }).listo, true)
  const viejo = estadoWda({ derived, ios: '26.4', appiumHome, leerMinOS: () => '26.5' })
  assert.equal(viejo.listo, false); assert.match(viejo.motivo, /pide iOS 26\.5 y el simulador es 26\.4/)
})

test('los argumentos de xcodebuild son los del driver (build-for-testing al -derivedDataPath de la caché)', () => {
  assert.deepEqual(argsCompilar({ proyecto: '/p/WebDriverAgent.xcodeproj', derived: '/w/.wda', udid: 'U-1', ios: '26.5' }), [
    'build-for-testing', '-project', '/p/WebDriverAgent.xcodeproj', '-scheme', 'WebDriverAgentRunner', '-derivedDataPath', '/w/.wda',
    '-destination', 'id=U-1', 'IPHONEOS_DEPLOYMENT_TARGET=26.5', 'GCC_TREAT_WARNINGS_AS_ERRORS=0', 'COMPILER_INDEX_STORE_ENABLE=NO'])
})

test('compila cuando no hay caché y luego queda listo', async () => {
  const { d, appiumHome, derived } = entorno()
  const r = await prepararWda({ udid: 'U-1', ios: '26.5', appiumHome, derived, rutaLog: join(d, 'log', 'x.log'), xcodebuild: xcodebuildFalso(d), leerMinOS: () => '26.5', log: () => {} })
  assert.equal(r.estado, 'compilado', JSON.stringify(r))
  assert.ok(existsSync(join(d, 'log', 'x.log')))
  assert.equal((await prepararWda({ udid: 'U-1', ios: '26.5', appiumHome, derived, rutaLog: join(d, 'x.log'), xcodebuild: '/no/existe', leerMinOS: () => '26.5', log: () => {} })).estado, 'cache')
})

test('si xcodebuild falla no lanza: devuelve el motivo y las líneas de error', async () => {
  const { d, appiumHome, derived } = entorno()
  const salida = 'Compiling X\n/ruta/FBSession.m:12:3: error: use of undeclared identifier \'foo\'\n** TEST BUILD FAILED **'
  const r = await prepararWda({ udid: 'U-1', ios: '26.5', appiumHome, derived, rutaLog: join(d, 'x.log'), xcodebuild: xcodebuildFalso(d, { crea: false, codigo: 65, salida }), log: () => {} })
  assert.equal(r.estado, 'fallo'); assert.match(r.motivo, /salió con 65/)
  assert.deepEqual(r.errores, ["/ruta/FBSession.m:12:3: error: use of undeclared identifier 'foo'", '** TEST BUILD FAILED **'])
  const a = anotacionWda(r)
  assert.match(a, /^::warning title=WebDriverAgent::no compiló/); assert.doesNotMatch(a, /\n/)
})

test('un xcodebuild colgado se corta al plazo', async () => {
  const { d, appiumHome, derived } = entorno()
  const f = join(d, 'xb'); writeFileSync(f, '#!/bin/sh\nexec sleep 30\n'); chmodSync(f, 0o755)
  const r = await prepararWda({ udid: 'U', ios: '26.5', appiumHome, derived, rutaLog: join(d, 'x.log'), xcodebuild: f, plazoMs: 300, log: () => {} })
  assert.equal(r.estado, 'fallo'); assert.match(r.motivo, /SIGKILL/)
})

test('sin UDID o sin caché configurada: omitido, sin compilar', async () => {
  assert.equal((await prepararWda({ udid: '', appiumHome: '/x', derived: '/y', rutaLog: '/tmp/x', log: () => {} })).estado, 'omitido')
})

test('erroresXcode quita repetidos y ruido', () => {
  assert.deepEqual(erroresXcode('a\nerror: x\nerror: x\nwarning: y\nxcodebuild: error: Unable to find a destination matching'), ['error: x', 'xcodebuild: error: Unable to find a destination matching'])
})
