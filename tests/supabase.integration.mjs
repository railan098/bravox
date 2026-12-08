// Executar somente em uma stack Supabase local descartável.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {backend,DEMO,defaults} from '../worker/backend.mjs';
import {handle} from '../worker/router.mjs';
const url=process.env.API_URL,service=process.env.SERVICE_ROLE_KEY,anon=process.env.ANON_KEY;
if(!/^http:\/\/(localhost|127\.0\.0\.1):/.test(url||'')||!anon||!service)throw Error('Use a stack local descartável.');
async function rest(path,key=service,body,method=body?'POST':'GET'){
 return fetch(url+path,{method,headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
}
const password=crypto.randomUUID()+'Aa4!', stamp=Date.now();
const env={SUPABASE_URL:url,SUPABASE_PUBLISHABLE_KEY:anon,SESSION_SECRET:crypto.randomUUID()};
const demo=new Uint8Array(await readFile('assets/encarte-exemplo.jpg'));
const assets={demo,shell:'__BRAVOX_FEED__'};
// The local integration exercises real Supabase. Cloudflare output is separately tested by the worker emulator.
env.IMAGES={info:async()=>({format:'image/jpeg',width:1070,height:1531}),input:()=>({transform(){return this;},draw(){return this;},async output(){return {response:()=>new Response(demo)};}})};
const app=backend(env,assets);
let cookie,csrf;
async function request(route,data){
 const req=new Request('https://bravox.test/api/'+route,{method:data?'POST':'GET',headers:{Cookie:cookie||'',Origin:'https://bravox.test','X-CSRF-Token':csrf||'','Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});
 const r=await handle(req,env,assets);const c=r.headers.get('Set-Cookie');if(c)cookie=c.split(';')[0];const v=await r.json();if(v.csrf)csrf=v.csrf;return [r.status,v];
}
await request('session');
let jwt;
for(const admin of [false,true]){
 const email='bravox-'+stamp+'-'+admin+'@example.test';
 const created=await rest('/auth/v1/admin/users',service,{email,password,email_confirm:true});assert.equal(created.ok,true,await created.clone().text());const user=await created.json();
 if(admin)assert.ok((await rest('/rest/v1/bravox_admins',service,{user_id:user.id})).ok);
 const [code]=await request('login',{email,password});assert.equal(code,admin?200:403);
 const res=await rest('/auth/v1/token?grant_type=password',anon,{email,password});const t=await res.json();
 if(admin)jwt=t.access_token;else assert.deepEqual(await app.upstream('/rest/v1/bravox_posts',{jwt:t.access_token}),[]);
}
await app.mutate(jwt,'sample',{},null);await app.mutate(jwt,'sample',{},null);
assert.equal((await app.posts(jwt)).filter(r=>r.id===DEMO).length,1);assert.deepEqual((await app.feed()).items,[]);
let post=await app.mutate(jwt,'save',{...defaults,title:'Oferta de teste',status:'live'},demo);
assert.equal((await request('posts'))[1].find(x=>x.id===post.id).title,post.title);
assert.equal((await app.feed()).items[0].id,post.id);
assert.ok(!(await rest('/rest/v1/bravox_posts?select=*',anon)).ok);
assert.ok(!(await rest('/rest/v1/bravox_posts',anon,{title:'bloqueado'})).ok);
assert.ok(!(await rest('/storage/v1/object/authenticated/bravox-originals/'+post.original_path,anon)).ok);
const draft=await app.mutate(jwt,'duplicate',post);assert.equal(draft.status,'draft');assert.notEqual(draft.original_path,post.original_path);
const rows=(await app.posts(jwt)).reverse();await app.mutate(jwt,'order',{ids:rows.map(x=>x.id),revisions:rows.map(x=>x.revision)});
assert.deepEqual((await app.posts(jwt)).map(x=>x.id),rows.map(x=>x.id));
await assert.rejects(()=>app.mutate(jwt,'order',{ids:rows.map(x=>x.id),revisions:rows.map(x=>x.revision)}));
post=(await app.posts(jwt)).find(r=>r.id===post.id);
const old=post;
for(const mod of [{status:'paused'},{status:'live',starts_at:'2099-01-01'},{starts_at:null,ends_at:'2000-01-01'},{ends_at:null,title:'Novo título'}]){
 post=await app.mutate(jwt,'save',{...post,...mod});assert.equal((await app.feed()).items.length,mod.title?1:0);
}
await assert.rejects(()=>app.mutate(jwt,'save',old));await assert.rejects(()=>app.mutate(jwt,'delete',{...post,confirm:'errado'}));
await app.mutate(jwt,'delete',{...post,confirm:post.title});assert.equal((await app.feed()).items.length,0);
assert.equal((await request('logout',{}))[0],200);assert.equal((await request('posts'))[0],401);
console.log('Supabase local: Auth, RLS, Storage, CRUD, ordem, versões, agenda, expiração e logout aprovados.');
