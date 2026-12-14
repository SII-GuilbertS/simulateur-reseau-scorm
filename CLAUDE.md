# CLAUDE.md

Ce fichier documente l'architecture du projet pour les futures sessions Claude Code.

## Qu'est-ce que c'est

Simulateur réseau IPv4 pédagogique au format SCORM. Un enseignant conçoit une topologie réseau
(appareils, câblage, adressage IP, WiFi, services) dans un outil auteur, définit des objectifs
évalués et des pannes à diagnostiquer, puis exporte un package SCORM 1.2 ou un fichier HTML
standalone utilisable directement dans un navigateur ou via un LMS (Moodle...).

Stack : HTML/JS vanilla (aucune dépendance, aucun build tool côté navigateur), Python pour le
pipeline de build/validation, Node.js pour les tests.

## Fichier principal : `scorm-builder.html`

Fichier HTML standalone (~435k) qui contient à la fois l'outil auteur (enseignant) et le moteur
de simulation embarqué pour l'élève. Il combine quatre parties :

1. **Bloc SIM-ENGINE** (`SIM-ENGINE-START` … `SIM-ENGINE-END`, marqué `NE PAS MODIFIER`) —
   copie générée automatiquement de `src/net-core.js` (cœur réseau) puis de `src/sim-ui.js`
   (interface), séparés par le marqueur `NET-CORE-END`, utilisée par le JS du builder.
2. **`var STUDENT_TEMPLATE`** — le template élève complet, encodé en base64 inline. Décodé, il
   contient les trois fichiers de `src/` combinés (le placeholder `/* __JS__ */` de
   `template-skeleton.html` reçoit `net-core.js` + `sim-ui.js` + `template-extra.js`).
3. **JS du builder lui-même** — `EvalModule` (objectifs pédagogiques, score, pannes) et
   `GenModule` (export SCORM .zip / HTML standalone, génération d'énoncé imprimable et de son corrigé,
   import/export de scénarios JSON), plus les surcharges builder (copier/coller,
   drag & drop de la topologie, etc.).
4. **Bloc WIZARD** (`WIZARD-START` … `WIZARD-END`, dans le JS du builder, maintenu à la main) —
   `ActivityWizard` : modèles de l'assistant « ✨ Nouvelle activité » (type × thème × difficulté),
   variantes (« 🔀 Variante » : exigence, pannes déplacées, retirées ou ajoutées) et contrôle d'une
   activité (`audit` : score à l'ouverture, sans réparer, objectifs atteignables). Sans interface :
   `tests/sim-tests.js` l'extrait par ses marqueurs. Juste après, `WizardUI` gère les deux fenêtres.
   Un modèle ajouté doit respecter les règles des scénarios (voir plus bas) : les tests le vérifient.

**Trois vues du schéma (barre d'en-tête du builder ; noms affichés : Conception, Départ élève, Test)** — `BUILDER_VIEW` : **Corrigé** (réseau qui
fonctionne ; le professeur y règle tout et peut y tester, terminal et navigateur compris, mais rien ne s'y
gagne), **Départ élève** (copie du corrigé + pannes, lecture seule, pastilles de panne P1, P2…) et
**Essai** (même copie, le professeur joue l'élève : terminal, réparations, score réel, règles de l'élève).
`setBuilderView` met le corrigé de côté dans `VIEW_SNAP` et le rétablit au retour ; `SimModule.getState()`
renvoie toujours le corrigé, et `ensureCorrige()` ramène au corrigé avant l'évaluation, les exports, l'import,
l'enregistrement et l'assistant : aucun export ne part d'une copie. Le moteur partagé n'a qu'un point
d'accroche (`deskView` dans `src/sim-ui.js`, qui lit `BUILDER_VIEW` ; chez l'élève il vaut toujours « essai »).
`readOnly()` en découle (vue Départ élève) : ni glisser, ni dépôt, ni suppression, fiche aux champs figés
(`propsLock`), palette grisée (`palLock`). En vue Corrigé, il n'y a pas de score : l'en-tête (`#hdr-score`,
`ctlPill`) dit si le corrigé réalise tous les objectifs (« ✅ Corrigé complet », « ⚠️ Corrigé : N objectifs non
réalisés », « · N à vérifier en Essai » pour ce que l'élève doit construire), et un clic ouvre le tableau
« Contrôle du corrigé » (`ctlReviewHTML`) : pour chaque objectif, son état dans le corrigé et au départ de l'élève.
Le calcul est `ActivityWizard.review` (bloc WIZARD, sans interface, testé) : les objectifs dynamiques y sont
rejoués sans terminal (`play`, depuis le poste imposé ou depuis chaque poste s'il est au choix), avec la raison
de l'échec et les pannes qui les cassent ; « ▶ Voir dans le terminal » rejoue la commande dans le bureau
(`ctlShowRun`). Le contrôle signale aussi les pannes qui n'agissent pas sur le réseau de l'élève
(`faultProblem` : valeur de panne identique au corrigé, service déjà arrêté, câble absent, appareil inconnu ou
« à ajouter par l'élève ») : section « Pannes à revoir », pastille « ⚠️ Corrigé : N pannes à revoir », et
`audit` les compte comme des problèmes. Les objectifs statiques sont évalués avant les commandes, et le rejeu
d'une demande DHCP rend son adresse à un poste qui en avait une. `checkDynamicObjective` n'y enregistre rien : les fenêtres du terminal
et du navigateur y portent la mention « non comptabilisé » (`deskUncounted`). L'essai est mis de côté dans `ESSAI_SNAP` quand on
le quitte et repris au retour tant que `essaiKey()` (réseau corrigé normalisé sans positions, objectifs et
pannes) n'a pas changé ; sinon il repart de zéro avec un message, comme avec « Recommencer l'essai ».

**Appareil « à ajouter par l'élève »** (`toAdd`) — en vue Corrigé, la fiche d'un appareil porte la case
« ➕ À ajouter par l'élève » (`setToAdd`, builder ; pastille verte « + » sur le schéma). L'appareil reste dans le
corrigé, avec ses câbles et ses réglages, et part dans les exports ; il est retiré du réseau de l'élève à
l'ouverture par `removeToAdd()` (`src/net-core.js`), appelé avant `applyFaults` : chez l'élève
(`loadFromSession`, `clearAll`), dans les vues Départ élève et Essai, et dans les contrôles (`studentStartResults`,
`withNetwork(…, start)` de l'assistant). `startDevIds()` ne le compte pas parmi les appareils de départ ; dans le
builder, vue Corrigé, `START_DEV_IDS` reste vide et une surcharge de `startDevIds` renvoie les appareils affichés
hors « à ajouter ». L'énoncé de l'élève ne le montre pas, le corrigé imprimable si. Les boutons « Figer le
départ » et « Réinitialiser » (`freezeStart`, `resetToStart`, `START_SNAP`) sont supprimés : ils ne définissaient
pas ce que reçoit l'élève. Les modèles « Construction » de l'assistant (poste, et Tablette en WiFi) et les scénarios `reseau-college` et
`reseau-lycee` posent ce poste avec la case : leur corrigé se vérifie en entier, sauf l'enregistrement DNS d'un
serveur (pas de case pour un enregistrement : il reste « à vérifier en Test »). L'ancienne forme (poste absent du réseau,
objectif « à vérifier en Test ») reste prise en charge par le moteur et le builder.

**Ouverture et fermeture** — le builder s'ouvre toujours vierge (plus de reprise automatique ; l'ancienne
clé `sim_reseau_v2_builder` du navigateur est effacée) : le travail se reprend par « 📂 Ouvrir ». Un
`beforeunload` prévient si le travail a changé depuis le dernier scénario ouvert ou enregistré
(`hasUnsavedWork()` : empreinte `workFingerprint()` comparée à `SAVED_FP`, posée par `markSaved()` à l'ouverture
d'un fichier et à l'export du scénario ; l'export SCORM, HTML ou énoncé ne compte pas comme enregistrement).

**Pannes notées comme des objectifs** — une panne porte ses points (`points`), un libellé facultatif pour l'élève
(`studentLabel`) et la condition de sa réparation (`goal` : check, params, label, hint), posée par
`syncFaultGoals` (builder, appelé par `getConfig`, vue Corrigé seulement) d'après les valeurs du réseau corrigé
(`repairSpec`). Sur un poste en DHCP, la réparation d'une adresse se mesure sur le réseau (`192.168.1.*`, `_repairIP`) et non sur l'adresse exacte, que le serveur peut rendre différente. **Aucun objectif n'est ajouté à la liste** : le moteur (`scoredObjectives`, `faultGoal` dans
`src/net-core.js`) tire de chaque panne notée un objectif « virtuel » (id `flt:<id>`) au moment d'évaluer et de noter,
rangé à la place de la panne dans `evalOrder`. Builder et élève passent par `scoredObjectives(cfg)` pour la liste,
le score, SCORM, l'énoncé et le contrôle de l'assistant ; `cfg.objectives` ne contient que les objectifs écrits par
le professeur. Un objectif de réparation écrit à la main (`FAULT_REPAIR_CHECKS` : même type de contrôle, sur un
appareil de la panne) fait foi et la panne n'est pas notée en plus (pas de double comptage) : c'est le cas des
scénarios fournis et de l'assistant. Les tests de validation (ping…) restent manuels. Un scénario sans `points`
sur ses pannes se comporte comme avant.

**Interface du builder** : une seule barre (menu ☰, vues, pastille d'état), le schéma, et le bandeau du bas dont
l'onglet « 🎯 Évaluation » (vue Corrigé seulement) porte l'activité, les objectifs et les pannes. Voir « Refonte de
l'interface » plus bas. L'export est dans le menu ☰ (fenêtre « Options d'export »).

## Règle critique : ne jamais éditer le bloc SIM-ENGINE à la main

Le bloc SIM-ENGINE dans `scorm-builder.html` et le contenu embarqué dans `STUDENT_TEMPLATE` sont
tous les deux **générés automatiquement**. Ne jamais les éditer directement dans
`scorm-builder.html`.

Workflow correct pour modifier le moteur de simulation :

```bash
# 1. Éditer src/net-core.js ou src/sim-ui.js (et/ou src/template-extra.js, src/template-skeleton.html si besoin)
# 2. Régénérer scorm-builder.html
python3 tools/build.py --rebuild
# 3. Vérifier les tests
node tests/sim-tests.js
```

### Cœur réseau et interface

Le moteur est en deux fichiers, assemblés dans cet ordre. `src/net-core.js` contient le modèle
(`S`, `mkDev`, `linkCheck`, `applyNetworkData`), la simulation (`simPing`, `simDNS`, `simHTTP`,
`simDHCP`, routage), l'évaluation et les pannes ; il ne touche jamais la page : ni `document`, ni
`window`, ni minuterie, ni `notif`/`addLog`/`render`. `src/sim-ui.js` contient tout le reste. Une
fonction du cœur renvoie un résultat (`{ok, msg}`, message, tableau) et c'est l'interface qui
l'affiche : `addLink` (interface) appelle `linkCheck` (cœur) puis `notif`. La suite « Cœur réseau
isolé » exécute le cœur seul dans un contexte vide, sur les 4 scénarios, et échoue s'il nomme le
navigateur ou une fonction de l'interface. Une nouvelle règle de réseau ou d'évaluation va dans
`net-core.js`.

`tools/build.py` sait aussi tourner en mode audit seul (`python3 tools/build.py`, dry-run) ou
réparation ciblée (`--fix`) via une liste de checks codés en dur — mais pour toute modification
volontaire du moteur, `--rebuild` est la bonne commande, pas `--fix`.

Le JS du builder suit le bloc SIM-ENGINE dans le même `<script>` : une fonction qu'il redéfinit
remplace celle du moteur. Ne jamais y recopier une fonction du moteur. Une surcharge voulue porte,
sur la ligne précédente, le marqueur `/* override builder: nomDeLaFonction */` ; un test échoue sinon,
ou si le builder définit deux fois la même fonction.

`tools/validate.py` est un check pré-commit complémentaire : il extrait le JS du builder et du
template décodé, vérifie leur syntaxe (`node --check`), l'absence de résidus d'anciennes
fonctionnalités (ex. système de badges retiré), et la présence de fonctions critiques attendues
dans chaque partie.

## Import d'un projet Filius (`.fls`)

« 📂 Ouvrir » accepte aussi un `.fls`. Deux blocs maintenus à la main dans le JS du builder, après `WizardUI` :
**FILIUS** (`FILIUS-START` … `FILIUS-END`, `FiliusImport.fromXML(xml, titre)`, sans interface, extrait par
`tests/sim-tests.js`) puis `FiliusUI` (lecture de l'archive par JSZip, fenêtre `#fl-ovl` : « Repris » et « À
vérifier », rien n'est remplacé avant « Importer » ; ensuite `markUnsaved()` et `projectReplaced()`, pour que la plateforme
n'écrase pas l'exercice ouvert).

Un `.fls` est un ZIP contenant `projekt/konfiguration.xml`, écrit par `java.beans.XMLEncoder` : une chaîne de
version puis les listes `GUIKnotenItem` (appareils), `GUIKabelItem` (liaisons) et `GUIDocuItem` (cadres et textes).
Il ne contient ni objectifs ni pannes : l'activité importée est vide. Le bloc a son propre lecteur XML (le même
dans Chrome et dans Node) et interprète les instructions de XMLEncoder. Pièges, tous couverts par
`tests/fixtures/filius-demo.xml` (écrit à la main) :
- les valeurs par défaut ne sont pas écrites (interface en 192.168.0.10/24, WAN d'une box en 42.0.0.10/8) ;
- des valeurs par défaut lues sur un objet sont réutilisées ailleurs par référence (`defaultValue` : `iconTextGap`,
  port 53 d'un serveur DNS…, y compris comme coordonnée) ;
- trois écritures des positions selon la version de Java (arguments du constructeur, `getField`, instructions
  imbriquées dans une référence).

Correspondances : ordinateur avec service web, DNS ou DHCP → serveur ; Gateway → box ; modem → switch ; liaison
sans fil vers un switch → câble ; la passerelle d'un routeur → route par défaut ; pages web → texte (`htmlMode`
faux : rien du HTML du fichier n'est affiché ni exécuté ; le reprendre en Mode HTML, affiché sans script depuis
la version 2.4.0, reste possible) ; noms débarrassés des
caractères HTML. Les postes en DHCP demandent une adresse à l'import (`settle`) ; les positions sont écartées
(`spread`). Ce qui n'est pas repris est listé dans le rapport (table `NOTES`) : toute nouvelle limite s'y ajoute.

Le lecteur a été essayé sur 12 des 18 exemples du dépôt Filius (`beispiele/`, sous GPL : ne pas les copier dans le
projet, ni de code de Filius). Écarts du moteur constatés sur ces exemples, voir `TODO.md`.

## Tests : `node tests/sim-tests.js` → doit afficher 471/471

Suite de 471 tests Node.js, exécutée sans navigateur via un sandbox
`vm.createContext()` qui extrait le JS directement de `scorm-builder.html` (pas de
`src/` directement — donc **toujours rebuild avant de tester** un changement du moteur).

Couverture : fonctions réseau de base (`ip2n`, `isValidUserIP`, `isValidUserMask`, `sameNet`,
`netAddr`, `isRouter`, `lanSeg`, `cablePath`, `devByIP`...), simulation applicative (`simPing`
LAN/WiFi/routé/internet, `simDNS`, `simHTTP`, `simDHCP`), routage (`getRoutingTable`, `autoRoute`
— RIP propagé avec route par défaut ; pont de la box entre WiFi et LAN câblé, WAN exclu ; `simPing` suit les tables à l'aller et au retour, NAT vers
Internet, adresses inconnues privées ou publiques), évaluation (`checkObjectiveStatic` : 10 types statiques, adresses en plage ou
joker, références `{Appareil}`, passerelle cohérente, plan d'adressage (`addressPlan`), `checkDynamicObjective` : 4 types dynamiques, objectifs perdus quand la configuration casse,
contrainte affichée à l'élève), connexion WiFi (SSID et mot de passe du
terminal, `wifiLinkUp`, `wifiProblem`), mode panne (`applyFaults` : 8 types, formats plat
et imbriqué), commandes élève jusqu'à la validation des objectifs, score, SCORM avec un LMS simulé,
sauvegarde et reprise, fichier ou session abîmés refusés avant de remplacer le réseau (`networkDataProblem`),
sauvegarde refusée par le LMS signalée, sauvegarde temporisée (une minuterie, un envoi seulement si le réseau a changé), annuler et rétablir (appareil supprimé retrouvé, pas groupés, pas sans effet sautés, lecture seule), cœur réseau exécuté seul sans navigateur (`linkCheck`, scénarios chargés, évalués et mis en panne), et pour chaque fichier de `scenarios/` : cohérence, ordre de la liste complet, score de 0 à l'ouverture, score
de 100 une fois le réseau corrigé, score sous le seuil tant que les pannes ne sont pas réparées. Le contrôle du corrigé (`ActivityWizard.review` : corrigé complet ou non, commandes rejouées, poste au choix, poste à ajouter) a sa suite, comme les pannes sans effet et le rejeu du DHCP (bail conservé à la redemande), et comme l'appareil « à ajouter par l'élève » (retiré à l'ouverture avec ses câbles, ajouté et validé par l'élève, contrôle du corrigé, poste oublié dans le réseau de départ). Les mêmes règles sont vérifiées sur chaque
modèle de l'assistant « Nouvelle activité » (36 combinaisons : 3 types × 3 thèmes × 3 difficultés, plus le type « Réseau Internet » × 3 thèmes propres × 3 difficultés ; 3 tirages) et sur chaque variante des
4 scénarios. L'import Filius a sa suite (lecture du XML, correspondances, réseau importé qui fonctionne, rapport,
fichiers refusés). Non couverts : rendu de l'interface et `EvalModule`/`GenModule` du builder (exports).

Les règles d'évaluation sont dans `src/net-core.js`, partagées par le builder et l'élève
(`checkObjectiveStatic`, `evaluateObjectives`, `recordDynamicEvent`). Un objectif n'est acquis que
tant que sa condition reste vraie : les objectifs dynamiques gardent la commande qui les a validés
(`ACTIVITY_PROOFS`) et la rejouent à chaque modification du réseau. `checkAllObjectives` et
`checkDynamicObjective` restent définis deux fois, dans `src/template-extra.js` et dans le JS du
builder, mais ne font qu'appeler ces fonctions puis afficher le résultat. Dans le builder, la vue
Corrigé ne marque aucun point : son `checkAllObjectives` affiche le score de l'élève à l'ouverture
(`studentStartResults(net, cfg, true)` : objectifs statiques vrais une fois les pannes appliquées, 0 pour
une activité bien construite) et son `checkDynamicObjective` ignore les commandes. Les points se gagnent
en vue Essai, avec les règles de l'élève. L'ancien mécanisme `BUILDER_TOUCHED` (réparation faite par le
professeur dans le corrigé) n'existe plus.

Le hook local `.git/hooks/pre-commit` (non versionné) exige le nombre exact de tests : si ce nombre
change, mettre à jour le hook en plus de cette documentation.

**À lancer après chaque modification du moteur.**

## Tests navigateur : `npm --prefix tests/e2e test` → 104 tests (85 du builder, 19 de la plateforme)

Suite Playwright dans `tests/e2e/` (`npm --prefix tests/e2e ci` la première fois), avec le Chrome du
poste. Elle couvre ce que `sim-tests.js` n'exécute pas : import et export depuis l'interface du builder,
score de départ des 4 scénarios, l'objectif `nslookup` validé depuis le terminal du builder,
l'éditeur d'adresse et de contrainte d'un objectif jusqu'à l'affichage chez l'élève, la cible
d'un ping désignée par un appareil et l'alerte quand elle vise une adresse au choix, le plan
d'adressage de l'énoncé et du corrigé enseignant, l'ordre de la liste des objectifs et des pannes
(flèches, glisser-déposer, export, élève), un ping depuis un poste que l'élève doit ajouter,
le pointeur câble et les touches Échap et Suppr, le contrôle du départ élève (bandeau, pastilles de panne P1/P2 sur le schéma, état des objectifs), le builder vierge à l'ouverture et l'alerte avant fermeture sans enregistrement, un câble débranché puis rebranché par le professeur en vue Essai (compté seulement au switch indiqué), la vue Corrigé où terminal et navigateur ne marquent aucun point, le contrôle du corrigé (pastille de l'en-tête, tableau, commande rejouée dans le terminal, corrigé incomplet signalé, panne sans effet signalée, panne d'adresse sur un poste en DHCP mesurée sur le réseau), l'appareil « à ajouter par l'élève » (case de la fiche, pastille, Ctrl+Z, absent des vues Départ élève et Essai et de l'export, ajouté par l'élève), le bandeau du bas (Journal, Paquets, Activité ; replié, déplié, sans boutons de mode), la sauvegarde automatique de l'élève quelques secondes après une modification, Ctrl+Z et Ctrl+Y chez l'élève et dans le builder (suppression, déplacement, câble, poste ajouté, adresse), l'indice d'un objectif (proposé selon l'objectif et sa panne, modifiable, affiché à l'élève), le DHCP depuis la fiche d'un poste, le bureau d'un appareil (double-clic ; terminal et
navigateur en fenêtre, une session par appareil, chez l'élève et dans le builder ; services réglés dans le
bureau : Ctrl+Z, état laissé par le professeur reçu par l'élève, panne « service arrêté » réparée et conservée
après rechargement), une page web en Mode HTML (même rendu en vue Test et chez l'élève, image du serveur,
aucun script exécuté, contenu intact dans les exports HTML, SCORM et l'aperçu), la connexion WiFi (SSID suivi dans le builder, mot de passe
faux puis corrigé chez l'élève), l'assistant
« Nouvelle activité » et la fenêtre Variante jusqu'à l'élève (choix de pannes combinés), la souris sur le schéma
(suite « Souris sur le schéma » : appareil glissé depuis la palette, déplacement d'un appareil avec ses câbles,
câblage au clic avec aperçu, annulations et refus, liaison WiFi, sélection et suppression d'un câble, double-clic
qui ouvre le bureau sans déplacer l'appareil, glisser suivi d'un clic qui ne l'ouvre pas, même comportement chez
l'élève quel que soit le bouton de mode, lecture seule de la vue Départ élève), l'import d'un projet Filius
(rapport, annulation, fichier refusé, export élève), contenu du ZIP, note, statut et reprise avec un LMS simulé. Toute erreur JavaScript fait
échouer le test en cours. Elle lit `scorm-builder.html` : rebuild d'abord.

Non couverts : vrai Moodle, déplacement et redimensionnement des cadres et des textes, le reste de l'énoncé imprimable (seul son plan
d'adressage est vérifié), Firefox. Elle n'est pas dans le
hook pre-commit. Si le barème ou les pannes d'un scénario changent, mettre à jour `SCENARIOS` dans
`builder.spec.js`. À lancer avant chaque push qui touche au builder, aux exports ou aux scénarios.

## Bureau des appareils

Un double-clic sur un appareil ouvre son bureau : une fenêtre flottante avec les icônes de ses applications
(`deskApps`) : Invite de commandes, Navigateur et Paramètres réseau sur les postes et serveurs, WiFi sur un poste
relié à une box, Serveur web, Serveur DNS et Serveur DHCP sur un serveur, Administration (WiFi et DHCP) et
Routage sur la box, Routage sur un routeur.

**Placement** : une fenêtre de bureau reste toujours sous le bandeau du haut (`deskTop`) — le bandeau passe devant
elle, sa croix deviendrait inaccessible. `deskFit` la ramène entière dans l'écran (et la raccourcit s'il le faut) à
l'ouverture, au retour depuis le dock et quand l'écran change de taille ; le glisser (`deskDrag`) applique la même
limite en haut et à droite.

**Où il s'ouvre** : partout, par double-clic (`deskDblCheck` dans `devMD` : deux appuis à moins de 450 ms sur le
même appareil ; un appui qui bouge de moins de 3 px ne déplace rien, et un glisser terminé ne compte pas comme
premier clic). Chez l'élève, toutes les applications ; dans le builder (`deskView`), vue **Corrigé** complète
mais non comptabilisée (voir « Trois vues »), **Départ élève** en lecture seule, sans terminal ni navigateur
(`deskApps` les retire, `deskApply` et `doDHCP` refusent) et **Essai** complet.

**Un seul mode** : il n'y a plus de mode Configuration ni Simulation (`S.mode`, `setMode` et les boutons
`#btn-cfg` / `#btn-sim` de l'élève sont supprimés ; dans le builder, ces deux identifiants sont les boutons des
vues Corrigé et Essai). `devMD` sélectionne, affiche la fiche et commence un glisser. La fiche est `showProps`,
dans `src/sim-ui.js`, la même pour le builder et l'élève (bouton « Dupliquer » si `copyDev` existe, donc dans
le builder seulement).

**Terminal et navigateur : dans le bureau seulement.** Le bandeau du bas n'en a plus ; `tpr` écrit dans
`_termOut`, que `deskOut(id, fn)` fait pointer vers la session de l'appareil, et n'écrit rien en dehors. Une
demande DHCP faite depuis la fiche s'écrit dans le terminal de l'appareil et s'annonce par un message (`doDHCP`,
qui n'est plus surchargé par le builder, pas plus que `showTab`).

**Bandeau du bas** (`.bot`) : Journal, Paquets et, chez l'élève, Activité (dans le builder : Évaluation, voir « Refonte »). Il se replie sur sa barre d'onglets
(`setBot`, `toggleBot`, bouton `#bot-toggle`, classe `closed`) ; un clic sur un onglet le déplie (`showTab`, qui
repère les onglets par `data-tab`). Élève : déplié sur Activité s'il y a une activité, replié sinon. Builder :
replié à l'ouverture, présent dans les trois vues.

**Annuler / Rétablir** (Ctrl+Z, Ctrl+Y, boutons `#btn-undo` / `#btn-redo`) : dans `src/sim-ui.js`, pour le
builder et pour l'élève. `snapHistory()` s'appelle juste avant une modification (suppression, ajout, câble,
adresse, WiFi, DHCP, déplacement, cadres et textes, fichier chargé) ; `histBatch(fn)` regroupe plusieurs réglages
en un pas (`deskApply`) ; `undo` / `redo` sautent un pas qui n'a rien changé et refusent en lecture seule.
40 pas au plus, non sauvegardés : l'historique repart de zéro au rechargement, et `histReset()` le vide quand
l'élève recommence depuis le réseau de départ. Les objectifs sont réévalués après chaque pas. Les surcharges
builder de `snapHistory`, `showFrameProps` et `showTextProps` n'existent plus.

**Sauvegarde de l'élève** : `scheduleSave` (appelé au bout de `scheduleObjectiveCheck`, donc après chaque
`render`) arme une seule minuterie de `SAVE_DELAY` (5 s) ; `autoSave` (`src/template-extra.js`) n'envoie rien si
`sessionJson()` n'a pas changé depuis le dernier enregistrement (`_lastSaved`). S'y ajoutent, comme avant,
l'enregistrement à la fermeture, après un réglage du bureau (`deskApply`) et au bouton 💾. Le builder n'a pas
d'`autoSave` : rien n'y est programmé. Limite connue : la sauvegarde complète d'un scénario fourni fait de
4 100 à 7 500 caractères en fin d'activité, au-delà des 4 096 de `cmi.suspend_data` en SCORM 1.2 ; un LMS strict
la refuse (l'élève est prévenu une fois, le réseau reste sur le poste), Moodle l'accepte.

**Les services (web, DNS, DHCP, WiFi de la box) ne se règlent que dans le bureau** : la fiche affiche
seulement leur état (`deskConfigNote`) et un bouton vers le bureau. Ce que le professeur règle en vue Corrigé part à
l'export, puis les pannes s'appliquent ; ce qu'il règle en Essai reste sur la copie d'essai. Les applications à
formulaire (`DESK_FORMS`) passent par `deskApply` : `snapHistory` (Ctrl+Z), mêmes setters que les fiches
(`setIface`, `setDHCP`, `setBoxWifi`, `setTermWifi`…), `render`, objectifs, `saveToSession` (reprise élève).
L'adresse IP d'un poste reste réglable dans la fiche. Le code est dans `src/sim-ui.js` (bloc `BUREAU DES
APPAREILS`, fonctions `desk*`), partagé par le builder et l'élève ; son CSS est injecté au premier affichage.
Chaque appareil garde sa session (historique, sortie, page). Une commande lancée depuis une fenêtre passe par
`termRun(raw, devId)`, avec `_termOut` pointant vers la sortie de la fenêtre ; le navigateur appelle
`browGo(devId, url, conteneur)`, la même fonction dans le builder et chez l'élève.

**Pages en Mode HTML** : leur contenu vient d'un scénario qui peut être partagé. `browFrame` (`src/sim-ui.js`)
l'affiche dans une `iframe` à `sandbox` vide (aucun script, formulaire ni fenêtre ; liens sans effet grâce à
`<base target="_blank">`) : ne jamais ajouter `allow-scripts` ni `allow-same-origin`, ni insérer ce contenu dans la
page. De même, les exports du builder écrivent le scénario dans un `<script>` avec `_scriptJson` (chevrons ouvrants
échappés) et l'insèrent avec `_fill` (les `$` du contenu restent tels quels).

**Mode unique : chantier terminé**, fusionné dans `master` le 15 novembre 2026 (clic et fiche uniques,
boutons de mode supprimés, bandeau repliable, sauvegarde temporisée, vue Corrigé non comptabilisée, Ctrl+Z chez
l'élève). L'option `lockTopology` prévue en étape 3 est abandonnée (raison dans `TODO.md`, « Mode unique »).

## Refonte de l'interface (chantier terminé et fusionné dans `master`, publié en version 2.1)

Plan en 6 étapes, un commit chacune : (1) barre unique et menu ☰, (2) évaluation intégrée au Corrigé (bandeau du bas),
(3) contrôle du corrigé intégré (fin de la barre orange, score de l’essai dans la barre de vue), (4) vues Départ élève / Test et « Repartir de zéro »,
(5) en-tête élève allégé, (6) nettoyage et documentation. Noms retenus : « Atelier Réseau » (builder), vues
Conception · Départ élève · Test (renommage à l'étape 4). Les identifiants internes gardent `corrige` / `depart` / `essai`.

**Étape 1 faite** : plus de barre « SCORM Builder » ni d'onglet « Générer ». Une seule barre (`.hdr`) : menu ☰ (`BldMenu`,
entrées `#btn-wizard`, `#btn-new`, `#btn-open`, `#btn-save`, `#btn-variant`, `#mi-scorm`, `#mi-html`, `#mi-enonce`,
`#mi-corrige`, `#mi-options`, `#mi-preview`, `#btn-fs`), ↩ ↪, vues, pastille
`#hdr-score`. L'ancien onglet 3 est la fenêtre « Options d'export » (`openExportDialog`, `#bld-overlay-gen` : résumé,
`#gen-plan`). Les exports et l'enregistrement ramènent au corrigé (`ensureCorrige`). Retirés du builder : ♻, 💾 sans
effet, 🔄 (reste `resetScore`, appelé par l'import), ⤢, 📤, 📂, Terminer, 🎓 (Ctrl+3 est revenu à l'étape 3 : contrôle du corrigé). Tests navigateur : helper `menu(page, id)`.

**Étape 2 faite** : plus d'onglets Réseau / Évaluation ni de page plein écran. L'évaluation est le panneau `#tp-eval` du
bandeau du bas (onglet `#bt-eval`, vue Corrigé seulement ; `bldTab(id)` donne à chaque onglet sa hauteur, 42 % de l'écran
pour l'évaluation, 215 px pour Journal et Paquets). Mêmes identifiants qu'avant (`#ev-title`, `#ev-level`, `#ev-instructions`,
`#ev-mastery`, `#ev-displaymode`, `#ev-total-pts`, `#ev-list`…). `openEval()` (ramène au corrigé) remplace `showBuilderTab` ;
Ctrl+2 ouvre l'évaluation, Ctrl+1 replie le bandeau. Tout clic ou saisie dans le bandeau relance le contrôle (250 ms) : les
pastilles et la pastille d'état suivent en direct. Bouton « + Appareil à ajouter » (`BldEval.addDev`) : crée un poste
`toAdd` sur un emplacement libre du schéma visible, sélectionné, annulable (Ctrl+Z), et l'objectif « poste ajouté » qui va avec
(`EvalModule.addDeviceObjective` : `device_added`, nom et genre imposés ; renommer le poste oblige à corriger l'objectif). Correction au passage :
`studentStartResults` ne désélectionne plus l'appareil du schéma. Tests navigateur : helpers `openEval(page)` / `closeEval(page)`.
La colonne « Activité » du bandeau prend 40 % de la largeur (`--ev-side-w`) et se redimensionne à la souris par la poignée `#rsz-ev` (plancher 220 px, plafond 75 %, double-clic : retour à 40 %).
Un objectif ou une panne ajouté arrive ouvert et défile dans le bandeau (`scrollIntoView` dans `addObjective` / `addFault`) : la liste dépasse vite la hauteur du bandeau et la nouvelle carte, toute en bas, passait inaperçue.

**Étape 3 faite** : plus de barre orange (`#teacher-bar` reste dans le HTML, masquée en permanence, pour `toggleTeacherMode` du moteur ; suppression à l'étape 6). L'état du corrigé est la pastille `#hdr-score` de l'en-tête ; un clic (`bldScoreClick`) ouvre l'onglet « ✔ Contrôle » du bandeau du bas (`#bt-ctl` / `#tp-ctl`, vue Corrigé seulement, Ctrl+3, `openCtl`), un second clic replie le bandeau. L'onglet porte le titre de l'activité (`#ctl-act`), les pastilles `#ctl-banner` (départ élève, objectifs atteignables, seuil…) et `#ctl-body` (tableau du contrôle et pannes à revoir, `ctlRenderBody`, remis à jour par `ctlRefresh`). En vues Départ élève et Essai, la même pastille `#hdr-score` est déplacée par `_viewUI` dans la barre de la vue (bleue ou verte, emplacement `#vb-score`) et porte le score de l'élève ; son détail (`#score-details`, `renderScoreDetails`) est celui de l'élève, sans aucune mention du corrigé.

**Étape 4 faite** : les vues s'appellent **Conception** (ex-Corrigé), **Départ élève** et **Test** (ex-Essai) ; les identifiants et valeurs internes restent `btn-cfg` / `btn-depart` / `btn-sim` et `'corrige'` / `'depart'` / `'essai'`. « Recommencer l'essai » devient « ↺ Repartir de zéro » dans la barre verte (`restartEssai` : réseau remis au départ de l'élève et score à 0, confirmation seulement si des points seraient perdus). Le bouton « Retour au corrigé » des barres de vue est supprimé (les onglets de vue suffisent), la barre bleue garde « Passer au test ». Le schéma est cadré aux couleurs de la vue (`body[data-view]`, contour bleu ou vert sur `.cw`). La pastille de l'en-tête dit toujours « Corrigé » (c'est l'état du réseau corrigé). Correction au passage : `ActivityWizard.review` / `withNetwork` ne désélectionnent plus l'appareil du schéma (`sel` dans `STATE_KEYS`).

**Vocabulaire « Liaison »** : l'outil de la palette et du bandeau élève s'appelle « Liaison » (et non plus « Câble ») : il crée un câble ou une liaison WiFi selon les appareils (`linkCheck` choisit le type), donc un seul bouton. La fiche d'une liaison dit « Liaison WiFi » ou « Câble réseau » selon son type ; les décomptes (« N liaisons ») et les indices proposés (« Outil Liaison : reliez… ») suivent. « Câble » reste employé là où la liaison est forcément filaire (« a déjà un câble », « Câble débranché », « Câble posé », PC fixe « câble uniquement »). Les identifiants (`link`, `cable_exists`, `missing_cable`) ne changent pas.

**Étape 5 faite** : en-tête élève sur le modèle de la vue Test du builder : menu « ☰ Menu » (`#stu-menu-btn`, `stuMenuToggle` / `stuMenuRun` dans `src/template-extra.js` ; entrées « ↺ Repartir de zéro » `#t-clear`, 💾 `#t-save`, 📤 `#t-export`, 📂 `#t-import`, « Masquer / Afficher le panneau Propriétés » `#t-toggleprops`, ⤢ `#btn-fs`), ↩ ↪, pastille de score, 🏁 Terminer. Les outils 🖱 🔗 🗑 de l'en-tête sont supprimés (la palette a `#pi-sel`, `#pi-link`, `#pi-del`). **Mode professeur supprimé de la page élève** (commit séparé) : plus de bouton 🎓, de barre orange, de mot de passe (`TEACHER_PWD`), de `toggleTeacherMode`, `generateScorm`, `clearStarterAndGenerate`, ni de bibliothèque JSZip dans le template (il fonctionne hors ligne). Le builder n'a plus de champ « Mot de passe professeur » (Options d'export) et n'écrit plus `teacherPwd` dans ses scénarios ; les anciens fichiers qui le contiennent s'importent toujours (clé ignorée). `tools/build_site.py` n'injecte plus de mot de passe.

**Étape 6 faite** : nettoyage. Retirés du builder : 33 règles CSS sans usage (restes de l'ancienne page Générer et d'anciennes fenêtres) et leurs `@media`, la fonction `ctlScoreNote` ; du squelette élève : les styles `.hdr-mode` / `.mbtn` ; du moteur : les identifiants `t-link` / `t-delete` des outils d'en-tête (`setTool`, `palLock`). Vocabulaire des messages harmonisé (« votre test », « vue Test », « bandeau Évaluation » à la place de « onglet 2 »). Reste volontairement : `#teacher-bar` n'existe plus nulle part ; `TEACHER_CTL.startScore` est calculé mais n'est plus affiché. État final : 412 tests unitaires, 72 tests navigateur. La documentation a été refaite pour la version 2.1.

**Pastille du corrigé** (`ctlPill`) : « ✅ Corrigé complet » seulement si tous les objectifs sont vérifiés dans le corrigé ; sinon elle compte « N vérifiés · M à vérifier en Test » (🧪, quand l'élève doit encore construire), « ⚠️ Corrigé non conforme · K non atteignables · N vérifiés… » si des objectifs échouent dans le corrigé, ou « ⚠️ Corrigé : N pannes à revoir ».

## Assistant « Nouvelle activité » : difficulté et type « Réseau Internet »

Il n'y a plus de niveau scolaire : la **difficulté** est 1 · Guidé (valeurs données, contraintes affichées, réseau simple,
2 pannes, seuil 50 %), 2 · Intermédiaire (plage d'adresses, passerelle à trouver, 3 pannes, 60 %) ou 3 · Autonome (adresses
libres, contraintes masquées, deux réseaux, 4 pannes, 70 %). Identifiants `d1`, `d2`, `d3` ; champ `activity.level` :
« Difficulté N / 3 ». « Plus guidée / plus exigeante » de la fenêtre Variante règle ensuite la difficulté à l'intérieur d'un niveau.

Les modèles « Construction » posent le poste à ajouter (et la Tablette) dans le corrigé avec `toAdd` (`addToAddHosts`).

Type **Réseau Internet** (`themeInter`, `internetItems`, `internetInstructions`) : plusieurs réseaux reliés par des routeurs, le
premier relié à Internet, serveur web et DNS dans le dernier réseau. Thèmes propres au type (`types:['internet']`,
`ActivityWizard.themesFor(type)` ; `levelsFor(type)` donne le sens des difficultés) : Siège et agences, Lycée et annexe,
Client et hébergeur. Difficulté 1 : deux réseaux en RIP, pannes `routing_off` et DNS arrêté ; 2 : deux réseaux, routes statiques
(et route par défaut), pannes `route_missing`, `bad_route` (route par défaut), passerelle d'un poste ; 3 : trois routeurs en
chaîne, mêmes pannes plus DNS arrêté. Chaque panne est testée sur un chemin qu'aucune autre panne ne coupe.

## Routage statique et pannes de routage

Le bureau d'un routeur ou d'une box (application Routage, `DESK_FORMS.routes` dans `src/sim-ui.js`) permet d'activer ou non
le calcul automatique (RIP), d'ajouter une route statique (réseau, masque, routeur suivant : adresse de réseau et voisin
direct contrôlés) et de supprimer les routes statiques ; la fiche garde la case RIP (`setAutoRoute` : décochée, seules les
routes RIP disparaissent). `autoRoute(true)` (recalcul déclenché par un changement d'interface) laisse de côté les routeurs
dont le calcul automatique est décoché ; le bouton « Calculer maintenant » calcule pour tous.

Trois pannes dans `injectFaults` (`src/net-core.js`) : `route_missing` {dev, dest} (route statique retirée), `bad_route`
{dev, dest, badValue} (mauvais routeur suivant) et `routing_off` {dev} (calcul automatique désactivé, routes RIP perdues).
Une route apprise par RIP revient d'elle-même : seule une route statique peut manquer ou être fausse (`faultProblem` du bloc
WIZARD rejoue `computeRoutes(true)` après l'injection et signale la panne sans effet). `route_exists` accepte `gw` (routeur
suivant, adresse ou `{appareil}`). Le builder les connaît (`FAULT_TYPES`, `repairSpec` : réparation mesurée par `route_exists`
sur la route du corrigé ; `FAULT_REPAIR_CHECKS`, `FAULT_FIXES`), l'assistant aussi (`REPAIR`, `FAULT_LABEL`, `NO_EFFECT`).

## Branchement sur la plateforme des profs (`plateforme-profs`)

L'outil reste **autonome** (HTML/SCORM hors ligne) ; la plateforme ne reçoit que sa sortie de build, selon le contrat de `plateforme-profs/CLAUDE.md` (« Contrat de déploiement »). **Ne jamais modifier `dist/`** : il est généré.

- `plateforme.json` (racine) : `id: reseau`, `entree: dist/reseau.html`, `lecteur: dist/eleve.html`, `type_projet: atelier-reseau`, `exports: iframe, html, scorm`. `package.json` : `test` (moteur + barre + branchement), `build:plateforme`, `deploy:plateforme`.
- `tools/build_plateforme.py` : `dist/reseau.html` = `scorm-builder.html` + `<script src="/sginfo-adapter.js">` en tête + `src/barre.js` puis `src/plateforme.js` (+ `SIM_PLATEFORME.versionOutil` lu dans `plateforme.json`) ; `dist/eleve.html` = `STUDENT_TEMPLATE` décodé + `src/lecteur.js` (ni barre ni adaptateur). Un moteur modifié : `python3 tools/build.py --rebuild` d'abord (il fait `scorm-builder.html`), puis ce build.
- **Hors plateforme, rien ne change** : `scorm-builder.html` ne contient aucun mot de la plateforme (un test le vérifie). Il n'a que des points d'accroche, sans effet si personne ne les pose : `GenModule.scenarioObject()` (le scénario, partagé avec « 💾 Enregistrer »), `window.SIM_EXPORT_HOOK(type)` (fin d'un export HTML/SCORM réussi), `SIM_REPLACE_HOOK` (travail remplacé), `SIM_CONFIRM_REPLACE(continuer)` (question avant que l'assistant ou « Variante » remplace le travail, à la place du `confirm`), `SIM_UNSAVED_HOOK()` (faut-il alerter à la fermeture ?) et `SIM_ACCUEIL` (premier message du journal).
- **Barre commune** (`src/barre.js`, référence : `plateforme-profs/BARRE.md`, toute évolution s'y écrit d'abord ; il n'y a pas de barre fournie par la plateforme). Ce fichier ne connaît aucun outil (un test le vérifie) : tout passe par un objet « outil » documenté en tête de fichier ; BlockLab doit pouvoir le reprendre tel quel. `creerControleur(sgi, outil, ui)` : logique sans page (états, écritures en série, jamais deux créations pour un double clic, conflit demandé, renommage qui n'envoie que le nom en repartant de la version enregistrée — si elle a changé ailleurs, `reference = null` : l'écran compte comme non enregistré et « Enregistrer » demande —, reprise de l'empreinte de référence 0,9 s après une ouverture ou dès le premier geste du prof (`agit`, appelé par `monter` en phase de capture), duplication, remplacement avec compteur de génération, reconnexion, « quitter » à trois boutons, partage, dates lues par `liste`, `exportFait` qui n'envoie `modifie` que si rien n'attend). `monter(sgi, outil, {notifier})` : la barre `header.sgb` (ids `sgb-*`, CSS préfixé), menu ⋯, fenêtres `dialog.sgb-dlg`, clavier (tant que le focus est dans la barre ou une de ses fenêtres, la page ne reçoit aucune touche). « ← Mes travaux » : `mes-travaux.php` à côté de `urlConnexion()` (SGINFO ne donne pas cette adresse). Les changements du travail sont repérés par les événements de la page et une relecture chaque seconde de `empreinte()`.
- **`src/barre.js` est identique à celui de BlockLab** (`bloc-lab/src/barre.js`) : toute modification se fait dans les deux dépôts. **JSZip 3.10.1 est embarqué** dans `scorm-builder.html` (plus de CDN : l'export SCORM marche hors ligne ; un test vérifie qu'aucun script n'est chargé depuis internet).
- `src/plateforme.js` : `outilReseau(w, doc, version)` (Atelier Réseau vu par la barre : nom = `#ev-title`, empreinte = `workFingerprint()` sans le titre, menu « Propre à Atelier Réseau ») et `demarrer` / `brancher` : monte la barre, cache ☰, le titre et le champ « Titre de l'activité » (`body.avec-barre`), ajoute « Aperçu élève », pose les accroches. `.hdr` reste la ligne de travail (`deskTop()` s'appuie sur son bas). Si la barre ne peut pas se monter, rien n'est posé : le builder autonome reste, avec un message. `brancher()` ne fait rien si `window.SGINFO` n'existe pas.
- **Projet remplacé** : `projectReplaced()` (builder, appelé par « Nouveau », « Ouvrir » un fichier, l'assistant et « Variante ») appelle `window.SIM_REPLACE_HOOK` ; `projetRemplace` détache alors l'exercice enregistré et retire `?exercice=` de l'adresse, et une réponse d'enregistrement ou d'ouverture arrivée après est ignorée. Tout nouveau moyen de remplacer le travail doit l'appeler (pas `applyScenario`, qui sert aussi à ouvrir depuis la plateforme).
- **Écarts connus avec BARRE.md** (à trancher là-bas) : sans `modifie`, la plateforme attribue la copie exportée à la version enregistrée courante, elle paraît donc à jour jusqu'au prochain enregistrement ; « Mes travaux » n'a pas encore « Dupliquer » alors que la liste interne a disparu ; les trois boutons de « quitter » s'appliquent aussi à l'assistant et à « Variante » ; « Enregistrer » sans changement répond « Déjà enregistré » sans rien envoyer.
- `src/lecteur.js` : page élève. Lecture **synchrone** de `exercices/<id>.json` (petit fichier, même site) pour poser `STARTER_NETWORK`, `ACTIVITY_CONFIG` et `SESSION_KEY` avant l'événement `load` du gabarit ; la clé de session contient une empreinte du seul réseau de départ (`departEleve` : appareils hors « à ajouter », liaisons, cadres, textes, pannes sans leurs points ni libellés ; ni date, ni activité, ni routes RIP). Changer sa formule fait repartir de zéro tous les élèves en cours. Aucun appel à la plateforme, aucune écriture serveur, aucune donnée élève.
- Le projet enregistré : `{outil: 'reseau', version_schema: 1, titre (= activity.title), outil_version, donnees (= scénario .json tel quel)}`. Si le format du scénario change de façon incompatible, monter `version_schema` (et `VERSION_SCHEMA` de `src/plateforme.js`, vérifié par un test).
- Tests : `node tests/barre-tests.js` (38 tests : la barre seule, plateforme et outil simulés) et `node tests/plateforme-tests.js` (24 tests : branchement, lecteur, build, contrat `plateforme.json`) — **séparés** de `tests/sim-tests.js` pour que le hook pre-commit garde son « 471/471 ». Navigateur : `tests/e2e/plateforme.spec.js` (19 tests, faux adaptateur et fausse plateforme locale ; il lance le build). `npm test` = moteur + barre + plateforme. L'accessibilité est vérifiée au clavier et par les rôles, pas avec un lecteur d'écran réel : ne pas annoncer de conformité RGAA.
- Déploiement réel : `npm run deploy:plateforme` depuis le dépôt principal (la commande vise `../plateforme-profs`), seulement quand Sylvain le demande et que ses identifiants SFTP sont dans le `.env` de la plateforme (ne jamais le lire). `--simulation` ne se connecte pas. Un correctif d'outil = monter `version` (plateforme.json **et** package.json) et renseigner `nouveautes`.
- Non fait / à valider : essai en ligne avec le vrai adaptateur et le vrai lecteur (iframe dans Élea), export SCORM depuis l'iframe de l'éditeur, nom de domaine du lecteur.

## Pour reprendre le travail

- **Le builder s'ouvre vierge** : on reprend un travail par « 📂 Ouvrir » (scénario `.json`). Les exports SCORM,
  HTML et énoncé ne comptent pas comme un enregistrement (alerte à la fermeture, voir plus haut).
- **Hook de commit partagé** : `.git/hooks/pre-commit` (un seul pour tous les dossiers de travail) exige
  exactement 471/471 tests unitaires. Une branche plus ancienne qui n'a pas les tests récents sera refusée
  au commit tant qu'elle n'est pas remise à jour sur `master`.
- **Tests navigateur** : `importScenarioFile` (dans `builder.spec.js`) attend la fin réelle d'un import ; un
  clic dans le menu ☰ avant la fin est annulé par l'import (cause d'expirations intermittentes d'une minute).
- **Documentation à jour en v2.4** (14 décembre 2026, avec l'import Filius ; captures inchangées depuis la 2.1) : `docs/*.pdf` (via `tools/gen_docs.py`), `README.md`,
  `site/index.html` et les deux captures de `site/assets/` décrivent le mode unique, le bureau des appareils,
  les trois vues, le contrôle du corrigé, l'appareil « à ajouter par l'élève », les pannes notées, la difficulté 1-3,
  le type « Réseau Internet » et le routage statique. Les captures
  se refont avec Playwright (1440×900 : builder avec `reseau-lycee`, élève avec la démo `reseau-maison`).
  Les PDF ont été relus page par page le 16 novembre 2026 (coupures de tableaux, symboles non rendus et
  libellés corrigés). Pour les relire : `pymupdf` est installé (`import fitz`), convertir chaque page en PNG
  (`page.get_pixmap(dpi=105).save(...)`) puis lire les images ; la police des PDF ne rend ni les émojis ni
  ↶ ↷ (carrés noirs) : écrire le nom du bouton en toutes lettres dans `tools/gen_docs.py`.
- **Résultat de la dernière session** : version 2.0 (tag `v2.0`), 412 tests unitaires et 56 tests navigateur. Version 2.1 (tag `v2.1`) : 453 et 77, documentation, README et site refaits. Après la refonte de l'interface : 412 et 73 ; après l'assistant (difficulté 1-3, postes à ajouter) : 422 et 74 ; après le routage (étape 3) : 428 et 76 ; après le type Réseau Internet (étape 4) : 453 et 77. Après l'import Filius : 471 et 81, puis 104 avec le branchement plateforme et le Mode HTML (version 2.4.0).
  Point connu : `reseau-lycee` affiche « P7 sans points » dans l'onglet Contrôle (panne sans objectif de réparation).

## Scénarios

- `scenarios/` — 4 scénarios JSON clés-en-main, prêts à importer par le menu ☰ (**Ouvrir…**) :
  - `reseau-maison.json` — panne WiFi, niveau 4e/3e, 7 objectifs
  - `reseau-entreprise.json` — serveur web/DNS en panne, niveau Terminale/BTS, 7 objectifs
  - `reseau-lycee.json` — diagnostic complet couvrant les 14 types d'objectifs, niveau
    Terminale NSI/BTS SIO, 21 objectifs
  - `reseau-college.json` — adressage IP fixe par salle, salles en encadrés, niveau collège,
    8 objectifs

  Dans chaque scénario, une réparation ou une construction est suivie de son test (objectif dont le
  libellé commence par « Test : »), et `evalOrder` place chaque panne juste avant sa réparation. Garder
  cette règle, et le score de 0 à l'ouverture, en modifiant ou en ajoutant un scénario.

## Documentation

- `docs/doc-prof.pdf` — guide enseignant complet
- `docs/doc-eleve.pdf` — guide élève (interface, commandes terminal, résolution de
  problèmes)
- `README.md` — documentation utilisateur détaillée du projet
- `TODO.md` — backlog des fonctionnalités à venir ; à consulter avant de proposer de nouvelles
  features

### Règle : ne régénérer la doc qu'à la création d'une version stable

**Ne jamais appeler `python3 tools/build.py --docs` (ni `python3 tools/gen_docs.py`) lors de
commits ordinaires**, même si du contenu documentable a changé.

La documentation PDF est régénérée **uniquement** lorsque l'utilisateur demande explicitement
de créer une version stable/release, par exemple :
- « crée une version stable »
- « release v1.x »
- « mets à jour la documentation »
- « génère les PDFs »

Workflow release :
```bash
# 1. S'assurer que les tests passent
node tests/sim-tests.js    # → 471/471

# 2. Mettre à jour tools/gen_docs.py si de nouvelles fonctionnalités méritent d'être documentées
# 3. Régénérer les PDFs
python3 tools/build.py --docs

# 4. Mettre à jour le site : dans site/index.html, remplacer le numéro de version partout
#    (navigation, deux cartes de documentation, pied de page et son lien vers le tag) et le mois,
#    ajuster le texte si des fonctionnalités ont changé, refaire site/assets/ si l'interface a changé
# 5. Régénérer le contenu du site (builder, docs, scénarios, démos)
python3 tools/build_site.py

# 6. Commiter avec un message de version
git add docs/doc-prof.pdf docs/doc-eleve.pdf tools/gen_docs.py site/index.html site/assets
git commit -m "docs: release vX.Y — ..."

# 7. Poser le tag du site sur ce commit (le lien du pied de page ne marche qu'une fois le tag poussé)
git tag -a site-vX.Y -m "Site X.Y"
```

Une release n'est terminée que lorsque `site/` affiche la nouvelle version. L'envoi chez OVH est fait par
GitHub Actions (`.github/workflows/deploiement.yml`) quand un tag `site-vX.Y` est poussé (les tags `vX.Y.Z` sont les
versions de l'outil sur la plateforme des profs et ne touchent pas au site) : tests, vérification que
`scorm-builder.html` correspond aux sources et que le pied de page de `site/index.html` pointe vers ce tag (`releases/tag/site-vX.Y`),
construction puis envoi SFTP. À la fin, rappeler à l'utilisateur de pousser le commit et le tag, puis de
vérifier l'exécution dans l'onglet Actions. Réglages (secrets `OVH_*`, variable `OVH_DOSSIER`) : en tête du
workflow. « Run workflow » teste et construit sans rien envoyer.

## Site de présentation : `site/`

Contenu à envoyer chez l'hébergeur (OVH). `site/index.html` et `site/assets/` sont maintenus à la
main ; le reste est généré par `python3 tools/build_site.py` et ignoré par git. Le site n'évolue
qu'à chaque release (voir le workflow release ci-dessus), pas lors des commits ordinaires.

## Licence

Code sous PolyForm Noncommercial 1.0.0 (`LICENSE`), contenus sous CC BY-NC-SA 4.0
(`LICENSE-CONTENU.txt`) ; le détail est dans le README. Garder la ligne `Required Notice:` en tête de
`src/template-skeleton.html` et de `scorm-builder.html` : elle accompagne les activités exportées.

## Fichiers sources et leur rôle

| Fichier | Rôle |
|---|---|
| `scorm-builder.html` | Application complète, générée en partie — voir règle critique ci-dessus |
| `src/net-core.js` | Cœur réseau partagé builder + template élève : modèle, simulation IPv4, évaluation, pannes. Aucun accès au navigateur |
| `src/sim-ui.js` | Interface partagée builder + template élève : affichage, souris et clavier, terminal, SCORM |
| `src/template-extra.js` | JS spécifique au template élève (SCORM, rendu de l'onglet activité) |
| `src/template-skeleton.html` | Squelette HTML du template élève (sans JS, placeholder `/* __JS__ */`) |
| `tools/build.py` | Pipeline de build : régénère `scorm-builder.html` depuis les sources (`--rebuild`), audite/répare (`--fix`), régénère les docs (`--docs`) |
| `tools/build_site.py` | Met à jour le dossier `site/` : copie builder, docs et scénarios, génère les démos élèves |
| `tools/validate.py` | Check pré-commit : syntaxe JS (tout le script du builder, modules après `STUDENT_TEMPLATE` compris), résidus, fonctions critiques présentes |
| `tools/push.sh` | Raccourci : ajoute une liste de fichiers, commite et pousse |
| `tests/sim-tests.js` | Suite de 471 tests Node.js |
| `tests/e2e/` | Suite Playwright : builder et exports dans Chrome |
| `src/barre.js` | Barre commune des outils de la plateforme (indépendante du simulateur) — voir « Branchement sur la plateforme » |
| `src/plateforme.js`, `src/lecteur.js` | Branchement plateforme : Atelier Réseau vu par la barre (éditeur) et page élève du lecteur |
| `tools/build_plateforme.py`, `plateforme.json`, `package.json` | Produisent `dist/reseau.html` et `dist/eleve.html`, contrat de déploiement, commandes npm |
| `tests/barre-tests.js`, `tests/plateforme-tests.js` | 38 et 24 tests Node de la barre et du branchement (hors des 471 de `sim-tests.js`) |
| `tools/gen_docs.py` | Génère `docs/doc-prof.pdf` et `docs/doc-eleve.pdf` via reportlab. Appelé par `python3 tools/build.py --docs` |
