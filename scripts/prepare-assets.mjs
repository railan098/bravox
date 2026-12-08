// Copia as logos oficiais (sem alteração) para os arquivos públicos do admin e da TV.
import { cpSync, mkdirSync } from 'node:fs';

for (const dir of ['admin/public/brand', 'tv/public/brand']) {
  mkdirSync(dir, { recursive: true });
  cpSync('assets/bravox-branca.png', `${dir}/bravox-branca.png`);
  cpSync('assets/bravox-colorida.png', `${dir}/bravox-colorida.png`);
}
console.log('Logos copiadas para admin/public/brand e tv/public/brand.');
