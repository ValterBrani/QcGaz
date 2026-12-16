# Prix de l'essence au Québec

Page web statique, hébergée sur GitHub Pages, qui affiche les prix de l'essence au Québec et trouve les stations **les moins chères près de vous**.

Les données viennent de la **Régie de l'énergie du Québec** ([regieessencequebec.ca](https://regieessencequebec.ca/)). Le navigateur lit directement le fichier public `stations.geojson.gz` : aucun serveur intermédiaire.

> **Site non officiel**, sans lien avec la Régie de l'énergie ni avec le gouvernement du Québec. Vérifiez toujours le prix affiché à la pompe.

## Fonctionnalités

- **Les moins chères près de moi** : géolocalisation du navigateur, ou recherche d'une ville, d'un code postal ou d'une adresse. La liste est triée par prix ou par **temps de trajet par la route**, avec le temps et la distance de chaque station et l'écart avec le meilleur prix.
- **Filtres** : carburant (Régulier, Super, Diesel), rayon, bannière, région, et masquer les stations fermées. Les filtres sont gardés dans l'adresse de la page (lien partageable, voir [Liens directs](#liens-directs)). Un code postal cherché y est aussi gardé ; la position GPS, une ville ou une adresse ne le sont jamais.
- **Carte** (Leaflet + OpenStreetMap) : marqueurs colorés selon le prix, du bleu (moins cher) au rouge (plus cher) en passant par le gris (médiane). Couleurs vérifiées pour les daltoniens. La carte n'est chargée que lorsqu'on l'affiche.
- **Fiche station** : prix de chaque carburant, rang parmi les stations filtrées, itinéraire Google Maps ou Apple Plans.
- **Fraîcheur** : « Données mises à jour à HH:MM » (heure du Québec) et bouton Rafraîchir. La page revalide le fichier toutes les 10 minutes quand elle est visible.
- **Mobile d'abord** : la liste en premier, la carte en option ; liste et carte côte à côte sur grand écran. Thème sombre automatique.

## Liens directs

On peut ouvrir la page déjà réglée en ajoutant des paramètres à l'adresse, par exemple pour un favori ou un raccourci sur l'écran d'accueil :

`https://essence.sacic.me/?codepostal=G1K&vue=carte`

| Paramètre | Valeurs | Effet |
| --- | --- | --- |
| `codepostal` | `G1K` ou `G1K1A1` (majuscules, espace et tiret facultatifs) | Cherche autour de ce code postal, sans utiliser le GPS |
| `vue` | `carte` ou `liste` (par défaut) | Vue ouverte en premier sur mobile ; sur grand écran, les deux sont toujours visibles |
| `carburant` | `regulier`, `super`, `diesel` | Carburant |
| `rayon` | `2`, `5`, `10`, `20`, `50`, `100`, `0` (sans limite) | Rayon en km |
| `tri` | `prix`, `distance` (temps de trajet) | Ordre de la liste |
| `banniere`, `region` | nom exact, ex. `Costco`, `Estrie` | Filtres |
| `fermees` | `1` | Affiche aussi les stations fermées |

Quand on cherche un code postal dans la page, il s'ajoute à l'adresse (`?codepostal=G1K1A1`) : il suffit alors de copier l'adresse pour partager la recherche ou la mettre en favori. Il y reste tant qu'il définit la position ; une autre recherche, le GPS ou « Effacer » le retire. La position GPS, une ville ou une adresse ne sont jamais écrites dans l'adresse. Un lien partagé avec `codepostal` montre ce code postal à qui le reçoit.

## Historique des prix

Une GitHub Action (`.github/workflows/historique.yml`), lancée **une fois par heure**, télécharge le fichier de la Régie et enregistre **seulement les prix qui ont changé** dans `data/historique/`. Si aucun prix n'a changé depuis le dernier relevé, elle n'enregistre rien. Quand elle enregistre quelque chose, elle relance le déploiement de la page.

**Qui lance la collecte ?** Une tâche planifiée sur une Raspberry Pi appelle l'API de GitHub chaque heure, à la minute 22 (événement `workflow_dispatch`). Elle utilise un jeton limité à ce dépôt, avec la seule permission « Actions : écriture ». L'horaire programmé dans le workflow (minutes 7 et 37) ne sert plus que de secours : en décembre 2026, GitHub n'en a exécuté qu'environ 2 par jour au lieu de 48, car il retarde ou abandonne les tâches planifiées quand ses serveurs sont chargés. Si la Pi s'arrête, ou quand son jeton expire, la collecte retombe à ce rythme.

**Pourquoi une fois par heure ?** Une mesure de 24 heures, avec un relevé toutes les 5 minutes (12 et 13 décembre 2026, essence régulière), a donné :

| Collecte | Changements captés | Erreur moyenne de la courbe à Montréal et Laval |
| --- | --- | --- |
| 30 min | 96 % | 0,2 ¢ |
| 1 h | 89 % | 0,3 ¢ |
| 2 h | 77 % | 0,6 ¢ |
| 12 h | 37 % | 3,2 ¢ |

Les prix changent en moyenne 1,2 fois par jour par station au Québec, mais 4,6 fois à Montréal et Laval. Toutes les heures, l'erreur reste invisible sur la courbe ; passer à 30 minutes doublerait les enregistrements et les déploiements pour un gain d'environ 0,1 ¢.

Les fichiers restent petits :

| Fichier | Contenu |
| --- | --- |
| `data/historique/index.json` | mois disponibles et date (`generated_at`) du dernier relevé enregistré |
| `data/historique/AAAA-MM/<x>.json` | relevés du mois, en 36 fragments selon le dernier caractère de la clé de station |
| `data/historique/moyennes.json` | moyennes quotidiennes par région et pour tout le Québec (environ 400 jours) |

Dans un fragment, chaque station a une liste de groupes de 4 nombres : minute depuis le début du mois (UTC), puis Régulier, Super et Diesel en dixièmes de cent (`1664` = 166,4 ¢, `0` = non disponible). Un groupe n'est ajouté que lorsqu'un prix de la station change ; le premier groupe de chaque mois reprend l'état complet, pour que chaque mois se lise seul. Une ligne par station : git ne stocke que de petites différences d'un relevé à l'autre. On ne garde jamais de copie complète du GeoJSON.

Les moyennes quotidiennes sont pondérées par la durée : le prix de chaque station est échantillonné à chaque heure pleine, puis moyenné par région et sur la journée (heure du Québec).

Dans la page :

- la fiche station affiche la **courbe du prix** sur 30 jours (ou depuis le début de la collecte), avec la moyenne quotidienne de la région et de tout le Québec, et un tableau des **moyennes sur 7 et 30 jours** (station, région, Québec) ;
- sous le résumé de la liste, le prix moyen sur 7 et 30 jours pour la région filtrée ou pour tout le Québec.

La page n'a besoin que d'un fragment par mois pour une station (quelques dizaines de kilo-octets).

À savoir :

- On peut lancer une collecte à la main depuis l'onglet **Actions** (« Collecter l'historique des prix » → **Run workflow**). Plusieurs lancements rapprochés ne posent pas de problème : un relevé déjà enregistré n'est pas réécrit.
- Le robot pousse directement sur `main` (`contents: write`). Si une règle de protection de branche exige des PR sur `main`, il faut autoriser GitHub Actions à la contourner, sinon la collecte échouera.
- Le format est décrit dans `js/historique.js`, partagé par le script de collecte (`scripts/collecter-historique.js`) et par la page.
- Pour tester la collecte en local : `node scripts/collecter-historique.js --dossier /tmp/historique` (ne pas commiter ces fichiers).

## Comment ça marche

| Fichier | Rôle |
| --- | --- |
| `index.html` | Structure de la page, politique de sécurité (CSP), mentions de source |
| `css/style.css` | Styles, mobile d'abord |
| `js/donnees.js` | Lecture et nettoyage des données (sans DOM, utilisable aussi dans Node) |
| `js/geo.js` | Géolocalisation, recherche locale de villes et codes postaux, Nominatim |
| `js/itineraires.js` | Temps et distances par la route (OSRM), avec cache et limite d'une requête par seconde |
| `js/carte.js` | Carte Leaflet, chargée à la demande |
| `js/app.js` | État de la page, filtres, liste, fiche |
| `js/historique.js` | Format de l'historique (partagé par la page et le script de collecte) |
| `js/historique-ui.js` | Courbe de prix et moyennes 7 / 30 jours dans la page |
| `scripts/collecter-historique.js` | Collecte lancée par GitHub Actions |
| `tests/` | Tests (`node --test`) |

Quelques points sur les données :

- Le prix arrive sous forme de texte (`"166.4¢"`) : il est converti en nombre. Les prix absents, mal formés, invraisemblables ou marqués `IsAvailable: false` sont traités comme « non disponible ».
- Le fichier n'a pas d'identifiant de station. La clé est un hachage court des **coordonnées arrondies à 4 décimales** (environ 10 m) et de l'**adresse normalisée**.
- Les stations sans coordonnées valides sont écartées (le fichier contient par exemple une station de test placée en 0,0).
- Les stations sans bannière (`null`, « Aucun », « Indépendant ») sont regroupées sous « Sans bannière ».
- La recherche d'une ville ou d'un code postal se fait d'abord **localement**, à partir des adresses des stations : aucune requête réseau. Seules les autres adresses sont envoyées à [Nominatim](https://nominatim.org/), une requête à la fois, seulement à la validation du formulaire, conformément à sa [politique d'utilisation](https://operations.osmfoundation.org/policies/nominatim/).
- **Trajets par la route** : une distance à vol d'oiseau ignore les rivières, les ponts et les traversiers. Depuis la basse-ville de Québec, une station de Lévis à 3 km à vol d'oiseau est à une demi-heure de route. Dès qu'une position est choisie, la page demande les temps et distances par la route des 100 stations les plus proches, en **une seule requête « table »**, au [serveur d'itinéraires d'OpenStreetMap](https://routing.openstreetmap.de/about.html) (OSRM, hébergé par FOSSGIS, sans clé). Les résultats sont gardés en mémoire, avec au plus une requête par seconde. Le tri « Temps de trajet » classe par durée sans circulation (les traversiers sont comptés). Le rayon reste mesuré à vol d'oiseau. Si le service ne répond pas, la page revient aux distances à vol d'oiseau, marquées « ≈ ».
- **Vie privée** : la position est arrondie à 3 décimales (environ 100 m) avant d'être envoyée au serveur d'itinéraires, qui garde les requêtes dans ses journaux. Rien n'est conservé par le site lui-même.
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
- Trajets par la route : [OSRM](https://project-osrm.org/) sur le serveur de FOSSGIS (routing.openstreetmap.de), données OpenStreetMap. Ce service gratuit est fait pour un usage modéré : si le site devient très fréquenté, il faudra héberger son propre serveur d'itinéraires.
- Les temps de trajet ne tiennent pas compte de la circulation. Le rayon de recherche est mesuré à vol d'oiseau.

## Licence

Le code est publié sous [licence MIT](LICENSE).

La licence ne couvre que le code. Les données de prix appartiennent à la Régie de l'énergie du Québec. Le fond de carte est soumis aux conditions d'[OpenStreetMap](https://www.openstreetmap.org/copyright) (ODbL).
