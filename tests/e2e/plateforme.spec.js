/* Atelier Réseau sur la plateforme, dans Chrome : l'éditeur (dist/reseau.html) et sa barre commune avec un faux
   adaptateur SGINFO en mémoire, la page élève (dist/eleve.html) servie à côté d'un exercice publié, et l'éditeur sans
   adaptateur (hors plateforme).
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

/* Faux adaptateur : même interface que public/sginfo-adapter.js, état dans window.__BD.
   window.__PANNE = { enregistrer: { connexion: true } } fait échouer le prochain appel. */
const FAUX_ADAPTATEUR = `
window.__BD = { projets: {}, exportsFaits: [], appels: [], n: 0 };
window.__PANNE = {};
(function () {
  const bd = window.__BD, copie = (o) => JSON.parse(JSON.stringify(o));
  const appel = (nom, fait) => {
    bd.appels.push(nom);
    const p = window.__PANNE[nom];
    if (p) { delete window.__PANNE[nom]; return Promise.reject(Object.assign(new Error(p.message || 'panne'), p)); }
    return new Promise((ok, ko) => setTimeout(() => { try { ok(fait()); } catch (e) { ko(e); } }, 20));
  };
  window.SGINFO = {
    estConnecte: () => appel('estConnecte', () => true),
    utilisateur: () => Promise.resolve({ email: 'prof@exemple.fr', nom: 'Prof' }),
    urlConnexion: () => '/connexion.php',
    liste: (outil) => appel('liste', () => Object.values(bd.projets).filter((p) => p.outil === outil)
      .map((p) => ({ id: p.id, outil: p.outil, titre: p.titre, modifie: p.modifie, exports: copie(p.exports || { html: null, scorm: null }) }))),
    ouvrir: (id) => appel('ouvrir', () => {
      const p = bd.projets[id]; if (!p) throw new Error('Exercice introuvable.');
      const r = copie(p); delete r.exports; return r;
    }),
    enregistrer: (projet, options) => appel('enregistrer', () => {
      const id = projet.id || 'ex' + (++bd.n) + 'abcdef0123456789abcdef012345';
      const ancien = bd.projets[id];
      if (ancien && ancien.modifie !== projet.modifie && !(options && options.ecraser)) {
        throw Object.assign(new Error('Modifié ailleurs.'), { conflit: true });
      }
      const modifie = '2026-11-20 10:00:' + String(++bd.n).padStart(2, '0');
      bd.projets[id] = { id, outil: projet.outil, titre: projet.titre, version_schema: projet.version_schema,
        outil_version: projet.outil_version, modifie, donnees: copie(projet.donnees), exports: ancien && ancien.exports };
      return { id, modifie, publie: true };
    }),
    supprimer: (id) => appel('supprimer', () => { delete bd.projets[id]; return {}; }),
    publier: (id) => appel('publier', () => ({ lien: location.origin + '/lecteur/?exercice=' + id,
      iframe: '<iframe src="' + location.origin + '/lecteur/?exercice=' + id + '" width="100%" height="700"></iframe>', publie: true })),
    exportFait: (id, type, modifie, version) => appel('exportFait', () => {
      bd.exportsFaits.push({ id, type, modifie, version });
      const p = bd.projets[id]; p.exports = p.exports || { html: null, scorm: null };
      p.exports[type] = { le: '2026-12-01 09:30:00', en_retard: modifie !== undefined && modifie !== p.modifie };
      return p.exports[type];
    })
  };
})();`;

function serveur(exercices, avecAdaptateur) {
  return http.createServer((req, rep) => {
    const url = new URL(req.url, 'http://x');
    const envoyer = (corps, type) => { rep.writeHead(200, { 'Content-Type': type }); rep.end(corps); };
    if (url.pathname === '/') return envoyer(fs.readFileSync(path.join(ROOT, 'dist', 'reseau.html')), 'text/html; charset=utf-8');
    if (url.pathname === '/mes-travaux.php') return envoyer('<!DOCTYPE html><title>Mes travaux</title><p>Mes travaux</p>', 'text/html; charset=utf-8');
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
    page.on('dialog', async (d) => { page.dialogs.push(d.type() + ' ' + d.message()); await (page.dialogAction === 'accept' ? d.accept() : d.dismiss()); });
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

const etat = (page) => page.locator('#sgb-etat');
const projets = (page) => page.evaluate(() => Object.values(window.__BD.projets));

async function menu(page, id) {
  if (await page.locator('#sgb-menu').isHidden()) await page.locator('#sgb-plus').click();
  await page.locator('#' + id).click();
}

async function ouvrirEditeur(page, nom) {
  await page.goto(adresse + '/');
  await expect(etat(page)).toHaveText('Pas encore enregistré');
  if (nom) {
    await page.evaluate((sc) => GenModule.applyScenario(sc, 'test'), scenario(nom));
    await expect(page.locator('#sgb-nom')).toHaveValue(scenario(nom).activity.title);
  }
}

async function enregistrer(page) {
  await page.locator('#sgb-enregistrer').click();
  await expect(etat(page)).toHaveText('✓ Enregistré');
}

/** L'éditeur avec un exercice déjà sur la plateforme (comme en venant de « Mes travaux »). */
async function avecExercice(page, id, donnees, titre) {
  const projet = { id, outil: 'reseau', titre, version_schema: 1, outil_version: '2.2.0', modifie: 'M1', donnees };
  await page.route('**/sginfo-adapter.js', (r) => r.fulfill({ contentType: 'text/javascript',
    body: FAUX_ADAPTATEUR + '\nwindow.__BD.projets[' + JSON.stringify(id) + '] = ' + JSON.stringify(projet) + ';' }));
  await page.goto(adresse + '/?exercice=' + id);
}

/** Un changement du travail fait à la main : un appareil renommé. */
const modifier = (page) => page.evaluate(() => { Object.values(S.devs)[0].name += ' bis'; render(); document.dispatchEvent(new Event('change')); });

test.describe.configure({ mode: 'serial' });

test('barre : elle remplace l\'en-tête ; enregistrer pose les états, le projet et l\'adresse', async ({ page }) => {
  await ouvrirEditeur(page, 'reseau-college');
  const titre = scenario('reseau-college').activity.title;
  await expect(page.locator('header.sgb')).toContainText('Atelier Réseau');
  await expect(page.locator('#sgb-retour')).toHaveText('← Mes travaux');
  await expect(page.locator('#menu-btn')).toBeHidden();
  await expect(page.locator('.hdr .hdr-title')).toBeHidden();
  await expect(page.locator('#pf-apercu')).toBeVisible();
  for (const id of ['btn-cfg', 'btn-depart', 'btn-sim', 'btn-undo', 'btn-redo']) await expect(page.locator('#' + id)).toBeVisible();
  await page.locator('#bt-eval').click();
  await expect(page.locator('#ev-title')).toBeHidden();   // un seul champ pour le nom

  await enregistrer(page);
  const [p] = await projets(page);
  expect(p).toMatchObject({ outil: 'reseau', version_schema: 1, titre, outil_version: VERSION });
  expect(p.donnees.activity.title).toBe(titre);
  expect(Object.keys(p.donnees)).toEqual(expect.arrayContaining(['network', 'activity']));
  await expect(page).toHaveURL(adresse + '/?exercice=' + p.id);

  await modifier(page);
  await expect(etat(page)).toHaveText('Modifications non enregistrées');
  await enregistrer(page);
  expect(await projets(page)).toHaveLength(1);
});

test('barre : renommer n\'enregistre que le nom ; Échap annule la saisie', async ({ page }) => {
  await ouvrirEditeur(page, 'reseau-college');
  await enregistrer(page);
  const avant = (await projets(page))[0];
  await modifier(page);
  const nom = page.locator('#sgb-nom');
  await nom.fill('Salle de techno'); await nom.press('Enter');
  await expect.poll(async () => (await projets(page))[0].titre).toBe('Salle de techno');
  const apres = (await projets(page))[0];
  expect(apres.donnees.activity.title).toBe('Salle de techno');
  expect(apres.donnees.network).toEqual(avant.donnees.network);   // la modification en cours n'est pas publiée
  expect(await page.evaluate(() => EvalModule.getConfig().title)).toBe('Salle de techno');
  await expect(etat(page)).toHaveText('Modifications non enregistrées');
  await nom.fill('Brouillon'); await nom.press('Escape');
  await expect(nom).toHaveValue('Salle de techno');
});

test('barre : Partager reste ouverte, copie le lien et l\'iframe, télécharge et suit les copies figées', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: adresse });
  await ouvrirEditeur(page, 'reseau-college');
  const fenetre = page.locator('dialog.sgb-dlg');
  await page.locator('#sgb-partager').click();
  await expect(fenetre).toBeVisible();
  const cadre = await fenetre.boundingBox();   // au milieu de l'écran, malgré les marges remises à zéro par la page
  expect(Math.abs(cadre.x + cadre.width / 2 - 700)).toBeLessThan(5);
  expect(cadre.y).toBeGreaterThan(50);
  await expect(page.locator('#sgb-p-avant')).toHaveText('Enregistrer pour obtenir l\'iframe');
  await expect(page.locator('#sgb-p-iframe')).toBeHidden();

  // Sans enregistrer : l'export marche, rien n'est signalé à la plateforme
  let dl = page.waitForEvent('download'); await page.locator('#sgb-p-html').click(); await dl;
  await expect(fenetre).toBeVisible();
  expect(await page.evaluate(() => window.__BD.exportsFaits)).toEqual([]);

  await page.locator('#sgb-p-avant').click();
  await expect(page.locator('#sgb-p-iframe')).toBeEnabled();
  const p = (await projets(page))[0];
  await page.locator('#sgb-p-lien').click();
  await expect(page.locator('#sgb-p-annonce')).toHaveText('Lien élèves copié.');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(adresse + '/lecteur/?exercice=' + p.id);
  await page.locator('#sgb-p-iframe').click();
  await expect(page.locator('#sgb-p-annonce')).toHaveText('Code iframe copié.');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^<iframe src=/);

  await expect(fenetre).toContainText('Jamais exportée.');
  dl = page.waitForEvent('download'); await page.locator('#sgb-p-html').click(); await dl;
  dl = page.waitForEvent('download'); await page.locator('#sgb-p-scorm').click(); await dl;
  await expect.poll(() => page.evaluate(() => window.__BD.exportsFaits.length)).toBe(2);
  expect(await page.evaluate(() => window.__BD.exportsFaits)).toEqual([
    { id: p.id, type: 'html', modifie: p.modifie, version: VERSION }, { id: p.id, type: 'scorm', modifie: p.modifie, version: VERSION }]);
  await expect(fenetre).toContainText('Dernier export le 01/12/2026');
  await expect(fenetre).toBeVisible();

  // Copie automatique refusée : le texte reste à portée
  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('refus')); });
  await page.locator('#sgb-p-lien').click();
  await expect(page.locator('#sgb-p-secours')).toHaveValue(adresse + '/lecteur/?exercice=' + p.id);

  await page.locator('#sgb-p-fermer').click();
  await modifier(page);
  await page.locator('#sgb-partager').click();
  await expect(page.locator('.sgb-avis')).toContainText('ne sont pas enregistrées');
  dl = page.waitForEvent('download'); await page.locator('#sgb-p-html').click(); await dl;
  await expect.poll(() => page.evaluate(() => window.__BD.exportsFaits.length)).toBe(3);
  expect(await page.evaluate(() => window.__BD.exportsFaits[2].modifie)).toBeUndefined();
  await page.locator('#sgb-p-enregistrer').click();
  await expect(page.locator('.sgb-avis')).toBeHidden();
});

test('barre : « Dupliquer » crée « Copie de … » avec ce qui est à l\'écran, l\'original ne bouge pas', async ({ page }) => {
  await ouvrirEditeur(page, 'reseau-college');
  await enregistrer(page);
  const original = (await projets(page))[0];
  await modifier(page);
  await menu(page, 'sgb-dupliquer');
  await expect(page.locator('#sgb-nom')).toHaveValue('Copie de ' + original.titre);
  await expect(etat(page)).toHaveText('✓ Enregistré');
  const liste = await projets(page);
  expect(liste).toHaveLength(2);
  expect(liste.find((p) => p.id === original.id)).toEqual(original);
  const copie = liste.find((p) => p.id !== original.id);
  expect(copie.titre).toBe('Copie de ' + original.titre);
  expect(copie.donnees.network).not.toEqual(original.donnees.network);
  await expect(page).toHaveURL(adresse + '/?exercice=' + copie.id);
});

test('barre : ouverture par ?exercice=<id> (depuis « Mes travaux »)', async ({ page }) => {
  const sc = scenario('reseau-maison');
  await avecExercice(page, 'dd44aa11bb22cc33dd44aa11bb22cc33', sc, 'Mon réseau');
  await expect(page.locator('#sgb-nom')).toHaveValue('Mon réseau');
  await expect(etat(page)).toHaveText('✓ Enregistré');
  expect(await page.evaluate(() => Object.keys(S.devs).length)).toBeGreaterThan(0);
  await page.waitForTimeout(1600);   // l'outil finit de se régler : rien ne doit paraître modifié
  await expect(etat(page)).toHaveText('✓ Enregistré');
});

test('barre : une modification faite juste après l\'ouverture reste à enregistrer', async ({ page }) => {
  await avecExercice(page, 'ee55aa11bb22cc33ee55aa11bb22cc33', scenario('reseau-maison'), 'Mon réseau');
  await expect(page.locator('#sgb-nom')).toHaveValue('Mon réseau');
  await page.keyboard.press('Shift');   // un geste du prof, avant que la référence ne soit reprise
  await modifier(page);
  await page.waitForTimeout(1600);
  await expect(etat(page)).toHaveText('Modifications non enregistrées');
});

test('barre : après « Ouvrir un fichier », l\'assistant ou « Variante », enregistrer crée un nouvel exercice', async ({ page }) => {
  await ouvrirEditeur(page, 'reseau-college');
  const enregistrerNouveau = async (n) => { await enregistrer(page); expect(await projets(page)).toHaveLength(n); };
  await enregistrerNouveau(1);
  const premier = (await projets(page))[0];

  const choix = page.waitForEvent('filechooser');
  await menu(page, 'sgb-ouvrir');
  await (await choix).setFiles(path.join(ROOT, 'scenarios', 'reseau-maison.json'));
  await expect(page.locator('#sgb-nom')).toHaveValue(scenario('reseau-maison').activity.title);
  await expect(etat(page)).toHaveText('Pas encore enregistré');
  await expect(page).toHaveURL(adresse + '/');
  await enregistrerNouveau(2);

  await menu(page, 'sgb-assistant');
  await page.locator('#wz-foot button', { hasText: /Créer/ }).click();
  await expect(page.locator('#wz-ovl')).toBeHidden();
  await expect(etat(page)).toHaveText('Pas encore enregistré');
  await enregistrerNouveau(3);

  await menu(page, 'sgb-variante');
  await page.locator('.wz-card[data-group="exigence"][data-id="demanding"]').click();
  await page.locator('#wz-create').click();
  await expect(page.locator('#wz-ovl')).toBeHidden();
  await enregistrerNouveau(4);

  expect((await projets(page)).find((p) => p.id === premier.id)).toEqual(premier);   // le premier exercice n'a pas bougé
});

test('barre : après l\'import d\'un projet Filius, enregistrer crée un nouvel exercice sans toucher à celui ouvert', async ({ page }) => {
  const zip = new (require('jszip'))();
  zip.file('projekt/konfiguration.xml', fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'filius-demo.xml'), 'utf8'));
  const fls = { name: 'Maison.fls', mimeType: 'application/zip', buffer: await zip.generateAsync({ type: 'nodebuffer' }) };
  await avecExercice(page, 'ff66aa11bb22cc33ff66aa11bb22cc33', scenario('reseau-maison'), 'Mon réseau');
  await expect(etat(page)).toHaveText('✓ Enregistré');
  const premier = (await projets(page))[0];

  const choix = page.waitForEvent('filechooser');
  await menu(page, 'sgb-ouvrir');
  await (await choix).setFiles(fls);
  await page.locator('#fl-confirm').click();
  await expect(page.locator('#sgb-nom')).toHaveValue('Maison');
  await expect(etat(page)).toHaveText('Pas encore enregistré');
  await expect(page).toHaveURL(adresse + '/');
  await enregistrer(page);
  expect(await projets(page)).toHaveLength(2);
  expect((await projets(page)).find((p) => p.id === premier.id)).toEqual(premier);
});

test('barre : « Nouveau » donne un builder vierge, sans rouvrir l\'exercice de l\'adresse', async ({ page }) => {
  await avecExercice(page, 'cc33dd44aa11bb22cc33dd44aa11bb22', scenario('reseau-maison'), 'A');
  await expect(etat(page)).toHaveText('✓ Enregistré');
  await menu(page, 'sgb-nouveau');
  await expect(page).toHaveURL(adresse + '/');
  await expect(etat(page)).toHaveText('Pas encore enregistré');
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => Object.keys(S.devs).length)).toBe(0);
  expect(page.dialogs).toEqual([]);
});

test('barre : quitter avec du travail non enregistré propose trois choix, sans seconde alerte', async ({ page }) => {
  await ouvrirEditeur(page, 'reseau-college');   // jamais enregistré
  const fenetre = page.locator('dialog.sgb-dlg');
  await menu(page, 'sgb-nouveau');
  await expect(fenetre.locator('button')).toHaveText(['Annuler', 'Quitter sans enregistrer', 'Enregistrer et quitter']);
  await fenetre.locator('[data-choix="annuler"]').click();
  expect(await page.evaluate(() => Object.keys(S.devs).length)).toBeGreaterThan(0);

  await menu(page, 'sgb-assistant');
  await page.locator('#wz-foot button', { hasText: /Créer/ }).click();
  await expect(fenetre).toContainText('n\'est pas encore enregistré');
  await fenetre.locator('[data-choix="annuler"]').click();
  expect(await page.evaluate(() => EvalModule.getConfig().title)).toBe(scenario('reseau-college').activity.title);
  await page.keyboard.press('Escape');   // referme l'assistant
  await page.evaluate(() => { const o = document.getElementById('wz-ovl'); if (o && o.offsetParent !== null) WizardUI.close(); });

  await page.locator('#sgb-retour').click();
  await fenetre.locator('[data-choix="sans"]').click();
  await expect(page).toHaveURL(adresse + '/mes-travaux.php');
  expect(page.dialogs).toEqual([]);
});

test('barre : « Enregistrer et quitter » enregistre puis va dans « Mes travaux » ; rien à perdre = aucune question', async ({ page }) => {
  await ouvrirEditeur(page);
  await page.locator('#sgb-retour').click();
  await expect(page).toHaveURL(adresse + '/mes-travaux.php');
  await ouvrirEditeur(page, 'reseau-maison');
  await page.evaluate(() => { const vrai = SGINFO.enregistrer; SGINFO.enregistrer = (p, o) => vrai(p, o).then((r) => { sessionStorage.setItem('envoye', p.titre); return r; }); });
  await page.locator('#sgb-retour').click();
  await page.locator('dialog.sgb-dlg [data-choix="enregistrer"]').click();
  await expect(page).toHaveURL(adresse + '/mes-travaux.php');
  expect(await page.evaluate(() => sessionStorage.getItem('envoye'))).toBe(scenario('reseau-maison').activity.title);
  expect(page.dialogs).toEqual([]);
});

test('barre : fermer l\'onglet avec du travail non enregistré donne une seule alerte du navigateur', async ({ page }) => {
  await ouvrirEditeur(page, 'reseau-college');
  await page.locator('#bt-eval').click();   // un geste, sans quoi le navigateur n'alerte pas
  page.dialogAction = 'dismiss';
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => page.dialogs.length).toBe(1);
  expect(page.dialogs[0]).toMatch(/^beforeunload/);
});

test('barre : déconnecté, le travail reste et « Se reconnecter » s\'ouvre dans un autre onglet ; conflit demandé', async ({ page }) => {
  await ouvrirEditeur(page, 'reseau-college');
  await enregistrer(page);
  await modifier(page);
  await page.evaluate(() => { window.__PANNE.enregistrer = { connexion: true }; });
  await page.locator('#sgb-enregistrer').click();
  await expect(etat(page)).toHaveText('Déconnecté');
  await expect(page.locator('#sgb-connexion')).toHaveAttribute('target', '_blank');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(etat(page)).toHaveText('Modifications non enregistrées');
  await expect(page.locator('#sgb-connexion')).toBeHidden();

  await page.evaluate(() => { Object.values(window.__BD.projets)[0].modifie = 'ailleurs'; });
  await page.locator('#sgb-enregistrer').click();
  const fenetre = page.locator('dialog.sgb-dlg');
  await expect(fenetre).toContainText('modifié ailleurs');
  await fenetre.locator('[data-choix="ecraser"]').click();
  await expect(etat(page)).toHaveText('✓ Enregistré');
});

test('barre au clavier : noms accessibles, Échap, focus rendu, et le schéma ne reçoit pas les touches', async ({ page }) => {
  await ouvrirEditeur(page, 'reseau-college');
  await expect(page.getByRole('textbox', { name: 'Nom du projet' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Autres actions' })).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#sgb-etat')).toHaveAttribute('role', 'status');
  const appareils = () => page.evaluate(() => Object.keys(S.devs).length);
  const n = await appareils();
  await page.evaluate(() => { S.sel = { type: 'dev', id: Object.keys(S.devs)[0] }; render(); });

  await page.locator('#sgb-partager').focus();
  await page.keyboard.press('Delete');
  expect(await appareils()).toBe(n);
  await page.keyboard.press('Enter');
  const fenetre = page.getByRole('dialog', { name: /Partager/ });
  await expect(fenetre).toBeVisible();
  await page.keyboard.press('Delete');
  expect(await appareils()).toBe(n);
  await page.keyboard.press('Escape');
  await expect(fenetre).toBeHidden();
  await expect(page.locator('#sgb-partager')).toBeFocused();

  await page.locator('#sgb-plus').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#sgb-plus')).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Escape');
  await expect(page.locator('#sgb-menu')).toBeHidden();
  await expect(page.locator('#sgb-plus')).toBeFocused();

  const plan = page.getByRole('checkbox', { name: /plan d'adressage/ });
  await page.keyboard.press('Enter');
  await expect(plan).toBeChecked();
  await plan.press('Space');
  expect(await page.evaluate(() => document.getElementById('gen-plan').checked)).toBe(false);
});

test('barre qui échoue : l\'éditeur reste celui du mode autonome, avec un message', async ({ page }) => {
  await page.route('**/sginfo-adapter.js', (r) => r.fulfill({ contentType: 'text/javascript',
    body: FAUX_ADAPTATEUR + "\nwindow.SGINFO.urlConnexion = () => { throw new Error('adaptateur abîmé'); };" }));
  await page.goto(adresse + '/');
  await expect(page.locator('.bld-notif', { hasText: 'enregistrement en ligne est indisponible' })).toBeVisible();
  await expect(page.locator('header.sgb, #pf-apercu')).toHaveCount(0);
  await page.locator('#menu-btn').click();
  await expect(page.locator('#btn-save')).toBeVisible();
  expect(await page.evaluate(() => typeof window.SIM_EXPORT_HOOK + typeof window.SIM_UNSAVED_HOOK)).toBe('undefinedundefined');
});

test('page élève : lit exercices/<id>.json à côté de la page, lecture seule, sans barre ni erreur', async ({ page }) => {
  const sc = scenario('reseau-college');
  exercices['aa11bb22cc33dd44aa11bb22cc33dd44'] = JSON.stringify(sc);
  await page.goto(adresse + '/lecteur/?exercice=aa11bb22cc33dd44aa11bb22cc33dd44');
  await expect(page.locator('#hdr-score')).toBeVisible();
  const lu = await page.evaluate(() => ({ titre: ACTIVITY_CONFIG && ACTIVITY_CONFIG.title, appareils: Object.keys(STARTER_NETWORK.devs).length,
    cle: SESSION_KEY, editeur: typeof GenModule, adaptateur: typeof SGINFO, barre: typeof SGBarre }));
  expect(lu.titre).toBe(sc.activity.title);
  expect(lu.appareils).toBeGreaterThan(0);
  expect(lu.cle).toMatch(/^sim_reseau_exercice_aa11bb22/);
  expect([lu.editeur, lu.adaptateur, lu.barre]).toEqual(['undefined', 'undefined', 'undefined']);
  await expect(page.locator('header.sgb')).toHaveCount(0);
  await expect(page.locator('#btn-activ-tab')).toBeVisible();
});

test('page élève : un réenregistrement garde le travail de l\'élève, un réseau de départ modifié le remet à zéro', async ({ page }) => {
  // Les deux versions « enregistrées » viennent de l'éditeur, comme sur la plateforme.
  await ouvrirEditeur(page, 'reseau-college');
  const v1 = await page.evaluate(() => GenModule.scenarioObject());
  await page.evaluate((sc) => GenModule.applyScenario(sc, 'rouvert'), v1);
  const nom = page.locator('#sgb-nom');
  await nom.fill('Titre revu'); await nom.press('Enter');
  await page.waitForTimeout(20);
  const v2 = await page.evaluate(() => GenModule.scenarioObject());
  expect(v2.createdAt).not.toBe(v1.createdAt);

  const id = 'bb22cc33dd44aa11bb22cc33dd44aa11', url = adresse + '/lecteur/?exercice=' + id;
  exercices[id] = JSON.stringify(v1);
  page.dialogAction = 'accept';
  await page.goto(url);
  const cle1 = await page.evaluate(() => SESSION_KEY);
  const appareil = await page.evaluate(() => { const d = Object.values(S.devs)[0]; d.name = 'Travail élève'; saveToSession(); return d.id; });
  exercices[id] = JSON.stringify(v2);
  await page.goto(url);
  expect(await page.evaluate(() => SESSION_KEY)).toBe(cle1);
  expect(await page.evaluate((i) => S.devs[i].name, appareil)).toBe('Travail élève');
  expect(await page.evaluate(() => ACTIVITY_CONFIG.title)).toBe('Titre revu');

  v2.network.devs[appareil].name = 'Départ revu'; exercices[id] = JSON.stringify(v2);
  await page.goto(url);
  expect(await page.evaluate(() => SESSION_KEY)).not.toBe(cle1);
  expect(await page.evaluate((i) => S.devs[i].name, appareil)).toBe('Départ revu');
});

test('page élève : lien sans identifiant ou exercice introuvable → message en français', async ({ page }) => {
  await page.goto(adresse + '/lecteur/');
  await expect(page.locator('body')).toContainText('identifiant');
  await page.goto(adresse + '/lecteur/?exercice=00000000000000000000000000000000');
  await expect(page.locator('body')).toContainText('introuvable');
});

test('hors plateforme (adaptateur absent) : éditeur inchangé, aucune barre, pas d\'erreur', async ({ page }) => {
  await page.goto(adresseSans + '/');
  await page.evaluate((sc) => GenModule.applyScenario(sc, 'test'), scenario('reseau-college'));
  await expect(page.locator('#hdr-score')).toBeVisible();
  await expect(page.locator('header.sgb, #pf-apercu')).toHaveCount(0);
  await page.locator('#menu-btn').click();
  await expect(page.locator('#btn-save')).toBeVisible();
  expect(await page.evaluate(() => typeof window.SGINFO + typeof window.SIM_EXPORT_HOOK)).toBe('undefinedundefined');
  await page.locator('#menu-btn').click();
  await page.locator('#menu-btn').click();
  const dl = page.waitForEvent('download'); await page.locator('#mi-html').click(); await dl;   // l'export marche seul
});
