import {readdir,readFile,writeFile} from 'node:fs/promises';
for(const name of await readdir('assets')){
 if(!name.endsWith('.b64'))continue;
 const filename=name.slice(0,-4), bytes=Buffer.from(await readFile('assets/'+name,'utf8'),'base64');
 await writeFile('assets/'+filename,bytes);
 if(filename.endsWith('.png'))await writeFile('public/static/'+filename,bytes);
}
