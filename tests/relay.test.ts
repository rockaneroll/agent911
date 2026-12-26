import assert from "node:assert/strict"
import {createHmac, randomUUID} from "node:crypto"
import {once} from "node:events"
import test, {type TestContext} from "node:test"
import {setTimeout as wait} from "node:timers/promises"
import {WebSocket} from "ws"
import {Ledger,type Scene} from "../src/ledger.ts"
import {createRelay} from "../src/relay.ts"

const phrase='blue harbor'
const live={account:randomUUID(),token:randomUUID(),wss:'wss://relay.example/relay',callSid:()=> 'outbound'}
async function fixture(t:TestContext,scene:Scene='card',signed=false){
 const ledger=new Ledger(phrase)
 const id='ticket'
 ledger.intercept(id,ledger.example(scene))
 const server=createRelay({resolve:()=>({ledger,id}),live:signed?live:undefined})
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 const addr=server.address()
 assert.ok(addr&&typeof addr==='object')
 const base='127.0.0.1:'+addr.port
 const sockets:WebSocket[]=[]
 t.after(()=>{for(const s of sockets) s.terminate();server.close()})
 function connect(sig=''){
  const ws=new WebSocket('ws://'+base+'/relay',{headers:{'x-twilio-signature':sig}})
  sockets.push(ws)
  const frames:{type:string,token?:string,last?:boolean}[]=[]
  ws.on('message',buf=>frames.push(JSON.parse(buf.toString())))
  const send=(value:unknown)=>ws.send(JSON.stringify(value))
  const prompt=(voicePrompt:string,last=true)=>send({type:'prompt',voicePrompt,last})
  const speech=()=>frames.map(f=>f.token||'').join('')
  const until=async(condition:()=>boolean)=>{
   for(let i=0;i<160;i++){if(condition())return;await wait(10)}
   assert.fail('Missing expected frame: '+speech())
  }
  const ready=async()=>{
   await once(ws,'open');send({type:'setup',customParameters:{hold:id}})
   await until(()=>frames.some(f=>f.type==='text'))
  }
  return {ws,frames,send,prompt,speech,until,ready}
 }
 return {ledger,connect,voice:'http://'+base+'/voice',state:()=>ledger.get(id)}
}
for(const scene of ['card','renewal','agent'] as const){
 test(scene+' can interrupt the greeting for context and freeze immediately',async t=>{
  const f=await fixture(t,scene)
  const c=f.connect()
  await c.ready()
  assert.equal(f.state().status,'CALLING')
  assert.ok(c.frames.some(m=>m.type==='config'))
  assert.match(c.speech(),/420|199|850/)
  assert.ok(!c.frames.some(m=>m.last))
  c.send({type:'interrupt',utteranceUntilInterrupt:'Hold'})
  c.prompt(scene==='agent'?'Wait, which agent triggered this?':'Which merchant and what billing history?')
  await c.until(()=>c.frames.some(m=>m.last))
  await wait(250)
  assert.doesNotMatch(c.speech(),/press 1/i)
  assert.match(c.speech(),{card:/Atlas Supply.*First purchase/,renewal:/Nimbus Studio.*free 14-day trial/,agent:/Voyager.*250/}[scene])
  c.prompt('Freeze everything now!',false)
  await wait(25)
  assert.equal(f.state().settlement,'HELD')
  c.prompt('Freeze everything now!')
  await c.until(()=>f.state().settlement==='ROLLED_BACK')
  assert.equal(f.state().status,'REVOKED_CIRCUIT_BREAKER')
  assert.ok(f.state().packet)
 })
}
test('approval requires a separate explicit prompt and never echoes passphrases',async t=>{
 const f=await fixture(t)
 const c=f.connect()
 await c.ready()
 c.prompt('Do not approve')
 c.prompt(phrase)
 c.prompt('approve')
 await c.until(()=>/passphrase/i.test(c.speech()))
 assert.equal(f.state().settlement,'HELD')
 c.prompt(phrase)
 await c.until(()=>f.state().settlement==='RELEASED')
 assert.ok(!JSON.stringify(f.state()).includes(phrase))
 assert.ok(!c.speech().includes(phrase))
})
test('two attempts lock even with duplicate setup',async t=>{
 const f=await fixture(t)
 const c=f.connect()
 await c.ready()
 c.prompt('approve')
 c.prompt('no')
 await c.until(()=>f.state().attempts===1)
 c.send({type:'setup'})
 c.prompt('incorrect')
 await c.until(()=>f.state().status==='EXPIRED_FAIL_CLOSED')
 assert.equal(f.state().attempts,2)
})
for(const op of ['disconnect','error','malformed','digit']){
 test(op+' stops pending settlement',async t=>{
  const f=await fixture(t,'agent')
  const c=f.connect()
  await c.ready()
  if(op==='disconnect') c.ws.close()
  if(op==='error') c.send({type:'error',description:'network'})
  if(op==='malformed') c.ws.send('{')
  if(op==='digit') c.send({type:'dtmf',digit:'1'})
  await c.until(()=>f.state().settlement==='ROLLED_BACK')
  assert.equal(f.state().status,op==='digit'?'REVOKED_CIRCUIT_BREAKER':'EXPIRED_FAIL_CLOSED')
 })
}
test('only a signed webhook and signed socket with matching call grant can open the live hold',async t=>{
 const f=await fixture(t,'agent',true)
 const sign=(s:string)=>createHmac('sha1',live.token).update(s).digest('base64')
 const post=(sig:string)=>fetch(f.voice,{method:'POST',body:new URLSearchParams({CallSid:'outbound',AccountSid:live.account}),headers:{'X-Twilio-Signature':sig}})
 assert.equal((await post('wrong')).status,403)
 const res=await post(sign('https://relay.example/voiceAccountSid'+live.account+'CallSidoutbound'))
 assert.equal(res.status,200)
 const xml=await res.text()
 for(const flag of ['<Connect>','<ConversationRelay','turnDetection="true"','Chirp3-HD','dtmfDetection="true"','interruptible="any"']) assert.ok(xml.includes(flag))
 const grant=xml.match(/name="grant" value="([^"]+)"/)?.[1]
 assert.ok(grant)
 const invalid=f.connect('no')
 await once(invalid.ws,'error')
 const bad=f.connect(sign(live.wss))
 await once(bad.ws,'open')
 bad.send({type:'setup',callSid:'outbound',customParameters:{grant:'fake'}})
 await once(bad.ws,'close')
 assert.equal(f.state().status,'PENDING_HOLD')
 const c=f.connect(sign(live.wss))
 await once(c.ws,'open')
 c.send({type:'setup',callSid:'outbound',customParameters:{grant}})
 await c.until(()=>f.state().status==='CALLING')
 c.send({type:'dtmf',digit:'1'})
 await c.until(()=>f.state().settlement==='ROLLED_BACK')
 assert.ok(c.frames.every(frame=>['config','text','end'].includes(frame.type)))
})
