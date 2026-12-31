# Mon Suivi Budget

Suivi de budget mensuel : pointage des entrées, des sorties fixes et des dépenses carte bancaire, avec statistiques annuelles.
Chaque personne se connecte avec son compte Google et ne voit que son propre budget.

## Fonctionnement

- **Créer le mois suivant** : reprend les entrées et sorties fixes avec leurs montants, ainsi que les dépenses CB marquées **↻ abonnement** (date décalée au même jour). Les pointages sont décochés, les autres dépenses CB et les retraits Casden ne sont pas repris.
- **Report** : chaque mois démarre avec le solde de fin du mois précédent (calculé automatiquement). Le solde de départ du compte courant se saisit une seule fois, sur le premier mois. « Solde réel pointé » = report + lignes cochées, à comparer avec le relevé bancaire.
- **« avant : … »** en orange sous un montant : la valeur a changé par rapport au mois précédent.
- **Épargne** : catégories *Épargne Casden*, *Épargne assurance vie*, *Épargne PEA*, *Épargne Revolut*. Les statistiques montrent la répartition par destination (« Où va l'épargne »). Déduites du reste à vivre, elles ne comptent pas comme des dépenses dans les statistiques.
- **Retrait Casden** : entrée qui arrive sur le compte courant mais n'est pas un revenu (exclue des revenus dans les statistiques).
- **Statistiques** : règle **50/30/20** (besoins / envies / épargne en % des revenus, avec l'écart à la cible en euros ; envies = Restaurant, Loisirs, Jeux d'argent, Cadeaux, Autre), montants et % des revenus mois par mois avec alerte de dépassement ; résultat de l'année (positif ou négatif) et évolution du compte ; vue de l'année ou d'un mois (tableau par catégorie, % des dépenses, moyenne de l'année, écart).
- **Épargne Casden** : solde de départ modifiable, versements et retraits **pointés**, total cumulé mois par mois. **Sorties du Casden** (vers le PEA, le Crédit Mutuel…) saisies directement dans l'onglet : opération blanche, hors budget mensuel, déduite du solde Casden. Bilan « Où part l'argent du Casden » par année et par destination.
- **Sauvegarder / Charger** : export et import d'un fichier `.json` de secours (mois, solde de départ du compte courant et du Casden).

## Architecture

```
Navigateur ──► GitHub Pages (index.html, style.css, app.js — code seul, aucune donnée)
     │
     ├──► Firebase Auth : connexion Google
     └──► Firestore : users/{uid} = { courant: { start }, casden: { start, from, outs: [{ id, date, dest, amt }] } }
                      users/{uid}/months/{AAAA-MM} = { lines: [...] }
                      règle : chacun ne lit et n'écrit que son dossier (firestore.rules)
```

| Fichier | Rôle |
|---|---|
| `index.html` | Structure de la page |
| `style.css` | Mise en forme (clair / sombre, mobile) |
| `app.js` | Logique, connexion Firebase, enregistrement |
| `firestore.rules` | Copie des règles de sécurité publiées dans la console Firebase |

Une ligne du budget : `{ id, type: "in" | "fix" | "cb", label, cat, amt, ok, date?, rec? }` (`rec` = abonnement CB repris chaque mois).
L'ancienne catégorie « Épargne » est convertie automatiquement au chargement (assurance vie / Vie Plus → *Épargne assurance vie*, le reste → *Épargne Casden*).

## Exploitation

- **Adresse** : https://budget.cluzan.com (depuis le 31/12/2026). GitHub Pages, fichier `CNAME` à ne pas supprimer ; chez Copilhost : `CNAME budget → jcluzan.github.io.` (TTL 10800). L'ancienne adresse jcluzan.github.io/mon-suivi-budget y renvoie.
- **Projet Firebase** : `mon-suivi-budget-4a05c` (Authentication Google + Firestore, région `europe-west9`).
- **Ajouter un utilisateur** : rien à faire, il ouvre le lien et se connecte avec Google.
- **Nouveau domaine** (ex. nom de domaine perso) : l'ajouter dans Firebase › Authentication › Paramètres › Domaines autorisés.
- **Règles de sécurité** : si elles changent, mettre à jour `firestore.rules` ici **et** les republier dans Firebase › Firestore › Règles.
- La clé `apiKey` dans `app.js` n'est pas un secret : la protection est assurée par les règles Firestore.
