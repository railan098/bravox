# Painel de ofertas da Mercearia Bravox

Aplicação em português para Mozarlândia, Goiás. O admin React usa Next.js com exportação estática. Astro gera o documento leve da TV com player ES5. Um Cloudflare Worker atende a API na mesma origem e injeta a primeira oferta no HTML. Supabase Auth, Postgres e Storage persistem operadores, fila e arquivos. Cloudflare Images compõe os JPGs. Node é necessário durante o desenvolvimento e o build.

O repositório também contém a página estática anterior, identificada como tvcarlosedu no Cloudflare Pages. O painel tem configuração própria para Workers com Static Assets. Use um Worker separado para homologar e só aponte o domínio da loja depois de validar o piloto.

## Configuração inicial

1. Use Node 22.14+ e npm. Na raiz, execute `npm install` e `npm run build`. O build recupera os bytes originais das imagens incluídas em `assets/*.b64`, compila Next e Astro e cria `dist/`. A arte de exemplo fica embutida no Worker, fora dos arquivos estáticos.
2. Em um projeto Supabase novo, execute os SQL de `supabase/migrations/` em ordem numérica no SQL Editor. Crie o operador em Authentication → Users, copie seu UUID e execute `insert into public.bravox_admins (user_id) values ('UUID-DO-OPERADOR');`. Desative cadastro público se a loja só aceitar operadores convidados.
3. Copie `.env.example` para `.dev.vars`. Preencha SUPABASE_URL com a URL do projeto, SUPABASE_PUBLISHABLE_KEY com a chave publicável e SESSION_SECRET com uma chave aleatória de pelo menos 32 caracteres, por exemplo gerada com `openssl rand -hex 32`. Esses arquivos ficam fora do Git. A troca de SESSION_SECRET encerra as sessões. O admin e as datas usam o horário de Goiás.
4. Execute `npm run dev` e abra o endereço local informado pelo Wrangler em `/admin/`. Use localhost para o cookie seguro. A primeira entrada importa o exemplo como rascunho. Em “Demonstração”, você pode visualizá-lo ou reimportá-lo depois de remover.
5. Para publicar na sua conta, habilite o recurso Images para o binding IMAGES e confira os limites e os preços no seu plano Cloudflare. Execute `npx wrangler login`. Cadastre, pelo painel do Worker ou `npx wrangler secret put NOME`, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY e SESSION_SECRET. Execute `npm run deploy`. Em Workers Builds com GitHub, use build `npm run build`, deploy `npx wrangler deploy`, raiz do repositório e Node 22. O domínio personalizado é configurado em Workers → Settings → Domains & Routes.
6. Abra `https://SEU-DOMINIO/admin/` no celular e `https://SEU-DOMINIO/tv` na televisão. A prévia do admin simula a programação vigente em um player independente. A posição do slide pode diferir da TV física.

## Publicação e privacidade

Rascunhos e originais usam Storage privado. Ao publicar, o servidor cria um JPG 1366 × 768 com fundo vermelho e a logo configurada. Cada versão recebe um endereço próprio. A gravação no banco usa a revisão carregada pelo editor. Se outro operador alterar o registro, atualize a fila e reaplique a edição. A fila inteira é reordenada dentro de uma transação. O exemplo fica restrito a rascunho.

Os JPGs de exibição ficam no bucket público. Uma pessoa com a URL pode baixar um arquivo enquanto estiver disponível e conservar sua cópia. Encerrar a validade remove a oferta da playlist. Pausar, substituir ou remover agenda a limpeza das versões antigas. A API tenta a limpeza após escritas e ao abrir a fila, em pequenos lotes, e repete em caso de falha. Nunca envie material confidencial para publicação. As transformações de prévia e publicação usam o binding Images e podem consumir a franquia da conta.

## Testes

`npm test` verifica validação, sessão, CSRF e ausência de ofertas em falha. O workflow de verificação compila os dois frontends, empacota o Worker em dry-run e usa Supabase descartável com Auth, RLS, Storage, CRUD, concorrência e expiração. No teste de integração o binding de imagens é substituído para isolar o Supabase. Para repetir, siga os comandos de .github/workflows/verify.yml. Use as chaves privilegiadas geradas pela stack local apenas nesse teste.

## Cinco minutos na Philco

1. Abra /tv pelo controle. Confirme que a identidade da Bravox aparece com a fila vazia.
2. Publique duas artes horizontais vigentes. Aguarde até 30 segundos mais a duração do slide corrente. Confira preços e rodapé do ponto em que os clientes ficam.
3. Varie as quatro transições, teste uma arte vertical e ative a logo em um canto. Confira o preço sem cortes e a proporção do logo.
4. Com o controle, selecione Tela cheia. Se o firmware mantiver a barra, a página deve continuar ajustada à área visível. Desligue a rede durante uma oferta configurada para vencer em um minuto. Ela deve desaparecer no prazo.
5. Reconecte a rede e confirme a retomada. Durante um expediente, observe travamentos, legibilidade e recuperação após desligar a TV. A inicialização automática e a ocultação da barra dependem da Philco física.
