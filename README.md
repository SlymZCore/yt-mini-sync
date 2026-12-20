# YouTube Mini Sync (`yt-mini-sync`)

Mini-lecteur YouTube ultra-compact et synchronisé pour **Foundry VTT (v13 & v14)**.

## Fonctionnalités

- **Ultra-compact & déplaçable** : barre flottante `344×46 px` (repliable en icône ronde `38×38 px`), position sauvegardée par joueur, aperçu vidéo compact optionnel (`240×135 px`) et barre de progression cliquable.
- **Volume indépendant par joueur** : icône volume/muet dans la barre déployant au survol une **grande barre de volume pleine largeur** (non synchronisée entre les joueurs).
- **Synchronisation automatique à l'arrivée** : piste, lecture/pause et position synchronisées via sockets Foundry (`module.yt-mini-sync`), correction périodique de dérive et bouton **Activer l'audio** si l'autoplay est bloqué.
- **Recherche directe & import de playlists** : tiroir extensible (onglets **Recherche** et **Playlists**) compatible URLs vidéo/playlist/ID bruts, avec création/suppression de playlists, lecture aléatoire et répétition (`off` / `playlist` / `piste`).
- **Lecture sans publicité (moteur hybride)** :
  - Priorité aux flux directs audio/vidéo via **Piped / Invidious** (0 pub YouTube) dans un lecteur HTML5 natif.
  - Repli automatique vers **YouTube No-Cookie** (`youtube-nocookie.com`) si aucun flux direct n'est disponible.

## Installation dans Foundry VTT

Dans **Modules additionnels → Installer un module**, collez l'URL du manifeste :

```text
https://github.com/SlymZCore/yt-mini-sync/releases/latest/download/module.json
```

## Raccourcis clavier

- `Alt+Y` : réduire / afficher le mini-lecteur
- `Alt+P` : lecture / pause

## Paramètres optionnels du module

- **Qui peut contrôler la lecture** : `MJ uniquement` (par défaut), `MJ et Assistants`, ou `Tout le monde`.
- **Moteur de lecture** : `Auto` (sans pub prioritaire + repli No-Cookie), `Flux direct sans pub uniquement`, ou `YouTube No-Cookie uniquement`.
- **Clé API YouTube Data v3** *(optionnel)* : améliore la rapidité et la fiabilité de la recherche et de l'import de playlists.
- **Instance Piped/Invidious personnalisée** *(optionnel)* : URL d'une instance dédiée testée en priorité pour la recherche et la lecture sans pub.
