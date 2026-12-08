// Verificação visual isolada da rede de produção; dados da API controlados pelo teste.
const {chromium}=require('playwright');
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});
 try{
 const page=await browser.newPage({viewport:{width:390,height:844}});
 const image=await fs.readFile('assets/encarte-exemplo.jpg');
 const shell=(await fs.readFile(process.env.BRAVOX_TEST_SHELL||'tv/dist/index.html','utf8')).replace('__BRAVOX_FEED__','{"time":1,"items":[]}');
 let data=[],logged=false,items=[],network=true;
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('http://bravox.test/**',async route=>{
 const req=route.request(),p=new URL(req.url()).pathname;
 if(p==='/tv')return route.fulfill({contentType:'text/html',body:shell});
 if(p==='/api/feed')return network?route.fulfill({json:{time:Date.now(),items}}):route.abort();
 if(p==='/slide.jpg'||p==='/api/image'||p==='/api/preview')return route.fulfill({contentType:'image/jpeg',body:image});
 if(p.startsWith('/api/')){
 if(p==='/api/login')logged=true;
 if(p==='/api/sample'&&!data.length)data=[{id:'00000000-0000-4000-8000-000000000001',revision:1,title:'Fim de semana de ofertas — exemplo',seconds:10,transition:'fade',transition_ms:450,watermark:'off',status:'draft'}];
 return route.fulfill({json:p==='/api/posts'?data:{csrf:'test',logged}});
 }
 if(process.env.BRAVOX_BROWSER_FIXTURE && p.startsWith('/admin')){
 const dir=process.env.BRAVOX_BROWSER_FIXTURE;return route.fulfill({path:path.join(dir,p==='/admin/'?'index.html':path.basename(p))});}
 const file=p.startsWith('/static/')?'public'+p:'dist'+(p==='/admin/'?'/admin/index.html':p);
 return route.fulfill({path:file});
 });
 await page.goto('http://bravox.test/admin/');await page.getByLabel('E-mail').fill('operador@example.test');await page.getByLabel('Senha',{exact:true}).fill('teste');await page.getByRole('button',{name:'Entrar no painel'}).click();
 await page.getByRole('heading',{name:'Fila de publicações'}).waitFor();
 await page.getByRole('button',{name:'Demonstração'}).click();await page.getByAltText('Encarte de exemplo da Bravox').waitFor();
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await page.getByRole('button',{name:'Nova publicação',exact:false}).click();
 await page.getByLabel('Título da publicação').fill('Oferta semanal');
 await page.getByLabel('Arte em JPG ou PNG').setInputFiles('assets/encarte-exemplo.jpg');
 for(const [key,name] of Object.entries({cut:'Corte direto',fade:'Dissolver',left:'Deslizar da esquerda',right:'Deslizar da direita'})){
 await page.getByLabel('Transição',{exact:true}).selectOption(key);await page.getByRole('button',{name:'Testar transição',exact:false}).click();await page.locator('dialog .stage img.'+key).waitFor();assert.equal(await page.getByLabel('Transição',{exact:true}).locator('option:checked').innerText(),name);
 }
 await page.getByLabel('Logo',{exact:true}).selectOption('color');await page.getByLabel('Posição').selectOption('top-left');
 assert.ok(await page.evaluate(()=>{const d=document.querySelector('dialog');return d.scrollWidth<=d.clientWidth+1;}));
 await page.getByRole('button',{name:'Fechar',exact:true}).click();
 for(const size of [{width:1366,height:768},{width:1366,height:660}]){
 await page.setViewportSize(size);await page.goto('http://bravox.test/tv');
 assert.ok(await page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight&&document.documentElement.scrollWidth<=innerWidth));
 }
 await page.clock.install();
 const base=await page.evaluate(()=>Date.now());
 items=[{id:'one',url:'/slide.jpg',seconds:100,transition:'fade',transition_ms:100,until:base+2500}];
 // Keep server clock aligned with the virtual clock.
 await page.unroute('http://bravox.test/api/feed').catch(()=>{});
 await page.route('**/api/feed',async r=>network?r.fulfill({json:{time:await page.evaluate(()=>Date.now()),items}}):r.abort());
 await page.reload();await page.waitForFunction(()=>Array.from(document.querySelectorAll('.layer')).some(e=>e.style.display==='block'));
 network=false;await page.clock.runFor(3000);
 assert.equal(await page.locator('.layer:visible').count(),0);
 network=true;items=[{id:'new',url:'/slide.jpg',seconds:10,transition:'cut',transition_ms:0,until:null}];
 await page.clock.runFor(30000);await page.waitForFunction(()=>Array.from(document.querySelectorAll('.layer')).some(e=>e.style.display==='block'));
 await page.keyboard.press('ArrowDown');await page.getByRole('button',{name:'Tela cheia'}).waitFor();
 assert.deepEqual(errors,[]);console.log('Chromium: admin 390px, prévia das quatro transições, marca, TV HD, área reduzida, expiração offline e retomada aprovadas.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
