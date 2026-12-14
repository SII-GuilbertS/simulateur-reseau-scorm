/*
 * Barre commune des outils de la plateforme des profs : « ← Mes travaux · outil · nom · état · Enregistrer · Partager · ⋯ ».
 * Ce que le prof voit est fixé par plateforme-profs/BARRE.md (toute évolution s'y écrit d'abord).
 *
 * Ce fichier ne connaît AUCUN outil : tout ce qui est propre à l'outil passe par l'objet « outil » décrit plus bas.
 * Le seul lien avec la plateforme est window.SGINFO (sginfo-adapter.js). Un autre dépôt peut le reprendre tel quel.
 *
 * Deux couches :
 *   - creerControleur(…) : états, enregistrement, renommage, duplication, partage, conflit, connexion. Sans page.
 *   - monter(…)          : la barre, le menu ⋯, les fenêtres, le clavier.
 *
 * L'outil :
 *   { id, nom, couleur, version, versionSchema, nomDefaut,
 *     lireNom(), ecrireNom(nom),
 *     donner()                -> le projet à l'écran (données propres à l'outil),
 *     nommer(donnees, nom)    -> une copie de ces données portant ce nom (aucune autre différence),
 *     lisible(donnees)        -> l'outil sait-il les ouvrir ?,
 *     charger(donnees)        -> boolean : les met à l'écran, ou ne change rien,
 *     empreinte()             -> texte qui change avec le travail, SANS le nom,
 *     vierge()                -> rien à perdre dans un projet jamais enregistré ?,
 *     nouveau()               -> repart d'un projet vierge ; true s'il l'a fait sans recharger la page,
 *     ouvrirFichier()         -> choix d'un fichier ; l'outil appelle ensuite controleur.projetRemplace(),
 *     telecharger()           -> copie .json,
 *     exporter(type)          -> « html » ou « scorm » ; une fois la copie faite, l'outil appelle controleur.exportFait(type),
 *     exports                 : { html: boolean, scorm: boolean }  (false : bouton grisé « Pas encore disponible »),
 *     menu                    : [ { id, libelle, action() } | { id, libelle, lire(), ecrire(coche) } ]  « Propre à <outil> » }
 */
(function (racine) {
  'use strict';

  var NOM_MAX = 120;

  var ETATS = {
    neuf: 'Pas encore enregistré',
    modifie: 'Modifications non enregistrées',
    envoi: 'Enregistrement…',
    ok: '✓ Enregistré',
    'hors-ligne': 'Enregistré, pas encore en ligne',
    deconnecte: 'Déconnecté'
  };

  /** Un nom que la plateforme accepte : une ligne, sans caractère de contrôle, 120 caractères au plus. */
  function nomPropre(texte) {
    return String(texte == null ? '' : texte).replace(/[\u0000-\u001F\u007F]+/g, ' ').trim().slice(0, NOM_MAX).trim();
  }

  function nomCopie(nom) { return nomPropre('Copie de ' + nom); }

  /** Une erreur de SGINFO en phrase simple, avec sa nature. */
  function dire(e) {
    if (e && e.connexion) {
      return { genre: 'connexion', texte: 'Tu n\'es plus connecté à la plateforme. Ton travail est toujours à l\'écran : reconnecte-toi, puis réessaie.' };
    }
    if (e && e.conflit) {
      return { genre: 'conflit', texte: 'Ce projet a été modifié ailleurs (un autre onglet ou un autre poste) depuis que tu l\'as ouvert.' };
    }
    if (e && e.reseau) {
      return { genre: 'reseau', texte: 'La plateforme est injoignable pour le moment. Ton travail est toujours à l\'écran : réessaie dans un moment.' };
    }
    return { genre: 'autre', texte: e && e.message ? e.message : 'Une erreur est survenue.' };
  }

  function dateCourte(iso) {
    var d = new Date(String(iso).replace(' ', 'T'));
    return isNaN(d.getTime()) ? '' : d.toLocaleDateString('fr-FR') + ' à ' + d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  }

  /** La ligne d'une copie figée : une information, jamais une alarme. */
  function texteExport(e) {
    if (!e || !e.le) { return 'Jamais exportée.'; }
    var quand = dateCourte(e.le);
    return 'Dernier export' + (quand ? ' le ' + quand : '') + (e.en_retard ? ' · modifiée depuis' : '') + '.';
  }

  /**
   * La logique, sans page.
   *   sgi : window.SGINFO ; outil : voir en tête de fichier
   *   ui  : { info(texte), erreur(texte), demander({titre, texte, boutons: [{id, libelle, principal}]}) -> Promise<id|null>,
   *           changement(), adresse(id|null) }
   *   options : { plusTard(fonction, ms) } (setTimeout par défaut)
   */
  function creerControleur(sgi, outil, ui, options) {
    var plusTard = (options && options.plusTard) || function (f, ms) { racine.setTimeout(f, ms); };
    var etat = { id: null, modifie: null, publie: true, deconnecte: false, envois: 0 };
    var reference = null;      // ce qui est enregistré : { empreinte, nom }
    var generation = 0;        // change quand le travail devient un autre projet : une réponse arrivée après est ignorée
    var attente = null;        // exercice demandé par l'adresse, pas encore ouvert faute de connexion
    var reglage = null;        // reprise de l'empreinte de référence en attente, juste après une ouverture
    var file = Promise.resolve();   // les écritures passent l'une après l'autre
    var enregistrement = null, duplication = null;   // pour qu'un double clic ne crée pas deux projets

    function signaler() { ui.changement(); }
    function nom() { return nomPropre(outil.lireNom()) || outil.nomDefaut; }

    /** Le projet enregistré diffère-t-il de l'écran ? */
    function aModifie() { return !!etat.id && (!reference || nom() !== reference.nom || outil.empreinte() !== reference.empreinte); }
    /** Quitter ferait-il perdre quelque chose ? (y compris un projet jamais enregistré) */
    function aPerdre() { return etat.id ? aModifie() : !outil.vierge(); }

    function statut() {
      if (etat.envois > 0) { return 'envoi'; }
      if (etat.deconnecte) { return 'deconnecte'; }
      if (!etat.id) { return 'neuf'; }
      if (aModifie()) { return 'modifie'; }
      return etat.publie ? 'ok' : 'hors-ligne';
    }

    function echec(e) {
      var d = dire(e);
      if (d.genre === 'connexion') { etat.deconnecte = true; }
      ui.erreur(d.texte);
      signaler();
      return false;
    }

    function enSerie(travail) {
      var p = file.then(travail);
      file = p.then(function () {}, function () {});
      return p;
    }

    function envoyer(projet, reglages) {
      etat.envois++; signaler();
      var fini = function () { etat.envois--; };
      return sgi.enregistrer(projet, reglages).then(function (r) { fini(); etat.deconnecte = false; return r; },
        function (e) { fini(); signaler(); throw e; });
    }

    function projet(donnees, titre, id, modifie, depuis) {
      var p = {
        outil: outil.id, titre: titre, donnees: donnees,
        version_schema: depuis ? depuis.version_schema : outil.versionSchema,
        outil_version: depuis ? depuis.outil_version : outil.version || ''
      };
      if (id) { p.id = id; p.modifie = modifie; }
      return p;
    }

    /** Ce qui est à l'écran, avec son nom et l'empreinte relevée au même instant. */
    function releve(titre) {
      var donnees = outil.nommer(outil.donner(), titre);
      return { donnees: donnees, titre: titre, empreinte: outil.empreinte() };
    }

    function adopter(r, vu) {
      etat.id = r.id; etat.modifie = r.modifie; etat.publie = r.publie !== false;
      reference = { empreinte: vu.empreinte, nom: vu.titre };
      attente = null;
      ui.adresse(r.id);
    }

    function annoncer(r, texte) {
      if (r.publie === false) { ui.erreur(texte + ' Il n\'est pas encore en ligne : « Enregistrer » réessaie.'); } else { ui.info(texte); }
    }

    function ecrire(ecraser) {
      if (etat.id && !ecraser && etat.publie && !etat.deconnecte && !aModifie()) { ui.info('Déjà enregistré.'); return Promise.resolve(true); }
      var depart = generation, vu = releve(nom());
      return envoyer(projet(vu.donnees, vu.titre, etat.id, etat.modifie), ecraser ? { ecraser: true } : undefined).then(function (r) {
        if (depart !== generation) { ui.info('Enregistré sur ton espace : « ' + vu.titre + ' ».'); return false; }
        adopter(r, vu);
        annoncer(r, 'Enregistré sur ton espace : « ' + vu.titre + ' ».');
        signaler();
        return true;
      }, function (e) {
        if (!(e && e.conflit && !ecraser && depart === generation)) { return echec(e); }
        return ui.demander({
          titre: 'Ce projet a été modifié ailleurs',
          texte: 'Un autre onglet ou un autre poste l\'a enregistré depuis que tu l\'as ouvert. « Remplacer » garde ce qui est à l\'écran ; les 5 dernières versions restent récupérables.',
          boutons: [{ id: 'annuler', libelle: 'Annuler' }, { id: 'ecraser', libelle: 'Remplacer', principal: true }]
        }).then(function (choix) {
          if (choix === 'ecraser' && depart === generation) { return ecrire(true); }
          ui.info('Rien n\'a été enregistré. Rouvre le projet depuis « Mes travaux » pour voir l\'autre version.');
          signaler();
          return false;
        });
      });
    }

    function enregistrer() {
      if (enregistrement && enregistrement.depart === generation) { return enregistrement.promesse; }
      var suivi = { depart: generation };
      suivi.promesse = enSerie(function () { return ecrire(false); });
      var oublier = function () { if (enregistrement === suivi) { enregistrement = null; } };
      suivi.promesse.then(oublier, oublier);
      enregistrement = suivi;
      return suivi.promesse;
    }

    /**
     * Renommer un projet enregistré n'envoie que le nom : on repart de la version enregistrée. Si elle a changé
     * ailleurs, le nom s'y ajoute sans rien perdre, et la date attendue reste l'ancienne. L'écran n'est alors plus
     * la version enregistrée : il compte comme non enregistré, et le prochain « Enregistrer » signalera le conflit.
     */
    function renommer(texte) {
      var nouveau = nomPropre(texte);
      if (!nouveau) { signaler(); return Promise.resolve(false); }
      if (nouveau === nom()) { signaler(); return Promise.resolve(true); }
      outil.ecrireNom(nouveau);
      signaler();
      var depart = generation;
      return enSerie(function () {
        if (depart !== generation || !etat.id) { return true; }   // jamais enregistré : le nom partira avec le projet
        var id = etat.id;
        etat.envois++; signaler();
        return sgi.ouvrir(id).then(function (p) {
          etat.envois--;
          var ailleurs = p.modifie !== etat.modifie;
          return envoyer(projet(outil.nommer(p.donnees, nouveau), nouveau, id, p.modifie, p)).then(function (r) {
            if (depart !== generation) { return true; }
            etat.publie = r.publie !== false;
            if (ailleurs) { reference = null; }
            else { etat.modifie = r.modifie; if (reference) { reference.nom = nouveau; } }
            annoncer(r, ailleurs ? 'Nom enregistré. Ce projet a aussi été modifié ailleurs : « Enregistrer » te demandera quoi garder.'
              : 'Nom enregistré. Le lien élèves ne change pas.');
            signaler();
            return true;
          }, echec);
        }, function (e) { etat.envois--; return echec(e); });
      });
    }

    /** Un nouveau projet « Copie de … » avec ce qui est à l'écran ; l'original garde sa dernière version enregistrée. */
    function dupliquer() {
      if (duplication) { return duplication; }
      duplication = enSerie(function () {
        var depart = generation, vu = releve(nomCopie(nom()));
        return envoyer(projet(vu.donnees, vu.titre, null)).then(function (r) {
          if (depart !== generation) { return false; }
          generation++;
          outil.ecrireNom(vu.titre);
          adopter(r, vu);
          annoncer(r, 'Copie créée : « ' + vu.titre + ' », avec son propre lien. Elle est dans « Sans dossier ».');
          signaler();
          return true;
        }, echec);
      });
      var oublier = function () { duplication = null; };
      duplication.then(oublier, oublier);
      return duplication;
    }

    /** Le travail devient un autre projet (nouveau, fichier ouvert, assistant…) : l'enregistrement suivant en crée un. */
    function projetRemplace() {
      generation++;
      etat.id = null; etat.modifie = null; etat.publie = true;
      reference = null; attente = null;
      ui.adresse(null);
      signaler();
    }

    function ouvrir(id) {
      var depart = generation;
      return sgi.ouvrir(id).then(function (p) {
        if (depart !== generation) { return false; }   // le prof est passé à autre chose entre-temps
        etat.deconnecte = false; attente = null;
        if (!outil.lisible(p.donnees) || !outil.charger(p.donnees)) {
          ui.erreur('Ce projet n\'est pas lisible par ' + outil.nom + '.');
          ui.adresse(null); signaler();
          return false;
        }
        var titre = nomPropre(p.titre) || nom();
        outil.ecrireNom(titre);
        etat.id = p.id; etat.modifie = p.modifie; etat.publie = true;
        reference = { empreinte: outil.empreinte(), nom: titre };
        var charge = generation, ref = reference;
        // L'outil finit parfois de se régler juste après un chargement : l'empreinte de référence est reprise alors,
        // ou dès le premier geste du prof (agit), pour que sa modification ne passe pas pour enregistrée.
        var reprise = reglage = function () {
          if (reglage !== reprise) { return; }
          reglage = null;
          if (charge !== generation || reference !== ref) { return; }
          var vue = outil.empreinte();
          if (vue !== ref.empreinte) { ref.empreinte = vue; signaler(); }
        };
        plusTard(reprise, 900);
        ui.adresse(p.id);
        signaler();
        return true;
      }, function (e) {
        if (depart !== generation) { return false; }
        if (e && (e.connexion || e.reseau)) { attente = id; } else { ui.adresse(null); }
        return echec(e);
      });
    }

    /** Le prof va agir sur la page (à appeler avant que son geste ne change quoi que ce soit). */
    function agit() { if (reglage) { reglage(); } }

    /** Au démarrage : connecté ou non, puis l'exercice demandé par l'adresse. */
    function demarrer(id) {
      if (id) { return ouvrir(id); }
      return sgi.estConnecte().then(function (oui) { etat.deconnecte = !oui; signaler(); return oui; });
    }

    /** Au retour sur l'onglet après « Se reconnecter ». */
    function verifier() {
      if (!etat.deconnecte && !attente) { return Promise.resolve(true); }
      return sgi.liste(outil.id).then(function () {
        etat.deconnecte = false;
        if (attente && !etat.id && outil.vierge()) { return ouvrir(attente); }
        signaler();
        return true;
      }, function () { return false; });
    }

    /** Avant de quitter le travail : vrai si on peut continuer. */
    function quitter() {
      return file.then(function () {
        if (!aPerdre()) { return true; }
        return ui.demander({
          titre: 'Travail non enregistré',
          texte: etat.id ? 'Les modifications de « ' + nom() + ' » ne sont pas enregistrées.' : '« ' + nom() + ' » n\'est pas encore enregistré.',
          boutons: [{ id: 'annuler', libelle: 'Annuler' }, { id: 'sans', libelle: 'Quitter sans enregistrer' },
            { id: 'enregistrer', libelle: 'Enregistrer et quitter', principal: true }]
        }).then(function (choix) {
          if (choix === 'sans') { return true; }
          if (choix === 'enregistrer') { return enregistrer(); }
          return false;
        });
      });
    }

    /** Lien élèves et code iframe de la version enregistrée ; null si pas enregistré ou en cas d'échec. */
    function partage() {
      if (!etat.id) { return Promise.resolve(null); }
      return sgi.publier(etat.id).then(function (p) {
        etat.deconnecte = false;
        if (p.publie) { etat.publie = true; } else { etat.publie = false; }
        signaler();
        return { lien: p.lien, iframe: p.iframe, publie: p.publie };
      }, function (e) { echec(e); return null; });
    }

    /** Dates des dernières copies ({html, scorm}) ; null si elles ne peuvent pas être lues. */
    function dates() {
      var id = etat.id;
      if (!id) { return Promise.resolve(null); }
      return sgi.liste(outil.id).then(function (projets) {
        var p = (projets || []).filter(function (x) { return x.id === id; })[0];
        return p ? (p.exports || {}) : null;
      }, function (e) { if (e && e.connexion) { etat.deconnecte = true; signaler(); } return null; });
    }

    /**
     * Après un export : la plateforme note la date et la version de l'outil. Sans projet enregistré, rien. La date
     * « modifie » n'est donnée que si rien n'est en attente d'enregistrement.
     */
    function exportFait(type) {
      if (!etat.id) { return Promise.resolve(false); }
      var modifie = aModifie() ? undefined : etat.modifie;
      return sgi.exportFait(etat.id, type, modifie, outil.version).then(function () { return true; }, function () { return false; });
    }

    return {
      etat: etat, nom: nom, statut: statut, aModifie: aModifie, aPerdre: aPerdre,
      enregistrer: enregistrer, renommer: renommer, dupliquer: dupliquer, projetRemplace: projetRemplace,
      ouvrir: ouvrir, agit: agit, demarrer: demarrer, verifier: verifier, quitter: quitter, partage: partage, dates: dates, exportFait: exportFait
    };
  }

  /* ───────────── Page : la barre, le menu ⋯, les fenêtres ───────────── */

  // « margin:auto » des fenêtres est répété : une page qui remet toutes les marges à zéro les collerait en haut à gauche.
  var CSS = '.sgb-dlg{margin:auto}.sgb{position:relative;z-index:1950;flex-shrink:0;display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;padding:7px 14px;background:#1d3557;color:#fff;border-bottom:4px solid var(--sgb-couleur,#1d5fa8);font:14px/1.4 "Segoe UI",system-ui,Arial,sans-serif}' +
    '.sgb button,.sgb-dlg button,.sgb-menu a{font:inherit;cursor:pointer;min-height:36px;border-radius:6px;padding:4px 14px}' +
    '.sgb .sgb-b,.sgb .sgb-retour,.sgb .sgb-plus{background:transparent;color:#fff;border:1px solid #8fa6c4}' +
    '.sgb .sgb-principal{background:#fff;color:#1d3557;border:1px solid #fff;font-weight:700}' +
    '.sgb .sgb-plus{min-width:40px;font-size:18px;line-height:1}' +
    '.sgb button:hover{filter:brightness(1.15)}' +
    '.sgb :focus-visible,.sgb-dlg :focus-visible{outline:3px solid #f2a900;outline-offset:2px}' +
    '.sgb-outil{padding:2px 10px;border-radius:99px;background:var(--sgb-couleur,#1d5fa8);border:1px solid #fff;font-size:13px;font-weight:600;white-space:nowrap}' +
    '.sgb-nom{flex:0 1 340px;min-width:150px;min-height:36px;box-sizing:border-box;font:inherit;font-size:17px;font-weight:700;color:#fff;background:#2a466f;border:1px solid #8fa6c4;border-radius:6px;padding:3px 10px;user-select:text}' +
    '.sgb-etat{font-size:13px;font-weight:600;padding:3px 10px;border-radius:6px;background:#ffe8b3;color:#5c3b00}' +
    '.sgb-etat[data-etat="ok"]{background:#d7f0dd;color:#14532d}.sgb-etat[data-etat="envoi"]{background:#e2e8f0;color:#1f2933}' +
    '.sgb-etat[data-etat="deconnecte"]{background:#fde2e1;color:#7f1d1d}' +
    '.sgb a.sgb-connexion{color:#fff;font-weight:600;text-decoration:underline}' +
    '.sgb-pousse{flex:1}' +
    '.sgb-menu{position:absolute;right:14px;top:100%;width:320px;max-width:calc(100vw - 28px);max-height:calc(100vh - 90px);overflow:auto;box-sizing:border-box;background:#fff;color:#1f2933;border:1px solid #b8c2cf;border-radius:10px;box-shadow:0 10px 30px rgba(0,0,0,.3);padding:6px}' +
    '.sgb-menu[hidden],.sgb [hidden],.sgb-dlg [hidden]{display:none!important}' +
    '.sgb .sgb-menu button{display:block;width:100%;text-align:left;background:#fff;color:#1f2933;border:0}' +
    '.sgb .sgb-menu button:hover{background:#e8f1fb;filter:none}' +
    '.sgb-menu label{display:flex;gap:8px;align-items:center;min-height:30px;padding:2px 14px 2px 32px;font-size:13px;cursor:pointer}' +
    '.sgb-titre{border-top:1px solid #d9dee4;margin-top:6px;padding:9px 14px 3px;font-size:12px;font-weight:700;color:#52606d;text-transform:uppercase}' +
    '.sgb-sep{border-top:1px solid #d9dee4;margin:6px 0}' +
    '.sgb-dlg{width:620px;max-width:calc(100vw - 32px);max-height:calc(100vh - 32px);box-sizing:border-box;border:0;border-radius:12px;padding:20px;color:#1f2933;background:#fff;font:15px/1.45 "Segoe UI",system-ui,Arial,sans-serif;user-select:text}' +
    '.sgb-dlg::backdrop{background:rgba(15,23,42,.55)}' +
    '.sgb-dlg h2{margin:0 0 10px;font-size:19px}.sgb-dlg p{margin:6px 0}' +
    '.sgb-dlg button{border:1px solid #1d3557;background:#fff;color:#1d3557;min-height:40px}' +
    '.sgb-dlg button.sgb-principal{background:#1d3557;color:#fff;font-weight:600}' +
    '.sgb-dlg button:disabled{border:1px dashed #6b7785;background:#f1f5f9;color:#475569;cursor:not-allowed}' +
    '.sgb-ligne{display:flex;flex-wrap:wrap;gap:10px;align-items:center;border:1px solid #d9dee4;border-radius:10px;padding:12px 14px;margin-top:10px}' +
    '.sgb-ligne>div:first-child{flex:1 1 240px}.sgb-ligne small{display:block;color:#52606d}' +
    '.sgb-ligne>.sgb-boutons{display:flex;flex-direction:column;gap:8px;min-width:200px}' +
    '.sgb-ligne textarea{flex:1 1 100%;font:12px/1.4 Consolas,monospace;padding:6px;border:1px solid #b8c2cf;border-radius:6px;box-sizing:border-box}' +
    '.sgb-avis{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;background:#ffe8b3;color:#5c3b00;border-radius:10px;padding:10px 14px}' +
    '.sgb-annonce{min-height:1.4em;font-size:14px;font-weight:600;color:#1d3557}' +
    '.sgb-bas{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:10px;margin-top:14px}';

  /**
   * Construit la barre et la pose en tête de page. Rien n'est inséré si la construction échoue.
   *   options : { adresse : la partie « ?… » de l'adresse, avant(controleur) }
   * Renvoie { controleur, annonce(texte), retirer() }.
   */
  function monter(sgi, outil, options) {
    var doc = racine.document, sortie = false, ouverte = null, ids = 0;

    function el(nom, attrs, texte) {
      var e = doc.createElement(nom);
      Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
      if (texte != null) { e.textContent = texte; }
      return e;
    }
    function bouton(classe, texte, action, attrs) {
      var b = el('button', Object.assign({ type: 'button', 'class': classe }, attrs || {}), texte);
      b.addEventListener('click', action);
      return b;
    }

    var style = el('style', {}, CSS);
    var barre = el('header', { 'class': 'sgb', 'aria-label': 'Projet' });
    barre.style.setProperty('--sgb-couleur', outil.couleur);
    var retour = bouton('sgb-retour', '← Mes travaux', function () { partirVers(new URL('mes-travaux.php', new URL(sgi.urlConnexion(), racine.location.href)).href); });
    var champ = el('input', { 'class': 'sgb-nom', type: 'text', maxlength: String(NOM_MAX), 'aria-label': 'Nom du projet', title: 'Cliquer pour renommer (Entrée pour valider, Échap pour annuler)', autocomplete: 'off', spellcheck: 'false' });
    var etiquette = el('span', { 'class': 'sgb-etat', role: 'status' });
    var connexion = el('a', { 'class': 'sgb-connexion', target: '_blank', rel: 'noopener', href: sgi.urlConnexion() }, 'Se reconnecter (nouvel onglet)');
    var garder = bouton('sgb-principal', 'Enregistrer', function () { ctrl.enregistrer(); });
    var partager = bouton('sgb-b', 'Partager', function () { fenetrePartage(); }, { 'aria-haspopup': 'dialog' });
    var plus = bouton('sgb-plus', '⋯', function () { basculerMenu(menu.hidden); }, { 'aria-label': 'Autres actions', title: 'Autres actions', 'aria-expanded': 'false', 'aria-controls': 'sgb-menu' });
    var menu = el('div', { 'class': 'sgb-menu', id: 'sgb-menu' }); menu.hidden = true;
    var message = el('span', { 'class': 'sgb-lecture', role: 'status', style: 'position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)' });
    [retour, el('span', { 'class': 'sgb-outil' }, outil.nom), champ, etiquette, connexion, el('span', { 'class': 'sgb-pousse' }), garder, partager, plus, menu, message]
      .forEach(function (n) { barre.appendChild(n); });
    retour.id = 'sgb-retour'; champ.id = 'sgb-nom'; etiquette.id = 'sgb-etat'; garder.id = 'sgb-enregistrer'; partager.id = 'sgb-partager'; plus.id = 'sgb-plus'; connexion.id = 'sgb-connexion';

    /* ── Menu ⋯ ── */
    var cases = [];
    function entree(id, libelle, action) {
      var b = bouton('', libelle, function () { basculerMenu(false); plus.focus(); action(); }, { id: id });
      menu.appendChild(b);
    }
    entree('sgb-nouveau', 'Nouveau projet', function () { ctrl.quitter().then(function (ok) { if (ok) { sortie = true; ctrl.projetRemplace(); if (outil.nouveau() === true) { sortie = false; } } }); });
    entree('sgb-dupliquer', 'Dupliquer', function () { ctrl.dupliquer(); });
    menu.appendChild(el('div', { 'class': 'sgb-sep' }));
    entree('sgb-ouvrir', 'Ouvrir un fichier…', function () { ctrl.quitter().then(function (ok) { if (ok) { outil.ouvrirFichier(); } }); });
    entree('sgb-telecharger', 'Télécharger une copie (.json)', function () { outil.telecharger(); });
    if (outil.menu && outil.menu.length) { menu.appendChild(el('div', { 'class': 'sgb-titre' }, 'Propre à ' + outil.nom)); }
    (outil.menu || []).forEach(function (m) {
      if (m.action) { entree(m.id, m.libelle, m.action); return; }
      var l = el('label', {}), c = el('input', { type: 'checkbox', id: m.id });
      c.addEventListener('change', function () { m.ecrire(c.checked); });
      l.appendChild(c); l.appendChild(doc.createTextNode(m.libelle)); menu.appendChild(l);
      cases.push(function () { c.checked = !!m.lire(); });
    });

    function basculerMenu(oui) {
      if (oui) { cases.forEach(function (f) { f(); }); }
      menu.hidden = !oui;
      plus.setAttribute('aria-expanded', oui ? 'true' : 'false');
    }

    /* ── Fenêtres ── */
    function fenetre(titre, surFermeture) {
      var d = el('dialog', { 'class': 'sgb-dlg' }), h = el('h2', { id: 'sgb-t' + (++ids) }, titre);
      d.setAttribute('aria-labelledby', h.id);
      d.appendChild(h);
      var avant = doc.activeElement;
      d.addEventListener('close', function () {
        d.remove();
        if (ouverte === d) { ouverte = null; }
        if (avant && avant.focus && doc.contains(avant)) { avant.focus(); }
        if (surFermeture) { surFermeture(); }
      });
      doc.body.appendChild(d);
      return d;
    }

    function demander(q) {
      return new Promise(function (repondre) {
        var precedente = ouverte, reponse = null;
        var d = fenetre(q.titre, function () { ouverte = precedente; repondre(reponse); });
        d.appendChild(el('p', {}, q.texte));
        var bas = el('div', { 'class': 'sgb-bas' }), principal = null;
        q.boutons.forEach(function (b) {
          var x = bouton(b.principal ? 'sgb-principal' : '', b.libelle, function () { reponse = b.id; d.close(); }, { 'data-choix': b.id });
          if (b.principal) { principal = x; }
          bas.appendChild(x);
        });
        d.appendChild(bas);
        ouverte = d; d.showModal();
        if (principal) { principal.focus(); }
      });
    }

    var rafraichirPartage = null;
    function fenetrePartage() {
      basculerMenu(false);
      if (ouverte) { return; }
      var d = fenetre('Partager « ' + ctrl.nom() + ' »', function () { rafraichirPartage = null; });
      var avis = el('div', { 'class': 'sgb-avis' });
      avis.appendChild(el('span', {}, 'Des modifications ne sont pas enregistrées.'));
      avis.appendChild(bouton('sgb-principal', 'Enregistrer', function () { ctrl.enregistrer(); }, { id: 'sgb-p-enregistrer' }));
      d.appendChild(avis);

      function ligne(titre, sousTitre) {
        var l = el('div', { 'class': 'sgb-ligne' }), g = el('div'), s = el('small', {}, sousTitre), b = el('div', { 'class': 'sgb-boutons' });
        g.appendChild(el('strong', {}, titre)); g.appendChild(s); l.appendChild(g); l.appendChild(b); d.appendChild(l);
        return { ligne: l, texte: s, boutons: b };
      }
      var secours = el('textarea', { readonly: 'readonly', rows: '3', id: 'sgb-p-secours' }); secours.hidden = true;
      var liens = null, demande = null;   // lien et iframe de la version enregistrée, lus d'avance pour copier au clic
      function copier(cle, fait) {
        if (!liens) { return; }
        if (!liens.publie) { annonce('Pas encore en ligne : « Enregistrer » réessaie.'); }
        var texte = liens[cle];
        var secourir = function () {
          secours.hidden = false; secours.value = texte; secours.setAttribute('aria-label', fait); secours.focus(); secours.select();
          annonce('La copie automatique est refusée : le texte est sélectionné, copie-le avec Ctrl+C.');
        };
        try { racine.navigator.clipboard.writeText(texte).then(function () { annonce(fait + (liens.publie ? '' : ' (pas encore en ligne)')); }, secourir); }
        catch (e) { secourir(); }
      }
      var iframe = ligne('Intégrer en iframe', 'Toujours à jour : montre la version enregistrée.');
      var bCode = bouton('sgb-principal', 'Copier l\'iframe', function () { copier('iframe', 'Code iframe copié.'); }, { id: 'sgb-p-iframe' });
      var bLien = bouton('', 'Copier le lien élèves', function () { copier('lien', 'Lien élèves copié.'); }, { id: 'sgb-p-lien' });
      var bAvant = bouton('sgb-principal', 'Enregistrer pour obtenir l\'iframe', function () { ctrl.enregistrer(); }, { id: 'sgb-p-avant' });
      [bAvant, bCode, bLien].forEach(function (b) { iframe.boutons.appendChild(b); });
      iframe.ligne.appendChild(secours);

      var copies = {};
      [['html', 'Page HTML', 'Télécharger le HTML'], ['scorm', 'Paquet SCORM (Moodle, Élea)', 'Télécharger le SCORM']].forEach(function (c) {
        var l = ligne(c[1], 'Copie figée.'), dispo = outil.exports[c[0]];
        var b = bouton('sgb-principal', c[2], function () { annonce(''); outil.exporter(c[0]); }, { id: 'sgb-p-' + c[0] });
        if (!dispo) { b.disabled = true; l.texte.textContent = 'Pas encore disponible.'; }
        l.boutons.appendChild(b);
        copies[c[0]] = l.texte;
      });
      var dit = el('p', { 'class': 'sgb-annonce', role: 'status', id: 'sgb-p-annonce' });
      d.appendChild(dit);
      var bas = el('div', { 'class': 'sgb-bas' }), fermer = bouton('', 'Fermer', function () { d.close(); }, { id: 'sgb-p-fermer' });
      bas.appendChild(fermer); d.appendChild(bas);

      var vu = null;
      function lireDates() {
        ctrl.dates().then(function (e) {
          Object.keys(copies).forEach(function (t) {
            if (outil.exports[t]) { copies[t].textContent = 'Copie figée.' + (e ? ' ' + texteExport(e[t]) : ''); }
          });
        });
      }
      rafraichirPartage = {
        annonce: function (t) { dit.textContent = t; },
        etat: function () {
          var id = ctrl.etat.id, modifie = ctrl.aModifie(), envoi = ctrl.etat.envois > 0;
          avis.hidden = !modifie;
          bAvant.hidden = !!id; bCode.hidden = bLien.hidden = !id;
          bCode.disabled = bLien.disabled = !liens || envoi;
          var cle = id + '|' + ctrl.etat.modifie + '|' + ctrl.etat.publie;
          if (id && !envoi && cle !== vu) {
            vu = cle; lireDates();
            var tour = demande = ctrl.partage();
            tour.then(function (p) {
              if (demande !== tour) { return; }
              liens = p; bCode.disabled = bLien.disabled = !p;
              vu = id + '|' + ctrl.etat.modifie + '|' + ctrl.etat.publie;
            });
          }
          // Le bouton actif au clavier a pu disparaître (enregistrement) : le focus reste dans la fenêtre.
          if (!d.contains(doc.activeElement) || doc.activeElement.closest('[hidden]')) { fermer.focus(); }
        },
        dates: lireDates
      };
      ouverte = d; d.showModal();
      rafraichirPartage.etat();
      (ctrl.etat.id ? bCode : bAvant).focus();
      if (doc.activeElement.disabled || !d.contains(doc.activeElement)) { fermer.focus(); }
    }

    function annonce(texte) {
      if (rafraichirPartage) { rafraichirPartage.annonce(texte); } else { message.textContent = texte; }
    }

    /* ── Contrôleur ── */
    var etatAffiche = '';
    function afficher() {
      var s = ctrl.statut();
      if (s !== etatAffiche) { etatAffiche = s; etiquette.textContent = ETATS[s]; etiquette.setAttribute('data-etat', s); }
      connexion.hidden = !ctrl.etat.deconnecte;
      if (doc.activeElement !== champ && champ.value !== ctrl.nom()) { champ.value = ctrl.nom(); }
      if (rafraichirPartage) { rafraichirPartage.etat(); }
    }
    var prevu = false;
    function bientot() { if (!prevu) { prevu = true; racine.setTimeout(function () { prevu = false; afficher(); }, 120); } }

    var ui = {
      info: function (t) { options.notifier(t, 'ok'); annonce(t); },
      erreur: function (t) { options.notifier(t, 'err'); annonce(t); },
      demander: demander,
      changement: function () { if (ctrl) { afficher(); } },
      adresse: function (id) {
        var u = new URL(racine.location.href);
        if (id) { u.searchParams.set('exercice', id); } else if (u.searchParams.has('exercice')) { u.searchParams.delete('exercice'); } else { return; }
        racine.history.replaceState(null, '', u.pathname + u.search + u.hash);
      }
    };
    var ctrl = null;
    var demandee = new URLSearchParams(racine.location.search).get('exercice');
    ctrl = creerControleur(sgi, outil, ui);

    function partirVers(url) { ctrl.quitter().then(function (ok) { if (ok) { sortie = true; racine.location.assign(url); } }); }

    /* ── Nom ── */
    var annule = false;
    champ.addEventListener('blur', function () {
      if (!annule && champ.value !== ctrl.nom()) { ctrl.renommer(champ.value); }
      annule = false; champ.value = ctrl.nom();
    });

    /* ── Clavier : tant que le focus est dans la barre ou dans une de ses fenêtres, l'outil ne reçoit aucune touche
       (Suppr, Ctrl+Z… agiraient sur le travail). Les touches de la barre sont donc toutes traitées ici. ── */
    function clavier(e) {
      var dedans = !!ouverte || barre.contains(e.target);
      if (!dedans) { return; }
      e.stopPropagation();
      if (e.target === champ && e.key === 'Enter') { e.preventDefault(); champ.blur(); }
      else if (e.target === champ && e.key === 'Escape') { e.preventDefault(); annule = true; champ.value = ctrl.nom(); champ.blur(); }
      else if (!ouverte && e.key === 'Escape' && !menu.hidden) { e.preventDefault(); basculerMenu(false); plus.focus(); }
    }
    function dehors(e) { if (!menu.hidden && !menu.contains(e.target) && e.target !== plus) { basculerMenu(false); } }
    function quitteLeMenu(e) { if (!menu.hidden && e.relatedTarget && !menu.contains(e.relatedTarget) && e.relatedTarget !== plus) { basculerMenu(false); } }
    function revenu() { ctrl.verifier(); }

    var SIGNES = ['input', 'change', 'mouseup', 'keyup', 'drop'], ronde = null;
    // Début d'un geste, vu avant la page elle-même (phase de capture sur la fenêtre)
    var GESTES = ['pointerdown', 'keydown', 'click', 'beforeinput', 'drop'];
    function geste() { if (ctrl) { ctrl.agit(); } }
    function retirer() {
      racine.clearInterval(ronde);
      GESTES.forEach(function (n) { racine.removeEventListener(n, geste, true); });
      racine.removeEventListener('keydown', clavier, true);
      racine.removeEventListener('focus', revenu);
      doc.removeEventListener('mousedown', dehors, true);
      SIGNES.forEach(function (n) { doc.removeEventListener(n, bientot, true); });
      barre.remove(); style.remove();
    }
    menu.addEventListener('focusout', quitteLeMenu);
    try {
      afficher();   // l'outil répond-il ? (nom, empreinte) : sinon rien n'est posé
      doc.head.appendChild(style);
      doc.body.insertBefore(barre, doc.body.firstChild);
      GESTES.forEach(function (n) { racine.addEventListener(n, geste, true); });
      racine.addEventListener('keydown', clavier, true);
      racine.addEventListener('focus', revenu);
      doc.addEventListener('mousedown', dehors, true);
      SIGNES.forEach(function (n) { doc.addEventListener(n, bientot, true); });
      ronde = racine.setInterval(function () { if (!doc.hidden) { afficher(); } }, 1000);
    } catch (e) { retirer(); throw e; }

    return {
      controleur: ctrl,
      annonce: annonce,
      demarrer: function () { return ctrl.demarrer(demandee); },
      /** La fermeture de l'onglet doit-elle alerter ? (une seule alerte, et aucune après « Quitter ») */
      alerter: function () { return !sortie && ctrl.aPerdre(); },
      exportFait: function (type) {
        var texte = type === 'scorm' ? 'Paquet SCORM téléchargé.' : 'Page HTML téléchargée.';
        annonce(texte);
        return ctrl.exportFait(type).then(function () { if (rafraichirPartage) { rafraichirPartage.dates(); } });
      },
      retirer: retirer
    };
  }

  var API = { ETATS: ETATS, NOM_MAX: NOM_MAX, nomPropre: nomPropre, nomCopie: nomCopie, dire: dire, texteExport: texteExport,
    creerControleur: creerControleur, monter: monter };
  racine.SGBarre = API;
  if (typeof module !== 'undefined' && module.exports) { module.exports = API; }
})(typeof window !== 'undefined' ? window : globalThis);
