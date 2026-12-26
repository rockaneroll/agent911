import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { violation } from '../scripts/hygiene.ts'

test('runtime, locked dependencies and CI agree', {timeout:2000}, () => {
  const read = (name:string) => readFileSync(name,'utf8')
  const manifest = JSON.parse(read('package.json'))
  assert.equal(read('.nvmrc').trim(), process.versions.node)
  assert.ok(process.release.lts)
  assert.equal(manifest.engines.node, process.versions.node)
  assert.match(read('.npmrc'), /^ignore-scripts=true$/m)
  const lock = JSON.parse(read('package-lock.json'))
  for (const [key,v] of Object.entries({...manifest.dependencies,...manifest.devDependencies})) {
    assert.match(String(v), /^\d+\.\d+\.\d+$/)
    assert.equal(lock.packages['node_modules/'+key].version,v)
  }
  for (const [key,pkg] of Object.entries(lock.packages)) {
    if (key) assert.match((pkg as {integrity:string}).integrity,/^sha512-/)
  }
  const workflow = read('.github/workflows/check.yml')
  assert.match(workflow,/pull_request:/)
  assert.match(workflow,/npm run check/)
  assert.doesNotMatch(workflow,/push:|pull_request_target:/)
})
test('reject unsafe names, paths, credentials and attribution without rejecting source', {timeout:2000},()=>{
  for (const file of ['.en'+'v','dir/.en'+'v.dev','keys.pem','private/state.json','engineer'+'ing.md','age'+'nts.md','dist/out.js']) {
    assert.ok(violation(file,''),file)
  }
  for(const content of ['/'+'Users/person','/'+'home/user','Co-'+'authored-by: test','gh'+'p_'+'a'.repeat(36),'\u4f60','-----BEGIN '+'PRIVATE KEY-----']){
    assert.ok(violation('src/index.ts',content))
  }
  assert.equal(violation('src/index.ts',''),false)
})
