import assert from 'node:assert/strict'
import {once} from 'node:events'
import test from 'node:test'
import {chromium} from 'playwright'
import {simulator} from '../src/simulator.ts'

test('microphone accepts a local recognition result and cancels playback', {timeout:20000}, async t=>{
 const server=simulator().listen(0,'127.0.0.1')
 await once(server,'listening')
 t.after(()=>{server.close()})
 const address=server.address()
 assert.ok(address&&typeof address==='object')
 const browser=await chromium.launch()
 t.after(()=>browser.close())
 const page=await browser.newPage()
 page.setDefaultTimeout(4000)
 const errors:string[]=[]
 page.on('pageerror',err=>errors.push(err.message))
 await page.addInitScript(()=>{
  Object.defineProperty(window,'SpeechRecognition',{value:class {
   processLocally=false
   onresult?: (event:unknown)=>void
   start(){
    if(!this.processLocally)throw Error('Requires offline recognition')
    this.onresult?.({results:[[{transcript:'Freeze everything now!'}]]})
   }
   abort(){}
  }})
  Object.defineProperty(window,'speechSynthesis',{value:{
   getVoices:()=>[{localService:true,lang:'en-US'}],
   speak(){document.body.dataset.playing='yes'},
   cancel(){document.body.dataset.playing='no'}
  }})
  Object.defineProperty(window,'SpeechSynthesisUtterance',{value:class {}})
 })
 await page.goto('http://127.0.0.1:'+address.port)
 const ids=await page.locator('[id]').evaluateAll(nodes=>nodes.map(el=>el.id))
 assert.equal(ids.length,new Set(ids).size)
 await page.click('#audio')
 await page.click('[data-scene=agent]')
 await page.waitForSelector('body[data-playing="yes"]')
 await page.click('#interrupt')
 await page.waitForSelector('body[data-playing="no"]')
 await page.click('#listen')
 await page.getByText('Revoked',{exact:true}).waitFor()
 assert.deepEqual(errors,[])
})

test('the keypad shortcut freezes, without hijacking normal typing', {timeout:15000}, async t=>{
 const server=simulator().listen(0,'127.0.0.1')
 await once(server,'listening')
 t.after(()=>{server.close()})
 const address=server.address()
 assert.ok(address&&typeof address==='object')
 const browser=await chromium.launch()
 t.after(()=>browser.close())
 const page=await browser.newPage()
 page.setDefaultTimeout(3000)
 await page.goto('http://127.0.0.1:'+address.port)
 for(const typing of [false,true]){
  await page.click('[data-scene=card]')
  await page.getByText('Pending hold',{exact:true}).waitFor()
  if(typing){
   await page.focus('input')
   await page.keyboard.press('1')
   assert.equal(await page.inputValue('input'),'1')
   await page.keyboard.press('Enter')
  }else await page.keyboard.press('1')
  await page.getByText('Revoked',{exact:true}).waitFor()
 }
})

test('initialization needs no secondary preview request', {timeout:10000}, async t=>{
 const server=simulator().listen(0,'127.0.0.1')
 await once(server,'listening')
 t.after(()=>{server.close()})
 const address=server.address()
 assert.ok(address&&typeof address==='object')
 const browser=await chromium.launch()
 t.after(()=>browser.close())
 const page=await browser.newPage()
 const errors:string[]=[]
 page.on('pageerror',error=>errors.push(error.message))
 await page.route('**/preview',route=>route.fulfill({status:503,body:'Unavailable'}))
 await page.goto('http://127.0.0.1:'+address.port)
 await page.getByText('No activity yet').waitFor({timeout:1500})
 assert.deepEqual(errors,[])
})

test('microphone focus preserves the current menu and confirmation turn without double interruption',{timeout:20000},async t=>{
 const server=simulator().listen(0,'127.0.0.1')
 await once(server,'listening')
 const address=server.address()
 assert.ok(address&&typeof address==='object')
 const browser=await chromium.launch()
 t.after(async()=>{await browser.close();server.close()})
 const page=await browser.newPage({viewport:{width:390,height:900}})
 page.setDefaultTimeout(3500)
 await page.addInitScript(()=>{
  Object.defineProperty(window,'SpeechRecognition',{value:class {
   processLocally=false
   start(){}
   abort(){}
  }})
 })
 const frames:string[]=[]
 page.on("websocket",ws=>ws.on("framesent",f=>frames.push(JSON.parse(String(f.payload)).type)))
 await page.goto("http://127.0.0.1:"+address.port)
 await page.click("#hotline")
 await page.getByText(/Say or press one/).waitFor()
 await page.click("#listen")
 assert.match(await page.innerText("#transcript"),/one.*two.*three/i)
 await page.click("#listen")
 await page.click("[data-scene=agent]")
 await page.waitForSelector("#wave.speaking")
 const n=frames.filter(x=>x==="interrupt").length
 await page.click("#interrupt")
 await page.click("#listen")
 assert.equal(frames.filter(x=>x==="interrupt").length,n+1)
 await page.click("#listen")
 await page.click("#approve")
 await page.getByText("Demo passphrase",{exact:true}).waitFor()
 await page.click("#interrupt")
 assert.match(await page.innerText("#transcript"),/passphrase.*freeze/i)
 await page.keyboard.press("1")
 await page.getByText("Revoked",{exact:true}).waitFor()
})
