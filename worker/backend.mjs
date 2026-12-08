export const DEMO='00000000-0000-4000-8000-000000000001';
export const error=(status,message)=>Object.assign(new Error(message),{status});
export const db='/rest/v1/';
export function fields(o){
 const choose=(key,values)=>{if(!values.includes(o[key]))throw error(422,'Opção inválida: '+key);return o[key];};
 const num=(key,min,max,int=true)=>{const n=Number(o[key]);if(!Number.isFinite(n)||n<min||n>max||(int&&!Number.isInteger(n)))throw error(422,'Valor inválido: '+key);return n;};
 const date=k=>{if(!o[k])return null;const d=new Date(o[k]);if(!Number.isFinite(+d))throw error(422,'Data inválida.');return d.toISOString();};
 const title=String(o.title||'').trim();if(!title||title.length>160)throw error(422,'Informe um título de até 160 caracteres.');
 const starts_at=date('starts_at'),ends_at=date('ends_at');if(starts_at&&ends_at&&starts_at>=ends_at)throw error(422,'O término deve ser posterior ao início.');
 return {title,starts_at,ends_at,status:choose('status',['draft','live','paused']),seconds:num('seconds',3,120),transition:choose('transition',['cut','fade','left','right']),transition_ms:num('transition_ms',0,1500),watermark:choose('watermark',['white','color','off']),corner:choose('corner',['top-left','top-right','bottom-left','bottom-right']),width_pct:num('width_pct',5,30),opacity:num('opacity',0.1,1,false)};
}
export const defaults={title:'Fim de semana de ofertas — exemplo',starts_at:null,ends_at:null,status:'draft',seconds:10,transition:'fade',transition_ms:450,watermark:'off',corner:'bottom-right',width_pct:14,opacity:.75};

const stream=bytes=>new Response(bytes).body;
export function backend(env,assets){
 const cfg={url:env.SUPABASE_URL?.replace(/\/$/,''),key:env.SUPABASE_PUBLISHABLE_KEY};
 const demoBytes=()=>assets.demo;
async function upstream(path,{method='GET',jwt,body,headers={},binary=false}={}){
 if(!cfg.url || !cfg.key)throw error(503,'Configure o Supabase no servidor.');
 const opts={method,headers:{apikey:cfg.key,...(jwt?{Authorization:'Bearer '+jwt}:{}),...headers},signal:AbortSignal.timeout(12000)};
 if(body!==undefined){if(body instanceof Uint8Array){opts.body=body;}else{opts.headers['Content-Type']='application/json';opts.body=JSON.stringify(body);}}
 const res=await fetch(cfg.url+path,opts);
 if(!res.ok){const detail=await res.json().catch(()=>({}));throw error(detail.code==='40001'?409:res.status,detail.code==='40001'?'A fila foi alterada. Atualize a página.':res.status===401?'Sessão inválida. Entre novamente.':res.status===403?'Acesso negado.':'O Supabase não concluiu a operação ('+res.status+').');}
 if(binary)return new Uint8Array(await res.arrayBuffer());
 const text=await res.text();return text?JSON.parse(text):null;
}
async function feed(){
 const rows=await upstream(db+'rpc/bravox_playlist',{method:'POST',body:{}});
 return {time:Date.now(),items:rows.map(r=>({id:r.id,url:cfg.url+'/storage/v1/object/public/bravox-tv/'+encodeURIComponent(r.rendered_path),until:r.ends_at?Date.parse(r.ends_at):null,seconds:r.seconds,transition:r.transition,transition_ms:r.transition_ms}))};
}
const rep={Prefer:'return=representation'};
function idOK(id){if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id||''))throw error(422,'Identificador inválido.');return id;}
const store=(jwt,bucket,name,opts={})=>upstream('/storage/v1/object/'+bucket+'/'+encodeURIComponent(name),{jwt,...opts});
const put=(jwt,bucket,name,bytes,mime)=>store(jwt,bucket,name,{method:'POST',body:bytes,headers:{'Content-Type':mime}});
const original=(jwt,row)=>store(jwt,'bravox-originals',row.original_path,{binary:true});
async function rowFor(jwt,id){const [r]=await upstream(db+'bravox_posts?id=eq.'+idOK(id),{jwt});if(!r)throw error(404,'Publicação não encontrada.');return r;}
async function cleanup(jwt){
 const jobs=await upstream(db+'bravox_cleanup?limit=5',{jwt});
 for(const j of jobs){
 const field=j.bucket==='bravox-tv'?'rendered_path':'original_path';
 if((await upstream(db+'bravox_posts?select=id&limit=1&'+field+'=eq.'+encodeURIComponent(j.path),{jwt})).length)continue;
 await upstream('/storage/v1/object/'+j.bucket,{jwt,method:'DELETE',body:{prefixes:[j.path]}});
 await upstream(db+'bravox_cleanup?bucket=eq.'+encodeURIComponent(j.bucket)+'&path=eq.'+encodeURIComponent(j.path),{jwt,method:'DELETE'});
 }
}
async function save(jwt,o,file,mode){
 const existing=o.id?await rowFor(jwt,o.id):null;
 if(existing && Number(o.revision)!==existing.revision)throw error(409,'Outra pessoa editou esta publicação. Atualize antes de salvar.');
 const f=fields(o);
 if(existing?.id===DEMO && f.status!=='draft')throw error(422,'O encarte de exemplo está vencido.');
 const buf=file || (existing && await original(jwt,existing));
 if(!buf)throw error(422,'Selecione uma imagem.');
 const jpg=await compose(buf,f);
 if(mode==='preview')return jpg;
 const id=existing?.id||crypto.randomUUID(), uploaded=[];
 async function upload(bucket,bytes,mime){const name=crypto.randomUUID()+(mime==='image/png'?'.png':'.jpg');uploaded.push({bucket,path:name});await put(jwt,bucket,name,bytes,mime);return name;}
 try{
 const original_path=file?await upload('bravox-originals',buf,await inspect(buf)):existing.original_path;
 const rendered_path=f.status==='live'?await upload('bravox-tv',jpg,'image/jpeg'):null;
 const data={...f,original_path,rendered_path};
 const rows=await upstream(db+'bravox_posts'+(existing?'?id=eq.'+id+'&revision=eq.'+existing.revision:''),{jwt,method:existing?'PATCH':'POST',headers:rep,body:existing?data:{...data,id}});
 if(!rows.length)throw error(409,'Publicação alterada por outro operador.');
 return rows[0];
 }catch(e){for(const j of uploaded)await upstream(db+'bravox_cleanup',{jwt,method:'POST',body:j}).catch(()=>{});throw e;}
}

async function inspect(buf){
 if(!buf?.length || buf.length>10485760)throw error(422,'Envie um JPG ou PNG de até 10 MB.');
 const m=await env.IMAGES.info(stream(buf)).catch(()=>{throw error(422,'Imagem inválida.');});
 if(!['image/jpeg','image/png'].includes(m.format)||!m.width||!m.height||m.width*m.height>16000000)throw error(422,'Use JPG ou PNG com até 16 megapixels.');
 return m.format;
}
async function compose(buf,f){
 await inspect(buf);
 let img=env.IMAGES.input(stream(buf)).transform({width:1366,height:768,fit:'pad',background:'#871d16'});
 if(f.watermark!=='off'){
 const overlay=env.IMAGES.input(stream(assets[f.watermark])).transform({width:Math.round(1366*f.width_pct/100)});
 const [vertical,horizontal]=f.corner.split('-');
 img=img.draw(overlay,{[vertical]:24,[horizontal]:28,opacity:f.opacity});
 }
 const response=(await img.output({format:'image/jpeg',quality:87,anim:false})).response();
 return new Uint8Array(await response.arrayBuffer());
}
async function mutate(jwt,route,o,buf){
 if(route==='sample'){
 const rows=await upstream(db+'bravox_posts?id=eq.'+DEMO,{jwt});if(rows.length)return rows[0];
 if(o.automatic && (await upstream(db+'bravox_imports?name=eq.encarte',{jwt})).length)return null;
 const name=crypto.randomUUID()+'.jpg';await put(jwt,'bravox-originals',name,await demoBytes(),'image/jpeg');
 try{const [r]=await upstream(db+'bravox_posts',{jwt,method:'POST',headers:rep,body:{...defaults,id:DEMO,original_path:name}});return r;}
 catch(e){await upstream(db+'bravox_cleanup',{jwt,method:'POST',body:{bucket:'bravox-originals',path:name}});if(e.status===409)return await rowFor(jwt,DEMO);throw e;}
 }
 if(route==='save'||route==='preview'){const result=await save(jwt,o,buf,route);if(route==='preview'){return new Response(result,{headers:{'Content-Type':'image/jpeg'}});}await cleanup(jwt).catch(()=>{});return result;}
 if(route==='order'){await upstream(db+'rpc/bravox_reorder',{jwt,method:'POST',body:{ids:o.ids,revisions:o.revisions}});return {ok:true};}
 const r=await rowFor(jwt,o.id);if(r.revision!==Number(o.revision))throw error(409,'A fila mudou. Atualize antes de continuar.');
 if(route==='duplicate'){return await save(jwt,{...r,id:null,title:(r.title.slice(0,151)+' — cópia'),status:'draft'},await original(jwt,r),'save');}
 if(route==='delete'){if(r.title!==o.confirm)throw error(422,'Digite o título exato.');const rows=await upstream(db+'bravox_posts?id=eq.'+r.id+'&revision=eq.'+r.revision,{jwt,method:'DELETE',headers:rep});if(!rows.length)throw error(409,'Publicação alterada.');await cleanup(jwt).catch(()=>{});return {ok:true};}
 throw error(404,'Operação não encontrada.');
}

return {upstream,feed,mutate,async posts(jwt){await cleanup(jwt).catch(()=>{});return upstream(db+'bravox_posts?order=position.asc,id.asc',{jwt});},
 async image(jwt,id){const row=await rowFor(jwt,id);return compose(await original(jwt,row),row);},
 async authorize(jwt){if(!(await upstream(db+'bravox_admins?select=user_id&limit=1',{jwt})).length)throw error(403,'Seu usuário não é administrador.');}};
}
