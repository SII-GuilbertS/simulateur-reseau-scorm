#!/usr/bin/env python3
"""
build_plateforme.py — Produit les deux pages déployées sur la plateforme des profs (dossier dist/, non versionné).

  dist/reseau.html  l'éditeur : scorm-builder.html + sginfo-adapter.js + src/barre.js (barre commune) +
                    src/plateforme.js (son branchement sur l'outil).
                    Sans l'adaptateur (fichier ouvert hors ligne), il se comporte comme scorm-builder.html.
  dist/eleve.html   la page élève du lecteur : le gabarit élève (STUDENT_TEMPLATE, décodé) + src/lecteur.js
                    (lit exercices/<id>.json à côté de la page ; lecture seule).

Les deux pages partent de scorm-builder.html : lancer d'abord `python3 tools/build.py --rebuild` si le moteur a changé.
La version de l'outil est celle de plateforme.json.

Usage : python3 tools/build_plateforme.py
"""
import sys, os, re, json, base64

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')
    sys.stderr.reconfigure(encoding='utf-8')

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, 'dist')
PROTEGE = '<' + chr(92) + '/script'   # « </script » écrit sans fermer la balise qui l'entoure


def lire(chemin):
    with open(chemin, encoding='utf-8', newline='') as f:
        return f.read().replace('\r\n', '\n')


def ecrire(chemin, texte):
    with open(chemin, 'w', encoding='utf-8', newline='\n') as f:
        f.write(texte)


def avant_derniere_balise(html, balise, ajout):
    """Insère `ajout` juste avant la dernière occurrence de `balise` (refus si absente)."""
    i = html.rfind(balise)
    if i < 0:
        raise SystemExit('❌ %s introuvable' % balise)
    return html[:i] + ajout + html[i:]


def construire():
    version = json.loads(lire(os.path.join(ROOT, 'plateforme.json')))['version']
    builder = lire(os.path.join(ROOT, 'scorm-builder.html'))

    # ── Éditeur
    barre_js = lire(os.path.join(ROOT, 'src', 'barre.js'))
    plateforme_js = lire(os.path.join(ROOT, 'src', 'plateforme.js'))
    editeur = builder.replace('<head>', '<head>\n<script src="/sginfo-adapter.js"></script>', 1)
    if '/sginfo-adapter.js' not in editeur:
        raise SystemExit('❌ <head> introuvable dans scorm-builder.html')
    ajout = ('\n<script>window.SIM_PLATEFORME = {versionOutil: %s};</script>\n<script id="barre-commune">\n%s\n</scr' 'ipt>\n'
             '<script id="plateforme-reseau">\n%s\nPlateformeReseau.brancher();\n</scr' 'ipt>\n'
             % (json.dumps(version), barre_js.replace('</script', PROTEGE), plateforme_js.replace('</script', PROTEGE)))
    editeur = avant_derniere_balise(editeur, '</body>', ajout)

    # ── Page élève : gabarit décodé
    m = re.search(r'var b64 = "([A-Za-z0-9+/=]+)"', builder)
    if not m:
        raise SystemExit('❌ STUDENT_TEMPLATE introuvable dans scorm-builder.html')
    gabarit = base64.b64decode(m.group(1)).decode('utf-8').replace('\r\n', '\n')
    lecteur_js = lire(os.path.join(ROOT, 'src', 'lecteur.js'))
    eleve = avant_derniere_balise(gabarit, '</body>',
                                  '\n<script id="lecteur-reseau">\n%s\n</scr' 'ipt>\n' % lecteur_js.replace('</script', PROTEGE))

    os.makedirs(DIST, exist_ok=True)
    ecrire(os.path.join(DIST, 'reseau.html'), editeur)
    ecrire(os.path.join(DIST, 'eleve.html'), eleve)
    print('✅ dist/reseau.html (%d Ko) et dist/eleve.html (%d Ko), version %s' % (len(editeur) // 1024, len(eleve) // 1024, version))


if __name__ == '__main__':
    construire()
