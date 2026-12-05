# Prix de l'essence au Québec

Page web statique, hébergée sur GitHub Pages, qui affiche les prix de l'essence au Québec et trouve les stations **les moins chères près de vous**.

Les données viennent de la **Régie de l'énergie du Québec** ([regieessencequebec.ca](https://regieessencequebec.ca/)). Le navigateur lit directement le fichier public `stations.geojson.gz` : aucun serveur intermédiaire.

> **Site non officiel**, sans lien avec la Régie de l'énergie ni avec le gouvernement du Québec. Vérifiez toujours le prix affiché à la pompe.

## Fonctionnalités

- **Les moins chères près de moi** : géolocalisation du navigateur, ou recherche d'une ville, d'un code postal ou d'une adresse. La liste est triée par prix (ou par distance), avec la distance de chaque station et l'écart avec le meilleur prix.
- **Filtres** : carburant (Régulier, Super, Diesel), rayon, bannière, région, et masquer les stations fermées. Les filtres sont gardés dans l'adresse de la page (lien partageable) ; la position, elle, n'y est jamais.
- **Carte** (Leaflet + OpenStreetMap) : marqueurs colorés selon le prix, du bleu (moins cher) au rouge (plus cher) en passant par le gris (médiane). Couleurs vérifiées pour les daltoniens. La carte n'est chargée que lorsqu'on l'affiche.
- **Fiche station** : prix de chaque carburant, rang parmi les stations filtrées, itinéraire Google Maps ou Apple Plans.
- **Fraîcheur** : « Données mises à jour à HH:MM » (heure du Québec) et bouton Rafraîchir. La page revalide le fichier toutes les 10 minutes quand elle est visible.
- **Mobile d'abord** : la liste en premier, la carte en option ; liste et carte côte à côte sur grand écran. Thème sombre automatique.

## Comment ça marche

| Fichier | Rôle |
| --- | --- |
| `index.html` | Structure de la page, politique de sécurité (CSP), mentions de source |
| `css/style.css` | Styles, mobile d'abord |
| `js/donnees.js` | Lecture et nettoyage des données (sans DOM, utilisable aussi dans Node) |
| `js/geo.js` | Géolocalisation, recherche locale de villes et codes postaux, Nominatim |
| `js/carte.js` | Carte Leaflet, chargée à la demande |
| `js/app.js` | État de la page, filtres, liste, fiche |
| `tests/` | Tests du module de données (`node --test`) |

Quelques points sur les données :

- Le prix arrive sous forme de texte (`"166.4¢"`) : il est converti en nombre. Les prix absents, mal formés, invraisemblables ou marqués `IsAvailable: false` sont traités comme « non disponible ».
- Le fichier n'a pas d'identifiant de station. La clé est un hachage court des **coordonnées arrondies à 4 décimales** (environ 10 m) et de l'**adresse normalisée**.
- Les stations sans coordonnées valides sont écartées (le fichier contient par exemple une station de test placée en 0,0).
- Les stations sans bannière (`null`, « Aucun », « Indépendant ») sont regroupées sous « Sans bannière ».
- La recherche d'une ville ou d'un code postal se fait d'abord **localement**, à partir des adresses des stations : aucune requête réseau. Seules les autres adresses sont envoyées à [Nominatim](https://nominatim.org/), une requête à la fois, seulement à la validation du formulaire, conformément à sa [politique d'utilisation](https://operations.osmfoundation.org/policies/nominatim/).
- Le rafraîchissement utilise `fetch(..., { cache: 'no-cache' })` : le navigateur revalide avec l'`ETag` (`If-None-Match`) et reçoit un simple `304` si rien n'a changé.

Aucune étape de compilation, aucune dépendance installée. Leaflet 1.9.4 est chargé depuis unpkg avec une version épinglée et une empreinte d'intégrité (SRI). Aucun secret ni aucune clé d'API dans le dépôt.

## Tester en local

Il faut un petit serveur web : les modules ES ne se chargent pas en ouvrant `index.html` directement depuis le disque.

```sh
python3 -m http.server 8000
```

Sous Windows, la commande est souvent `python` au lieu de `python3`. Ouvrez ensuite <http://localhost:8000>.

La géolocalisation du navigateur fonctionne sur `localhost` ; sur un autre ordinateur du réseau, il faut du HTTPS.

Pour lancer les tests (Node 20 ou plus récent) :

```sh
node --test
```

## Activer GitHub Pages

1. Dans le dépôt sur GitHub : **Settings → Pages**.
2. Sous **Build and deployment**, choisissez **Source : « GitHub Actions »**.
3. Fusionnez dans `main` (ou lancez le workflow **Déployer sur GitHub Pages** depuis l'onglet **Actions**).

Le workflow `.github/workflows/pages.yml` lance les tests, copie uniquement les fichiers publics (`index.html`, `icone.svg`, `css/`, `js/`) dans un artefact, puis le déploie avec les actions officielles `actions/upload-pages-artifact` et `actions/deploy-pages`, épinglées par empreinte de commit. L'adresse du site s'affiche dans le résumé du workflow (en général `https://<compte>.github.io/<dépôt>/`).

## Crédits et limites

- Données : Régie de l'énergie du Québec (regieessencequebec.ca). Les prix sont déclarés par les détaillants.
- Fond de carte : © les contributeurs d'[OpenStreetMap](https://www.openstreetmap.org/copyright). Les tuiles viennent des serveurs d'OpenStreetMap, faits pour un usage modéré : si le site devient très fréquenté, il faudra passer à un fournisseur de tuiles adapté.
- Recherche d'adresse : Nominatim (OpenStreetMap).
- Les distances sont à vol d'oiseau, pas par la route.

## Licence

Le code est publié sous [licence MIT](LICENSE).

La licence ne couvre que le code. Les données de prix appartiennent à la Régie de l'énergie du Québec. Le fond de carte est soumis aux conditions d'[OpenStreetMap](https://www.openstreetmap.org/copyright) (ODbL).
