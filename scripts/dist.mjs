import {cp,mkdir,rm} from 'node:fs/promises';
await rm('dist',{force:true,recursive:true});await mkdir('dist',{recursive:true});
await cp('admin/out','dist/admin',{recursive:true});await cp('public/static','dist/static',{recursive:true});
