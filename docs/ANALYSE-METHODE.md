# Analyse de la méthode KUATE (21/12/2026)

## Comment c'est testé

Projets jetables hors du dépôt, IA simulée (réponses écrites d'avance, aucun appel réel, aucune clé réelle).

- **Exécuté** : `doctor`, `spec` (K, U, A), `spec analyze`, `spec stories`, `spec export`, `cycle`, `build`, et des sondes sur le code interne.
- **Lu dans le code, pas exécuté** : les parcours interactifs (`init`, `projet`, `phase`, `dev`, `next`).
- **Non testé** : la qualité des réponses d'une vraie IA.

## Verdict

Le parcours nominal `spec` puis `export` fonctionne. Dès que le projet évolue, il casse. Et l'outil visé (agents, skills, hooks, orchestrateur, specs versionnées, un seul fichier à lancer) n'existe pas encore.

## Bloquants

| # | Problème | Preuve |
|---|---|---|
| B1 | **Un changement de spec ne se propage pas.** En révision, l'agent et les relecteurs ne reçoivent que le document de la phase, jamais la spec modifiée. | Critère modifié : `kuate spec` répond « Paquet complet », `--phase U` ne change rien, U et A restent « périmées » indéfiniment, le backlog et la story ignorent le changement. |
| B2 | Même avec un critère ajouté, l'agent n'en reçoit que l'identifiant, pas le texte. | Le texte du nouveau critère est absent de tous les prompts. |
| B3 | **Pas de versions ni de retour arrière.** Des copies dans `.kuate/backups/`, sans commande pour les lister ou les restaurer. | Deux sauvegardes dans la même seconde portent le même nom : la première version est perdue. |
| B4 | **Écriture possible hors du projet.** Un chemin `../../x.js` renvoyé par l'IA est accepté. | Détection vérifiée ; la phase T de `projet` écrit ensuite sans demander (lu dans le code). |

B1 rend fausse la section « Changement de besoin » de `docs/FONCTIONNEMENT.md` (PR 7) : ne pas la merger en l'état.

## Ce qui ne marche pas bien

| Problème | Détail |
|---|---|
| Une application de tâches est bloquée | « liste TODO », statut `TODO`, `???` : la porte les prend pour du texte provisoire. |
| Porte trop stricte sur la forme | `**Covers:**`, `- Covers:` ou `Files:` suivi d'une liste : la ligne est jugée absente. |
| L'anglais ne passe pas | La porte exige les titres français (`## Structure des dossiers`, `## Décisions`). |
| `build` écrase la passation | `kuate build --target claude` remplace le `CLAUDE.md` de `spec export`, sans sauvegarde. Vos ajouts sont perdus. |
| Stories périmées conservées | La fiche d'une tâche supprimée reste dans `docs/stories/` ; les notes ajoutées à une fiche sont effacées. |
| Fichiers coupés | L'extraction utilisée par `run`, `next`, `projet`, `phase` coupe un document au premier bloc de code interne. |
| Réponse trop longue | Limite de 8192 tokens sans détection : message « Aucun fichier attendu détecté », sans dire que la réponse est tronquée. |
| Relecteurs aveugles | Le tech-lead relit le backlog sans voir les specs : il ne peut pas vérifier la couverture. |
| Mémoire presque ignorée | Seules les 8 premières lignes de `architecture`, `business`, `constraints`, `glossary` sont transmises (lu dans le code). |
| Clé enregistrée ignorée à `init` | La génération du contexte lit seulement la variable d'environnement (lu dans le code). |

## Ce qui rend le projet flou

1. **Quatre façons de faire la même chose** : `spec`, `projet`, `phase`, `next`.
2. **Deux formats incompatibles** : `projet` produit des documents sans les identifiants que la porte de `spec` attend, et les écrit dans les mêmes fichiers, sans sauvegarde.
3. **Trois exports qui visent les mêmes fichiers** : `spec export`, `build`, et l'export de `projet`.
4. **Promesses non tenues** : le README annonce une revue de chaque tâche dans `projet` (elle n'existe que dans `phase`) et une sauvegarde de tout fichier remplacé (faux pour `projet`, `run`, `phase`, `build`).
5. **Commande fantôme** : le contexte exporté par `projet` recommande `kuate exec`, qui n'existe pas.
6. **Les 27 workflows et 7 méthodologies** servent à l'affichage et aux prompts, ils ne pilotent aucune exécution.
7. **Agents = un texte de rôle.** Ni outils, ni droits, ni modèle, ni critères de sortie.

## Écart avec la cible

| Attendu | Aujourd'hui |
|---|---|
| Plusieurs étapes avec agents | Partiel : K, U, A. T et E suivent une autre logique. |
| Specs versionnées et retour arrière | Absent |
| Skills écrits à chaque étape | Absent |
| Agents configurés (sous-agents Claude Code) | Absent : `.claude/agents/` n'est pas généré |
| Orchestrateur | Absent : l'enchaînement est codé dans la CLI |
| Hooks | Absent |
| Un seul fichier lu par Claude Code pour tout lancer | Absent : `CLAUDE.md` ne couvre que le codage, après des specs faites avec la CLI et une clé API |
