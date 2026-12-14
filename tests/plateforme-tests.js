/**
 * plateforme-tests.js — Branchement d'Atelier Réseau sur la plateforme des profs.
 * Usage : node tests/plateforme-tests.js   (aussi lancé par `npm test`)
 *
 * Teste sans navigateur : src/plateforme.js (le branchement de la barre sur Atelier Réseau ; la barre elle-même est
 * testée par tests/barre-tests.js), src/lecteur.js (page élève), la construction de dist/ et le contrat plateforme.json.
 * Le moteur lui-même est testé par tests/sim-tests.js (le nombre de ses tests ne change pas : le hook pre-commit l'exige).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const lire = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf-8');

let ok = 0, ko = 0;
const attendus = [];
function test(nom, fn) {
  attendus.push(Promise.resolve().then(fn).then(
    () => { ok++; console.log('  ✅ ' + nom); },
    (e) => { ko++; console.log('  ❌ ' + nom + '\n     ' + (e && e.message)); }
  ));
}
function egal(a, b, msg) {
  const x = JSON.stringify(a), y = JSON.stringify(b);
  if (x !== y) throw new Error((msg || 'différent') + ' : reçu ' + x + ', attendu ' + y);
}
function vrai(c, msg) { if (!c) throw new Error(msg || 'faux'); }

/* ── Doublure : la page de l'éditeur, juste ce que le branchement lui demande ── */
const SC = { version: 1, network: { devs: { a: {} }, links: [], nid: 2 }, activity: { title: 'Réseau du collège', objectives: [] } };

const P = require(path.join(ROOT, 'src', 'plateforme.js'));
const L = require(path.join(ROOT, 'src', 'lecteur.js'));

function page(opts) {
  opts = opts || {};
  const vu = { notifs: [], avertis: [], lances: [], corrige: 0, saisies: 0, ajoutes: [] };
  const noeud = () => ({ remove() { vu.ajoutes.splice(vu.ajoutes.indexOf(this), 1); }, classList: { add() {} } });
  const champs = {
    'ev-title': Object.assign(noeud(), { value: 'Mon TP', dispatchEvent() { vu.saisies++; }, parentNode: noeud() }),
    'gen-plan': { checked: true }, 'gen-import-file': { click() { vu.lances.push('fichier'); } }
  };
  if (opts.sans) delete champs[opts.sans];
  const vues = { parentNode: { insertBefore(n) { vu.ajoutes.push(n); } } };
  const w = {
    document: {
      getElementById: (i) => champs[i] || null,
      querySelector: () => ({ querySelector: () => vues }),
      createElement: noeud, head: { appendChild(n) { vu.ajoutes.push(n); } }, body: noeud()
    },
    Event: function (t) { this.type = t; },
    console: { warn: (t) => vu.avertis.push(t) },
    bldNotif: (t, g) => vu.notifs.push([t, g]),
    BldMenu: { run: (n) => vu.lances.push(n) },
    ensureCorrige: () => vu.corrige++,
    GenModule: { scenarioObject: () => SC, applyScenario: (sc, m) => { vu.applique = [sc, m]; return true; } },
    SimModule: { getState: () => ({ devs: {}, frames: {}, texts: {} }) },
    EvalModule: { getConfig: () => ({ objectives: [], faults: [], instructions: '' }) },
    workFingerprint: () => JSON.stringify(['d', {}, {}, { title: champs['ev-title'].value, objectives: [1] }]),
    SGBarre: opts.barre || { monter: () => { throw new Error('boum'); } }
  };
  return { w, vu, champs };
}

console.log('\n── plateforme.js : Atelier Réseau vu par la barre ──');

test('scenarioLisible : refuse ce que le builder ne sait pas rouvrir', () => {
  vrai(P.scenarioLisible(SC));
  for (const mauvais of [null, 'texte', {}, { network: {} }, { activity: {} }, { network: {}, activity: [] }, { network: 3, activity: {} }]) {
    vrai(!P.scenarioLisible(mauvais), JSON.stringify(mauvais));
  }
});

test('nommer : seul le titre de l\'activité change, l\'original est intact', () => {
  const n = P.nommer(SC, 'Autre');
  egal(n.activity.title, 'Autre'); egal(SC.activity.title, 'Réseau du collège'); egal(n.network, SC.network);
  egal(L.departEleve(n), L.departEleve(SC), 'renommer ne fait pas repartir les élèves de zéro');
});

test('sansTitre : renommer ne change pas l\'empreinte du travail, un objectif si', () => {
  const e = (titre, o) => P.sansTitre(JSON.stringify(['d', {}, {}, { title: titre, objectives: o }]));
  egal(e('A', [1]), e('B', [1])); vrai(e('A', [1]) !== e('A', [2]));
});

test('estVierge : un appareil, un cadre, un objectif, une panne ou un énoncé suffisent à avoir quelque chose à perdre', () => {
  const r = { devs: {}, frames: {}, texts: {} }, a = { objectives: [], faults: [], instructions: '  ' };
  vrai(P.estVierge(r, a));
  for (const [reseau, activite] of [[{ devs: { a: 1 } }, a], [{ frames: { f: 1 } }, a], [{ texts: { t: 1 } }, a],
    [r, { objectives: [1] }], [r, { faults: [1] }], [r, { instructions: 'Consigne' }]]) vrai(!P.estVierge(reseau, activite));
});

test('outil : le nom est le titre de l\'activité ; exports, copie .json et menu passent par ceux du builder', () => {
  const { w, vu, champs } = page(); const o = P.outilReseau(w, w.document, '2.3.0');
  egal([o.id, o.nom, o.version, o.versionSchema], ['reseau', 'Atelier Réseau', '2.3.0', 1]);
  egal(o.lireNom(), 'Mon TP'); o.ecrireNom('Nouveau'); egal([champs['ev-title'].value, vu.saisies], ['Nouveau', 1]);
  vrai(o.donner() === SC); egal(vu.corrige, 1, 'on part toujours du corrigé');
  o.exporter('html'); o.exporter('scorm'); o.telecharger(); o.ouvrirFichier(); o.menu.filter((m) => m.action).forEach((m) => m.action());
  egal(vu.lances, ['html', 'scorm', 'save', 'fichier', 'wizard', 'variant', 'enonce', 'corrige', 'fs']);
  const plan = o.menu.find((m) => m.id === 'sgb-plan'); vrai(plan.lire()); plan.ecrire(false); egal(champs['gen-plan'].checked, false);
  vrai(o.charger(SC)); vrai(vu.applique[0] === SC && /Réseau du collège/.test(vu.applique[1]));
  egal(o.exports, { html: true, scorm: true });
});

test('brancher : sans SGINFO, ne fait rien (outil inchangé hors plateforme)', () => {
  const avant = globalThis.SGINFO; delete globalThis.SGINFO;
  egal(P.brancher(), null);
  if (avant) globalThis.SGINFO = avant;
});

test('barre qui échoue : rien n\'est branché, l\'outil reste comme en autonome, et le prof est prévenu', () => {
  for (const sans of [undefined, 'gen-plan']) {
    const { w, vu } = page({ sans });
    egal(P.demarrer(w, {}, '2.3.0'), null);
    egal(vu.ajoutes, [], 'rien ne reste dans la page');
    egal(Object.keys(w).filter((k) => /^SIM_/.test(k)), []);
    vrai(/indisponible/.test(vu.notifs[0][0]) && vu.avertis.length === 1);
  }
});

test('barre montée : les accroches du builder sont posées', async () => {
  const faits = [];
  const montee = { demarrer: () => faits.push('demarrer'), annonce: (t) => faits.push('annonce ' + t), alerter: () => 'alerte',
    exportFait: (t) => faits.push('export ' + t),
    controleur: { projetRemplace: () => faits.push('remplace'), quitter: () => Promise.resolve(true) } };
  const { w, vu } = page({ barre: { monter: () => montee } });
  vrai(P.demarrer(w, {}, '2.3.0') === montee);
  w.SIM_EXPORT_HOOK('html'); w.SIM_REPLACE_HOOK(); egal(w.SIM_UNSAVED_HOOK(), 'alerte'); vrai(/Partager/.test(w.SIM_ACCUEIL));
  await new Promise((r) => w.SIM_CONFIRM_REPLACE(r));
  w.bldNotif('Raté', 'err'); w.bldNotif('Bien', 'ok');
  egal(faits, ['demarrer', 'export html', 'remplace', 'annonce Raté']);
  egal(vu.notifs.map((n) => n[0]), ['Raté', 'Bien']);
});

console.log('\n── lecteur.js : page élève ──');

test('idExercice : lit ?exercice=, refuse l\'absent et les formes douteuses', () => {
  egal(L.idExercice('?exercice=0123abcd'), '0123abcd');
  egal(L.idExercice('?a=1&exercice=Ab_-9'), 'Ab_-9');
  for (const mauvais of ['', '?exercice=', '?x=1', '?exercice=../secret', '?exercice=a/b', '?exercice=' + 'a'.repeat(65), null]) egal(L.idExercice(mauvais), null, String(mauvais));
});

test('empreinte et cleSession : stables, et différentes si l\'exercice change', () => {
  egal(L.empreinte('abc'), L.empreinte('abc'));
  vrai(L.empreinte('abc') !== L.empreinte('abd'));
  vrai(L.cleSession('x1', '{"a":1}') !== L.cleSession('x1', '{"a":2}'));
  vrai(L.cleSession('x1', 't') !== L.cleSession('x2', 't'));
  vrai(/^sim_reseau_exercice_x1_/.test(L.cleSession('x1', 't')));
});

test('clé de reprise : inchangée quand le prof réenregistre ou revoit l\'activité, nouvelle si le réseau de départ change', () => {
  const base = JSON.parse(lire('scenarios', 'reseau-college.json'));
  const cle = (modif) => { const sc = JSON.parse(JSON.stringify(base)); if (modif) modif(sc); return L.cleSession('x', L.departEleve(sc)); };
  const ref = cle();
  const premier = (sc) => sc.network.devs[Object.keys(sc.network.devs)[0]];
  for (const [nom, modif] of Object.entries({
    'date du fichier': (s) => { s.createdAt = '2030-01-01T00:00:00.000Z'; },
    'titre, consignes et seuil': (s) => { s.activity.title = 'Autre'; s.activity.instructions = 'Autres'; s.activity.masteryscore = 90; },
    'objectifs': (s) => { s.activity.objectives.pop(); },
    'points d\'une panne': (s) => { s.activity.faults = (s.activity.faults || []).map((f) => Object.assign({}, f, { points: 9, studentLabel: 'x' })); },
    'compteur interne': (s) => { s.network.nid += 5; },
    'ordre des clés': (s) => { const d = s.network.devs; s.network.devs = Object.fromEntries(Object.entries(d).reverse()); },
    'route RIP recalculée': (s) => { premier(s).staticRoutes = (premier(s).staticRoutes || []).concat({ dest: '10.0.0.0', mask: '255.0.0.0', gw: '10.0.0.1', type: 'rip' }); },
    'appareil à ajouter par l\'élève': (s) => { s.network.devs.d99 = { id: 'd99', type: 'pc', name: 'Neuf', toAdd: true }; s.network.links.l99 = { from: 'd99', to: Object.keys(s.network.devs)[0] }; }
  })) egal(cle(modif), ref, nom + ' ne doit pas faire repartir l\'élève de zéro');
  for (const [nom, modif] of Object.entries({
    'adresse IP': (s) => { Object.values(s.network.devs).find((d) => d.ifaces && d.ifaces.length).ifaces[0].ip = '172.16.0.9'; },
    'appareil renommé': (s) => { premier(s).name += ' bis'; },
    'liaison retirée': (s) => { delete s.network.links[Object.keys(s.network.links)[0]]; },
    'panne ajoutée': (s) => { s.activity.faults = (s.activity.faults || []).concat({ id: 'n', type: 'bad_ip', dev: premier(s).name, badValue: '1.2.3.4' }); }
  })) vrai(cle(modif) !== ref, nom + ' doit faire repartir l\'élève du nouveau départ');
});

test('preparer : réseau de départ et activité comme l\'export HTML ; refuse un fichier abîmé', () => {
  const sc = { network: { devs: { a: 1 }, links: [], nid: 2, frames: {}, texts: {}, extra: 'ignoré' }, activity: { title: 'T' } };
  let p = L.preparer(sc, () => 3);
  egal(p.starter, { devs: { a: 1 }, links: [], nid: 2, frames: {}, texts: {} }); egal(p.activite, { title: 'T' });
  p = L.preparer(sc, () => 0); egal(p.activite, null);
  p = L.preparer({ network: { devs: {}, links: [] }, activity: {} }, () => 1); egal(p.starter, null);
  egal(L.preparer(null, () => 1), null); egal(L.preparer({ network: {} }, () => 1), null); egal(L.preparer({ activity: {} }, () => 1), null);
});

test('messageErreur : un message pour le lien incomplet, un pour l\'exercice introuvable', () => {
  vrai(/identifiant/.test(L.messageErreur('absent'))); vrai(/introuvable/.test(L.messageErreur('introuvable')));
});

test('lire : va chercher exercices/<id>.json à côté de la page (changement forcé), null si introuvable ou erreur', () => {
  let vu = null;
  const xhr = (status, texte, boum) => ({ open(m, u, asynchrone) { vu = [m, u, asynchrone]; }, send() { if (boum) throw new Error('réseau'); }, status, responseText: texte });
  egal(L.lire('ab12', 'https://lecteur.exemple/reseau/?exercice=ab12', xhr(200, '{"a":1}')), '{"a":1}');
  vrai(vu[1].startsWith('https://lecteur.exemple/reseau/exercices/ab12.json?v='), vu[1]); egal([vu[0], vu[2]], ['GET', false]);
  egal(L.lire('ab12', 'https://l.exemple/reseau/', xhr(404, 'non')), null);
  egal(L.lire('ab12', 'https://l.exemple/reseau/', xhr(200, '', true)), null);
});

test('demarrer : pose réseau, activité et clé de session ; message à la place de la page si le fichier manque', () => {
  const doc = { ecrit: '', open() { this.ecrit = ''; }, write(t) { this.ecrit += t; }, close() {}, querySelector() { return { set textContent(t) { doc.texte = t; } }; } };
  const texte = JSON.stringify({ network: { devs: { a: 1 }, links: [], nid: 2 }, activity: { title: 'T', objectives: [1] } });
  const racine = (search, reponse) => ({ location: { search, href: 'https://l.exemple/reseau/' + search }, document: doc,
    XMLHttpRequest: function () { return { open() {}, send() {}, status: reponse ? 200 : 404, responseText: reponse || '' }; },
    scoredObjectives: (cfg) => cfg.objectives || [] });
  // lecteur.js lit « window » ou « globalThis » à son chargement : on le recharge dans une racine simulée
  const vm = require('vm');
  const code = lire('src', 'lecteur.js');
  const exec = (r) => { r.__TEST_LECTEUR = true; const ctx = vm.createContext(Object.assign({ URL, URLSearchParams, Date }, r)); ctx.window = ctx; vm.runInContext(code, ctx); return ctx; };
  let c = exec(racine('?exercice=ab12', texte));
  vrai(c.LecteurReseau.demarrer());
  egal(c.STARTER_NETWORK.devs, { a: 1 }); egal(c.ACTIVITY_CONFIG.title, 'T'); vrai(/^sim_reseau_exercice_ab12_/.test(c.SESSION_KEY));
  c = exec(racine('?exercice=ab12', null)); vrai(!c.LecteurReseau.demarrer()); vrai(/introuvable/.test(doc.texte));
  c = exec(racine('', null)); vrai(!c.LecteurReseau.demarrer()); vrai(/identifiant/.test(doc.texte));
  c = exec(racine('?exercice=ab12', '{pas du json')); vrai(!c.LecteurReseau.demarrer());
});

console.log('\n── Construction de dist/ et contrat plateforme.json ──');

function construire() {
  for (const py of ['python3', 'python', 'py']) {
    const r = spawnSync(py, ['tools/build_plateforme.py'], { cwd: ROOT, encoding: 'utf-8' });
    if (r.status === 0) return r;
    if (!r.error && r.status !== null && r.status !== 9009) return r;   // un vrai Python a échoué : on le dit
  }
  throw new Error('Aucun Python utilisable pour tools/build_plateforme.py');
}

test('le build produit la page éditeur et la page élève', () => {
  const r = construire(); vrai(r.status === 0, r.stderr || r.stdout);
  vrai(fs.existsSync(path.join(ROOT, 'dist', 'reseau.html')) && fs.existsSync(path.join(ROOT, 'dist', 'eleve.html')));
});

test('éditeur : adaptateur chargé avant tout, module plateforme branché, version de l\'outil posée', () => {
  const html = lire('dist', 'reseau.html'), plat = JSON.parse(lire('plateforme.json'));
  vrai(html.indexOf('<script src="/sginfo-adapter.js"></script>') > 0 && html.indexOf('/sginfo-adapter.js') < html.indexOf('SIM-ENGINE-START'));
  vrai(html.includes('PlateformeReseau.brancher()')); vrai(html.includes('SIM_PLATEFORME = {versionOutil: "' + plat.version + '"}'));
  vrai(html.indexOf('id="barre-commune"') > 0 && html.indexOf('id="barre-commune"') < html.indexOf('id="plateforme-reseau"'), 'la barre avant son branchement');
  vrai(html.includes('GenModule') && html.includes('STUDENT_TEMPLATE'), 'l\'éditeur doit rester complet');
});

test('page élève : gabarit élève + lecteur, sans l\'éditeur ni l\'adaptateur', () => {
  const html = lire('dist', 'eleve.html');
  vrai(html.includes('id="lecteur-reseau"') && html.includes('LecteurReseau'));
  vrai(!html.includes('sginfo-adapter') && !html.includes('SGINFO') && !html.includes('SGBarre'), 'la page élève n\'a ni barre ni plateforme');
  vrai(html.includes('STARTER_NETWORK') && html.includes('ACTIVITY_CONFIG') && !html.includes('GenModule') && !html.includes('BldMenu'));
});

test('hors plateforme : scorm-builder.html et le gabarit élève ne contiennent rien de la plateforme', () => {
  const b = lire('scorm-builder.html');
  vrai(!/sginfo|PlateformeReseau|LecteurReseau|SGBarre/i.test(b), 'scorm-builder.html doit rester autonome');
});

test('hors ligne : JSZip est embarqué dans scorm-builder.html, aucun chargement depuis un CDN', () => {
  const b = lire('scorm-builder.html');
  vrai(!/<script[^>]+src=["']https?:/i.test(b), 'aucune bibliothèque chargée depuis internet');
  vrai(b.includes('JSZip v3.10.1'), 'JSZip embarqué');
});

test('scripts des pages : syntaxe JavaScript valide (node --check)', () => {
  for (const f of ['reseau.html', 'eleve.html']) {
    const html = lire('dist', f), tmp = path.join(ROOT, 'dist', '_verif_' + f + '.js');
    const re = /<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g; let m, n = 0;
    while ((m = re.exec(html))) {
      if (!m[1].trim()) continue;
      fs.writeFileSync(tmp, m[1]); const r = spawnSync(process.execPath, ['--check', tmp], { encoding: 'utf-8' });
      if (r.status !== 0) { fs.unlinkSync(tmp); throw new Error(f + ' script ' + n + ' : ' + r.stderr.split('\n').slice(0, 4).join(' ')); }
      n++;
    }
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    vrai(n > 0, f + ' sans script');
  }
});

test('plateforme.json : conforme au contrat (id du catalogue, fichiers existants dans le dossier de l\'entrée, exports réels)', () => {
  const p = JSON.parse(lire('plateforme.json'));
  egal(p.id, 'reseau'); vrai(/^[a-z-]+$/.test(p.id));
  for (const cle of ['nom', 'version', 'entree', 'fichiers', 'type_projet', 'version_schema', 'exports']) vrai(cle in p, cle);
  vrai(/^\d+\.\d+\.\d+$/.test(p.version)); egal(p.version, JSON.parse(lire('package.json')).version, 'package.json et plateforme.json');
  egal(p.version_schema, P.VERSION_SCHEMA); egal(p.id, P.OUTIL);
  const dossier = path.posix.dirname(p.entree);
  for (const f of p.fichiers) { vrai(path.posix.dirname(f) === dossier, f + ' hors du dossier de l\'entrée'); vrai(fs.existsSync(path.join(ROOT, f)), f + ' absent : lancer le build'); }
  vrai(p.fichiers.includes(p.entree) && p.fichiers.includes(p.lecteur));
  egal(p.exports, ['iframe', 'html', 'scorm']);
  vrai(/Exporter en HTML|generateHtml/.test(lire('scorm-builder.html')) && /MANIFEST_XML/.test(lire('scorm-builder.html')), 'html et scorm doivent exister dans l\'outil');
});

test('package.json : deploy:plateforme suit le contrat', () => {
  const s = JSON.parse(lire('package.json')).scripts;
  egal(s['deploy:plateforme'], 'npm test && node ../plateforme-profs/scripts/deployer-outil.mjs deployer .');
  for (const f of ['sim-tests', 'barre-tests', 'plateforme-tests']) vrai(s.test.includes('tests/' + f + '.js'), f);
});

test('dist/ n\'est pas versionné', () => { vrai(/^dist\/$/m.test(lire('.gitignore'))); });

Promise.all(attendus).then(() => {
  console.log('\n' + ok + '/' + (ok + ko) + ' tests plateforme pass' + (ko ? ' — ' + ko + ' EN ÉCHEC' : ''));
  process.exit(ko ? 1 : 0);
});
