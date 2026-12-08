'use client';
import {useEffect,useState,useRef} from 'react';
const DEMO='00000000-0000-4000-8000-000000000001';
const defaults={title:'',status:'draft',seconds:10,transition:'fade',transition_ms:450,starts_at:'',ends_at:'',watermark:'white',corner:'bottom-right',width_pct:14,opacity:.75};
const transitions={cut:'Corte direto',fade:'Dissolver',left:'Deslizar da esquerda',right:'Deslizar da direita'};
const zone='America/Sao_Paulo';
const clock=x=>new Date(x).toLocaleString('pt-BR',{timeZone:zone,dateStyle:'short',timeStyle:'short'});
function local(x){if(!x)return '';const parts=new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(x));return parts.replace(' ','T');}
const toISO=x=>x?new Date(x+':00-03:00').toISOString():null;
const thumb=r=>'/api/image?id='+r.id+'&v='+r.revision;
function state(r){if(r.id===DEMO)return 'Exemplo';if(r.status==='draft')return 'Rascunho';if(r.status==='paused')return 'Pausada';if(r.ends_at && Date.parse(r.ends_at)<=Date.now())return 'Encerrada';if(r.starts_at && Date.parse(r.starts_at)>Date.now())return 'Agendada';return 'Em exibição';}
function Field({label,children}){return <label>{label}{children}</label>}
function Editor({row,call,done,close}){
 const [f,F]=useState({...row,starts_at:local(row.starts_at),ends_at:local(row.ends_at)}),[file,setFile]=useState(null),[preview,P]=useState(row.id?thumb(row):''),[busy,B]=useState(false),[err,E]=useState(''),[motion,M]=useState(0);
 const dialog=useRef(null),url=useRef(null);useEffect(()=>{dialog.current.showModal();return ()=>{if(url.current)URL.revokeObjectURL(url.current);};},[]);
 const edit=(key,val)=>F(old=>({...old,[key]:val}));
 const input=(key,type,opts={})=><input type={type} value={f[key]??''} onChange={e=>edit(key,e.target.value)} {...opts}/>;
 const select=(key,choices)=><select value={f[key]} onChange={e=>edit(key,e.target.value)}>{Object.entries(choices).map(([val,name])=><option key={val} value={val}>{name}</option>)}</select>;
 async function send(action,status){
 B(true);E('');try{const form=new FormData();form.set('data',JSON.stringify({...f,title:f.title||(action==='preview'?'Prévia':''),status,starts_at:toISO(f.starts_at),ends_at:toISO(f.ends_at)}));if(file)form.set('file',file);
 const result=await call(action,form);if(action==='preview'){if(url.current)URL.revokeObjectURL(url.current);url.current=URL.createObjectURL(result);P(url.current);M(n=>n+1);}else await done(status==='live'?'Publicação enviada à fila.':'Alterações salvas.');
 }catch(e){E(e.message);}finally{B(false);}}
 return <dialog ref={dialog} onCancel={e=>{e.preventDefault();if(!busy)close();}}><form onSubmit={e=>{e.preventDefault();send('save',f.status);}}>
 <div className="dialoghead"><h2>{row.id?'Editar publicação':'Nova publicação'}</h2><button type="button" disabled={busy} onClick={close} aria-label="Fechar">×</button></div>
 <div className="editor"><div><Field label="Título da publicação">{input('title','text',{required:true,maxLength:160,autoFocus:true})}</Field>
 <Field label="Arte em JPG ou PNG"><input type="file" accept="image/jpeg,image/png" onChange={e=>setFile(e.target.files[0]||null)}/></Field>
 <div className="two"><Field label="Início em Goiás">{input('starts_at','datetime-local')}</Field><Field label="Término em Goiás">{input('ends_at','datetime-local')}</Field></div>
 <div className="two"><Field label="Tempo na tela (s)">{input('seconds','number',{min:3,max:120,required:true})}</Field><Field label="Transição">{select('transition',transitions)}</Field></div>
 <Field label="Duração da transição (ms)">{input('transition_ms','number',{min:0,max:1500,disabled:f.transition==='cut'})}</Field>
 <fieldset><legend>Marca-d’água</legend><div className="two"><Field label="Logo">{select('watermark',{off:'Desligada',white:'Branca',color:'Colorida'})}</Field>{f.watermark!=='off'&&<Field label="Posição">{select('corner',{'top-left':'Superior esquerda','top-right':'Superior direita','bottom-left':'Inferior esquerda','bottom-right':'Inferior direita'})}</Field>}</div>
 {f.watermark!=='off'&&<div className="two"><Field label={'Largura • '+f.width_pct+'%'}>{input('width_pct','range',{min:5,max:30})}</Field><Field label={'Opacidade • '+Math.round(f.opacity*100)+'%'}>{input('opacity','range',{min:.1,max:1,step:.05})}</Field></div>}</fieldset></div>
 <div><h3>Prévia na TV</h3><div className="stage">{preview?<img key={motion} className={'motion '+f.transition} style={{animationDuration:f.transition_ms+'ms'}} src={preview} alt="Composição da arte"/>:<img className="permanent" src="/static/bravox-branca.png" alt="Bravox"/>}</div>
 <button type="button" disabled={busy} onClick={()=>send('preview',f.status)}>Testar transição e atualizar prévia</button></div></div>
 {err&&<p role="alert">{err}</p>}<footer><span role="status">{busy?'Processando arte…':''}</span><button disabled={busy} type="submit">{f.status==='live'?'Salvar publicação':'Salvar '+(f.status==='paused'?'alterações':'rascunho')}</button>{f.status!=='live'&&f.id!==DEMO&&<button className="primary" disabled={busy} type="button" onClick={()=>send('save','live')}>Publicar na TV</button>}</footer></form></dialog>
}
export default function Home(){
 const csrf=useRef(''),[logged,L]=useState(null),[rows,R]=useState([]),[editor,E]=useState(null),[mode,V]=useState('live'),[msg,M]=useState(''),[busy,B]=useState(false),[loaded,Q]=useState(false),drag=useRef(null);
 async function call(route,data){const form=data instanceof FormData,res=await fetch('/api/'+route,{method:data?'POST':'GET',cache:'no-store',headers:data?{'X-CSRF-Token':csrf.current,...(form?{}:{'Content-Type':'application/json'})}:{},body:data?(form?data:JSON.stringify(data)):undefined});
 if(!res.ok){const body=await res.json().catch(()=>({}));throw Error(body.error||'Falha na conexão. Tente novamente.');}return route==='preview'?res.blob():res.json();}
 async function sync(){const session=await call('session');csrf.current=session.csrf;L(session.logged);}
 async function load(){R(await call('posts'));Q(true);}
 useEffect(()=>{sync().catch(e=>{M(e.message);L(false);});},[]);
 useEffect(()=>{if(!logged)return;let active=true;(async()=>{try{const data=await call('posts');if(!data.some(r=>r.id===DEMO)){await call('sample',{automatic:true});if(active)await load();}else if(active){R(data);Q(true);}}catch(e){if(active)M(e.message);}})();return ()=>{active=false;};},[logged]);
 async function run(fn,notice){B(true);M('');try{await fn();if(notice)M(notice);}catch(e){M(e.message);}finally{B(false);}}
 async function act(action,data,notice){await run(async()=>{await call(action,data);await load();},notice);}
 async function reorder(from,to){if(to<0||to>=rows.length||from===to||from==null)return;const copy=[...rows];copy.splice(to,0,copy.splice(from,1)[0]);await act('order',{ids:copy.map(r=>r.id),revisions:copy.map(r=>r.revision)},'Ordem salva.');}
 const sample=rows.find(r=>r.id===DEMO);
 return <><header><div className="wrap bar"><img className="wordmark" src="/static/bravox-branca.png" alt="Mercearia Bravox"/><div className="headerlinks"><a href="/tv" target="_blank" rel="noreferrer">Abrir TV ↗</a>{logged&&<button onClick={()=>run(async()=>{await call('logout',{});R([]);Q(false);await sync();})}>Sair</button>}</div></div></header>
 <main className="wrap">{logged!==true?<div className="login"><div className="sign"><img src="/static/bravox-colorida.png" alt="Mercearia Bravox"/><span>Mozarlândia, GO</span></div><form onSubmit={e=>{e.preventDefault();const data=Object.fromEntries(new FormData(e.currentTarget));run(async()=>{await sync();const s=await call('login',data);csrf.current=s.csrf;L(true);});}}><h1>Painel de ofertas</h1><p>Entre para gerenciar a programação da loja.</p><Field label="E-mail"><input name="email" type="email" required autoComplete="username"/></Field><Field label="Senha"><input name="password" type="password" required autoComplete="current-password"/></Field><button className="primary" disabled={busy||logged===null}>{busy?'Entrando…':'Entrar no painel'}</button></form></div>:<>
 <div className="titlebar"><div><div className="location">Mercearia Bravox · Mozarlândia</div><h1>Painel de ofertas</h1></div><button className="primary" onClick={()=>E({...defaults})}>＋ Nova publicação</button></div>
 <div className="dashboard"><section><div className="sectionhead"><h2>Monitor da TV</h2></div><div className="tabs">{[['live','Programação'],['sample','Demonstração']].map(([k,v])=><button key={k} aria-pressed={mode===k} onClick={()=>V(k)}>{v}</button>)}</div>
 <div className="stage">{mode==='live'?<iframe src="/tv" title="Simulação da programação vigente"/>:sample?<img src={thumb(sample)} alt="Encarte de exemplo da Bravox"/>:<img className="permanent" src="/static/bravox-branca.png" alt="Mercearia Bravox"/>}</div>
 <p className="caption">{mode==='live'?'Prévia da programação vigente · 16:9':'Encarte demonstrativo com validade encerrada'}</p>
 {mode==='sample'&&!sample&&<button disabled={busy} onClick={()=>act('sample',{},'Exemplo importado.')}>Importar encarte de exemplo</button>}</section>
 <section><div className="sectionhead"><h2>Fila de publicações</h2><button disabled={busy} onClick={()=>run(load,'Fila atualizada.')}>Atualizar</button></div>
 {!rows.length&&<p>{loaded?'Nenhuma publicação cadastrada.':'Carregando publicações…'}</p>}
 <ol>{rows.map((r,i)=><li draggable={!busy} onDragStart={()=>drag.current=i} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();reorder(drag.current,i);drag.current=null;}} key={r.id}>
 <div className="row"><img src={thumb(r)} alt="" loading="lazy"/><div><span className={'status '+r.status}>{state(r)}</span><h3>{r.title}</h3><small>{r.seconds} s · {transitions[r.transition]}</small><small>{r.starts_at?'Desde '+clock(r.starts_at):'Início livre'} · {r.ends_at?'Até '+clock(r.ends_at):'Sem término'}</small></div></div>
 <div className="actions"><button onClick={()=>E({...r})}>Editar</button><button disabled={busy||!i} aria-label={'Subir '+r.title} onClick={()=>reorder(i,i-1)}>↑</button><button disabled={busy||i===rows.length-1} aria-label={'Descer '+r.title} onClick={()=>reorder(i,i+1)}>↓</button><details><summary>Opções</summary><div><button disabled={busy} onClick={()=>act('duplicate',r,'Cópia criada como rascunho.')}>Duplicar</button>{r.id!==DEMO&&<button disabled={busy} onClick={()=>act('save',{...r,status:r.status==='live'?'paused':'live'},'Programação atualizada.')}>{r.status==='live'?'Pausar':r.status==='paused'?'Retomar':'Publicar'}</button>}<button className="danger" disabled={busy} onClick={()=>{const confirm=window.prompt('Para remover, digite o título exato:\n'+r.title);if(confirm!==null)act('delete',{...r,confirm},'Publicação removida.');}}>Remover</button></div></details></div></li>)}</ol></section></div></>}
 {msg&&<p role="status" className="notice">{msg}</p>}</main>{editor&&<Editor row={editor} call={call} close={()=>E(null)} done={async text=>{E(null);M(text);await load();}}/>}</>
}
