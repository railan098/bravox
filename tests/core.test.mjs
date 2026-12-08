import test from 'node:test';
import assert from 'node:assert/strict';
import {defaults,fields} from '../worker/backend.mjs';
import {handle} from '../worker/router.mjs';
import {seal,unseal} from '../worker/session.mjs';
const env={SESSION_SECRET:'somente-testes-locais-01234567890123456789'};
test('agenda, transições e limites da composição',()=>{
 for(const transition of ['cut','fade','left','right'])assert.equal(fields({...defaults,transition}).transition,transition);
 for(const bad of [{transition:'spin'},{width_pct:45},{seconds:1},{opacity:11},{title:' '},{starts_at:'2027-01-01',ends_at:'2026-12-01'}])assert.throws(()=>fields({...defaults,...bad}));
});
test('cookie cifrado, adulteração e expiração',async()=>{
 const s={access:'jwt-private',until:Date.now()+800000};const val=await seal(s,env.SESSION_SECRET);assert.ok(!val.includes(s.access));assert.deepEqual(await unseal(val,env.SESSION_SECRET),s);assert.equal(await unseal('bad.'+val,env.SESSION_SECRET),null);assert.equal(await unseal(await seal({...s,until:1},env.SESSION_SECRET),env.SESSION_SECRET),null);
});
test('admin privado, CSRF e TV em falha de conexão',async()=>{
 const req=(p,i)=>handle(new Request('https://tv.test'+p,i),env,{shell:'<main>__BRAVOX_FEED__</main>'});
 assert.equal((await req('/api/posts')).status,401);assert.equal((await req('/api/save',{method:'POST'})).status,403);
 assert.match((await req('/api/session')).headers.get('Set-Cookie'),/HttpOnly; SameSite=Strict; Secure/);
 assert.match(await (await req('/tv')).text(),/"items":\[\]/);
});
