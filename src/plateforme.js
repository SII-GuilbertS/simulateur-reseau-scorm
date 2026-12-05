/*
 * Atelier Réseau sur la plateforme des profs : « Enregistrer sur mon espace », « Mes scénarios », « Publier (iframe) ».
 * Ce fichier n'est PAS dans scorm-builder.html : tools/build_plateforme.py l'ajoute seulement à dist/reseau.html, la page
 * déployée sur la plateforme. Il ne fait rien si window.SGINFO (sginfo-adapter.js) est absent : hors plateforme,
 * l'outil se comporte exactement comme avant.
 *
 * Deux couches :
 *   - creerControleur(…) : la logique (enregistrer, ouvrir, supprimer, publier, suivi des exports), sans page, testée en Node ;
 *   - demarrer(…)        : la colonne de boutons du menu ☰ et les deux fenêtres, qui appellent le contrôleur.
 * Le projet enregistré est { outil: 'reseau', version_schema, titre, outil_version, donnees } ; « donnees » est le scénario
 * .json de l'outil (celui de « 💾 Enregistrer »), tel quel : la plateforme ne l'interprète pas.
 * Aucune donnée élève : seulement le travail du prof.
 */
(function (racine) {
  'use strict';

  var OUTIL = 'reseau';
  var VERSION_SCHEMA = 1;

  /** Titre de l'exercice : celui de l'activité, 120 caractères au plus. */
  function titreScenario(sc) {
    var t = sc && sc.activity && typeof sc.activity.title === 'string' ? sc.activity.title.trim() : '';
    return (t || 'Activité réseau').slice(0, 120);
  }

  /** Le scénario a-t-il la forme que le builder sait rouvrir ? */
  function scenarioLisible(donnees) {
    return !!donnees && typeof donnees === 'object' && !!donnees.network && typeof donnees.network === 'object' &&
      !!donnees.activity && typeof donnees.activity === 'object' && !Array.isArray(donnees.activity);
  }

  /** Le projet à envoyer à SGINFO.enregistrer ; id et modifie seulement si l'exercice est déjà enregistré. */
  function projetDepuis(scenario, etat, versionOutil) {
    var p = {
      outil: OUTIL, titre: titreScenario(scenario), version_schema: VERSION_SCHEMA,
      outil_version: versionOutil || '', donnees: scenario
    };
    if (etat && etat.id) { p.id = etat.id; p.modifie = etat.modifie; }
    return p;
  }

  /** Une erreur de SGINFO en phrase simple, avec sa nature. */
  function dire(e) {
    var msg = e && e.message ? e.message : 'Une erreur est survenue.';
    if (e && e.connexion) {
      return { genre: 'connexion', texte: 'Tu n\'es plus connecté à la plateforme. Ton travail est toujours ici : reconnecte-toi (dans un autre onglet), puis réessaie.' };
    }
    if (e && e.conflit) {
      return { genre: 'conflit', texte: 'Cet exercice a été modifié ailleurs (un autre onglet ou un autre poste) depuis que tu l\'as ouvert.' };
    }
    if (e && e.reseau) {
      return { genre: 'reseau', texte: 'La plateforme est injoignable pour le moment. Ton travail est toujours ici : réessaie dans un moment.' };
    }
    return { genre: 'autre', texte: msg };
  }

  /**
   * La logique, sans page.
   *   sgi     : window.SGINFO
   *   builder : { scenario(), appliquer(sc, message) -> boolean, marquerEnregistre(), nonEnregistre() -> boolean }
   *   ui      : { info(texte), erreur(texte, genre), confirmer(texte) -> boolean, liste(projets), publication(p),
   *               oublierAdresse() }
   */
  function creerControleur(sgi, builder, ui, versionOutil) {
    var etat = { id: null, modifie: null, titre: '' };
    var generation = 0;   // change quand le travail devient un autre projet : une réponse arrivée après est ignorée

    /**
     * Le travail en cours n'est plus l'exercice enregistré (nouveau, fichier ouvert, assistant, variante) : on le
     * détache, le prochain enregistrement crée un exercice. L'adresse perd ?exercice=, qu'un rechargement rouvrirait.
     */
    function projetRemplace() {
      generation++;
      etat.id = null; etat.modifie = null; etat.titre = '';
      ui.oublierAdresse();
    }

    function echec(e) { var d = dire(e); ui.erreur(d.texte, d.genre); return false; }

    function enregistrer(ecraser) {
      var sc = builder.scenario(), depart = generation;
      return sgi.enregistrer(projetDepuis(sc, etat, versionOutil), ecraser ? { ecraser: true } : undefined).then(function (r) {
        var titre = titreScenario(sc);
        if (depart === generation) {
          etat.id = r.id; etat.modifie = r.modifie; etat.titre = titre;
          builder.marquerEnregistre();
        }
        ui.info('☁️ Enregistré sur ton espace : « ' + titre + ' »' + (r.publie ? '' : ' (pas encore publié : réessaie dans un moment)'));
        return depart === generation;
      }, function (e) {
        if (e && e.conflit && !ecraser && depart === generation) {
          if (ui.confirmer('Cet exercice a été modifié ailleurs depuis que tu l\'as ouvert.\n\nEnregistrer quand même ? La version de la plateforme sera remplacée (les 5 dernières versions restent récupérables).')) {
            return enregistrer(true);
          }
          ui.info('Enregistrement annulé : rouvre l\'exercice depuis « Mes scénarios » pour voir la version de la plateforme.');
          return false;
        }
        return echec(e);
      });
    }

    function liste() {
      return sgi.liste(OUTIL).then(function (projets) { ui.liste(projets || []); return true; }, echec);
    }

    function ouvrir(id) {
      if (builder.nonEnregistre() && !ui.confirmer('Le travail en cours n\'est pas enregistré. L\'ouvrir remplacera ce travail. Continuer ?')) { return Promise.resolve(false); }
      var depart = generation;
      return sgi.ouvrir(id).then(function (p) {
        if (depart !== generation) { return false; }   // le prof est passé à autre chose entre-temps
        if (!scenarioLisible(p.donnees)) { ui.erreur('Cet exercice n\'est pas lisible par Atelier Réseau.', 'autre'); return false; }
        if (!builder.appliquer(p.donnees, '☁️ Ouvert depuis ton espace : ')) { return false; }
        etat.id = p.id; etat.modifie = p.modifie; etat.titre = p.titre;
        builder.marquerEnregistre();
        return true;
      }, echec);
    }

    function supprimer(id, titre) {
      if (!ui.confirmer('Supprimer « ' + titre + ' » ?\n\nS\'il est diffusé en iframe, son lien cessera de fonctionner. Il reste récupérable pendant 30 jours (corbeille).')) { return Promise.resolve(false); }
      return sgi.supprimer(id).then(function () {
        if (etat.id === id) { etat.id = null; etat.modifie = null; }
        ui.info('🗑️ « ' + titre + ' » est à la corbeille.');
        return true;
      }, echec);
    }

    /** Enregistre d'abord si besoin (rien d'enregistré, ou travail modifié), puis donne le lien et le code iframe. */
    function publier() {
      var avant = (!etat.id || builder.nonEnregistre()) ? enregistrer(false) : Promise.resolve(true);
      return avant.then(function (ok) {
        if (!ok || !etat.id) { return false; }
        return sgi.publier(etat.id).then(function (p) {
          if (!p.publie) { ui.erreur('L\'exercice est enregistré mais pas encore publié. Réessaie dans un moment.', 'autre'); return false; }
          ui.publication({ lien: p.lien, iframe: p.iframe, titre: etat.titre });
          return true;
        }, echec);
      });
    }

    /**
     * Après un export HTML ou SCORM : « Mes travaux » note la date et la version de l'outil. Sans exercice enregistré,
     * rien à noter. Si le travail a changé depuis l'enregistrement, la copie est plus récente que la version enregistrée :
     * on ne donne pas la date, la plateforme ne la comparera pas.
     */
    function exportFait(type) {
      if (!etat.id) { return Promise.resolve(false); }
      var modifie = builder.nonEnregistre() ? undefined : etat.modifie;
      return sgi.exportFait(etat.id, type, modifie, versionOutil).then(function () { return true; }, function () { return false; });
    }

    /** Ouverture par l'adresse (?exercice=…) quand le prof clique son exercice dans « Mes travaux ». */
    function ouvrirDepuisAdresse(id) {
      if (!id) { return Promise.resolve(false); }
      return sgi.estConnecte().then(function (ok) {
        if (!ok) { ui.erreur('Tu n\'es pas connecté à la plateforme : l\'exercice ne peut pas s\'ouvrir.', 'connexion'); return false; }
        return ouvrir(id);
      });
    }

    return { etat: etat, enregistrer: function () { return enregistrer(false); }, liste: liste, ouvrir: ouvrir, supprimer: supprimer,
      publier: publier, exportFait: exportFait, ouvrirDepuisAdresse: ouvrirDepuisAdresse, projetRemplace: projetRemplace };
  }

  /* ───────────── Page : boutons du menu ☰ et fenêtres ───────────── */

  var CSS = '.pf-fond{position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:9000;display:flex;align-items:center;justify-content:center}' +
    '.pf-fen{background:#fff;color:#2d3748;border-radius:10px;padding:18px 20px;width:min(640px,92vw);max-height:84vh;overflow:auto;font:14px/1.45 "Segoe UI",Arial,sans-serif}' +
    '.pf-fen h2{font-size:1.1em;margin:0 0 10px}.pf-fen p{margin:6px 0}.pf-fen small{color:#718096}' +
    '.pf-ligne{display:flex;align-items:center;gap:8px;padding:7px 0;border-bottom:1px solid #e2e8f0}' +
    '.pf-ligne span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}.pf-ligne small{white-space:nowrap}' +
    '.pf-fen button{padding:5px 11px;border:1px solid #cbd5e0;border-radius:6px;background:#f7fafc;cursor:pointer;font:inherit}' +
    '.pf-fen button:hover{background:#ebf4ff}.pf-fen textarea,.pf-fen input{width:100%;font:12px/1.4 Consolas,monospace;padding:6px;border:1px solid #cbd5e0;border-radius:6px;box-sizing:border-box}' +
    '.pf-bas{display:flex;justify-content:flex-end;gap:8px;margin-top:12px}';

  function dateCourte(iso) {
    var d = new Date(String(iso).replace(' ', 'T'));
    return isNaN(d.getTime()) ? '' : d.toLocaleDateString('fr-FR') + ' ' + d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  }

  function demarrer(sgi, doc, builder, notif, versionOutil, adresse) {
    var style = doc.createElement('style'); style.textContent = CSS; doc.head.appendChild(style);
    var fond = null;

    function el(nom, attrs, texte) {
      var e = doc.createElement(nom);
      Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
      if (texte != null) { e.textContent = texte; }
      return e;
    }
    function fermer() { if (fond) { fond.remove(); fond = null; } }
    function fenetre(titre) {
      fermer();
      fond = el('div', { 'class': 'pf-fond', role: 'dialog', 'aria-modal': 'true' });
      var f = el('div', { 'class': 'pf-fen' });
      f.appendChild(el('h2', {}, titre));
      fond.appendChild(f);
      fond.addEventListener('mousedown', function (ev) { if (ev.target === fond) { fermer(); } });
      doc.body.appendChild(fond);
      return f;
    }
    function boutonFermer(f) {
      var bas = el('div', { 'class': 'pf-bas' }), b = el('button', { type: 'button' }, 'Fermer');
      b.onclick = fermer; bas.appendChild(b); f.appendChild(bas); b.focus();
    }

    var ui = {
      info: function (t) { notif(t, 'ok'); },
      erreur: function (t, genre) {
        notif('❌ ' + t, 'err');
        if (genre === 'connexion') { notif('Connexion : ' + sgi.urlConnexion(), 'info'); }
      },
      confirmer: function (t) { return racine.confirm(t); },
      oublierAdresse: function () {
        var u = new URL(racine.location.href);
        if (!u.searchParams.has('exercice')) { return; }
        u.searchParams.delete('exercice');
        racine.history.replaceState(null, '', u.pathname + u.search + u.hash);
      },
      liste: function (projets) {
        var f = fenetre('📚 Mes scénarios sur la plateforme');
        if (!projets.length) { f.appendChild(el('p', {}, 'Aucun scénario enregistré pour l\'instant. Utilise « Enregistrer sur mon espace ».')); }
        projets.forEach(function (p) {
          var l = el('div', { 'class': 'pf-ligne' });
          l.appendChild(el('span', {}, p.titre));
          l.appendChild(el('small', {}, dateCourte(p.modifie)));
          var o = el('button', { type: 'button' }, 'Ouvrir');
          o.onclick = function () { ctrl.ouvrir(p.id).then(function (ok) { if (ok) { fermer(); } }); };
          var s = el('button', { type: 'button' }, 'Supprimer');
          s.onclick = function () { ctrl.supprimer(p.id, p.titre).then(function (ok) { if (ok) { ctrl.liste(); } }); };
          l.appendChild(o); l.appendChild(s); f.appendChild(l);
        });
        boutonFermer(f);
      },
      publication: function (p) {
        var f = fenetre('🔗 Publier « ' + p.titre + ' »');
        f.appendChild(el('p', {}, 'Le lien reste le même quand tu modifies l\'exercice : ce qui est déjà intégré (Élea, ENT…) affiche la nouvelle version tout seul.'));
        [['Lien à donner aux élèves', p.lien, 'input'], ['Code iframe à coller dans ta page', p.iframe, 'textarea']].forEach(function (c) {
          f.appendChild(el('p', {}, c[0]));
          var champ = el(c[2], { readonly: 'readonly' }); champ.value = c[1];
          if (c[2] === 'textarea') { champ.setAttribute('rows', '3'); }
          champ.addEventListener('focus', function () { champ.select(); });
          f.appendChild(champ);
        });
        var note = el('p', {});
        note.appendChild(el('small', {}, 'Les copies HTML et SCORM, elles, restent figées : après une modification, refais l\'export.'));
        f.appendChild(note);
        boutonFermer(f);
      }
    };

    var ctrl = creerControleur(sgi, builder, ui, versionOutil);

    // Boutons du menu ☰, juste après « Enregistrer » (le .json local reste intact).
    var menu = doc.getElementById('file-menu'), apres = doc.getElementById('btn-save');
    if (menu && apres) {
      var sep = el('div', { 'class': 'mi-sep' }), grp = el('div', { 'class': 'mi-grp' }, 'Mon espace (plateforme)');
      var defs = [
        ['pf-save', '☁️ Enregistrer sur mon espace', 'Enregistrer cette activité sur ton compte de la plateforme', function () { ctrl.enregistrer(); }],
        ['pf-list', '📚 Mes scénarios…', 'Ouvrir, supprimer les scénarios enregistrés sur ta plateforme', function () { ctrl.liste(); }],
        ['pf-pub', '🔗 Publier (iframe)…', 'Obtenir le lien et le code iframe à donner aux élèves', function () { ctrl.publier(); }]
      ];
      var ref = apres.nextSibling;
      [sep, grp].forEach(function (n) { menu.insertBefore(n, ref); });
      defs.forEach(function (d) {
        var b = el('button', { type: 'button', role: 'menuitem', id: d[0], title: d[2] }, d[1]);
        b.onclick = function () { menu.classList.remove('open'); d[3](); };
        menu.insertBefore(b, ref);
      });
      menu.insertBefore(el('div', { 'class': 'mi-sep' }), ref);
    }

    // « Mes travaux » → l'exercice s'ouvre par ?exercice=<id>.
    var id = new URLSearchParams(adresse || '').get('exercice');
    if (id) { ctrl.ouvrirDepuisAdresse(id); }
    return ctrl;
  }

  /** Branchement sur la page de l'éditeur (appelé en fin de page par dist/reseau.html). */
  function brancher() {
    if (!racine.SGINFO) { return null; }   // hors plateforme : rien ne change
    var reglages = racine.SIM_PLATEFORME || {};
    var builder = {
      scenario: function () { ensureCorrige(); return GenModule.scenarioObject(); },
      appliquer: function (sc, msg) { return GenModule.applyScenario(sc, msg + titreScenario(sc)); },
      marquerEnregistre: function () { markSaved(); },
      nonEnregistre: function () { return hasUnsavedWork(); }
    };
    var ctrl = demarrer(racine.SGINFO, racine.document, builder, function (t, type) { bldNotif(t, type); },
      reglages.versionOutil || '', racine.location.search);
    racine.SIM_EXPORT_HOOK = function (type) { ctrl.exportFait(type); };
    racine.SIM_REPLACE_HOOK = function () { ctrl.projetRemplace(); };
    return ctrl;
  }

  var API = { OUTIL: OUTIL, VERSION_SCHEMA: VERSION_SCHEMA, titreScenario: titreScenario, scenarioLisible: scenarioLisible,
    projetDepuis: projetDepuis, dire: dire, creerControleur: creerControleur, demarrer: demarrer, brancher: brancher };
  racine.PlateformeReseau = API;
  if (typeof module !== 'undefined' && module.exports) { module.exports = API; }
})(typeof window !== 'undefined' ? window : globalThis);
