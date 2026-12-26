import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
import test from 'node:test'

const read=(file:string)=>readFileSync(file,'utf8')

test('local setup pins the runtime and isolates each paid mode',()=>{
 const guide=read('README.md')
 const version=read('.nvmrc').trim()
 for(const expected of [version,'nvm install','nvm use','node --version','npm ci --ignore-scripts','npm run check','npm start','LIVE_MODE','outbound_single','inbound_demo','ALLOW_LIVE_INBOUND','ALLOW_PAID_CALL','LLM_PROVIDER','LLM_MODEL','LLM_API_KEY','/demo/status','/demo/evidence','/voice','/relay','12-digit','10 minutes','Verify Ed25519 Signature','docs/demo-script.md','docs/architecture.md']){
  assert.ok(guide.includes(expected),expected)
 }
 assert.ok(guide.indexOf('npm start')<guide.indexOf('npm run live'))
 assert.match(guide,/paid call/i)
 assert.match(guide,/no model|disabled|offline fallback/i)
})
test('the architecture traces both directions, trust boundaries and failure paths',()=>{
 const guide=read('docs/architecture.md')
 for(const term of ['mermaid','ConversationRelay','WebSocket','VoiceBrain','outbound_single','inbound_demo','freeze_now','request_approval','answer_context','AbortController','passphrase','rollback','AP2','x402','Ed25519','receipt','429','403','120 seconds'])assert.ok(guide.includes(term),term)
 for(const file of ['README.md','docs/architecture.md','docs/demo-script.md']){
  for(const [,link] of read(file).matchAll(/\]\(([^)]+)\)/g)){
   if(!link.startsWith('http'))assert.ok(existsSync(new URL(link,new URL('../'+file,import.meta.url))),link)
  }
 }
})
test('the recording plan opens with a real call, redacts secrets and ends before three minutes',()=>{
 const script=read('docs/demo-script.md')
 const beats=Array.from(script.matchAll(/^## (\d{2}):(\d{2})/gm),m=>Number(m[1])*60+Number(m[2]))
 assert.ok(beats.length>=5)
 assert.equal(beats[0],0)
 assert.ok(beats.every((t,i)=>t<180&&(i===0||t>beats[i-1])))
 assert.match(script.split(/^## /m)[1],/live call/i)
 for(const term of ['receipt','passphrase','Verify Ed25519 Signature','Which agent','freeze','simulator'])assert.ok(script.includes(term),term)
 assert.ok(script.split(/\s+/).length<430)
})
