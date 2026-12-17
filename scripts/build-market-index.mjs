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
