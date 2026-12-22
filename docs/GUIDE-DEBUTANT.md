# Guide du débutant : comprendre KUATE

Ce guide explique, sans jargon, ce que fait KUATE et comment s'en servir. Pour le déroulé complet avec un cas concret, suivez ensuite le [tutoriel pas à pas](TUTORIEL-DEBUTANT.md).

## En deux phrases

KUATE fait écrire un **cahier des charges complet** à plusieurs assistants IA qui se relisent entre eux, puis il **vérifie qu'il ne manque rien**. Ce cahier est ensuite remis à un outil qui programme (Claude Code, Copilot, Cursor) pour qu'il construise l'application sans vous poser de question.

## L'image à garder en tête

Construire une application, c'est comme construire une maison. Personne ne pose de briques sans plan. KUATE fabrique le plan : ce que la maison doit permettre de faire (K), dans quel ordre la construire (U), comment elle tient debout (A). Ensuite seulement, on construit (T) et on contrôle (E).

| Lettre | Nom | Question à laquelle elle répond |
|---|---|---|
| **K** | Knower | Que doit faire l'application, et pour qui ? |
| **U** | Unifier | Quelles tâches, dans quel ordre ? |
| **A** | Architect | Avec quelles technologies, et comment c'est organisé ? |
| **T** | Transformer | Le code est-il écrit ? |
| **E** | Evaluator | Est-ce que ça marche et c'est sûr ? |

KUATE écrit surtout K, U et A : c'est le plan. T se fait avec votre outil de code.

## Schéma 1 : comment KUATE fonctionne

```mermaid
flowchart TD
    IDEE["Votre idée, en quelques phrases"] --> INIT["kuate init<br/>on installe l'équipe d'assistants"]
    INIT --> K

    subgraph PLAN["kuate spec : le plan s'écrit phase par phase"]
        direction TB
        K["K : quoi<br/>un assistant écrit les besoins"] --> U["U : dans quel ordre<br/>un assistant liste les tâches"]
        U --> A["A : comment<br/>un assistant choisit l'architecture"]
    end

    A --> RELECTURE["D'autres assistants relisent<br/>et signalent les oublis"]
    RELECTURE --> QUESTIONS["KUATE vous pose les questions<br/>qui restent ouvertes"]
    QUESTIONS --> PORTE{"Contrôle automatique<br/>rien ne manque ?"}
    PORTE -- "non" --> PLAN
    PORTE -- "oui" --> EXPORT["kuate spec export<br/>une fiche par tâche"]
    EXPORT --> CODE["Claude Code, Copilot ou Cursor<br/>écrit le code tâche par tâche"]
```

Ce qu'il faut retenir : **trois assistants écrivent, d'autres relisent, vous répondez aux questions, un contrôle automatique tranche.** Rien ne passe à l'étape suivante tant qu'il manque quelque chose.

## Schéma 2 : à quoi ressemble un projet bien fait

```mermaid
flowchart TD
    A1["1. Une idée claire<br/>qui, pourquoi, quoi"] --> A2["2. Des besoins testables<br/>chaque besoin a un critère vérifiable"]
    A2 --> A3["3. Des tâches petites<br/>une tâche = un résultat qu'on peut tester"]
    A3 --> A4["4. Une architecture écrite<br/>technologies, dossiers, règles"]
    A4 --> G{"Le contrôle de complétude<br/>passe ?"}
    G -- "non : corriger le plan" --> A2
    G -- "oui" --> A5["5. Le code, une tâche à la fois<br/>chaque tâche finit par un test qui passe"]
    A5 --> T{"Les tests passent ?"}
    T -- "non : corriger le code" --> A5
    T -- "oui" --> A6["6. Évaluation<br/>sécurité, qualité, ce qui manque"]
    A6 --> C{"Le besoin change ?"}
    C -- "oui : modifier d'abord la spec" --> A2
    C -- "non" --> FIN["Livré"]
```

La règle d'or : **quand le besoin change, on modifie d'abord le plan, jamais seulement le code.** KUATE détecte alors les parties du plan devenues fausses et les fait mettre à jour.

### Liste de contrôle

Avant de passer à l'étape suivante, posez-vous la question :

| Étape | Question | Comment KUATE vous aide |
|---|---|---|
| Idée | Quelqu'un d'extérieur comprend-il l'objectif en une minute ? | `kuate init` demande une description précise |
| Besoins | Chaque besoin a-t-il un critère « étant donné, quand, alors » ? | La porte refuse une story sans critère |
| Tâches | Chaque critère est-il couvert par une tâche ? | La porte liste les critères non couverts |
| Tâches | Chaque tâche dit-elle quels fichiers créer et comment savoir qu'elle est finie ? | Champs `Files` et `Done when` obligatoires |
| Architecture | Les dossiers, la base de données et les règles sont-ils écrits ? | Sections obligatoires, vérifiées |
| Questions | Reste-t-il un « à définir » ou un point d'interrogation ? | `kuate spec` vous pose les questions ouvertes |
| Changement | Les phases suivantes sont-elles à jour ? | `kuate cycle` montre les phases périmées |
| Sécurité | Une erreur de l'IA a-t-elle écrasé un de vos fichiers ? | Chaque fichier remplacé est copié dans `.kuate/backups/` |

## La clé API : où l'ajouter, pourquoi, où elle agit

**Pourquoi c'est indispensable.** Les « assistants » de KUATE ne sont que des fiches de consignes (dans `.kuate/agents/`). Ce qui écrit vraiment les documents, c'est un **service d'IA** (Claude d'Anthropic, ou GPT d'OpenAI). La **clé API** est ce qui prouve à ce service que c'est vous qui demandez, et qui sur votre compte facture l'usage. Sans clé, KUATE peut vous montrer l'état du projet, mais il ne peut rien écrire.

### Schéma 3 : le chemin de la clé

```mermaid
flowchart TD
    VOUS["Vous"] -- "kuate config ai<br/>une seule fois" --> FICHIER["Fichier sur votre ordinateur<br/>dossier personnel, .kuate/global.json<br/>hors de votre projet"]

    subgraph AVEC["Commandes qui utilisent l'IA : elles lisent la clé"]
        direction TB
        S["kuate spec<br/>écrit K, U, A"]
        N["kuate next, run, phase<br/>un assistant, une tâche"]
        P["kuate projet, dev<br/>pipeline et code"]
        I["kuate init<br/>contexte, choix des agents"]
    end

    FICHIER --> AVEC
    AVEC -- "votre demande et les documents du projet" --> SERVICE["Service d'IA<br/>Anthropic ou OpenAI"]
    SERVICE -- "texte de la réponse" --> AVEC
    AVEC -- "écrit les fichiers" --> PROJET["Votre projet<br/>docs/ et .kuate/"]

    SANS["Sans clé, sans IA<br/>kuate spec analyze, spec export,<br/>cycle, doctor, memory, build, conseil"] -.-> PROJET
```

Lecture du schéma : la clé reste **sur votre ordinateur**, dans un fichier à part, jamais dans le projet. Seules les commandes de la zone du milieu l'utilisent : elles envoient votre demande et le contenu utile du projet au service d'IA, reçoivent du texte, et KUATE l'écrit dans `docs/` et `.kuate/`. Le contrôle de complétude, l'export et l'état du cycle n'utilisent pas d'IA : ils marchent sans clé et ne coûtent rien.

### Où l'ajouter

| Façon | Commande | Quand |
|---|---|---|
| **Recommandée** | `kuate config ai` | Menu pour ajouter, modifier, tester ou supprimer une clé, et changer de fournisseur ou de modèle |
| Pendant l'init | `kuate init`, étape 5 sur 6 | Si vous n'avez pas encore de clé |
| Variable d'environnement | `ANTHROPIC_API_KEY` ou `OPENAI_API_KEY` | Pour un script ou un poste partagé |

La clé enregistrée par `kuate config ai` passe **avant** la variable d'environnement. Pour obtenir une clé, créez-la sur le site de votre fournisseur (console Anthropic ou plateforme OpenAI) : c'est un compte à part, avec facturation à l'usage.

Vérifiez que tout est en place :

```bash
kuate config show
```

Vous voyez le fournisseur actif et la clé **masquée** (par exemple `sk-ant-…a1b2`). `kuate config ai` permet aussi de **tester** la clé par un vrai appel avant de l'enregistrer.

### Choisir le fournisseur avant de lancer

Vous pouvez changer de fournisseur ou de modèle pour une seule exécution, sans toucher à votre configuration :

```bash
kuate spec --choose-ai
```
```bash
kuate next --provider openai --model gpt-4o-mini
```

### Règles de prudence

- **Ne collez jamais votre clé** dans un message, un fichier du projet ou un dépôt Git. Quiconque la possède dépense votre argent.
- Chaque commande de la zone « avec IA » **consomme des crédits**. Pour apprendre, prenez un modèle économique (Claude Haiku, GPT-4o mini).
- Si une clé a fuité, supprimez-la sur le site du fournisseur, puis ajoutez-en une nouvelle avec `kuate config ai`.

> Ne pas confondre : la **clé API de l'IA** (ce paragraphe) et l'**API de votre application** (la question « Le projet expose-t-il une API ? » posée par `kuate spec`). La seconde décrit l'application que vous construisez ; la première sert uniquement à faire fonctionner KUATE.

## Un exemple complet en 10 commandes

Le cas : une graphiste freelance veut une application de factures. On part d'un dossier vide.

```bash
kuate config ai
```
Enregistre votre clé (Claude ou OpenAI). Ne la collez jamais dans un fichier ni dans un message : KUATE la range lui-même, hors de votre projet.

```bash
mkdir facturo
cd facturo
kuate init
```
Répondez aux 6 questions. **Choisissez la sélection manuelle par domaine, avec « Dev + Business »** : sans cela, les assistants qui écrivent les specs ne sont pas installés et `kuate spec` s'arrête.

```bash
kuate spec
```
Phase K. Vous répondez à deux questions oui/non (base de données ? API ?) puis aux questions que l'assistant laisse ouvertes. Vous verrez :

```
  Phase K — spécification
    ✓ docs/specs.md
  Phase K complète.
  Étape suivante : kuate spec (phase U, agent chef-projet).
```

```bash
kuate spec
kuate spec
```
Phases U puis A. Vous verrez à la fin :

```
  Phase A complète.
  Paquet terminé : kuate spec export --target claude|copilot|cursor|agents
```

```bash
kuate spec analyze
```
Le contrôle automatique :

```
  K  Knower     complète
  U  Unifier    complète
  A  Architect  complète

  Porte passée (0 avertissement(s)). Rapport : docs/analysis.md
```

```bash
kuate spec export --target claude
```
```
  Passation prête (claude) :
    docs/stories/  3 tâche(s)
    docs/IMPLEMENT.md
    CLAUDE.md
```

Ouvrez ensuite Claude Code dans le dossier : il lit `CLAUDE.md` et construit l'application tâche par tâche.

### À quoi ressemblent les documents produits

Extraits d'un paquet complet (les vôtres seront différents, mais de même forme).

`docs/specs.md` : ce que l'application doit faire.

```markdown
### US-002 — Création de facture
En tant que comptable, je veux créer une facture afin de la transmettre à un client.
- AC-003 (US-002) : Étant donné un client existant, quand je valide le formulaire, alors la facture est enregistrée avec un numéro unique
```

`docs/backlog.md` : les tâches, dans l'ordre.

```markdown
### T-002 [P] — Création de facture
Covers: US-002, AC-003, FR-001
Depends: T-001
Files: src/invoices/create.ts, src/invoices/create.test.ts
Done when: deux créations successives produisent deux numéros distincts
```

`docs/architecture.md` : comment c'est construit.

```markdown
## Stack
TypeScript, Node 20, PostgreSQL, Express.

## Structure des dossiers
- `src/auth/` : authentification
- `src/invoices/` : factures
```

Le lien entre les trois est écrit noir sur blanc : le critère `AC-003` (specs) est couvert par la tâche `T-002` (backlog), qui crée les fichiers prévus par l'architecture. C'est ce que le contrôle vérifie.

### Et si le besoin change ?

Vous modifiez le texte d'un critère dans `docs/specs.md`, puis :

```bash
kuate cycle
```
```
   ✓ K ─[⚠ U]─ ⚠ A ─ ○ T ─ ○ E

  U  Unifier      périmée (K modifiée après)
  A  Architect    périmée (K modifiée après)
```

```bash
kuate spec
kuate spec
```
La première commande met à jour le backlog, la seconde l'architecture, chacune en tenant compte du changement. `kuate cycle` ne montre plus rien de périmé. Relancez ensuite `kuate spec export --target claude` pour mettre les fiches à jour : vos ajouts dans `CLAUDE.md` sont conservés, et les anciennes fiches sont sauvegardées dans `.kuate/backups/`.

## Les pièges des débutants

| Ce que vous voyez | Ce que ça veut dire | Quoi faire |
|---|---|---|
| `Agent business-analyst introuvable` | Le domaine Business n'a pas été installé à l'init | `kuate init`, choisir « Réinitialiser », puis la sélection manuelle avec « Dev + Business » |
| `Aucun agent de phase K installé` | Même cause | Idem |
| `Erreur agent : fetch failed` | KUATE n'a pas pu joindre le service de l'IA (réseau, clé, ou service indisponible) | `kuate config show` pour voir la clé, `kuate config ai` pour la tester, puis relancer |
| `Réponse de l'IA coupée` ou `interrompue` | La réponse était trop longue ou la connexion s'est coupée. **Rien n'a été écrit.** | Relancer, ou choisir un modèle plus capable |
| `la porte n'est pas passée` | Il manque quelque chose dans le plan | Lire la liste, corriger, relancer `kuate spec` |
| Une phase reste « périmée » | Un document en amont a changé | `kuate spec` la remet à jour |

Deux conseils : prenez un modèle économique (Claude Haiku, GPT-4o mini) pour vos premiers essais, car chaque appel consomme des crédits ; et lisez les remarques des relecteurs, elles pointent souvent exactement ce qui manque.

## Petit lexique

- **Story** : un besoin, écrit du point de vue de l'utilisateur (`US-001`).
- **Critère d'acceptation** : la façon de vérifier qu'une story est réussie (`AC-001`).
- **Tâche** : un morceau de travail avec les fichiers à créer et un test pour dire qu'il est fini (`T-001`).
- **Constitution** : les règles non négociables du projet (technologies, qualité).
- **Porte de complétude** : le contrôle automatique, sans IA, qui vérifie que le plan est complet.
- **Passation** : la remise du plan à l'outil qui programme.
- **Phase périmée** : une partie du plan écrite avant un changement, donc à refaire.

## Pour aller plus loin

- [Tutoriel pas à pas](TUTORIEL-DEBUTANT.md) : un cas concret, 45 minutes
- [Tutoriel complet](TUTORIEL.md) : toutes les commandes
- [README](../README.md) : référence du projet
