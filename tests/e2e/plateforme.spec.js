/* Atelier Réseau sur la plateforme, dans Chrome : l'éditeur (dist/reseau.html) avec un faux adaptateur SGINFO en mémoire,
   la page élève (dist/eleve.html) servie à côté d'un exercice publié, et l'éditeur sans adaptateur (hors plateforme).
   Une petite « plateforme » locale (serveur HTTP) sert les pages ; rien n'est envoyé sur Internet.
   Lancement : npm --prefix tests/e2e test   (le build des pages est fait ici : python tools/build_plateforme.py) */
const { test: base, expect } = require('@playwright/test');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const JSZIP_FILE = require.resolve('jszip/dist/jszip.min.js');
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'plateforme.json'), 'utf8')).version;
const scenario = (nom) => JSON.parse(fs.readFileSync(path.join(ROOT, 'scenarios', nom + '.json'), 'utf8'));

/* Faux adaptateur : même interface que public/sginfo-adapter.js, état dans window.__BD. */
const FAUX_ADAPTATEUR = `
window.__BD = { projets: {}, exportsFaits: [], n: 0 };
window.SGINFO = {
  estConnecte: () => Promise.resolve(true),
  utilisateur: () => Promise.resolve({ email: 'prof@exemple.fr', nom: 'Prof' }),
  urlConnexion: () => '/connexion.php',
  liste: (outil) => Promise.resolve(Object.values(window.__BD.projets).filter((p) => p.outil === outil)
    .map((p) => ({ id: p.id, outil: p.outil, titre: p.titre, modifie: p.modifie, exports: [] }))),
  ouvrir: (id) => Promise.resolve(JSON.parse(JSON.stringify(window.__BD.projets[id]))),
  enregistrer: (projet, options) => {
    const bd = window.__BD; const id = projet.id || 'ex' + (++bd.n) + 'abcdef0123456789abcdef012345';
    const ancien = bd.projets[id];
    if (ancien && ancien.modifie !== projet.modifie && !(options && options.ecraser)) {
      const e = new Error('Modifié ailleurs.'); e.conflit = true; return Promise.reject(e);
    }
    const modifie = '2026-11-20 10:00:0' + (++bd.n % 10);
    bd.projets[id] = { id, outil: projet.outil, titre: projet.titre, version_schema: projet.version_schema,
      outil_version: projet.outil_version, modifie, donnees: JSON.parse(JSON.stringify(projet.donnees)) };
    return Promise.resolve({ id, modifie, publie: true });
  },
  supprimer: (id) => { delete window.__BD.projets[id]; return Promise.resolve({}); },
  publier: (id) => Promise.resolve({ lien: location.origin + '/lecteur/?exercice=' + id,
    iframe: '<iframe src="' + location.origin + '/lecteur/?exercice=' + id + '" width="100%" height="700"></iframe>', publie: true }),
  exportFait: (id, type, modifie, version) => { window.__BD.exportsFaits.push({ id, type, modifie, version }); return Promise.resolve({ le: 'x', en_retard: false }); }
};`;

function serveur(exercices, avecAdaptateur) {
  return http.createServer((req, rep) => {
    const url = new URL(req.url, 'http://x');
    const envoyer = (corps, type) => { rep.writeHead(200, { 'Content-Type': type }); rep.end(corps); };
    if (url.pathname === '/') return envoyer(fs.readFileSync(path.join(ROOT, 'dist', 'reseau.html')), 'text/html; charset=utf-8');
    if (url.pathname === '/sginfo-adapter.js') {
      if (!avecAdaptateur) { rep.writeHead(404); return rep.end(); }
      return envoyer(FAUX_ADAPTATEUR, 'text/javascript');
    }
    if (url.pathname === '/lecteur/') return envoyer(fs.readFileSync(path.join(ROOT, 'dist', 'eleve.html')), 'text/html; charset=utf-8');
    const m = url.pathname.match(/^\/lecteur\/exercices\/([0-9A-Za-z_-]+)\.json$/);
    if (m && exercices[m[1]]) return envoyer(exercices[m[1]], 'application/json');
    rep.writeHead(404); rep.end();
  });
}

const test = base.extend({
  problems: async ({}, use) => { const p = []; await use(p); expect(p, 'erreurs JavaScript pendant le test').toEqual([]); },
  page: async ({ page, problems }, use) => {
    page.dialogs = []; page.dialogAction = 'accept';
    page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) problems.push('console: ' + m.text()); });
    page.on('dialog', async (d) => { page.dialogs.push(d.message()); await (page.dialogAction === 'accept' ? d.accept() : d.dismiss()); });
    await page.route('https://cdnjs.cloudflare.com/ajax/libs/jszip/**', (r) => r.fulfill({ path: JSZIP_FILE, contentType: 'text/javascript' }));
    await use(page);
  },
});

let plateforme, exercices = {}, adresse, sansAdaptateur, adresseSans;
test.beforeAll(async () => {
  const r = spawnSync('python', ['tools/build_plateforme.py'], { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) throw new Error('build_plateforme.py : ' + (r.stderr || r.stdout));
  plateforme = serveur(exercices, true); sansAdaptateur = serveur(exercices, false);
  await Promise.all([plateforme, sansAdaptateur].map((s) => new Promise((ok) => s.listen(0, '127.0.0.1', ok))));
  adresse = 'http://127.0.0.1:' + plateforme.address().port; adresseSans = 'http://127.0.0.1:' + sansAdaptateur.address().port;
});
test.afterAll(() => { plateforme.close(); sansAdaptateur.close(); });

async function entree(page, id) {
  if (!(await page.locator('#file-menu.open').count())) await page.locator('#menu-btn').click();
  await page.locator('#' + id).click();
}

async function ouvrirEditeur(page, nom) {
  await page.goto(adresse + '/');
  await page.evaluate((sc) => GenModule.applyScenario(sc, 'test'), scenario(nom));
  await expect(page.locator('#hdr-score')).toBeVisible();
}

test.describe.configure({ mode: 'serial' });

test('éditeur : trois entrées dans le menu ☰, enregistrer, mes scénarios, publier, exports suivis', async ({ page }) => {
  await ouvrirEditeur(page, 'reseau-college');
  const titre = scenario('reseau-college').activity.title;
  await page.locator('#menu-btn').click();
  for (const id of ['pf-save', 'pf-list', 'pf-pub']) await expect(page.locator('#' + id)).toBeVisible();

  await entree(page, 'pf-save');
  await expect(page.locator('.bld-notif', { hasText: 'Enregistré sur ton espace' })).toBeVisible();
  const bd = await page.evaluate(() => window.__BD.projets);
  const projets = Object.values(bd);
  expect(projets).toHaveLength(1);
  expect(projets[0]).toMatchObject({ outil: 'reseau', version_schema: 1, titre, outil_version: VERSION });
  expect(Object.keys(projets[0].donnees)).toEqual(expect.arrayContaining(['network', 'activity']));
  expect(projets[0].donnees.activity.title).toBe(titre);
  expect(await page.evaluate(() => hasUnsavedWork())).toBe(false);

  // Mes scénarios : liste, puis ouvrir
  await entree(page, 'pf-list');
  await expect(page.locator('.pf-ligne')).toHaveCount(1);
  await expect(page.locator('.pf-ligne')).toContainText(titre);
  await page.locator('.pf-ligne button', { hasText: 'Ouvrir' }).click();
  await expect(page.locator('.bld-notif', { hasText: 'Ouvert depuis ton espace' })).toBeVisible();
  await expect(page.locator('.pf-fond')).toHaveCount(0);

  // Publier : lien et code iframe
  await entree(page, 'pf-pub');
  await expect(page.locator('.pf-fen input')).toHaveValue(new RegExp('/lecteur/\\?exercice=ex'));
  await expect(page.locator('.pf-fen textarea')).toHaveValue(/<iframe src=/);
  await page.locator('.pf-fen button', { hasText: 'Fermer' }).click();

  // Export HTML puis SCORM : la plateforme est prévenue, avec la version de l'outil et la date enregistrée
  const id = projets[0].id, modifie = projets[0].modifie;
  const dl1 = page.waitForEvent('download'); await entree(page, 'mi-html'); await dl1;
  const dl2 = page.waitForEvent('download'); await entree(page, 'mi-scorm'); await dl2;
  await expect.poll(() => page.evaluate(() => window.__BD.exportsFaits.length)).toBe(2);
  const faits = await page.evaluate(() => window.__BD.exportsFaits);
  expect(faits).toEqual([{ id, type: 'html', modifie, version: VERSION }, { id, type: 'scorm', modifie, version: VERSION }]);

  // Supprimer depuis la liste : avertissement iframe, puis plus rien
  await entree(page, 'pf-list');
  await page.locator('.pf-ligne button', { hasText: 'Supprimer' }).click();
  expect(page.dialogs.some((d) => /iframe/.test(d) && /30 jours/.test(d))).toBe(true);
  await expect(page.locator('.pf-ligne')).toHaveCount(0);
});

test('éditeur : ouverture par ?exercice=<id> (depuis « Mes travaux »)', async ({ page }) => {
  await ouvrirEditeur(page, 'reseau-maison');
  await entree(page, 'pf-save');
  await expect(page.locator('.bld-notif', { hasText: 'Enregistré' })).toBeVisible();
  const id = Object.keys(await page.evaluate(() => window.__BD.projets))[0];
  const donnees = await page.evaluate(() => Object.values(window.__BD.projets)[0].donnees);
  const autre = await page.context().newPage();
  await autre.route('**/sginfo-adapter.js', (r) => r.fulfill({ body: FAUX_ADAPTATEUR.replace("window.__BD = { projets: {}", "window.__BD = { projets: { '" + id + "': { id: '" + id + "', outil: 'reseau', titre: 'Mon réseau', modifie: 'M1', donnees: " + JSON.stringify(donnees) + " } }"), contentType: 'text/javascript' }));
  await autre.goto(adresse + '/?exercice=' + id);
  await expect(autre.locator('.bld-notif', { hasText: 'Ouvert depuis ton espace' })).toBeVisible();
  expect(await autre.evaluate(() => EvalModule.getConfig().title)).toBe(donnees.activity.title);
});

test('page élève : lit exercices/<id>.json à côté de la page, lecture seule, sans erreur', async ({ page }) => {
  const sc = scenario('reseau-college');
  exercices['aa11bb22cc33dd44aa11bb22cc33dd44'] = JSON.stringify(sc);
  await page.goto(adresse + '/lecteur/?exercice=aa11bb22cc33dd44aa11bb22cc33dd44');
  await expect(page.locator('#hdr-score')).toBeVisible();
  const lu = await page.evaluate(() => ({ titre: ACTIVITY_CONFIG && ACTIVITY_CONFIG.title, appareils: Object.keys(STARTER_NETWORK.devs).length,
    cle: SESSION_KEY, editeur: typeof GenModule, adaptateur: typeof SGINFO }));
  expect(lu.titre).toBe(sc.activity.title);
  expect(lu.appareils).toBeGreaterThan(0);
  expect(lu.cle).toMatch(/^sim_reseau_exercice_aa11bb22/);
  expect([lu.editeur, lu.adaptateur]).toEqual(['undefined', 'undefined']);
  await expect(page.locator('#btn-activ-tab')).toBeVisible();
});

test('page élève : exercice modifié = repart du réseau de départ (clé de session différente)', async ({ page }) => {
  const sc = scenario('reseau-college'); const id = 'bb22cc33dd44aa11bb22cc33dd44aa11';
  exercices[id] = JSON.stringify(sc);
  await page.goto(adresse + '/lecteur/?exercice=' + id);
  const cle1 = await page.evaluate(() => SESSION_KEY);
  sc.activity.title += ' (v2)'; exercices[id] = JSON.stringify(sc);
  await page.goto(adresse + '/lecteur/?exercice=' + id);
  expect(await page.evaluate(() => SESSION_KEY)).not.toBe(cle1);
});

test('page élève : lien sans identifiant ou exercice introuvable → message en français', async ({ page }) => {
  await page.goto(adresse + '/lecteur/');
  await expect(page.locator('body')).toContainText('identifiant');
  await page.goto(adresse + '/lecteur/?exercice=00000000000000000000000000000000');
  await expect(page.locator('body')).toContainText('introuvable');
});

test('hors plateforme (adaptateur absent) : éditeur inchangé, aucune entrée plateforme, pas d\'erreur', async ({ page }) => {
  await page.goto(adresseSans + '/');
  await page.evaluate((sc) => GenModule.applyScenario(sc, 'test'), scenario('reseau-college'));
  await expect(page.locator('#hdr-score')).toBeVisible();
  await page.locator('#menu-btn').click();
  await expect(page.locator('#btn-save')).toBeVisible();
  expect(await page.locator('#pf-save, #pf-list, #pf-pub').count()).toBe(0);
  expect(await page.evaluate(() => typeof window.SGINFO + typeof window.SIM_EXPORT_HOOK)).toBe('undefinedundefined');
  const dl = page.waitForEvent('download'); await entree(page, 'mi-html'); await dl;   // l'export marche seul
});
