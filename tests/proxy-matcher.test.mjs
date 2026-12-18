import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import { test } from 'node:test'
import nextTesting from 'next/experimental/testing/server.js'
import ts from 'typescript'

const { unstable_doesMiddlewareMatch } = nextTesting

const filename = path.resolve('src/proxy.ts')
const mod = new Module(filename)
mod.filename = filename
mod.paths = Module._nodeModulePaths(path.dirname(filename))
const { outputText } = ts.transpileModule(readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
})
mod._compile(outputText, filename)

function matches(url) {
  return unstable_doesMiddlewareMatch({ config: mod.exports.config, nextConfig: {}, url })
}

test('public pages, assets, and auth callbacks bypass the session proxy', () => {
  for (const url of ['/', '/landing_page_4k.webp', '/another-image.webp', '/icon.svg',
    '/fonts/example.woff2', '/_next/static/example.js', '/auth/callback?code=example',
    '/about', '/administrator', '/student-guide', '/api-docs']) {
    assert.equal(matches(url), false, url)
  }
})

test('protected areas and their login pages run the session proxy', () => {
  for (const url of ['/admin', '/admin/login', '/admin/students', '/admin/students/123',
    '/student', '/student/login', '/api', '/api/students', '/api/payment?month=12']) {
    assert.equal(matches(url), true, url)
  }
})
