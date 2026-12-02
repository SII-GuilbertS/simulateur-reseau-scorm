/*
 * Page élève sur le lecteur de la plateforme (dist/eleve.html) : lecture seule, aucun compte, aucune donnée enregistrée
 * sur la plateforme. L'adresse est <lecteur>/reseau/?exercice=<id> ; l'exercice est le fichier exercices/<id>.json posé à
 * côté de la page (le scénario .json de l'outil, tel quel).
 * tools/build_plateforme.py ajoute ce fichier en fin de page, comme le fait l'export HTML : il pose STARTER_NETWORK,
 * ACTIVITY_CONFIG et SESSION_KEY avant l'événement « load » du gabarit élève.
 *
 * La lecture est synchrone (petit fichier du même site) pour que le réseau de départ soit en place avant l'ouverture.
 * La sauvegarde locale de l'élève (reprise de son travail) est rangée sous une clé qui change quand l'exercice change :
 * un exercice modifié par le prof repart du réseau de départ, sans reprendre un travail fait sur l'ancienne version.
 */
(function (racine) {
  'use strict';

  /** L'identifiant lu dans l'adresse (?exercice=…), ou null s'il est absent ou de forme douteuse. */
  function idExercice(recherche) {
    var id = new URLSearchParams(recherche || '').get('exercice');
    return id && /^[0-9A-Za-z_-]{1,64}$/.test(id) ? id : null;
  }

  /** Petite empreinte du texte de l'exercice (djb2), pour distinguer deux versions du même exercice. */
  function empreinte(texte) {
    var h = 5381;
    for (var i = 0; i < texte.length; i++) { h = ((h << 5) + h + texte.charCodeAt(i)) | 0; }
    return (h >>> 0).toString(36);
  }

  function cleSession(id, texte) { return 'sim_reseau_exercice_' + id + '_' + empreinte(texte); }

  /** Ce que la page élève reçoit d'un scénario : réseau de départ et activité, comme l'export HTML les pose. */
  function preparer(scenario, compterObjectifs) {
    var net = scenario && scenario.network, cfg = scenario && scenario.activity;
    if (!net || typeof net !== 'object' || !cfg || typeof cfg !== 'object') { return null; }
    var starter = net.devs && Object.keys(net.devs).length > 0
      ? { devs: net.devs, links: net.links, nid: net.nid, frames: net.frames, texts: net.texts } : null;
    return { starter: starter, activite: compterObjectifs(cfg) > 0 ? cfg : null };
  }

  /** Message à la place de la page quand l'exercice ne peut pas s'ouvrir. */
  function messageErreur(cause) {
    return cause === 'absent'
      ? 'Il manque l\'identifiant de l\'exercice dans le lien. Demande le lien complet à ton professeur.'
      : 'Cet exercice est introuvable. Le lien n\'est peut-être plus valable : demande-le à nouveau à ton professeur.';
  }

  function afficherErreur(doc, texte) {
    doc.open();
    doc.write('<!DOCTYPE html><html lang="fr"><meta charset="utf-8"><title>Atelier Réseau</title>' +
      '<body style="font-family:Segoe UI,Arial,sans-serif;max-width:34em;margin:15vh auto;padding:0 1em;color:#2d3748">' +
      '<h1 style="font-size:1.3em">Atelier Réseau</h1><p></p></body>');
    doc.close();
    var p = doc.querySelector('p'); if (p) { p.textContent = texte; }
  }

  /** Lit exercices/<id>.json à côté de la page ; renvoie le texte, ou null. */
  function lire(id, base, xhr) {
    try {
      var r = xhr || new racine.XMLHttpRequest();
      r.open('GET', new URL('exercices/' + encodeURIComponent(id) + '.json', base).href + '?v=' + Date.now(), false);
      r.send(null);
      return r.status === 200 ? r.responseText : null;
    } catch (e) { return null; }
  }

  function demarrer() {
    var id = idExercice(racine.location.search);
    if (!id) { afficherErreur(racine.document, messageErreur('absent')); return false; }
    var texte = lire(id, racine.location.href);
    var scenario = null;
    try { scenario = texte ? JSON.parse(texte) : null; } catch (e) { scenario = null; }
    var p = preparer(scenario, function (cfg) { return typeof racine.scoredObjectives === 'function' ? racine.scoredObjectives(cfg).length : 0; });
    if (!p) { afficherErreur(racine.document, messageErreur('introuvable')); return false; }
    racine.STARTER_NETWORK = p.starter;
    racine.ACTIVITY_CONFIG = p.activite;
    racine.SESSION_KEY = cleSession(id, texte);
    return true;
  }

  var API = { idExercice: idExercice, empreinte: empreinte, cleSession: cleSession, preparer: preparer, messageErreur: messageErreur, lire: lire, demarrer: demarrer };
  racine.LecteurReseau = API;
  if (typeof module !== 'undefined' && module.exports) { module.exports = API; }
  else if (racine.document && !racine.__TEST_LECTEUR) { demarrer(); }
})(typeof window !== 'undefined' ? window : globalThis);
