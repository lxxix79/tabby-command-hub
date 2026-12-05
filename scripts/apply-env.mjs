import fs from 'node:fs'
import path from 'node:path'
import { loadDotEnv } from './env-loader.mjs'

const cwd = process.cwd()
const env = loadDotEnv(cwd)

const pkgName = (env.PACKAGE_NAME || '').trim()
const ghUser = (env.GITHUB_USERNAME || '').trim()
const ghRepo = (env.GITHUB_REPO || '').trim()
const authorName = (env.AUTHOR_NAME || ghUser || '').trim()

if (!pkgName && !ghUser) {
  console.error('[apply:env] No PACKAGE_NAME or GITHUB_USERNAME found in .env.')
  console.error('Copy .env.example to .env and fill in your metadata first.')
  process.exit(1)
}

// Explicitly ONLY update non-secret metadata. Tokens are NEVER written to repo files.
const pkgPath = path.join(cwd, 'package.json')
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))

const finalPkgName = pkgName || pkg.name
const finalUser = ghUser || 'your-github-username'
const unscopedName = finalPkgName.replace(/^@[^/]+\//, '')
const finalRepo = ghRepo || unscopedName
const repoBase = `https://github.com/${finalUser}/${finalRepo}`

pkg.name = finalPkgName
pkg.author = authorName || finalUser
pkg.repository = { type: 'git', url: `git+${repoBase}.git` }
pkg.homepage = `${repoBase}#readme`
pkg.bugs = { url: `${repoBase}/issues` }

fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8')

const licensePath = path.join(cwd, 'LICENSE')
if (fs.existsSync(licensePath) && (authorName || ghUser)) {
  const lic = fs.readFileSync(licensePath, 'utf8')
  const updatedLic = lic.replace(
    /Copyright \(c\) (\d{4}) .*/,
    `Copyright (c) $1 ${authorName || finalUser}`,
  )
  fs.writeFileSync(licensePath, updatedLic, 'utf8')
}

console.log(`[apply:env] Updated package.json & LICENSE (name=${pkg.name}, repo=${finalUser}/${finalRepo}, author=${pkg.author}).`)
console.log('[apply:env] Secrets in .env were NOT touched or copied into any tracked file.')
