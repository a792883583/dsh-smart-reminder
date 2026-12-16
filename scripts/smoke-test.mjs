import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const root = fileURLToPath(new URL('..', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf-8'))

test('package exports 完整且所有目标文件存在', () => {
  assert.deepEqual(Object.keys(pkg.exports).sort(), ['.', './client', './package.json'])
  assert.equal('./' + pkg.main, pkg.exports['.'].default)
  assert.ok(pkg.files.includes('lib'))

  for (const [key, entry] of Object.entries(pkg.exports)) {
    if (typeof entry === 'string') {
      assert.ok(existsSync(join(root, entry)), `${key} 目标不存在: ${entry}`)
      continue
    }
    assert.ok(entry.default, `${key} 缺少 default`)
    assert.ok(existsSync(join(root, entry.default)), `${key} default 目标不存在: ${entry.default}`)
    if (key !== './package.json') {
      assert.ok(entry.types, `${key} 缺少 types`)
      assert.ok(existsSync(join(root, entry.types)), `${key} types 目标不存在: ${entry.types}`)
    }
  }

  assert.ok(existsSync(join(root, pkg.dsh.bundle.patch)), 'cordis patch 不存在')
  assert.ok(existsSync(join(root, 'lib/index.js.map')))
  assert.ok(existsSync(join(root, 'lib/client.js.map')))
})

test('Node 可按包名解析 exports 子路径', () => {
  assert.equal(fileURLToPath(import.meta.resolve('dsh-smart-reminder')), join(root, 'lib/index.js'))
  assert.equal(fileURLToPath(import.meta.resolve('dsh-smart-reminder/client')), join(root, 'lib/client.js'))
  assert.equal(fileURLToPath(import.meta.resolve('dsh-smart-reminder/package.json')), join(root, 'package.json'))

  const require = createRequire(import.meta.url)
  assert.equal(require.resolve('dsh-smart-reminder'), join(root, 'lib/index.js'))
})

test('宿主构建产物可被 Node 导入并暴露插件入口', async () => {
  const mod = await import('dsh-smart-reminder')
  assert.equal(mod.name, 'dsh-smart-reminder')
  assert.deepEqual(mod.inject, ['webServer', 'tools'])
  assert.equal(typeof mod.apply, 'function')
  assert.equal(mod.default.name, mod.name)
  assert.equal(typeof mod.default.apply, 'function')
})

test('客户端构建产物可通过 ModuleLoader 装载并暴露 apply/inject', () => {
  const clientPath = join(root, 'lib/client.js')
  let loaded
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(definition) { loaded = definition },
      },
    },
    console,
  }
  vm.runInNewContext(readFileSync(clientPath, 'utf-8'), sandbox, { filename: clientPath })

  assert.ok(loaded)
  assert.equal(loaded.id, 'dsh-smart-reminder')
  assert.equal(typeof loaded.factory, 'function')

  const stub = new Proxy(function () {}, {
    get(_target, key) {
      if (key === '__esModule') return true
      if (key === 'then') return undefined
      return () => null
    },
  })
  const clientExports = loaded.factory(() => stub)
  assert.equal(typeof clientExports.apply, 'function')
  assert.deepEqual(Array.from(clientExports.inject), ['locale'])
})
