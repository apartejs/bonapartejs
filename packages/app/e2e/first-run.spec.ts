/**
 * The first launch (task 9.6, board « Premier lancement »): the built-in engine or a service the person
 * already has. The built-in engine says what it finds — llama.cpp, the card, the models — and recommends
 * models to download, their size said before the click; a service is tested, then connected, and the
 * conversation goes there. Nothing is loaded, downloaded nor sent before a click.
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from './fixtures/app.js';
import { FAKE_QWEN_TEMPLATE, writeFakeGguf } from '@aparte/bonaparte-core/testing';
import { chat } from './fixtures/chat.js';
import { loadFirstModel } from './fixtures/engine.js';

const MODELS = { 'gemma-4-e2e': { paddingBytes: 3 * 1024 * 1024 } };

test('two engines, the built-in one first: what it finds, the context and its gauge, and nothing loaded', async ({ launch }) => {
  const { page } = await launch({ managed: { models: MODELS } });
  await expect(page.getByRole('heading', { name: 'Préparons le moteur' })).toBeVisible();
  const engines = page.getByRole('radiogroup', { name: 'Moteur' });
  await expect(engines.getByRole('radio', { name: /Moteur intégré/ })).toBeChecked();
  await expect(engines).toContainText('Recommandé');
  await expect(engines.getByRole('radio', { name: /Un service existant/ })).not.toBeChecked();

  await expect(page.locator('.first-run__gpu')).toContainText('24 Go de mémoire vidéo');
  await expect(page.getByText(/^Taille du contexte : \d+ k$/)).toBeVisible();
  // The gauge: the model, its context and the margin, out of the card's memory.
  await expect(page.getByRole('img', { name: /^[\d,]+ [GM]o sur 24 Go de mémoire vidéo$/ })).toBeVisible();
  await expect(page.locator('.first-run__legend')).toContainText('modèle');
  await expect(page.locator('.first-run__legend')).toContainText('mémoire du contexte');
  await expect(page.locator('.first-run__legend')).toContainText('marge');

  const state = await page.evaluate(() => {
    const preload = window as unknown as { bonaparte: { invoke(name: string, input: unknown): Promise<unknown> } };
    return preload.bonaparte.invoke('engine.state', undefined);
  });
  expect(state).toEqual({ mode: 'managed', status: 'stopped' });
});

test('the context: the largest the card holds for the model, said with its gauge; another one picked moves the gauge and is the one launched (audit D2)', async ({ launch }) => {
  const { page } = await launch({ managed: { models: MODELS } });
  await expect(page.getByText('Taille du contexte : 32 k', { exact: true })).toBeVisible();
  const sizes = page.getByRole('radiogroup', { name: 'Taille du contexte' });
  await expect(sizes.getByRole('radio', { name: '32 k · pour ta carte' })).toBeChecked();
  const gauge = page.locator('.first-run__gauge');
  const before = await gauge.getAttribute('aria-label');
  await sizes.locator('label', { hasText: /^8 k$/ }).click();
  await expect(page.getByText('Taille du contexte : 8 k', { exact: true })).toBeVisible();
  await expect(gauge).not.toHaveAttribute('aria-label', before!);
  await page.getByRole('button', { name: 'Démarrer' }).click();
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const preload = window as unknown as { bonaparte: { invoke(name: string, input: unknown): Promise<{ model?: { nCtx: number } }> } };
          return preload.bonaparte.invoke('engine.state', undefined).then((state) => state.model?.nCtx ?? null);
        }),
      { timeout: 20_000 },
    )
    .toBe(8192);
});

test('a recommended model: its size said, downloaded on a click, then among the models found and chosen', async ({ launch }) => {
  const { page, hub } = await launch({
    managed: { models: {} },
    hub: { models: { 'gemma-petit': { family: 'gemma' } }, paceMs: 200 },
  });
  const row = page.locator('.recommended-row', { hasText: 'gemma-petit' });
  await expect(row).toBeVisible();
  await expect(page.locator('.first-run__recommended')).toContainText('Conseillés pour ta machine');
  // Nothing fetched before the click.
  expect(hub!.downloads).toBe(0);
  await row.getByRole('button', { name: /^Télécharger · [\d,]+ [KM]o$/ }).click();
  await expect(row.getByRole('progressbar')).toBeVisible();
  await expect(page.getByRole('radio', { name: /gemma-petit/ })).toBeChecked({ timeout: 15_000 });
  expect(hub!.downloads).toBe(1);
  await expect(page.getByRole('button', { name: 'Démarrer' })).toBeEnabled();
});

test('a service: tested, connected, and the conversation goes there — nothing sent before « Se connecter »', async ({ launch }) => {
  const { page, service } = await launch({
    managed: { models: {} },
    service: { models: ['qwen3:8b'], responder: () => ({ text: 'Bonjour depuis Ollama.' }) },
    serviceAdded: false,
  });
  await page.getByRole('radiogroup', { name: 'Moteur' }).getByRole('radio', { name: /Un service existant/ }).click();
  await expect(page.getByRole('radiogroup', { name: 'Service' }).getByRole('radio', { name: 'Ollama' })).toBeChecked();
  await expect(page.locator('.first-run__without')).toContainText('Ce que tu n’auras pas sans le moteur intégré');

  const address = page.getByRole('textbox', { name: 'Adresse' });
  await address.fill('http://127.0.0.1:9/v1');
  await page.getByRole('button', { name: 'Tester la connexion' }).click();
  await expect(page.locator('.first-run__tested')).toContainText('Rien ne répond à cette adresse', { timeout: 10_000 });

  await address.fill(`${service!.url}/v1`);
  await page.getByRole('button', { name: 'Tester la connexion' }).click();
  await expect(page.locator('.first-run__tested')).toHaveText('Connecté · 1 modèle');
  expect(service!.requests).toHaveLength(0);

  await page.getByRole('button', { name: 'Se connecter' }).click();
  const ui = chat(page);
  await expect(ui.editor).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('combobox', { name: 'Modèle' })).toContainText('qwen3:8b');
  await ui.send('Bonjour');
  await expect(ui.replyText).toHaveText('Bonjour depuis Ollama.', { timeout: 15_000 });
  expect(service!.requests[0]!.model).toBe('qwen3:8b');
});

test('a service known and no model: the app opens on its conversations, and a message goes to the service', async ({ launch }) => {
  const { page, service } = await launch({
    managed: { models: {} },
    service: { models: ['qwen3:8b'], responder: () => ({ text: 'Toujours là.' }) },
  });
  const ui = chat(page);
  await expect(ui.editor).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('heading', { name: 'Préparons le moteur' })).toHaveCount(0);
  await ui.send('Encore');
  await expect(ui.replyText).toHaveText('Toujours là.', { timeout: 15_000 });
  expect(service!.requests).toHaveLength(1);
});

test('another built-in model picked for a new conversation set on a service: it starts on the built-in engine (review of phase 9)', async ({ launch }) => {
  const { page, service } = await launch({
    managed: { models: { ...MODELS, 'qwen-e2e': { architecture: 'qwen3', chatTemplate: FAKE_QWEN_TEMPLATE, paddingBytes: 1024 * 1024 } } },
    service: { models: ['qwen3:8b'], responder: () => ({ text: 'Depuis Ollama.' }) },
  });
  await loadFirstModel(page);
  const ui = chat(page);
  await expect(ui.editor).toBeVisible({ timeout: 15_000 });
  const picker = page.getByRole('combobox', { name: 'Modèle' });
  // The service picked first, before any message…
  await picker.click();
  await page.getByText(/^Ollama$/i).click();
  await page.getByRole('option', { name: /qwen3:8b/ }).click();
  await expect(picker).toContainText('qwen3:8b');
  // …then another model of this machine: the conversation starts there.
  await picker.click();
  await page.getByText(/^Sur cette machine$/i).click();
  await page.getByRole('option', { name: /qwen-e2e/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Passer à qwen-e2e ?' });
  await dialog.getByRole('button', { name: 'Changer' }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await ui.send('Bonjour');
  await expect(ui.replyText).toHaveText('ok', { timeout: 15_000 });
  expect(service!.requests).toHaveLength(0);
});

test('no engine can answer: said above the composer, the message held; the built-in engine prepared from there, and back (review of phase 9)', async ({ launch }) => {
  const { page, service } = await launch({
    managed: { models: MODELS },
    // A service known that offers no model now: not started, say.
    service: { models: [], responder: () => ({ text: 'jamais' }) },
  });
  const ui = chat(page);
  await expect(ui.editor).toBeVisible({ timeout: 15_000 });
  await ui.send('Bonjour');
  const card = page.getByRole('region', { name: 'Aucun moteur n’est prêt' });
  await expect(card).toBeVisible();
  await expect(card).toContainText('Ton message attend dans le champ');
  await expect(ui.userMessages).toHaveCount(0);
  expect(service!.requests).toHaveLength(0);

  await card.getByRole('button', { name: 'Préparer le moteur intégré…' }).click();
  await expect(page.getByRole('heading', { name: 'Préparons le moteur' })).toBeVisible();
  await page.getByRole('button', { name: 'Retour aux conversations' }).click();
  await expect(page.getByRole('heading', { name: 'Préparons le moteur' })).toHaveCount(0);
  await expect(card).toBeVisible();

  await card.getByRole('button', { name: 'Préparer le moteur intégré…' }).click();
  await page.getByRole('button', { name: 'Démarrer' }).click();
  await expect(page.getByRole('heading', { name: 'Préparons le moteur' })).toHaveCount(0, { timeout: 20_000 });
  await expect(card).toHaveCount(0, { timeout: 20_000 });
});

test('« Préparer le moteur intégré… » in the settings opens the first launch’s panel (review of phase 9)', async ({ launch }) => {
  const { page } = await launch({ managed: { models: MODELS } });
  await page.getByRole('button', { name: 'Démarrer' }).click();
  await expect(chat(page).editor).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Réglages', exact: true }).click();
  await page.getByRole('navigation', { name: 'Réglages' }).getByRole('link', { name: 'Moteur et mémoire' }).click();
  await page.getByRole('button', { name: 'Préparer le moteur intégré…' }).click();
  await expect(page.getByRole('heading', { name: 'Préparons le moteur' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retour aux conversations' })).toBeVisible();
});

test('no model found: « Ajouter un dossier… » is the empty state’s own action, and the folder’s models appear', async ({ launch }) => {
  const folder = await mkdtemp(join(tmpdir(), 'bp-models-'));
  try {
    await writeFakeGguf(join(folder, 'qwen-du-bureau.gguf'), { chatTemplate: FAKE_QWEN_TEMPLATE });
    const { page } = await launch({ managed: { models: {} }, env: { BONAPARTE_E2E_PICK_FOLDER: folder } });
    const empty = page.locator('.engine-setup__empty');
    await expect(empty).toContainText('Aucun modèle trouvé');
    // The way out is said where the problem is, as a button of its own — not a link under it.
    await empty.getByRole('button', { name: 'Ajouter un dossier…' }).click();
    await expect(page.getByRole('radio', { name: /qwen-du-bureau/ })).toBeVisible({ timeout: 15_000 });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test('« Démarrer » says why it waits: llama.cpp to install first', async ({ launch }) => {
  const { page } = await launch({ managed: { models: MODELS, releases: true, llama: 'missing' } });
  const start = page.getByRole('button', { name: 'Démarrer' });
  await expect(start).toBeDisabled();
  await expect(page.locator('.first-run__footer')).toContainText('Installe d’abord llama.cpp, plus haut.');
  await expect(start).toHaveAccessibleDescription('Installe d’abord llama.cpp, plus haut.');
});

test('a recommended model downloading never holds « Démarrer » for a model already there', async ({ launch }) => {
  const { page } = await launch({
    managed: { models: MODELS },
    hub: { models: { 'gemma-petit': { family: 'gemma' } }, paceMs: 5_000 },
  });
  const row = page.locator('.recommended-row', { hasText: 'gemma-petit' });
  await row.getByRole('button', { name: /^Télécharger · [\d,]+ [KM]o$/ }).click();
  await expect(row.getByRole('progressbar')).toBeVisible();
  await expect(page.getByRole('radio', { name: /gemma-4-e2e/ })).toBeChecked();
  // While it downloads — its bar still there — the model already found can start.
  await expect(page.getByRole('button', { name: 'Démarrer' })).toBeEnabled({ timeout: 1_000 });
  await expect(row.getByRole('progressbar')).toBeVisible();
});

test('a model downloaded while another runs joins the composer’s picker once it is there', async ({ launch }) => {
  const { page } = await launch({
    managed: { models: MODELS },
    hub: { models: { 'gemma-petit': { family: 'gemma' } }, paceMs: 3_000 },
  });
  const row = page.locator('.recommended-row', { hasText: 'gemma-petit' });
  await row.getByRole('button', { name: /^Télécharger · [\d,]+ [KM]o$/ }).click();
  await expect(row.getByRole('progressbar')).toBeVisible();
  await page.getByRole('button', { name: 'Démarrer' }).click();
  await expect(chat(page).composer('Réponds, ou demande autre chose…')).toBeVisible({ timeout: 20_000 });
  // The download goes on once the first launch is gone; the core finds the model when it is done.
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const preload = window as unknown as { bonaparte: { invoke(name: string, input: unknown): Promise<{ name: string }[]> } };
          return (await preload.bonaparte.invoke('engine.models', undefined)).map((model) => model.name);
        }),
      { timeout: 20_000 },
    )
    .toContain('gemma-petit');
  const picker = page.getByRole('combobox', { name: 'Modèle' });
  await picker.click();
  await expect(page.getByRole('option', { name: /gemma-petit/ })).toBeVisible();
});

// Paul, 2026-12-04, on his own machine: with many models the list pushed the context and « Démarrer » out of sight,
// the whole page scrolling, and there was no way to find one.
// Then, the same day: two scrolls, one in the other, and the footer over the list — one column, the page alone
// scrolls, « Démarrer » held at the bottom of the window (two columns would not hold a narrow window).
test('many models: one scroll, the page’s; « Démarrer » stays in sight; a search finds what a model really is', async ({ launch }) => {
  const many = Object.fromEntries(Array.from({ length: 24 }, (_, index) => [`gemma-4-e2e-${String(index).padStart(2, '0')}`, {}]));
  const { page } = await launch({
    managed: {
      models: {
        ...many,
        'gemma-4-rare': {},
        'qwen-vrai': { architecture: 'qwen3', chatTemplate: FAKE_QWEN_TEMPLATE },
        'aimi-lfm': { architecture: 'lfm2', chatTemplate: FAKE_QWEN_TEMPLATE },
      },
    },
  });
  const rows = page.locator('.model-row');
  await expect(rows).toHaveCount(27);
  // One scroll: the list has none of its own, the page does.
  const list = page.locator('.first-run__model-list');
  expect(await list.evaluate((element) => element.scrollHeight > element.clientHeight + 1)).toBe(false);
  expect(await page.locator('.engine-setup').evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
  await expect(page.getByRole('button', { name: /^Démarrer/ })).toBeInViewport();
  // Held at the very bottom of the window, mid-page: nothing of a row shows below it (the page's own padding once
  // held it higher, rows passing under it).
  await page.locator('.engine-setup').evaluate((element) => element.scrollTo({ top: 400 }));
  const held = await page.evaluate(() => ({
    footer: document.querySelector('.first-run__footer')!.getBoundingClientRect().bottom,
    page: document.querySelector('.engine-setup')!.getBoundingClientRect().bottom,
  }));
  expect(held.page - held.footer).toBeLessThanOrEqual(1);
  // Held at the bottom, the bar hides no row for good: at the end of the page the last one is above it.
  await page.locator('.engine-setup').evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
  const { lastBottom, footerTop } = await page.evaluate(() => ({
    lastBottom: [...document.querySelectorAll('.model-row')].at(-1)!.getBoundingClientRect().bottom,
    footerTop: document.querySelector('.first-run__footer')!.getBoundingClientRect().top,
  }));
  expect(lastBottom).toBeLessThanOrEqual(footerTop);
  await expect(rows.filter({ hasText: 'aimi-lfm' })).toContainText('Format Qwen · lfm2');
  // The page's own scrollbar starts under the strip of the title bar, never under Windows' buttons (Paul, 2026-12-04).
  const { strip, border } = await page.evaluate(() => ({
    strip: document.querySelector('.bonaparte-drag')!.getBoundingClientRect().height,
    border: parseFloat(getComputedStyle(document.querySelector('.engine-setup')!).borderTopWidth),
  }));
  expect(border).toBe(strip);

  const search = page.getByRole('searchbox', { name: 'Rechercher un modèle' });
  await search.fill('rare');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('gemma-4-rare');
  // « qwen » finds the Qwen, not a model that only speaks its format.
  await search.fill('qwen');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('qwen-vrai');
  await search.fill('lfm2');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('aimi-lfm');
  await search.fill('introuvable');
  await expect(rows).toHaveCount(0);
  await expect(page.locator('.first-run__model-list')).toContainText('Aucun modèle ne correspond à « introuvable ».');
});

// Paul, 2026-12-04: on the first launch, before any model, the update could not be reached — « Mises à jour » lived
// in the sidebar only, which comes once an engine is chosen.
test('the first launch offers the app’s update too, before any model is loaded', async ({ launch }) => {
  const update = JSON.stringify({ version: '0.2.0', bytes: 90 * 1024 * 1024, notes: 'Ce que la première installation a montré.' });
  const { page } = await launch({ managed: { models: MODELS }, env: { BONAPARTE_E2E_UPDATE: update } });
  await expect(page.getByRole('heading', { name: 'Préparons le moteur' })).toBeVisible();
  const dialog = page.getByRole('dialog', { name: 'Mises à jour' });
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await expect(dialog).toContainText('0.2.0');
  await dialog.getByRole('button', { name: 'Fermer' }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: 'Mises à jour, 1 prête' }).click();
  await expect(dialog).toBeVisible();
});
