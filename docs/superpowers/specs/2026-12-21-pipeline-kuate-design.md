# Pipeline KUATE : conception

Analyse de départ : [../../ANALYSE-METHODE.md](../../ANALYSE-METHODE.md)

## Intention

On initialise un projet. Des agents enchaînent des étapes et produisent des specs versionnées, qu'on peut faire revenir en arrière, avec des skills et des hooks à chaque étape. Claude Code ou un autre outil lit un seul fichier pour lancer tout le processus.

**Buts** : un seul parcours, lisible et modifiable ; un changement amont se propage ; rien n'est perdu.

**Hors buts** : interface graphique, exécution d'étapes en parallèle, agent qui choisit lui-même l'ordre des étapes.

**À éviter** : un cinquième parcours à côté des quatre existants.

## Approches

| Approche | Pour | Contre |
|---|---|---|
| **A. Pipeline déclaré dans `kuate.yaml`, un seul moteur** (choisie) | Un parcours, orchestration lisible, propagation par les dépendances | Gros remaniement, `projet` et `phase` disparaissent |
| B. Étendre `kuate spec` avec code et évaluation | Rapide | Enchaînement codé en dur |
| C. Agent orchestrateur | Souple | Imprévisible, coûteux, difficile à tester |

Choix de l'utilisateur : la CLI KUATE appelle l'IA ; approche A, avec l'ordre des lots ci-dessous.

## Lots

Chaque lot est utilisable seul et aura son plan. Seul le lot 1 est détaillé ici.

1. **Corrections bloquantes** (détaillé ci-dessous)
2. **Moteur unique** : `kuate.yaml` (étapes, `needs`, agent, relecteurs, sorties, skills, hooks) et `kuate start`. La CLI tourne sans menus et écrit ses questions dans un fichier à remplir.
3. **Versions** : Git, un commit et un tag par étape validée, `kuate rollback <étape>@v<n>`.
4. **Skills et hooks** : skills écrits à chaque étape dans `.kuate/skills/`, copiés dans `.claude/skills/` ; hooks = commandes lancées par la CLI avant ou après une étape.
5. **Fichier unique** : un fichier que l'outil de code lit et qui lui dit quoi lancer.

Les lignes des lots 2 à 5 sont mes propositions : chacune sera revue avant son plan.

## Lot 1

### 1.1 Propagation des changements

Documents amont d'une phase : K = constitution ; U = constitution, specs ; A = constitution, specs, backlog.

- Quand une phase K, U ou A passe la porte, copier ses documents amont dans `.kuate/snapshots/<phase>/`.
- Une phase est **périmée** si un document amont diffère de sa copie (comparaison du contenu, fins de ligne normalisées), et non plus sur la date du fichier. Sans copie (projet existant), la date reste la règle. T et E gardent la date.
- `kuate spec` choisit la première phase qui a des erreurs de porte **ou** qui est périmée.
- En révision d'une phase périmée, l'agent principal est toujours appelé. Il reçoit les documents amont actuels, leur version précédente et son document.
- Les relecteurs reçoivent aussi les documents amont.
- Fin de la coupe silencieuse à 12 000 caractères : documents entiers, avertissement au-delà de 100 000.
- Si l'agent ne change rien et que la porte passe, la copie est mise à jour : la phase n'est plus périmée.

**Vérification** : modifier le texte d'un critère, lancer `kuate spec` : le nouveau texte est dans le prompt de U, puis de A, et `kuate cycle` ne montre plus rien de périmé.

### 1.2 Aucune écriture hors du projet

Une seule fonction d'écriture pour tout ce que l'IA propose (`init`, `run`, `next`, `phase`, `projet`, `dev`, `spec`). Elle refuse les chemins absolus, les lecteurs Windows, `..`, `.git/`, `.kuate/` et `.claude/`, et le signale.

### 1.3 Rien n'est écrasé sans copie

- La même fonction sauvegarde avant d'écrire. Les noms de sauvegarde sont uniques (millisecondes, puis suffixe).
- `CLAUDE.md`, `AGENTS.md`, `copilot-instructions.md` : KUATE n'écrit qu'entre `<!-- kuate:start -->` et `<!-- kuate:end -->`. Le reste du fichier est conservé. Un fichier existant sans marqueurs reçoit le bloc à la fin (un ancien export de KUATE reste donc au-dessus, à retirer à la main). `.cursorrules` suit la même règle ; les autres fichiers d'export sont sauvegardés puis remplacés.
- `docs/stories/` : sauvegarde avant réécriture ; les fiches des tâches supprimées sont retirées (après sauvegarde).

### 1.4 Porte de complétude

- Erreur seulement si : ligne ou puce réduite à `TBD`, `TODO` ou `???` ; ligne commençant par `TODO:` ou `TBD:` ; valeur après `:` réduite à `TBD`, `???` ou « à définir ».
- « liste TODO » et « Statuts : TODO, DOING, DONE » passent. Conséquence acceptée : « Base : TODO » n'est plus détecté.
- `Covers`, `Depends`, `Files`, `Done when` acceptés en gras ou en puce ; `Files` accepte une liste sur les lignes suivantes.
- Titres d'architecture et drapeaux de la constitution acceptés en anglais (`Folder structure`, `Environment variables`, `Decisions`, `Persistent data: yes`, `Exposed API: yes`).

### 1.5 Réponses de l'IA

- `max_tokens` à 16 000. Réponse coupée (`max_tokens` / `length`) : erreur explicite, rien n'est écrit.
- Extraction des fichiers : les blocs de code internes ne coupent plus un document.

### 1.6 Petits défauts

- `init` utilise la clé enregistrée, pas seulement la variable d'environnement.
- Retirer la commande inexistante `kuate exec` des textes exportés.
- README aligné sur le comportement réel ; schéma « changement de besoin » de la PR 7 vérifié après 1.1.

## Contraintes

Node 20+, TypeScript ESM, monorepo existant, vitest, test écrit avant le correctif. Les projets déjà initialisés continuent de fonctionner sans migration.

## Laissé au développeur

Noms des fonctions, découpage des fichiers, forme des messages.

## Non traité dans le lot 1

Mémoire limitée à 8 lignes, quatre parcours concurrents, deux formats de documents : réglés par le lot 2.
