/**
 * plateforme-tests.js — Branchement d'Atelier Réseau sur la plateforme des profs.
 * Usage : node tests/plateforme-tests.js   (aussi lancé par `npm test`)
 *
 * Teste sans navigateur : src/plateforme.js (enregistrer, ouvrir, supprimer, publier, suivi des exports, messages
 * d'erreur), src/lecteur.js (page élève), la construction de dist/ et le contrat plateforme.json.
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

/* ── Doublures : SGINFO, builder, interface ─────────────────────────────── */
function erreur(msg, plus) { return Object.assign(new Error(msg), plus || {}); }

function faux(opts) {
  opts = opts || {};
  const appels = [];
  const sgi = {
    appels,
    enregistrer(projet, options) {
      appels.push(['enregistrer', projet, options]);
      if (opts.echecEnregistrer && !(options && options.ecraser)) return Promise.reject(opts.echecEnregistrer);
      return Promise.resolve({ id: projet.id || 'abc123', modifie: '2026-11-20 10:00:00', publie: opts.publie !== false });
    },
    liste(outil) { appels.push(['liste', outil]); return opts.echecListe ? Promise.reject(opts.echecListe) : Promise.resolve(opts.projets || []); },
    ouvrir(id) { appels.push(['ouvrir', id]); return Promise.resolve(opts.projet || { id, titre: 'Mon réseau', modifie: '2026-11-19 08:00:00', donnees: SC }); },
    supprimer(id) { appels.push(['supprimer', id]); return Promise.resolve({}); },
    publier(id) { appels.push(['publier', id]); return Promise.resolve({ lien: 'https://lecteur.exemple/reseau/?exercice=' + id, iframe: '<iframe src="x"></iframe>', publie: opts.publie !== false }); },
    exportFait(id, type, modifie, version) { appels.push(['exportFait', id, type, modifie, version]); return opts.echecExport ? Promise.reject(erreur('x')) : Promise.resolve({ le: 'maintenant', en_retard: false }); },
    estConnecte() { return Promise.resolve(opts.connecte !== false); },
    urlConnexion() { return 'https://app/connexion.php'; }
  };
  const etatBuilder = { nonEnregistre: !!opts.nonEnregistre, marques: 0, appliques: [], refuse: !!opts.refuseApplique };
  const builder = {
    scenario: () => SC,
    appliquer(sc, msg) { etatBuilder.appliques.push([sc, msg]); return !etatBuilder.refuse; },
    marquerEnregistre() { etatBuilder.marques++; etatBuilder.nonEnregistre = false; },
    nonEnregistre: () => etatBuilder.nonEnregistre
  };
  const dits = { infos: [], erreurs: [], questions: [], listes: [], publications: [] };
  const ui = {
    info: (t) => dits.infos.push(t),
    erreur: (t, g) => dits.erreurs.push([t, g]),
    confirmer: (t) => { dits.questions.push(t); return opts.reponse !== false; },
    liste: (p) => dits.listes.push(p),
    publication: (p) => dits.publications.push(p),
    oublierAdresse: () => { dits.adressesOubliees = (dits.adressesOubliees || 0) + 1; }
  };
  return { sgi, builder, ui, dits, etatBuilder };
}
const SC = { version: 1, network: { devs: { a: {} }, links: [], nid: 2 }, activity: { title: 'Réseau du collège', objectives: [] } };

const P = require(path.join(ROOT, 'src', 'plateforme.js'));
const L = require(path.join(ROOT, 'src', 'lecteur.js'));
const ctrlDe = (f, v) => P.creerControleur(f.sgi, f.builder, f.ui, v === undefined ? '2.2.0' : v);

console.log('\n── plateforme.js : fonctions pures ──');

test('titreScenario : titre de l\'activité, vide → titre par défaut, coupé à 120', () => {
  egal(P.titreScenario(SC), 'Réseau du collège');
  egal(P.titreScenario({ activity: { title: '   ' } }), 'Activité réseau');
  egal(P.titreScenario({}), 'Activité réseau');
  egal(P.titreScenario(null), 'Activité réseau');
  egal(P.titreScenario({ activity: { title: 'x'.repeat(300) } }).length, 120);
});

test('scenarioLisible : refuse ce que le builder ne sait pas rouvrir', () => {
  vrai(P.scenarioLisible(SC));
  for (const mauvais of [null, 'texte', {}, { network: {} }, { activity: {} }, { network: {}, activity: [] }, { network: 3, activity: {} }]) {
    vrai(!P.scenarioLisible(mauvais), JSON.stringify(mauvais));
  }
});

test('projetDepuis : forme {outil, version_schema, titre, outil_version, donnees} ; id et modifie seulement si déjà enregistré', () => {
  const neuf = P.projetDepuis(SC, { id: null, modifie: null }, '2.2.0');
  egal(Object.keys(neuf).sort(), ['donnees', 'outil', 'outil_version', 'titre', 'version_schema']);
  egal([neuf.outil, neuf.version_schema, neuf.titre, neuf.outil_version], ['reseau', 1, 'Réseau du collège', '2.2.0']);
  vrai(neuf.donnees === SC, 'le scénario doit partir tel quel');
  const suite = P.projetDepuis(SC, { id: 'z9', modifie: 'M' }, '2.2.0');
  egal([suite.id, suite.modifie], ['z9', 'M']);
});

test('dire : connexion, conflit, réseau et autres erreurs en français', () => {
  egal(P.dire(erreur('x', { connexion: true })).genre, 'connexion');
  egal(P.dire(erreur('x', { conflit: true })).genre, 'conflit');
  egal(P.dire(erreur('x', { reseau: true })).genre, 'reseau');
  vrai(/injoignable/.test(P.dire(erreur('x', { reseau: true })).texte));
  vrai(/connecté/.test(P.dire(erreur('x', { connexion: true })).texte));
  vrai(/modifié ailleurs/.test(P.dire(erreur('x', { conflit: true })).texte));
  egal(P.dire(erreur('Titre trop long.')), { genre: 'autre', texte: 'Titre trop long.' });
  egal(P.dire(null).genre, 'autre');
});

console.log('\n── plateforme.js : contrôleur ──');

test('enregistrer : crée (sans id), puis met à jour avec id et date, et marque le travail enregistré', async () => {
  const f = faux(); const c = ctrlDe(f);
  vrai(await c.enregistrer());
  egal(f.sgi.appels[0][1].id, undefined);
  egal(c.etat, { id: 'abc123', modifie: '2026-11-20 10:00:00', titre: 'Réseau du collège' });
  egal(f.etatBuilder.marques, 1);
  vrai(/Enregistré sur ton espace/.test(f.dits.infos[0]));
  await c.enregistrer();
  egal([f.sgi.appels[1][1].id, f.sgi.appels[1][1].modifie], ['abc123', '2026-11-20 10:00:00']);
  egal(f.sgi.appels[1][1].outil_version, '2.2.0');
});

test('enregistrer : signale un exercice pas publié', async () => {
  const f = faux({ publie: false }); await ctrlDe(f).enregistrer();
  vrai(/pas encore publié/.test(f.dits.infos[0]));
});

test('enregistrer : conflit → question ; oui = réécrit avec ecraser, non = rien d\'écrasé', async () => {
  let f = faux({ echecEnregistrer: erreur('c', { conflit: true }) }); let c = ctrlDe(f);
  vrai(await c.enregistrer());
  egal(f.sgi.appels.map((a) => a[2] && a[2].ecraser), [undefined, true]);
  vrai(/modifié ailleurs/.test(f.dits.questions[0]));
  f = faux({ echecEnregistrer: erreur('c', { conflit: true }), reponse: false }); c = ctrlDe(f);
  vrai(!(await c.enregistrer()));
  egal(f.sgi.appels.length, 1);
  egal(f.etatBuilder.marques, 0);
});

test('enregistrer : connexion perdue ou réseau coupé → message en français, travail non marqué enregistré', async () => {
  for (const [plus, genre] of [[{ connexion: true }, 'connexion'], [{ reseau: true }, 'reseau']]) {
    const f = faux({ echecEnregistrer: erreur('x', plus) });
    vrai(!(await ctrlDe(f).enregistrer()));
    egal(f.dits.erreurs[0][1], genre);
    egal(f.etatBuilder.marques, 0);
  }
});

test('liste : demande les exercices de l\'outil « reseau » et les affiche ; erreur dite', async () => {
  let f = faux({ projets: [{ id: 'a', titre: 'T' }] }); await ctrlDe(f).liste();
  egal(f.sgi.appels[0], ['liste', 'reseau']); egal(f.dits.listes[0], [{ id: 'a', titre: 'T' }]);
  f = faux({ echecListe: erreur('x', { reseau: true }) }); vrai(!(await ctrlDe(f).liste()));
  egal(f.dits.erreurs[0][1], 'reseau');
});

test('ouvrir : applique le scénario tel quel, retient id et date, marque enregistré', async () => {
  const f = faux(); const c = ctrlDe(f);
  vrai(await c.ouvrir('q1'));
  vrai(f.etatBuilder.appliques[0][0] === SC);
  egal(c.etat, { id: 'q1', modifie: '2026-11-19 08:00:00', titre: 'Mon réseau' });
  egal(f.etatBuilder.marques, 1);
});

test('ouvrir : travail non enregistré → demande avant de le remplacer ; refus = rien ne change', async () => {
  const f = faux({ nonEnregistre: true, reponse: false }); const c = ctrlDe(f);
  vrai(!(await c.ouvrir('q1')));
  egal(f.sgi.appels.length, 0); vrai(/pas enregistré/.test(f.dits.questions[0]));
});

test('ouvrir : exercice illisible ou refusé par le builder → pas de changement d\'état', async () => {
  let f = faux({ projet: { id: 'q1', titre: 'x', modifie: 'M', donnees: { texte: 'autre outil' } } }); let c = ctrlDe(f);
  vrai(!(await c.ouvrir('q1'))); vrai(/pas lisible/.test(f.dits.erreurs[0][0])); egal(c.etat.id, null);
  f = faux({ refuseApplique: true }); c = ctrlDe(f);
  vrai(!(await c.ouvrir('q1'))); egal(c.etat.id, null);
});

test('supprimer : avertit pour le lien iframe et la corbeille ; oublie l\'exercice courant', async () => {
  const f = faux(); const c = ctrlDe(f);
  await c.enregistrer();
  vrai(await c.supprimer('abc123', 'Réseau du collège'));
  vrai(/iframe/.test(f.dits.questions[0]) && /30 jours/.test(f.dits.questions[0]));
  egal(c.etat.id, null);
  const g = faux({ reponse: false }); vrai(!(await ctrlDe(g).supprimer('x', 'T'))); egal(g.sgi.appels.length, 0);
});

test('supprimer : un autre exercice que le courant laisse l\'état intact', async () => {
  const f = faux(); const c = ctrlDe(f); await c.enregistrer();
  await c.supprimer('autre', 'Autre'); egal(c.etat.id, 'abc123');
});

test('publier : enregistre d\'abord si rien n\'est enregistré, puis donne lien et iframe', async () => {
  const f = faux(); const c = ctrlDe(f);
  vrai(await c.publier());
  egal(f.sgi.appels.map((a) => a[0]), ['enregistrer', 'publier']);
  egal(f.dits.publications[0].lien, 'https://lecteur.exemple/reseau/?exercice=abc123');
  vrai(/iframe/.test(f.dits.publications[0].iframe));
});

test('publier : exercice déjà enregistré et intact → ne réenregistre pas ; modifié depuis → réenregistre', async () => {
  const f = faux(); const c = ctrlDe(f); await c.enregistrer(); f.sgi.appels.length = 0;
  await c.publier(); egal(f.sgi.appels.map((a) => a[0]), ['publier']);
  f.sgi.appels.length = 0; f.etatBuilder.nonEnregistre = true;
  await c.publier(); egal(f.sgi.appels.map((a) => a[0]), ['enregistrer', 'publier']);
});

test('publier : si l\'enregistrement échoue, on ne publie pas ; si la plateforme dit « pas publié », message', async () => {
  let f = faux({ echecEnregistrer: erreur('x', { connexion: true }) });
  vrai(!(await ctrlDe(f).publier())); egal(f.sgi.appels.map((a) => a[0]), ['enregistrer']);
  f = faux({ publie: false }); vrai(!(await ctrlDe(f).publier()));
  vrai(f.dits.erreurs.some((e) => /pas encore publié/.test(e[0])));
});

test('exportFait : sans exercice enregistré, rien n\'est envoyé', async () => {
  const f = faux(); vrai(!(await ctrlDe(f).exportFait('html'))); egal(f.sgi.appels.length, 0);
});

test('exportFait : envoie type, date enregistrée et version de l\'outil (HTML puis SCORM)', async () => {
  const f = faux(); const c = ctrlDe(f, '2.2.0'); await c.enregistrer(); f.sgi.appels.length = 0;
  vrai(await c.exportFait('html')); vrai(await c.exportFait('scorm'));
  egal(f.sgi.appels, [['exportFait', 'abc123', 'html', '2026-11-20 10:00:00', '2.2.0'], ['exportFait', 'abc123', 'scorm', '2026-11-20 10:00:00', '2.2.0']]);
});

test('exportFait : travail modifié depuis l\'enregistrement → sans date ; échec de la plateforme sans conséquence', async () => {
  let f = faux(); let c = ctrlDe(f); await c.enregistrer(); f.sgi.appels.length = 0; f.etatBuilder.nonEnregistre = true;
  await c.exportFait('html'); egal(f.sgi.appels[0][3], undefined);
  f = faux({ echecExport: true }); c = ctrlDe(f); await c.enregistrer();
  egal(await c.exportFait('html'), false);
});

test('ouvrirDepuisAdresse : sans identifiant rien ; déconnecté → message ; connecté → ouvre', async () => {
  let f = faux(); vrai(!(await ctrlDe(f).ouvrirDepuisAdresse(null))); egal(f.sgi.appels.length, 0);
  f = faux({ connecte: false }); vrai(!(await ctrlDe(f).ouvrirDepuisAdresse('q1'))); egal(f.dits.erreurs[0][1], 'connexion');
  f = faux(); vrai(await ctrlDe(f).ouvrirDepuisAdresse('q1')); egal(f.sgi.appels.map((a) => a[0]), ['ouvrir']);
});

test('brancher : sans SGINFO, ne fait rien (outil inchangé hors plateforme)', () => {
  const avant = globalThis.SGINFO; delete globalThis.SGINFO;
  egal(P.brancher(), null);
  if (avant) globalThis.SGINFO = avant;
});

test('projet remplacé (fichier, assistant, variante) : l\'enregistrement suivant crée un exercice, sans écraser le précédent', async () => {
  const f = faux(), c = ctrlDe(f);
  await c.ouvrir('ancien');
  c.projetRemplace();
  egal([c.etat.id, c.etat.modifie], [null, null]);
  await c.enregistrer();
  const envoye = f.sgi.appels.filter((a) => a[0] === 'enregistrer')[0][1];
  vrai(!('id' in envoye) && !('modifie' in envoye), 'aucun identifiant de l\'ancien exercice');
});

test('projet remplacé pendant un enregistrement ou une ouverture : la réponse tardive ne rattache pas l\'ancien exercice', async () => {
  let f = faux(), c = ctrlDe(f);
  let p = c.enregistrer(); c.projetRemplace();
  egal(await p, false); egal(c.etat.id, null); egal(f.etatBuilder.marques, 0);
  f = faux(); c = ctrlDe(f);
  p = c.ouvrir('lent'); c.projetRemplace();
  egal(await p, false); egal(c.etat.id, null); egal(f.etatBuilder.appliques.length, 0);
});

test('nouveau projet : ?exercice= est retiré de l\'adresse, qu\'un rechargement rouvrirait', () => {
  const f = faux(); ctrlDe(f).projetRemplace();
  egal(f.dits.adressesOubliees, 1);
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
  vrai(html.includes('GenModule') && html.includes('STUDENT_TEMPLATE'), 'l\'éditeur doit rester complet');
});

test('page élève : gabarit élève + lecteur, sans l\'éditeur ni l\'adaptateur', () => {
  const html = lire('dist', 'eleve.html');
  vrai(html.includes('id="lecteur-reseau"') && html.includes('LecteurReseau'));
  vrai(!html.includes('sginfo-adapter') && !html.includes('SGINFO'), 'la page élève ne parle pas à la plateforme');
  vrai(html.includes('STARTER_NETWORK') && html.includes('ACTIVITY_CONFIG') && !html.includes('GenModule') && !html.includes('BldMenu'));
});

test('hors plateforme : scorm-builder.html et le gabarit élève ne contiennent rien de la plateforme', () => {
  const b = lire('scorm-builder.html');
  vrai(!/sginfo|PlateformeReseau|LecteurReseau/i.test(b), 'scorm-builder.html doit rester autonome');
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
  vrai(/plateforme-tests\.js/.test(s.test) && /sim-tests\.js/.test(s.test));
});

test('dist/ n\'est pas versionné', () => { vrai(/^dist\/$/m.test(lire('.gitignore'))); });

Promise.all(attendus).then(() => {
  console.log('\n' + ok + '/' + (ok + ko) + ' tests plateforme pass' + (ko ? ' — ' + ko + ' EN ÉCHEC' : ''));
  process.exit(ko ? 1 : 0);
});
