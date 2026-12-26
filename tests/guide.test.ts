import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {check} from '../scripts/check.ts'

test('the guide covers the runnable demo, live boundaries and license',()=>{
 const guide=readFileSync('README.md','utf8')
 const license=readFileSync('LICENSE','utf8')
 assert.ok(license.includes('Apache License')&&license.includes('Version 2.0, January 2004')&&license.includes('END OF TERMS AND CONDITIONS'))
 for(const text of ['Apache-2.0','npm ci --ignore-scripts','playwright install chromium --only-shell','npm run check','npm start','mermaid','Voice-Signed Mandate','Reverse Circuit Breaker','blue harbor','TWILIO_ACCOUNT_SID','TWILIO_AUTH_TOKEN','TWILIO_PHONE_NUMBER','PUBLIC_WSS_URL','OWNER_PHONE_NUMBER','ALLOW_PAID_CALL','VOICE_PASSPHRASE','npm run live -- agent','Turn Detection','Open core','x402','AP2','in memory','PCI']){
  assert.ok(guide.includes(text),text)
 }
 assert.doesNotMatch(guide,/sponsor|buy now|checkout link/i)
})
test('the verification command runs every stage in order and stops on failure',()=>{
 const stages:string[]=[]
 assert.equal(check(name=>{stages.push(name);return true}),undefined)
 assert.deepEqual(stages,['typecheck','lint','build','test','hygiene:check'])
 const attempted:string[]=[]
 const error=check(name=>{attempted.push(name);return name!=='build'})
 assert.deepEqual(attempted,stages.slice(0,3))
 assert.match(String(error),/npm run build/)
})

test('only the exact Apache text is recognized as the license',async()=>{
 const {violation}=await import('../scripts/hygiene.ts')
 const text=readFileSync('LICENSE','utf8')
 assert.equal(violation('LICENSE',text),false)
 assert.equal(violation('LICENSE',text+'\nextra'),true)
 assert.equal(violation('LICENSE','different'),true)
 assert.equal(violation('README.md','Generated '+'by another author'),true)
})
