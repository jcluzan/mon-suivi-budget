# Mon Suivi Budget

Suivi de budget mensuel : pointage des entrées, des sorties fixes et des dépenses carte bancaire, avec statistiques annuelles.
Chaque personne se connecte avec son compte Google et ne voit que son propre budget.

## Fonctionnement

- **Créer le mois suivant** : reprend les lignes et les montants du dernier mois, avec les pointages décochés et les dépenses CB vidées. On ne retouche que ce qui a bougé.
- **« avant : … »** en orange sous un montant : la valeur a changé par rapport au mois précédent.
- **Épargne** : les lignes de catégorie « Épargne » (virements SCPI, PEA…) sont déduites du reste à vivre mais ne comptent pas comme des dépenses dans les statistiques.
- **Sauvegarder / Charger** : export et import d'un fichier `.json` de secours.

## Architecture

```
Navigateur ──► GitHub Pages (index.html, style.css, app.js — code seul, aucune donnée)
     │
     ├──► Firebase Auth : connexion Google
     └──► Firestore : users/{uid}/months/{AAAA-MM} = { lines: [...] }
                      règle : chacun ne lit et n'écrit que son dossier (firestore.rules)
```

| Fichier | Rôle |
|---|---|
| `index.html` | Structure de la page |
| `style.css` | Mise en forme (clair / sombre, mobile) |
| `app.js` | Logique, connexion Firebase, enregistrement |
| `firestore.rules` | Copie des règles de sécurité publiées dans la console Firebase |

Une ligne du budget : `{ id, type: "in" | "fix" | "cb", label, cat, amt, ok, date? }`.

## Exploitation

- **Projet Firebase** : `mon-suivi-budget-4a05c` (Authentication Google + Firestore, région `europe-west9`).
- **Ajouter un utilisateur** : rien à faire, il ouvre le lien et se connecte avec Google.
- **Nouveau domaine** (ex. nom de domaine perso) : l'ajouter dans Firebase › Authentication › Paramètres › Domaines autorisés.
- **Règles de sécurité** : si elles changent, mettre à jour `firestore.rules` ici **et** les republier dans Firebase › Firestore › Règles.
- La clé `apiKey` dans `app.js` n'est pas un secret : la protection est assurée par les règles Firestore.
