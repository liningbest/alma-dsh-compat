import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
const file = 'alma-dsh-compat-' + JSON.parse(fs.readFileSync('manifest.json')).version + '.zip'
fs.mkdirSync('release', { recursive: true })
fs.rmSync('release/' + file, { force: true })
execFileSync('zip', ['-qr', '../release/' + file, 'alma-dsh-compat'], { cwd: 'dist' })
const sha = createHash('sha256')
  .update(fs.readFileSync('release/' + file))
  .digest('hex')
fs.writeFileSync('release/' + file + '.sha256', sha + '  ' + file + '\n')
console.log(file, sha)
