const encoder=new TextEncoder();
const encode=bytes=>btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
const decode=s=>Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
async function key(secret){
 if(!secret || secret.length<32)throw new Error('Configure SESSION_SECRET.');
 return crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',encoder.encode(secret)),'AES-GCM',false,['encrypt','decrypt']);
}
export async function seal(state,secret){
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const bytes=await crypto.subtle.encrypt({name:'AES-GCM',iv},await key(secret),encoder.encode(JSON.stringify(state)));
 return encode(iv)+'.'+encode(new Uint8Array(bytes));
}
export async function unseal(value,secret){
 if(!value)return null;
 try{const [iv,cipher]=value.split('.');
 const data=await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(iv)},await key(secret),decode(cipher));
 const s=JSON.parse(new TextDecoder().decode(data));return s.until>Date.now()?s:null;
 }catch{return null;}
}
