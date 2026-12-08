import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const script=readFileSync('public/static/player.js','utf8');
function simulate(items,reduced=false){
 let ms=10000,nextId=0,online=true,data=items;const jobs=new Map(),els={};
 function later(fn,delay,interval){jobs.set(++nextId,{fn,at:ms+delay,interval});return nextId;}
 function step(delay){const end=ms+delay;let count=0;while(true){const [id,j]=[...jobs].sort((a,b)=>a[1].at-b[1].at)[0]||[];if(!j||j.at>end)break;if(++count>20000)throw Error('loop');ms=j.at;if(j.interval)j.at+=j.interval;else jobs.delete(id);j.fn();}ms=end;}
 const el=id=>els[id]??={style:{transition:''},focus(){}};
 el('feed').textContent=JSON.stringify({time:ms,items});
 const window={performance:{now:()=>ms},matchMedia:()=>({matches:reduced})};
 class Img{set src(url){later(()=>url.includes('missing')?this.onerror?.():this.onload?.(),1);}}
 class XHR{open(){}send(){later(()=>{if(online){this.status=200;this.responseText=JSON.stringify({time:ms,items:data});this.onload();}},1);}}
 vm.runInNewContext(script,{window,performance:window.performance,document:{getElementById:el,documentElement:{}},Image:Img,XMLHttpRequest:XHR,setInterval:(f,d)=>later(f,d,d),setTimeout:(f,d)=>later(f,d),clearTimeout:id=>jobs.delete(id)});
 return {step,visible:()=>[el('a'),el('b')].filter(x=>x.style.display==='block').sort((a,b)=>b.style.zIndex-a.style.zIndex),network:v=>online=v,feed:v=>data=v};
}
const slide=(id,transition='cut',until=null)=>({id,url:id,seconds:3,transition,transition_ms:350,until});
test('quatro transições, ordem e movimento reduzido',()=>{
 const seq=['cut','fade','left','right'].map(v=>slide(v,v));for(const reduced of [false,true]){
 const p=simulate(seq,reduced);p.step(10);for(const item of seq){const [current]=p.visible();assert.equal(current.src,item.id);assert.match(current.style.transition,new RegExp(reduced||item.id==='cut'?'0ms':'350ms'));p.step(3001);}}
});
test('vence offline, falha de todas as imagens, recupera na próxima consulta',()=>{
 const p=simulate([slide('oferta','fade',11000),slide('missing')]);p.step(10);p.network(false);assert.equal(p.visible()[0].src,'oferta');p.step(1100);assert.equal(p.visible().length,0);p.feed([slide('nova')]);p.network(true);p.step(30000);assert.equal(p.visible()[0].src,'nova');
});
test('fila vazia e imagem inválida antes de uma válida',()=>{const p=simulate([]);p.step(100);assert.equal(p.visible().length,0);p.feed([slide('missing'),slide('funciona')]);p.step(30000);assert.equal(p.visible()[0].src,'funciona');});
