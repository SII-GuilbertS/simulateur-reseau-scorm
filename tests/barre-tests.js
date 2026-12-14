/**
 * barre-tests.js — Barre commune des outils (src/barre.js), logique seule, sans page ni simulateur.
 * Usage : node tests/barre-tests.js   (aussi lancé par `npm test`)
 *
 * La plateforme est une doublure en mémoire (versions, conflits, pannes) et l'outil un faux outil quelconque : la barre
 * ne doit rien savoir d'Atelier Réseau. Règles de référence : plateforme-profs/BARRE.md.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const B = require(path.join(__dirname, '..', 'src', 'barre.js'));

let ok = 0, ko = 0, suite = Promise.resolve();
function test(nom, fn) {
  suite = suite.then(fn).then(
    () => { ok++; console.log('  ✅ ' + nom); },
    (e) => { ko++; console.log('  ❌ ' + nom + '\n     ' + (e && e.message)); }
  );
}
function titre(t) { suite = suite.then(() => console.log('\n' + t)); }
function egal(a, b, msg) {
  const x = JSON.stringify(a), y = JSON.stringify(b);
  if (x !== y) throw new Error((msg || 'différent') + ' : reçu ' + x + ', attendu ' + y);
}
function vrai(c, msg) { if (!c) throw new Error(msg || 'faux'); }
const copie = (o) => JSON.parse(JSON.stringify(o));
const erreur = (plus, msg) => Object.assign(new Error(msg || 'x'), plus);
const tour = () => new Promise((r) => setImmediate(r));

/** Une plateforme, un outil et une interface en mémoire, et le contrôleur qui les relie. */
function monde(opts) {
  opts = opts || {};
  const projets = {}, appels = [];
  let numero = 0, horloge = 0;
  const date = () => 'v' + (++horloge);
  const panne = {};   // panne.enregistrer = erreur : le prochain appel échoue
  function appel(nom, args, fait) {
    appels.push([nom, ...args]);
    const e = panne[nom];
    if (e) { delete panne[nom]; return Promise.reject(e); }
    return Promise.resolve().then(fait);
  }
  const sgi = {
    enregistrer(p, o) {
      return appel('enregistrer', [copie(p), o], () => {
        const id = p.id || 'p' + (++numero);
        if (p.id && !(o && o.ecraser) && projets[id].modifie !== p.modifie) throw erreur({ conflit: true });
        projets[id] = Object.assign(copie(p), { id, modifie: date() });
        return { id, modifie: projets[id].modifie, publie: monde_.publie };
      });
    },
    ouvrir: (id) => appel('ouvrir', [id], () => { if (!projets[id]) throw erreur({}, 'Introuvable.'); return copie(projets[id]); }),
    liste: (o) => appel('liste', [o], () => Object.values(projets).map((p) => ({ id: p.id, titre: p.titre, exports: p.exports || { html: null, scorm: null } }))),
    publier: (id) => appel('publier', [id], () => ({ lien: 'L/' + id, iframe: '<iframe src="L/' + id + '">', publie: monde_.publie })),
    exportFait: (id, type, modifie, version) => appel('exportFait', [id, type, modifie, version], () => ({})),
    estConnecte: () => appel('estConnecte', [], () => monde_.connecte),
    urlConnexion: () => 'https://app/connexion.php'
  };
  const ecran = { nom: 'Mon travail', travail: [], charges: 0, refuse: false };
  const outil = {
    id: 'outil', nom: 'Outil', version: '9.1', versionSchema: 3, nomDefaut: 'Sans nom',
    lireNom: () => ecran.nom, ecrireNom: (n) => { ecran.nom = n; },
    donner: () => ({ titre: ecran.nom, travail: copie(ecran.travail), date: 'maintenant' }),
    nommer: (d, n) => Object.assign(copie(d), { titre: n }),
    lisible: (d) => !!d && Array.isArray(d.travail),
    charger: (d) => { if (ecran.refuse) return false; ecran.charges++; ecran.travail = copie(d.travail); return true; },
    empreinte: () => JSON.stringify(ecran.travail),
    vierge: () => ecran.travail.length === 0
  };
  const dits = { infos: [], erreurs: [], questions: [], adresses: [], reponses: [] };
  const ui = {
    info: (t) => dits.infos.push(t), erreur: (t) => dits.erreurs.push(t),
    demander: (q) => { dits.questions.push(q); return Promise.resolve(dits.reponses.length ? dits.reponses.shift() : null); },
    changement: () => {}, adresse: (id) => dits.adresses.push(id)
  };
  const differes = [];
  const monde_ = { sgi, outil, ui, ecran, dits, appels, projets, panne, differes, publie: opts.publie !== false, connecte: opts.connecte !== false };
  monde_.c = B.creerControleur(sgi, outil, ui, { plusTard: (f) => differes.push(f) });
  monde_.envois = () => appels.filter((a) => a[0] === 'enregistrer').map((a) => a[1]);
  /** Un travail déjà enregistré sur la plateforme, ouvert dans la barre. */
  monde_.enregistre = async (travail) => { ecran.travail = travail || ['a']; await monde_.c.enregistrer(); appels.length = 0; dits.infos.length = 0; };
  /** Un autre poste enregistre le même projet. */
  monde_.ailleurs = (id) => { projets[id].donnees.travail.push('ailleurs'); projets[id].modifie = date(); };
  return monde_;
}

titre('── barre.js : fonctions pures ──');

test('nomPropre et nomCopie : une ligne, 120 caractères au plus', () => {
  egal(B.nomPropre('  Mon\tprojet\n '), 'Mon projet');
  egal(B.nomPropre('x'.repeat(300)).length, 120);
  egal(B.nomPropre(null), '');
  egal(B.nomCopie('TP 1'), 'Copie de TP 1');
  egal(B.nomCopie('x'.repeat(120)).length, 120);
});

test('états : les mots de BARRE.md', () => {
  egal(Object.values(B.ETATS), ['Pas encore enregistré', 'Modifications non enregistrées', 'Enregistrement…', '✓ Enregistré',
    'Enregistré, pas encore en ligne', 'Déconnecté']);
});

test('dire et texteExport : phrases en français, sans alarme', () => {
  egal(['connexion', 'conflit', 'reseau'].map((g) => B.dire(erreur({ [g]: true })).genre), ['connexion', 'conflit', 'reseau']);
  egal(B.dire(erreur({}, 'Titre trop long.')), { genre: 'autre', texte: 'Titre trop long.' });
  egal(B.texteExport(null), 'Jamais exportée.');
  vrai(/^Dernier export le .+\.$/.test(B.texteExport({ le: '2026-12-01 10:00:00', en_retard: false })));
  vrai(/modifiée depuis/.test(B.texteExport({ le: '2026-12-01 10:00:00', en_retard: true })));
});

test('barre.js ne connaît aucun outil : elle se reprend telle quelle', () => {
  const code = fs.readFileSync(path.join(__dirname, '..', 'src', 'barre.js'), 'utf-8');
  const trouve = code.match(/GenModule|SimModule|EvalModule|BldMenu|ensureCorrige|bldNotif|ev-title|Atelier/g);
  egal(trouve, null);
});

titre('── Enregistrer ──');

test('création (sans id) puis mise à jour avec id et date ; états et adresse suivent', async () => {
  const m = monde(); m.ecran.travail = ['a'];
  egal(m.c.statut(), 'neuf');
  vrai(await m.c.enregistrer());
  const p = m.envois()[0];
  egal(Object.keys(p).sort(), ['donnees', 'outil', 'outil_version', 'titre', 'version_schema']);
  egal([p.outil, p.version_schema, p.outil_version, p.titre, p.donnees.titre], ['outil', 3, '9.1', 'Mon travail', 'Mon travail']);
  egal(m.c.statut(), 'ok'); egal(m.dits.adresses, ['p1']);
  m.ecran.travail.push('b'); egal(m.c.statut(), 'modifie');
  vrai(await m.c.enregistrer());
  egal([m.envois()[1].id, m.envois()[1].modifie], ['p1', 'v1']); egal(m.c.statut(), 'ok');
});

test('rien de changé : « Déjà enregistré », aucun envoi', async () => {
  const m = monde(); await m.enregistre();
  vrai(await m.c.enregistrer()); egal(m.envois().length, 0); egal(m.dits.infos, ['Déjà enregistré.']);
});

test('double clic : une seule création', async () => {
  const m = monde(); m.ecran.travail = ['a'];
  const [x, y] = await Promise.all([m.c.enregistrer(), m.c.enregistrer()]);
  vrai(x && y); egal(m.envois().length, 1); egal(Object.keys(m.projets), ['p1']);
});

test('pendant l\'envoi : « Enregistrement… » ; ce qui change entre-temps reste à enregistrer', async () => {
  const m = monde(); m.ecran.travail = ['a'];
  const p = m.c.enregistrer(); await tour();
  m.ecran.travail.push('pendant');
  await p;
  egal(m.projets.p1.donnees.travail, ['a']); egal(m.c.statut(), 'modifie');
});

test('l\'état « envoi » est affiché tant que la réponse n\'est pas là', async () => {
  const m = monde(); m.ecran.travail = ['a'];
  let repondre; m.sgi.enregistrer = () => new Promise((r) => { repondre = r; });
  const p = m.c.enregistrer(); await tour();
  egal(m.c.statut(), 'envoi');
  repondre({ id: 'z', modifie: 'v', publie: true }); await p;
  egal(m.c.statut(), 'ok');
});

test('pas encore en ligne (publie: false) : état dédié, « Enregistrer » réessaie même sans changement', async () => {
  const m = monde({ publie: false }); m.ecran.travail = ['a'];
  await m.c.enregistrer(); egal(m.c.statut(), 'hors-ligne'); vrai(/pas encore en ligne/.test(m.dits.erreurs[0]));
  m.publie = true; await m.c.enregistrer();
  egal(m.envois().length, 2); egal(m.c.statut(), 'ok');
});

test('déconnexion : état « Déconnecté », travail intact ; au retour sur l\'onglet l\'état revient', async () => {
  const m = monde(); await m.enregistre(); m.ecran.travail.push('b');
  m.panne.enregistrer = erreur({ connexion: true });
  vrai(!(await m.c.enregistrer()));
  egal(m.c.statut(), 'deconnecte'); egal(m.ecran.travail, ['a', 'b']); vrai(/connecté/.test(m.dits.erreurs[0]));
  m.panne.liste = erreur({ connexion: true });
  vrai(!(await m.c.verifier())); egal(m.c.statut(), 'deconnecte');
  vrai(await m.c.verifier()); egal(m.c.statut(), 'modifie');
});

test('plateforme injoignable : message, pas « Déconnecté », rien de marqué enregistré', async () => {
  const m = monde(); m.ecran.travail = ['a']; m.panne.enregistrer = erreur({ reseau: true });
  vrai(!(await m.c.enregistrer())); egal(m.c.statut(), 'neuf'); vrai(/injoignable/.test(m.dits.erreurs[0]));
});

test('conflit : demande avant d\'écraser ; « Annuler » ne touche à rien', async () => {
  const m = monde(); await m.enregistre(); m.ailleurs('p1'); m.ecran.travail.push('ici');
  m.dits.reponses.push('annuler');
  vrai(!(await m.c.enregistrer()));
  egal(m.dits.questions[0].boutons.map((b) => b.libelle), ['Annuler', 'Remplacer']);
  egal(m.projets.p1.donnees.travail, ['a', 'ailleurs']); egal(m.c.statut(), 'modifie');
});

test('conflit : « Remplacer » réécrit avec ecraser', async () => {
  const m = monde(); await m.enregistre(); m.ailleurs('p1'); m.ecran.travail.push('ici');
  m.dits.reponses.push('ecraser');
  vrai(await m.c.enregistrer());
  egal(m.appels.filter((a) => a[0] === 'enregistrer').map((a) => a[2]), [undefined, { ecraser: true }]);
  egal(m.projets.p1.donnees.travail, ['a', 'ici']); egal(m.c.statut(), 'ok');
});

titre('── Renommer ──');

test('projet jamais enregistré : le nom change à l\'écran, rien n\'est envoyé', async () => {
  const m = monde();
  vrai(await m.c.renommer('  Nouveau nom ')); egal(m.ecran.nom, 'Nouveau nom'); egal(m.appels.length, 0);
  vrai(!(await m.c.renommer('   '))); egal(m.ecran.nom, 'Nouveau nom');
  await m.c.renommer('y'.repeat(200)); egal(m.ecran.nom.length, 120);
});

test('nom vidé par l\'outil : le nom par défaut sert', async () => {
  const m = monde(); m.ecran.nom = '   '; m.ecran.travail = ['a'];
  egal(m.c.nom(), 'Sans nom'); await m.c.enregistrer(); egal(m.envois()[0].titre, 'Sans nom');
});

test('projet enregistré : seul le nom part, les modifications en cours ne sont pas publiées', async () => {
  const m = monde(); await m.enregistre(); m.ecran.travail.push('brouillon');
  m.projets.p1.outil_version = '8.0'; m.projets.p1.version_schema = 2;
  vrai(await m.c.renommer('Autre'));
  const p = m.envois()[0];
  egal([p.id, p.titre, p.donnees.titre, p.donnees.travail], ['p1', 'Autre', 'Autre', ['a']]);
  egal([p.outil_version, p.version_schema], ['8.0', 2], 'la version enregistrée garde ses versions');
  egal(m.c.statut(), 'modifie'); vrai(/lien élèves ne change pas/.test(m.dits.infos[0]));
  await m.c.enregistrer(); egal(m.projets.p1.donnees.travail, ['a', 'brouillon']); egal(m.c.statut(), 'ok');
});

test('renommer sans autre changement laisse le projet « Enregistré »', async () => {
  const m = monde(); await m.enregistre(); await m.c.renommer('Autre'); egal(m.c.statut(), 'ok');
});

test('renommer un projet modifié ailleurs : l\'autre version n\'est pas écrasée et « Enregistrer » signale le conflit', async () => {
  const m = monde(); await m.enregistre(); m.ailleurs('p1');
  await m.c.renommer('Autre');
  egal(m.projets.p1.donnees.travail, ['a', 'ailleurs']); vrai(/modifié ailleurs/.test(m.dits.infos[0]));
  m.ecran.travail.push('ici'); m.dits.reponses.push('annuler');
  vrai(!(await m.c.enregistrer())); egal(m.dits.questions.length, 1);
});

test('renommer un projet modifié ailleurs, sans autre changement : pas « Enregistré », et « Enregistrer » demande', async () => {
  const m = monde(); await m.enregistre(); m.ailleurs('p1');
  await m.c.renommer('Autre');
  egal(m.c.statut(), 'modifie'); vrai(m.c.aPerdre());
  await m.c.exportFait('html'); egal(m.appels.pop(), ['exportFait', 'p1', 'html', undefined, '9.1']);
  m.dits.reponses.push('annuler');
  vrai(!(await m.c.enregistrer())); egal(m.dits.questions.length, 1); egal(m.c.statut(), 'modifie');
  egal(m.projets.p1.donnees.travail, ['a', 'ailleurs']);
  m.dits.reponses.push('ecraser');
  vrai(await m.c.enregistrer()); egal(m.c.statut(), 'ok');
  egal([m.projets.p1.titre, m.projets.p1.donnees.travail], ['Autre', ['a']]);
});

test('renommage en échec : le nom reste à l\'écran, marqué non enregistré', async () => {
  const m = monde(); await m.enregistre(); m.panne.ouvrir = erreur({ reseau: true });
  vrai(!(await m.c.renommer('Autre'))); egal(m.ecran.nom, 'Autre'); egal(m.c.statut(), 'modifie');
});

titre('── Dupliquer et remplacer le projet ──');

test('dupliquer : « Copie de … » avec ce qui est à l\'écran ; l\'original garde sa version enregistrée', async () => {
  const m = monde(); await m.enregistre(); m.ecran.travail.push('b');
  vrai(await m.c.dupliquer());
  egal(m.projets.p1.donnees.travail, ['a']); egal(m.projets.p1.titre, 'Mon travail');
  egal([m.projets.p2.titre, m.projets.p2.donnees.travail], ['Copie de Mon travail', ['a', 'b']]);
  egal(m.ecran.nom, 'Copie de Mon travail'); egal(m.c.etat.id, 'p2'); egal(m.dits.adresses.pop(), 'p2'); egal(m.c.statut(), 'ok');
});

test('dupliquer : double clic = une seule copie ; en échec, on reste sur l\'original', async () => {
  const m = monde(); await m.enregistre();
  await Promise.all([m.c.dupliquer(), m.c.dupliquer()]); egal(Object.keys(m.projets), ['p1', 'p2']);
  m.panne.enregistrer = erreur({ reseau: true });
  vrai(!(await m.c.dupliquer())); egal([m.c.etat.id, m.ecran.nom], ['p2', 'Copie de Mon travail']);
});

test('projet remplacé (fichier, assistant, variante) : l\'enregistrement suivant en crée un autre, adresse nettoyée', async () => {
  const m = monde(); await m.enregistre();
  m.c.projetRemplace(); m.ecran.travail = ['autre'];
  egal(m.dits.adresses.pop(), null); egal(m.c.statut(), 'neuf');
  await m.c.enregistrer();
  vrai(!('id' in m.envois()[0])); egal(m.projets.p1.donnees.travail, ['a']); egal(m.c.etat.id, 'p2');
});

test('réponse arrivée après un remplacement (enregistrement, ouverture, copie) : ne rattache rien', async () => {
  /* La prochaine réponse de la plateforme est retenue jusqu'à « lacher() ». */
  const retenir = (m, nom) => {
    const vraie = m.sgi[nom];
    let lacher;
    const porte = new Promise((r) => { lacher = r; });
    m.sgi[nom] = (...args) => { m.sgi[nom] = vraie; return porte.then(() => vraie(...args)); };
    return lacher;
  };
  let m = monde(); m.ecran.travail = ['a'];
  let lacher = retenir(m, 'enregistrer'), p = m.c.enregistrer();
  await tour(); m.c.projetRemplace(); lacher();
  egal(await p, false); egal(m.c.etat.id, null);
  m = monde(); await m.enregistre(); m.c.projetRemplace();
  lacher = retenir(m, 'ouvrir'); p = m.c.ouvrir('p1'); m.c.projetRemplace(); lacher();
  egal(await p, false); egal(m.c.etat.id, null); egal(m.ecran.charges, 0);
  m = monde(); m.ecran.travail = ['a'];
  lacher = retenir(m, 'enregistrer'); p = m.c.dupliquer();
  await tour(); m.c.projetRemplace(); lacher();
  egal(await p, false); egal([m.c.etat.id, m.ecran.nom], [null, 'Mon travail']);
});

titre('── Ouvrir et se connecter ──');

test('ouvrir : charge le projet, son nom, et reprend l\'empreinte une fois l\'outil stabilisé', async () => {
  const m = monde(); await m.enregistre(); m.projets.p1.titre = 'Titre rangé'; m.c.projetRemplace(); m.ecran.travail = [];
  vrai(await m.c.demarrer('p1'));
  egal([m.ecran.nom, m.ecran.travail, m.c.statut()], ['Titre rangé', ['a'], 'ok']);
  m.ecran.travail.push('réglage automatique'); egal(m.c.statut(), 'modifie');
  m.differes.shift()(); egal(m.c.statut(), 'ok');
});

test('ouvrir : un geste du prof avant la fin des réglages fige la référence, sa modification n\'est pas absorbée', async () => {
  const m = monde(); await m.enregistre(); m.c.projetRemplace(); m.ecran.travail = [];
  await m.c.ouvrir('p1');
  m.ecran.travail.push('réglage automatique');
  m.c.agit();                       // appelé avant que le geste ne change quoi que ce soit
  egal(m.c.statut(), 'ok');
  m.ecran.travail.push('geste du prof');
  m.differes.shift()();             // la reprise différée ne doit plus rien reprendre
  egal(m.c.statut(), 'modifie'); vrai(m.c.aPerdre());
});

test('ouvrir : projet illisible, refusé ou introuvable → rien de rattaché, adresse nettoyée', async () => {
  const cas = [(m) => { m.projets.p1.donnees = { autre: 1 }; }, (m) => { m.ecran.refuse = true; }, (m) => { delete m.projets.p1; }];
  for (const abimer of cas) {
    const m = monde(); await m.enregistre(); m.c.projetRemplace(); m.dits.adresses.length = 0; abimer(m);
    vrai(!(await m.c.ouvrir('p1'))); egal(m.c.etat.id, null); egal(m.dits.adresses, [null]); vrai(m.dits.erreurs.length === 1);
  }
});

test('démarrage sans exercice demandé : dit tout de suite si l\'on est déconnecté', async () => {
  let m = monde({ connecte: false }); await m.c.demarrer(null); egal(m.c.statut(), 'deconnecte');
  m = monde(); await m.c.demarrer(null); egal(m.c.statut(), 'neuf');
});

test('exercice demandé alors qu\'on est déconnecté : adresse gardée, ouvert après reconnexion si l\'écran est intact', async () => {
  const m = monde(); await m.enregistre(); m.c.projetRemplace(); m.ecran.travail = []; m.dits.adresses.length = 0;
  m.panne.ouvrir = erreur({ connexion: true });
  vrai(!(await m.c.demarrer('p1'))); egal(m.c.statut(), 'deconnecte'); egal(m.dits.adresses, []);
  await m.c.verifier(); egal([m.c.etat.id, m.ecran.travail], ['p1', ['a']]);
});

test('… mais pas si le prof a commencé autre chose entre-temps', async () => {
  const m = monde(); await m.enregistre(); m.c.projetRemplace(); m.panne.ouvrir = erreur({ connexion: true });
  await m.c.demarrer('p1'); m.ecran.travail = ['nouveau'];
  await m.c.verifier(); egal([m.c.etat.id, m.ecran.travail], [null, ['nouveau']]);
});

titre('── Quitter ──');

test('rien à perdre (projet vierge, ou enregistré et intact) : aucune question', async () => {
  const m = monde(); vrai(await m.c.quitter());
  await m.enregistre(); vrai(await m.c.quitter()); egal(m.dits.questions.length, 0);
});

test('travail jamais enregistré ou modifié : les trois boutons de BARRE.md', async () => {
  const m = monde(); m.ecran.travail = ['a'];
  m.dits.reponses.push('annuler'); vrai(!(await m.c.quitter()));
  egal(m.dits.questions[0].boutons.map((b) => b.libelle), ['Annuler', 'Quitter sans enregistrer', 'Enregistrer et quitter']);
  vrai(!(await m.c.quitter()), 'fenêtre fermée par Échap');
  m.dits.reponses.push('sans'); vrai(await m.c.quitter()); egal(m.envois().length, 0);
  m.dits.reponses.push('enregistrer'); vrai(await m.c.quitter()); egal(m.envois().length, 1);
});

test('« Enregistrer et quitter » qui échoue : on ne quitte pas', async () => {
  const m = monde(); m.ecran.travail = ['a']; m.panne.enregistrer = erreur({ reseau: true });
  m.dits.reponses.push('enregistrer'); vrai(!(await m.c.quitter()));
});

test('quitter attend l\'enregistrement en cours avant de poser une question', async () => {
  const m = monde(); m.ecran.travail = ['a'];
  m.c.enregistrer(); vrai(await m.c.quitter()); egal(m.dits.questions.length, 0);
});

titre('── Partager et copies figées ──');

test('lien et iframe : seulement pour un projet enregistré ; « pas en ligne » change l\'état', async () => {
  const m = monde(); egal(await m.c.partage(), null); egal(m.appels.length, 0);
  await m.enregistre();
  egal(await m.c.partage(), { lien: 'L/p1', iframe: '<iframe src="L/p1">', publie: true });
  m.publie = false; await m.c.partage(); egal(m.c.statut(), 'hors-ligne');
  m.panne.publier = erreur({ connexion: true }); egal(await m.c.partage(), null); egal(m.c.statut(), 'deconnecte');
});

test('dates d\'export lues dans la liste de l\'outil', async () => {
  const m = monde(); egal(await m.c.dates(), null);
  await m.enregistre(); m.projets.p1.exports = { html: { le: 'D', en_retard: true }, scorm: null };
  egal(await m.c.dates(), { html: { le: 'D', en_retard: true }, scorm: null }); egal(m.appels[0], ['liste', 'outil']);
  m.panne.liste = erreur({ reseau: true }); egal(await m.c.dates(), null);
});

test('export : noté seulement pour un projet enregistré, avec la version de l\'outil ; la date seulement si rien n\'attend', async () => {
  const m = monde(); m.ecran.travail = ['a'];
  vrai(!(await m.c.exportFait('html'))); egal(m.appels.length, 0);
  await m.enregistre(); await m.c.exportFait('html');
  m.ecran.travail.push('b'); await m.c.exportFait('scorm');
  egal(m.appels, [['exportFait', 'p1', 'html', 'v1', '9.1'], ['exportFait', 'p1', 'scorm', undefined, '9.1']]);
  m.panne.exportFait = erreur({}); egal(await m.c.exportFait('html'), false);
});

suite.then(() => {
  console.log('\n' + ok + '/' + (ok + ko) + ' tests de la barre pass' + (ko ? ' — ' + ko + ' EN ÉCHEC' : ''));
  process.exit(ko ? 1 : 0);
});
