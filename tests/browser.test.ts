import assert from 'node:assert/strict'
import {once} from 'node:events'
import {readFile} from 'node:fs/promises'
import test from 'node:test'
import {chromium} from 'playwright'
import {simulator} from '../src/simulator.ts'
import {verifyPacket} from '../src/ledger.ts'

for (const width of [1440,390]){
 test('Mission Control at '+width+'px', {timeout:45000}, async t=>{
  const server=simulator()
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.close()})
  const addr=server.address()
  assert.ok(addr&&typeof addr==='object')
  const origin='http://127.0.0.1:'+addr.port
  const browser=await chromium.launch()
  t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width,height:900}})
  page.setDefaultTimeout(4500)
  const errors:string[]=[]
  page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text())})
  page.on('pageerror',err=>errors.push(err.message))
  await page.route('**/*',route=>{
   if(route.request().url().startsWith(origin+'/'))return route.continue()
   errors.push('Unexpected external resource')
   return route.abort()
  })
  await page.goto(origin)
  const text=(s:string)=>page.getByText(s,{exact:true}).first().waitFor()
  const click=(s:string)=>page.getByRole('button',{name:s,exact:true}).first().click()
  const ask=async(s:string)=>{
   const input=page.getByRole('textbox')
   await input.fill(s)
   await input.press('Enter')
  }
  async function fits(){
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  }
  await text('No activity yet')
  await fits()
  for (const [scene,merchant,detail] of [['Card fraud','Atlas Supply','First purchase'],['Auto-renewal','Nimbus Studio','14-day trial'],['Agent Pay','Meridian Air','Voyager']]){
   await click(scene)
   await text('Pending hold')
   await text(merchant)
   await click('Interrupt')
   await ask('Which agent or merchant? What billing history?')
   await page.locator('#transcript').getByText(new RegExp(detail)).last().waitFor()
   await fits()
   await click('Freeze')
   await text('Revoked')
   const download=page.waitForEvent('download')
   await click('Download evidence')
   const packet=JSON.parse(await readFile(await (await download).path(),'utf8'))
   assert.ok(verifyPacket(packet,packet.publicKey))
   assert.equal(packet.data.charge.merchant,merchant)
   await fits()
  }
  await click('Agent Pay')
  await text('Pending hold')
  await click('Approve')
  await text('Demo passphrase')
  await ask('blue harbor')
  await text('Approved')
  await page.locator('#audit').getByText(/Voice-Signed Mandate/).first().waitFor()
  await click('Reset demo')
  await text('No activity yet')
  await click('Card fraud')
  await text('Pending hold')
  await ask('approve')
  await text('Demo passphrase')
  await ask('wrong')
  await page.getByText(/One attempt left/).first().waitFor()
  await ask('again')
  await text('Frozen')
  await click('Auto-renewal')
  await text('Pending hold')
  await ask('Freeze everything now!')
  await text('Revoked')
  await click('Reset demo')
  await page.routeWebSocket('**/relay**',ws=>ws.close({code:1011,reason:'Unavailable'}))
  await click('Agent Pay')
  await text('Call unavailable')
  await click('Reset demo')
  await text('No activity yet')
  await fits()
  assert.deepEqual(errors,[])
 })
}
