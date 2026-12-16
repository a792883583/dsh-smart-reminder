import { build } from 'esbuild'
import { spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const srcDir = join(root, 'src')
const outDir = join(root, '.test-dist')

function collectTests(dir) {
  const files = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...collectTests(full))
    else if (entry.isFile() && entry.name.endsWith('.test.ts')) files.push(full)
  }
  return files
}

const testFiles = collectTests(srcDir).sort()
if (testFiles.length === 0) {
  console.error('未找到任何 *.test.ts')
  process.exit(1)
}

let exitCode = 0
try {
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })

  // 先构建产物，供 smoke 测试直接导入与校验 package exports
  await import('./build.mjs')

  await build({
    entryPoints: testFiles,
    outdir: outDir,
    outbase: srcDir,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    packages: 'external',
    sourcemap: 'inline',
    outExtension: { '.js': '.mjs' },
    logLevel: 'warning',
  })

  const outputs = testFiles.map((file) => {
    const rel = relative(srcDir, file).replace(/\.ts$/, '.mjs')
    return join(outDir, rel)
  })
  const result = spawnSync(
    process.execPath,
    ['--test', '--test-reporter=spec', ...outputs, join(root, 'scripts', 'smoke-test.mjs')],
    { cwd: root, stdio: 'inherit', env: { ...process.env, TZ: 'Asia/Shanghai' } },
  )
  if (result.error) throw result.error
  if (result.status !== 0) exitCode = result.status ?? 1
} finally {
  rmSync(outDir, { recursive: true, force: true })
}

process.exitCode = exitCode
