import {backend,error} from './backend.mjs';
import {seal,unseal} from './session.mjs';
async function payload(req){
 const reader=req.body?.getReader(),chunks=[];let size=0;
 if(reader)while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>11*1048576){await reader.cancel();throw error(413,'Arquivo muito grande.');}chunks.push(value);}
 const body=new Response(new Blob(chunks),{headers:{'Content-Type':req.headers.get('Content-Type')||'application/json'}});
 try{if((req.headers.get('Content-Type')||'').includes('multipart/form-data')){const form=await body.formData(),file=form.get('file');return [JSON.parse(form.get('data')),file?.size?new Uint8Array(await file.arrayBuffer()):null];}
 return [await body.json(),null];}catch{throw error(400,'Envio inválido.');}
}
export async function handle(req,env,assets){
 const u=new URL(req.url), h=new Headers({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'SAMEORIGIN'});
 const json=(v,status=200)=>Response.json(v,{status,headers:h});
 const jpg=v=>new Response(v,{headers:new Headers([...h,['Content-Type','image/jpeg']])});
 const api=backend(env,assets), route=u.pathname.slice(5);
 try{
 if(u.pathname==='/')return Response.redirect(u.origin+'/admin/',302);
 if(/^\/tv\/?$/.test(u.pathname)){
 let f;try{f=await api.feed();}catch{f={items:[],time:Date.now()};}
 const html=assets.shell.replace('__BRAVOX_FEED__',JSON.stringify(f).replaceAll('<','\\u003c')).replace(/<img\s+id="a"/,f.items.length?'<img style="display:block" src="'+f.items[0].url.replaceAll('"','&quot;')+'" id="a"':'<img id="a"');
 h.set('Content-Type','text/html;charset=utf-8');return new Response(html,{headers:h});}
 if(!u.pathname.startsWith('/api/'))return env.ASSETS.fetch(req);
 if(route==='feed'&&req.method==='GET')return json(await api.feed());
 let s=await unseal((req.headers.get('Cookie')||'').match(/(?:^|; *)bravox=([^;]+)/)?.[1],env.SESSION_SECRET);
 const fresh=()=>({csrf:crypto.randomUUID(),until:Date.now()+8*3600000});
 const write=async()=>h.set('Set-Cookie','bravox='+await seal(s,env.SESSION_SECRET)+'; Path=/; HttpOnly; SameSite=Strict; Secure; Max-Age='+Math.max(0,Math.floor((s.until-Date.now())/1000)));
 const tokens=t=>Object.assign(s,{access:t.access_token,refresh:t.refresh_token,expires:Date.now()+t.expires_in*1000});
 if(req.method!=='GET'&&(!s || req.headers.get('Origin')!==u.origin || req.headers.get('X-CSRF-Token')!==s.csrf))throw error(403,'Sessão expirada. Recarregue a página.');
 if(route==='logout'&&req.method==='POST'){if(s.access)await api.upstream('/auth/v1/logout?scope=local',{jwt:s.access,method:'POST'}).catch(()=>{});h.set('Set-Cookie','bravox=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0');return json({ok:true});}
 if(route==='login'&&req.method==='POST'){
 const [o]=await payload(req);let t;try{t=await api.upstream('/auth/v1/token?grant_type=password',{method:'POST',body:{email:o.email,password:o.password}});}catch(e){if(e.status===400)throw error(401,'Confira seu e-mail e senha.');throw e;}
 await api.authorize(t.access_token);s=fresh();tokens(t);await write();return json({csrf:s.csrf,logged:true});}
 if(s?.access && s.expires<Date.now()+60000){try{tokens(await api.upstream('/auth/v1/token?grant_type=refresh_token',{method:'POST',body:{refresh_token:s.refresh}}));}catch(e){if(![400,401].includes(e.status))throw e;s=fresh();}await write();}
 if(route==='session'&&req.method==='GET'){if(!s){s=fresh();await write();}if(s.access)await api.authorize(s.access);return json({csrf:s.csrf,logged:!!s.access});}
 if(!s?.access)throw error(401,'Entre para continuar.');await api.authorize(s.access);
 if(req.method==='GET'&&route==='posts')return json(await api.posts(s.access));
 if(req.method==='GET'&&route==='image')return jpg(await api.image(s.access,u.searchParams.get('id')));
 if(req.method!=='POST')throw error(405,'Método indisponível.');
 const [o,file]=await payload(req),result=await api.mutate(s.access,route,o,file);
 return result instanceof Response?jpg(result.body):json(result);
 }catch(e){return json({error:e.status?e.message:'Serviço indisponível. Confira a configuração e tente novamente.'},e.status||503);}
}
