/**
 * Generate market-index.json for the DSH plugin market.
 *
 * The index pins the current HEAD commit, so commit plugin changes first and
 * run this script afterwards; commit the regenerated market-index.json so the
 * raw market URL serves the new version.
 */

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Compare two exact SemVer versions by precedence.
 * @param {string} left - first exact version.
 * @param {string} right - second exact version.
 * @returns {number} negative when left precedes right, zero when equal, positive otherwise.
 */
function compareVersions(left, right) {
  const parse = (value) => {
    const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u.exec(value)
    if (match === null) throw new Error(`version must be exact SemVer: ${value}`)
    return {
      core: [Number(match[1]), Number(match[2]), Number(match[3])],
      prerelease: match[4]?.split('.'),
    }
  }
  const a = parse(left)
  const b = parse(right)
  for (let index = 0; index < 3; index += 1) {
    if (a.core[index] !== b.core[index]) return a.core[index] < b.core[index] ? -1 : 1
  }
  if (a.prerelease === undefined || b.prerelease === undefined) {
    return a.prerelease === b.prerelease ? 0 : a.prerelease === undefined ? 1 : -1
  }
  const length = Math.max(a.prerelease.length, b.prerelease.length)
  for (let index = 0; index < length; index += 1) {
    const x = a.prerelease[index]
    const y = b.prerelease[index]
    if (x === undefined) return -1
    if (y === undefined) return 1
    if (x === y) continue
    const xNumeric = /^\d+$/u.test(x)
    const yNumeric = /^\d+$/u.test(y)
    if (xNumeric && yNumeric) return Number(x) < Number(y) ? -1 : 1
    if (xNumeric !== yNumeric) return xNumeric ? -1 : 1
    return x < y ? -1 : 1
  }
  return 0
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
const localeEn = JSON.parse(readFileSync(resolve(root, 'locale', 'en.json'), 'utf8')).meta
const localeZh = JSON.parse(readFileSync(resolve(root, 'locale', 'zh.json'), 'utf8')).meta
if (typeof localeEn?.title !== 'string' || typeof localeEn?.description !== 'string'
  || typeof localeZh?.title !== 'string' || typeof localeZh?.description !== 'string') {
  throw new Error('locale/en.json and locale/zh.json must define meta.title and meta.description')
}
const repository = (manifest.repository?.url ?? '')
  .replace(/^git\+/u, '')
  .replace(/\.git$/u, '')
if (!/^https:\/\/github\.com\/[^/]+\/[^/]+$/u.test(repository)) {
  throw new Error('package.json repository.url must be a GitHub https repository URL')
}
const enginesDsh = manifest.engines?.dsh
if (typeof enginesDsh !== 'string' || enginesDsh.trim() === '') {
  throw new Error('package.json engines.dsh must be a non-empty SemVer range')
}
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
if (!/^[0-9a-f]{40}$/u.test(commit)) throw new Error('git rev-parse HEAD did not return a full commit SHA')

const indexPath = resolve(root, 'market-index.json')
let previousVersions = []
if (existsSync(indexPath)) {
  const previous = JSON.parse(readFileSync(indexPath, 'utf8'))
  const plugin = previous.plugins?.find(entry => entry.name === manifest.name)
  if (plugin !== undefined) previousVersions = plugin.versions.filter(version => version.version !== manifest.version)
}

// DSH's market selects the highest compatible stable version. Keep only
// releases older than the current one so retiring a version scheme
// (2.1.4 -> 0.4.1) cannot leave a legacy release as the market default.
previousVersions = previousVersions.filter(version => compareVersions(version.version, manifest.version) < 0)

const index = {
  format: 1,
  title: {
    en: 'Ags-Bts DSH plugins',
    zh: 'Ags-Bts DSH 插件',
  },
  description: {
    en: 'DSH plugins by Ags-Bts.',
    zh: 'Ags-Bts 的 DSH 插件。',
  },
  metadata: {
    categories: {
      sessions: {
        title: { en: 'Sessions', zh: '会话' },
      },
    },
    labels: {},
    sortKeys: {},
  },
  plugins: [
    {
      name: manifest.name,
      title: {
        en: localeEn.title,
        zh: localeZh.title,
      },
      description: {
        en: localeEn.description,
        zh: localeZh.description,
      },
      icon: './icon.svg',
      author: 'Ags-Bts',
      homepage: 'https://github.com/Ags-Bts/dsh-date-prefixed-session-titles#readme',
      repository: { url: repository },
      metadata: {
        category: 'sessions',
        keywords: ['dsh', 'dsh-plugin', 'session-title', 'date-prefix', 'keyword'],
        labels: [],
        sortKeys: {},
      },
      versions: [
        {
          version: manifest.version,
          publishTimestamp: Math.floor(Date.now() / 1000),
          source: { type: 'git', url: repository, commit },
          engines: { dsh: enginesDsh },
        },
        ...previousVersions,
      ],
    },
  ],
}

writeFileSync(resolve(root, 'market-index.json'), `${JSON.stringify(index, null, 2)}\n`)
console.log(`wrote market-index.json for ${manifest.name}@${manifest.version} at ${commit}`)
