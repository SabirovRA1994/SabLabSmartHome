import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const version = fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim()

if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`Invalid VERSION: ${version}`)
  process.exit(1)
}

function patchJson(relPath) {
  const full = path.join(root, relPath)
  const data = JSON.parse(fs.readFileSync(full, 'utf8'))
  data.version = version
  fs.writeFileSync(full, `${JSON.stringify(data, null, 2)}\n`)
  console.log(`OK ${relPath} → ${version}`)
}

patchJson('package.json')
patchJson('frontend/package.json')

console.log(`Synced project version ${version}`)
