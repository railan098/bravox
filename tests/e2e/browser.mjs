// Fluxo principal no navegador (Playwright): admin no celular e no computador,
// TV em 1366 × 768 e em janela mais baixa. Gera capturas em tests/e2e/artifacts/.
//
//   BASE_URL=http://127.0.0.1:8787 ADMIN_EMAIL=... ADMIN_PASSWORD=... USER_EMAIL=... USER_PASSWORD=... \
//   [CHROMIUM_PATH=...] node tests/e2e/browser.mjs
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:8787';
const OUT = new URL('./artifacts/', import.meta.url).pathname;
const ENCARTE = new URL('../../assets/encarte-fim-de-semana.jpg', import.meta.url).pathname;
const TITLE = 'Fim de semana — teste navegador';
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const errors = [];
const step = (name) => console.log(`✔ ${name}`);

async function newPage(viewport, opts = {}) {
  const ctx = await browser.newContext({ viewport, ...opts });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${viewport.width}px: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  return { ctx, page };
}

async function login(page, email, password) {
  await page.goto(`${BASE}/admin/`);
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
}

try {
  // ------------------------------------------------------------ TV vazia
  {
    const { ctx, page } = await newPage({ width: 1366, height: 768 });
    await page.goto(`${BASE}/tv`);
    await page.waitForSelector('#idle:not(.hidden)');
    await page.screenshot({ path: `${OUT}tv-vazia.png` });
    await ctx.close();
    step('TV com fila vazia mostra a logo Bravox');
  }

  // ---------------------------------------------- usuário sem privilégio
  {
    const { ctx, page } = await newPage({ width: 390, height: 844 });
    await login(page, process.env.USER_EMAIL, process.env.USER_PASSWORD);
    await page.getByRole('heading', { name: 'Acesso sem permissão' }).waitFor();
    await ctx.close();
    step('Usuário autenticado sem privilégio vê “Acesso sem permissão”');
  }

  // ------------------------------------------- celular: criar e publicar
  const mobile = await newPage({ width: 390, height: 844 }, { isMobile: true, hasTouch: true });
  {
    const { page } = mobile;
    await login(page, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);
    await page.getByRole('heading', { name: 'Prévia da programação' }).waitFor();
    await page.getByRole('heading', { name: 'Demonstração' }).waitFor();
    await page.getByText('Fim de semana de ofertas — exemplo').waitFor();
    // Celular: prévia antes da fila.
    const previewY = (await page.getByRole('heading', { name: 'Prévia da programação' }).boundingBox()).y;
    const queueY = (await page.getByRole('heading', { name: 'Fila de publicações' }).boundingBox()).y;
    assert.ok(previewY < queueY, 'no celular a prévia vem antes da fila');
    await page.screenshot({ path: `${OUT}admin-celular.png`, fullPage: true });
    step('Admin no celular: prévia, fila e área Demonstração');

    await page.locator('.mobile-bar').getByRole('button', { name: 'Nova publicação' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Imagem da oferta').setInputFiles(ENCARTE);
    await dialog.getByText('1070 × 1531 px').waitFor();
    await dialog.getByLabel('Título interno').fill(TITLE);
    await dialog.getByLabel('Deslizar da direita').check();
    await dialog.getByRole('button', { name: 'Testar transição' }).click();
    await dialog.getByLabel('Logo colorida').check();
    await dialog.getByLabel('Superior esquerdo').check();
    const logo = dialog.locator('.frame-logo');
    await logo.waitFor();
    await page.screenshot({ path: `${OUT}editor-celular.png`, fullPage: false });
    await dialog.getByRole('button', { name: 'Publicar na TV' }).click();
    await page.getByText(`“${TITLE}” publicada na TV.`).waitFor({ timeout: 30000 });
    await page.locator('.row', { hasText: TITLE }).getByText('Em exibição').waitFor();
    step('Enviar encarte, escolher transição, marca-d’água e publicar pelo celular');

    await page.reload();
    await page.locator('.row', { hasText: TITLE }).getByText('Em exibição').waitFor();
    step('Publicação persiste após recarregar');
  }

  // --------------------------------------------------- TV com a oferta
  {
    const { ctx, page } = await newPage({ width: 1366, height: 768 });
    await page.goto(`${BASE}/tv`);
    const layer = page.locator('.layer[style*="visibility: visible"]');
    await layer.first().waitFor({ timeout: 15000 });
    const bg = await layer.first().evaluate((el) => el.style.backgroundImage);
    assert.match(bg, /bravox-display/);
    const info = await page.evaluate(() => ({
      scroll: document.documentElement.scrollHeight <= window.innerHeight && document.documentElement.scrollWidth <= window.innerWidth,
      scripts: Array.from(document.scripts).map((s) => s.src).filter(Boolean),
      react: 'React' in window || !!document.querySelector('[data-reactroot], #__next'),
      initial: !!window.BRAVOX_INITIAL,
    }));
    assert.ok(info.scroll, 'TV sem rolagem');
    assert.deepEqual(info.scripts.map((s) => new URL(s).pathname), ['/tv/player.js']);
    assert.equal(info.react, false);
    assert.equal(info.initial, true, 'programação embutida pelo Worker');
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${OUT}tv-1366x768.png` });
    step('TV 1366 × 768: arte publicada, sem rolagem, só HTML/CSS + player ES5');

    await page.setViewportSize({ width: 1366, height: 600 });
    await page.waitForTimeout(300);
    const h = await page.evaluate(() => document.getElementById('stage').getBoundingClientRect().height);
    assert.equal(Math.round(h), 600);
    await page.screenshot({ path: `${OUT}tv-1366x600.png` });
    step('TV em janela mais baixa (barra do navegador): ocupa a área visível');

    // Queda de rede: continua exibindo; volta a consultar quando a rede retorna.
    await ctx.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await page.waitForTimeout(1500);
    const offlineState = await page.evaluate(() => window.bravoxPlayer.state());
    assert.ok(offlineState.current, 'segue exibindo a arte sem rede');
    await ctx.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForTimeout(1500);
    assert.ok((await page.evaluate(() => window.bravoxPlayer.state())).current);
    step('Queda de rede na TV: mantém a exibição e retoma');

    // Tela cheia: botão acessível pelo controle (Enter) sem quebrar a reprodução.
    await page.keyboard.press('ArrowDown');
    await page.locator('#fullscreen:not(.hidden)').waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'fullscreen');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(500);
    assert.ok((await page.evaluate(() => window.bravoxPlayer.state())).current);
    step('Botão “Tela cheia” focável pelo controle; reprodução continua');
    await ctx.close();
  }

  // ------------------------------- computador: editar, pausar, remover
  {
    const { ctx, page } = await newPage({ width: 1440, height: 900 });
    await login(page, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);
    const row = page.locator('.row', { hasText: TITLE });
    await row.waitFor();
    const preview = await page.locator('.col-preview').boundingBox();
    const queue = await page.locator('.col-queue').boundingBox();
    assert.ok(preview.x < queue.x && Math.abs(preview.y - queue.y) < 40, 'no computador prévia e fila lado a lado');
    await page.locator('.tv-screen img').first().waitFor();
    await page.screenshot({ path: `${OUT}admin-computador.png` });
    step('Admin no computador: prévia e fila lado a lado');

    await row.getByRole('button', { name: 'Editar' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Tempo na tela').fill('6');
    await page.screenshot({ path: `${OUT}editor-computador.png` });
    await dialog.getByRole('button', { name: 'Salvar e manter na TV' }).click();
    await page.getByText(`Alterações em “${TITLE}” salvas.`).waitFor({ timeout: 30000 });
    await row.getByText('6 s,').waitFor();
    step('Editar e manter na TV');

    await row.getByRole('button', { name: 'Pausar' }).click();
    await row.getByText('Pausado').waitFor();
    let pl = await (await fetch(`${BASE}/api/playlist`)).json();
    assert.ok(!pl.items.length, 'pausada sai da playlist');
    await row.getByRole('button', { name: 'Retomar' }).click();
    await row.getByText('Em exibição').waitFor();
    step('Pausar e retomar');

    await row.getByRole('button', { name: 'Remover' }).click();
    const confirm = page.getByRole('dialog');
    const removeBtn = confirm.getByRole('button', { name: 'Remover' });
    assert.ok(await removeBtn.isDisabled(), 'remover só habilita com o título exato');
    await confirm.getByLabel('Título da publicação').fill(TITLE);
    await removeBtn.click();
    await page.getByText(`“${TITLE}” removida.`).waitFor();
    pl = await (await fetch(`${BASE}/api/playlist`)).json();
    assert.equal(pl.items.length, 0);
    step('Remover confirmando pelo título');

    await page.getByRole('button', { name: 'Sair' }).click();
    await page.getByRole('button', { name: 'Entrar' }).waitFor();
    step('Sair');
    await ctx.close();
  }
  await mobile.ctx.close();

  assert.deepEqual(errors, [], `Erros no console: ${errors.join(' | ')}`);
  console.log(`\nCapturas em ${OUT}`);
} finally {
  await browser.close();
}
