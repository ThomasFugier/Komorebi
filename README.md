# Komorebi

Une mare, un lac ou une rivière qui change à chaque ouverture. La lumière suit l’heure locale et la météo évolue de façon procédurale.

Ouvrir `index.html` dans un navigateur compatible WebGL 2. Le rendu, les sons et les réglages fonctionnent localement. Le premier clic active l’audio et la touche `M` le coupe ou le rétablit.

## Reconstruire

```sh
npm ci
npm run build
```

Le build produit `dist/komorebi.js`. Les sources de la scène sont dans `src/webgl/scenes/SceneWater/`. L’icône en haut à droite permet de tester l’heure et la météo sans attendre leur évolution automatique.
