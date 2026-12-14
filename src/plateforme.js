/*
 * Atelier Réseau sur la plateforme des profs : branchement de la barre commune (src/barre.js) sur l'outil.
 * Ces deux fichiers ne sont PAS dans scorm-builder.html : tools/build_plateforme.py les ajoute seulement à
 * dist/reseau.html, la page déployée sur la plateforme. Sans window.SGINFO (sginfo-adapter.js), ou si la barre ne
 * peut pas se monter, l'outil est celui du mode autonome.
 *
 * Le projet enregistré est { outil: 'reseau', version_schema, titre, outil_version, donnees } ; « donnees » est le
 * scénario .json de l'outil, tel quel, et son titre d'activité est le nom du projet.
 * Aucune donnée élève : seulement le travail du prof.
 */
(function (racine) {
  'use strict';

  var OUTIL = 'reseau';
  var VERSION_SCHEMA = 1;
  var NOM_DEFAUT = 'Activité réseau';
  var ACCUEIL = '🔧 Atelier Réseau : dessinez le réseau corrigé ici, ajoutez objectifs et pannes (🎯 Évaluation, Ctrl+2), ' +
    'puis « Enregistrer » et « Partager ». Vos travaux se reprennent depuis « Mes travaux ».';

  /** Le scénario a-t-il la forme que le builder sait rouvrir ? */
  function scenarioLisible(donnees) {
    return !!donnees && typeof donnees === 'object' && !!donnees.network && typeof donnees.network === 'object' &&
      !!donnees.activity && typeof donnees.activity === 'object' && !Array.isArray(donnees.activity);
  }

  function nommer(scenario, nom) {
    var copie = JSON.parse(JSON.stringify(scenario));
    copie.activity = copie.activity || {};
    copie.activity.title = nom;
    return copie;
  }

  /** Empreinte sans le nom, à partir de celle du builder ([appareils, cadres, textes, activité]). */
  function sansTitre(empreinteBuilder) {
    var parties = JSON.parse(empreinteBuilder);
    if (parties[3]) { delete parties[3].title; }
    return JSON.stringify(parties);
  }

  function estVierge(reseau, activite) {
    var vide = function (o) { return !o || Object.keys(o).length === 0; };
    return vide(reseau.devs) && vide(reseau.frames) && vide(reseau.texts) && vide(activite.objectives) &&
      vide(activite.faults) && !String(activite.instructions || '').trim();
  }

  /** Atelier Réseau vu par la barre (voir l'interface « outil » en tête de src/barre.js). */
  function outilReseau(w, doc, versionOutil) {
    var titre = function () { return doc.getElementById('ev-title'); };
    var plan = function () { return doc.getElementById('gen-plan'); };
    var menu = function (nom) { return function () { w.BldMenu.run(nom); }; };
    return {
      id: OUTIL, nom: 'Atelier Réseau', couleur: '#1d5fa8', version: versionOutil || '', versionSchema: VERSION_SCHEMA,
      nomDefaut: NOM_DEFAUT,
      lireNom: function () { return titre().value; },
      ecrireNom: function (n) { titre().value = n; titre().dispatchEvent(new w.Event('input', { bubbles: true })); },
      donner: function () { w.ensureCorrige(); return w.GenModule.scenarioObject(); },
      nommer: nommer,
      lisible: scenarioLisible,
      charger: function (sc) {
        return w.GenModule.applyScenario(sc, '📂 Ouvert depuis ton espace : ' + ((sc.activity && sc.activity.title) || NOM_DEFAUT));
      },
      empreinte: function () { return sansTitre(w.workFingerprint()); },
      vierge: function () { return estVierge(w.SimModule.getState(), w.EvalModule.getConfig()); },
      nouveau: function () { w.location.reload(); },
      ouvrirFichier: function () { doc.getElementById('gen-import-file').click(); },
      telecharger: menu('save'),
      exporter: function (type) { w.BldMenu.run(type); },
      exports: { html: true, scorm: true },
      menu: [
        { id: 'sgb-assistant', libelle: '✨ Nouvelle activité (assistant)…', action: menu('wizard') },
        { id: 'sgb-variante', libelle: '🔀 Variante…', action: menu('variant') },
        { id: 'sgb-enonce', libelle: '📄 Énoncé imprimable', action: menu('enonce') },
        { id: 'sgb-plan', libelle: 'avec le plan d\'adressage à compléter',
          lire: function () { return plan().checked; }, ecrire: function (v) { plan().checked = v; } },
        { id: 'sgb-corrige', libelle: '🔑 Corrigé enseignant', action: menu('corrige') },
        { id: 'sgb-ecran', libelle: '⤢ Plein écran (F11)', action: menu('fs') }
      ]
    };
  }

  // Ce que la barre reprend disparaît de la page ; .hdr devient la ligne de travail.
  var CSS = 'body.avec-barre .hdr .bld-menu-wrap,body.avec-barre .hdr .hdr-title,body.avec-barre .bld-row-titre{display:none}' +
    'body.avec-barre .hdr{padding-top:5px;padding-bottom:5px;box-shadow:none}' +
    '.hdr #pf-apercu{width:auto;white-space:nowrap}';

  /** Monte la barre sur la page de l'éditeur. Renvoie null, sans rien laisser derrière, si elle ne peut pas se monter. */
  function demarrer(w, sgi, versionOutil) {
    var doc = w.document, montee = null, ajoutes = [];
    var notifier = w.bldNotif;
    try {
      var outil = outilReseau(w, doc, versionOutil);
      var champTitre = doc.getElementById('ev-title'), entete = doc.querySelector('.hdr');
      var vues = entete && entete.querySelector('.hdr-mode');
      if (!champTitre || !vues || !doc.getElementById('gen-plan') || typeof w.workFingerprint !== 'function') {
        throw new Error('page inattendue');
      }
      var style = doc.createElement('style');
      style.textContent = CSS; doc.head.appendChild(style); ajoutes.push(style);
      var apercu = doc.createElement('button');
      apercu.type = 'button'; apercu.id = 'pf-apercu'; apercu.className = 'tbtn'; apercu.textContent = '👁️ Aperçu élève ↗';
      apercu.title = 'Ouvrir l\'activité comme l\'élève la verra, dans un nouvel onglet';
      apercu.onclick = function () { w.BldMenu.run('preview'); };
      vues.parentNode.insertBefore(apercu, vues.nextSibling); ajoutes.push(apercu);
      montee = w.SGBarre.monter(sgi, outil, {
        notifier: function (t, genre) { notifier((genre === 'err' ? '❌ ' : '☁️ ') + t, genre); }
      });
    } catch (e) {
      ajoutes.forEach(function (n) { n.remove(); });
      if (w.console) { w.console.warn('Barre de la plateforme indisponible : ' + (e && e.message)); }
      if (typeof notifier === 'function') {
        notifier('⚠️ L\'enregistrement en ligne est indisponible. Garde ton travail avec ☰ Menu › Enregistrer.', 'err');
      }
      return null;
    }
    doc.body.classList.add('avec-barre');
    champTitre.parentNode.classList.add('bld-row-titre');
    w.SIM_ACCUEIL = ACCUEIL;
    w.SIM_EXPORT_HOOK = function (type) { montee.exportFait(type); };
    w.SIM_REPLACE_HOOK = function () { montee.controleur.projetRemplace(); };
    w.SIM_CONFIRM_REPLACE = function (continuer) { montee.controleur.quitter().then(function (ok) { if (ok) { continuer(); } }); };
    w.SIM_UNSAVED_HOOK = function () { return montee.alerter(); };
    // Les erreurs de l'outil sont aussi annoncées aux lecteurs d'écran
    w.bldNotif = function (texte, genre) { notifier(texte, genre); if (genre === 'err') { montee.annonce(texte); } };
    montee.demarrer();
    return montee;
  }

  /** Branchement sur la page de l'éditeur (appelé en fin de page par dist/reseau.html). */
  function brancher() {
    if (!racine.SGINFO) { return null; }   // hors plateforme : rien ne change
    var reglages = racine.SIM_PLATEFORME || {};
    return demarrer(racine, racine.SGINFO, reglages.versionOutil || '');
  }

  var API = { OUTIL: OUTIL, VERSION_SCHEMA: VERSION_SCHEMA, NOM_DEFAUT: NOM_DEFAUT, scenarioLisible: scenarioLisible,
    nommer: nommer, sansTitre: sansTitre, estVierge: estVierge, outilReseau: outilReseau, demarrer: demarrer, brancher: brancher };
  racine.PlateformeReseau = API;
  if (typeof module !== 'undefined' && module.exports) { module.exports = API; }
})(typeof window !== 'undefined' ? window : globalThis);
