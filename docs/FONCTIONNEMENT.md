# Comment fonctionne la méthode KUATE

Trois schémas : la vue d'ensemble, le cycle complet d'un projet complexe, et un changement de besoin en cours de route.

## Vue d'ensemble

```mermaid
flowchart TD
    CFG["kuate config ai<br/>Clé Claude ou GPT"] --> INIT["kuate init<br/>Projet et agents"]
    INIT --> DOT[".kuate/<br/>Config et mémoire"]
    INIT --> SPEC

    subgraph SPEC["kuate spec : des agents écrivent les specs"]
        direction LR
        K["K : Knower<br/>Stories et critères"] --> U["U : Unifier<br/>Backlog de tâches"] --> A["A : Architect<br/>Architecture et contrats"]
    end

    SPEC --> GATE{"Porte de complétude<br/>G0 à G9, sans IA"}
    GATE -. "échec : corriger" .-> SPEC
    GATE --> EXPORT["kuate spec export<br/>Stories et instructions"]
    GATE --> PROJET["kuate projet<br/>T code, E évalue"]
    EXPORT --> EXT["Claude Code, Copilot, Cursor"]
    PROJET --> DEV["kuate dev<br/>Lance, teste, corrige"]
```

À tout moment : `kuate cycle` (état des phases), `kuate next` (prochaine action), `kuate memory` (contexte conservé).

Dans chaque phase K, U, A : un agent rédige, des agents relisent, l'agent révise, l'outil vous pose les questions ouvertes, puis la porte vérifie.

## Cycle complet sur un projet complexe

```mermaid
flowchart TD
    K["K : Découvrir<br/>business-analyst + 2 relecteurs"] --> U["U : Planifier<br/>chef-projet + tech-lead"]
    U --> A["A : Concevoir<br/>architecte-solution + 3 relecteurs"]
    A --> GATE["Porte G0 à G9"]
    GATE --> EXPORT["kuate spec export<br/>Ordonne les tâches"]
    EXPORT --> T["T : Coder<br/>Claude Code, Copilot ou Cursor"]
    T --> E["E : Évaluer<br/>kuate projet --from E"]
    E -. "écarts : nouveau tour" .-> K

    K --> F1[/"specs.md, constitution.md"/]
    U --> F2[/"backlog.md"/]
    A --> F3[/"architecture.md, data-model.md, contracts/"/]
    GATE --> F4[/"analysis.md"/]
    EXPORT --> F5[/"IMPLEMENT.md, stories/"/]
    T --> F6[/"Code et tests"/]
    E --> F7[/"evaluation.md"/]
```

Les fichiers sont produits dans `docs/`, à l'exception du code et des tests.

## Changement de besoin en cours de route

```mermaid
flowchart LR
    CHANGE["Corriger docs/specs.md"] --> CYCLE["kuate cycle<br/>phases aval périmées"]
    CYCLE --> REV["kuate spec<br/>révise U puis A"]
    REV --> ANALYZE["kuate spec analyze"]
    ANALYZE --> EXPORT["kuate spec export"]
    EXPORT --> CODE["Coder les tâches<br/>nouvelles ou modifiées"]
```

Quand des documents existent déjà, choisissez **réviser** : vos réponses et corrections sont conservées.

## Limites à connaître sur un gros projet

- Un seul paquet de specs par projet, sans notion de modules ou d'épopées. Avancez par incréments (par exemple : connexion, puis tâches, puis équipes).
- Un changement amont est détecté par le contenu des documents (copies dans `.kuate/snapshots/`) : `kuate spec` révise alors la phase périmée en lui transmettant les documents amont actuels et ce qui a changé. Sur un projet créé avant cette règle, la date des fichiers sert de repli.
- Après tout changement, relancez `kuate spec export`. Les fiches `docs/stories/` sont sauvegardées dans `.kuate/backups/` avant d'être réécrites, et celles des tâches supprimées sont retirées. Vos annotations dans une fiche sont donc réécrites : reprenez-les depuis la sauvegarde.
- Les phases marquées « validée » ou « sautée » dans `kuate cycle` ne sont jamais révisées d'office.
- Ces limites décrivent le comportement après la PR 8 (lot 1) : à merger avant celle-ci.
