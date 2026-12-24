<p align="center">
  <a href="https://github.com/slkiser/opencode-quota">
    <picture>
      <source srcset="https://shawnkiser.com/opencode-quota/opencode-quota-logo-dark.svg" media="(prefers-color-scheme: dark)">
      <source srcset="https://shawnkiser.com/opencode-quota/opencode-quota-logo-light.svg" media="(prefers-color-scheme: light)">
      <img src="https://shawnkiser.com/opencode-quota/opencode-quota-logo-light.svg" alt="Logo d'OpenCode Quota">
    </picture>
  </a>
</p>
<p align="center">Quotas, consommation et coûts dans les interfaces TUI, CLI, Web et Desktop d’OpenCode.</p>
<p align="center">
  <a href="https://www.npmjs.com/package/@slkiser/opencode-quota"><img alt="npm" src="https://img.shields.io/npm/v/%40slkiser%2Fopencode-quota?style=flat-square" /></a>
  <a href="https://www.npmjs.com/package/@slkiser/opencode-quota"><img alt="npm downloads" src="https://img.shields.io/npm/dm/%40slkiser%2Fopencode-quota?style=flat-square" /></a>
  <a href="https://github.com/slkiser/opencode-quota/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/slkiser/opencode-quota/ci.yml?style=flat-square&branch=main&label=CI" /></a>
  <a href="../../../LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square" /></a>
</p>
<p align="center">
  <a href="../../../README.md">English</a> |
  <a href="README.zh.md">简体中文</a> |
  <a href="README.zht.md">繁體中文</a> |
  <a href="README.fr.md">Français</a> |
  <a href="README.de.md">Deutsch</a> |
  <a href="README.ja.md">日本語</a> |
  <a href="README.es.md">Español</a>
</p>

<p align="center">
  <a href="https://github.com/slkiser/opencode-quota"><img src="https://shawnkiser.com/opencode-quota/opencode-quota-hero.webp" alt="OpenCode Quota dans OpenCode : la barre latérale, les onglets Usage et Limits de la fenêtre de quota, et ses paramètres" /></a>
</p>

---

## Installation

```bash
opencode plugin add @slkiser/opencode-quota
```

Redémarrez OpenCode et tapez `/quota` pour voir vos limites. Dans la TUI, cliquez sur un onglet ou appuyez sur `Tab` pour changer de vue. Appuyez sur `Esc` pour fermer la fenêtre.

> [!IMPORTANT]
> **OpenCode 2.x (`2.0.28+`)** utilise la v6 (`@latest`). Les commandes du terminal nécessitent aussi Node.js `22.13+` ou `23.4+`.
>
> **OpenCode 1.x** nécessite la v4. Exécutez plutôt `npx @slkiser/opencode-quota@4 init`. Consultez le [README d’OpenCode 1](https://github.com/slkiser/opencode-quota/blob/release/4.x/README.md).

<details>
<summary>Installation manuelle avec <code>opencode.json</code></summary>

Ajoutez le plugin à `opencode.json` ou `opencode.jsonc` en conservant les plugins existants. Placez le fichier dans `~/.config/opencode` pour tous les projets ou dans le dossier du projet concerné pour ce seul projet.

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["@slkiser/opencode-quota"],
}
```

Une seule entrée charge le serveur et la TUI.

</details>

## Fonctionnalités

- **TUI** — Un panneau latéral, une ligne d’état au-dessous ou au-dessus de la zone de saisie, des notifications et la fenêtre `/quota`.
- **Desktop** (expérimental, OpenCode `2.6.0+`) — Consultez vos limites dans le panneau latéral, la barre de titre, la zone de saisie, la barre inférieure et les notifications. Vous pouvez aussi suivre la consommation quotidienne et modifier les paramètres.
- **Web** — `/quota`, `/quota_usage` et `/quota_status` publient des rapports dans la conversation. L’IA ne les voit jamais.
- **Terminal** — Consultez votre quota même quand OpenCode est fermé.

Pour les scripts et les barres d’état, Quota propose aussi [une sortie JSON, un fichier d’export et des métriques](../external-integration.md).

## Commandes

| Commande | Onglet de la fenêtre TUI | Rapport dans la conversation sur Desktop et Web |
| --- | --- | --- |
| `/quota` | Limits | Limites et consommation des 7 derniers jours |
| `/quota_usage [range]` | Usage | Tokens et coût de l’API |
| `/quota_status` | Plugin | Connexions, fournisseurs, tarifs et avis de configuration |
| `/quota_settings` | Settings | TUI uniquement |

**Desktop** — Dans la palette de commandes, ouvrez **Quota** pour consulter **Limits** ou **Quota Usage** pour **Cost**. Passez à **Tokens**, filtrez par fournisseur, période ou session et sélectionnez un modèle pour afficher les détails.<br>
**Web** — Uniquement des rapports dans la conversation. Sur Desktop et Web, les commandes commençant par une barre oblique publient des rapports sans déclencher de réponse de l’IA.

**Périodes** — `today` (par défaut), `24h`, `7d`, `30d`, `90d`, `all`, `session` (sous-agents compris) ou `between YYYY-MM-DD YYYY-MM-DD`.

Les tarifs OpenCode de votre projet sont prioritaires pour l’historique de consommation. Voir [les tarifs personnalisés et ceux des fournisseurs connectés](../configuration.md).

### Terminal

Qu’OpenCode soit ouvert ou fermé :

```bash
npx @slkiser/opencode-quota@latest show
npx @slkiser/opencode-quota@latest status
```

`show` affiche le quota. `status` vérifie la configuration. Les deux acceptent `--provider <id>` et `--json`. `show --json` accepte aussi `--threshold <pct>` pour vous alerter lorsque le quota restant est faible.

Voir [les différences entre les commandes du terminal](../troubleshooting.md#terminal-commands).

## Paramètres

Ouvrez `/quota_settings` dans la TUI ou **Settings → Quota** (**Quota Settings**) dans Rune Desktop pour personnaliser la barre latérale dépliée ou repliée, la ligne d’état et les notifications dans un aperçu à taille réelle. Faites glisser les fournisseurs, les lignes et les séparateurs de la barre latérale, testez les couleurs en direct et simulez des avertissements, un quota faible ou des erreurs.

Dans la TUI, choisissez **Classic** sous **Plugin → Settings menu** pour retrouver les onglets **Layout** et **Colors**.

Quota enregistre les paramètres dans `opencode-quota/settings.jsonc` du dossier de configuration d’OpenCode et conserve vos commentaires. Modifiez directement le fichier pour définir les fournisseurs personnalisés, le chemin de Claude CLI ou le chemin d’export.

Ajoutez `"---"` à `sidebar.providerOrder` pour insérer un séparateur. Pour arrondir les extrémités des barres, passez de `blocks` (bouts carrés par défaut) à `rounded-blocks` ou `rounded-shades` dans `layout.bar`. Dans le terminal, utilisez une Nerd Font ou une police adaptée à Powerline avec des glyphes arrondis. [Paramètres, valeurs par défaut et emplacement dans la TUI et Desktop](../configuration.md)

## Fournisseurs

Connectez-vous avec `/connect` et le fournisseur apparaît. Activez ou désactivez les fournisseurs dans `/quota_settings` → **Providers**.

<details>
<summary>25 fournisseurs pris en charge, offres et instructions de configuration</summary>

<table>
<tr>
<td valign="top">

| Américains | Offres |
| --- | --- |
| [Anthropic (Claude)](../providers.md#anthropic-claude)\* | Particulier · Entreprise |
| [Claude API](../providers.md#claude-api)\* | Particulier · Entreprise |
| Command Code | Particulier · Entreprise |
| [Cursor](../providers.md#cursor)\* | Particulier · Entreprise |
| [Gemini CLI](../providers.md#gemini-cli)\* | Entreprise |
| GitHub Copilot | Particulier · [Entreprise](../providers.md#github-copilot)\* |
| [Google AGY](../providers.md#google-agy-quick-setup)\* | Particulier · Entreprise |
| [Google AGY (ACP)](../providers.md#google-agy-acp)\* | Particulier · Entreprise |
| Google AI Plan | Particulier |
| Ollama Cloud | Particulier |
| OpenAI | Particulier · Entreprise |
| OpenCode Go | Particulier |
| OpenCode Zen | Particulier · Entreprise |
| OpenRouter | Particulier · Entreprise |
| xAI | Particulier · Entreprise |

</td>
<td valign="top">

| Chinois | Offres |
| --- | --- |
| [Alibaba Coding Plan](../providers.md#alibaba-coding-plan)\* | Particulier |
| [Alibaba Token Plan](../providers.md#alibaba-token-plan)\* | Particulier · Entreprise |
| DeepSeek | Particulier |
| Kimi Code | Particulier · Entreprise |
| Kimi Code (CN) | Particulier · Entreprise |
| MiniMax Token Plan | Particulier · Entreprise |
| MiniMax Token Plan (CN) | Particulier · Entreprise |
| [Xiaomi MiMo](../providers.md#xiaomi-mimo)\* | Particulier |
| Z.ai Coding Plan | Particulier · Entreprise |
| Zhipu Coding Plan | Particulier · Entreprise |

</td>
</tr>
</table>

\* Pour les fournisseurs ou offres marqués d’un astérisque, suivez les instructions du lien. Pour les autres, il suffit de vous connecter.

- **ChatGPT** — Connectez-vous avec Codex dans OpenCode. Si vous utilisez **Sign in with ChatGPT**, [activez le quota de Codex CLI](../providers.md#openai-and-xai).
- **Gemini** — Gemini CLI fonctionne uniquement avec les comptes d’organisation Gemini Code Assist Standard ou Enterprise. Pour un compte Google personnel, utilisez Google AGY ou Google AI Plan.
- **Offres Entreprise des fournisseurs chinois** — Seule la consommation de votre propre clé d’API apparaît. Alibaba Token Plan affiche une ligne Credits par siège.
- **Clés d’API** — Quota utilise les clés d’OpenCode ou d’une [variable d’environnement](../providers.md#api-keys).

[Données fournies par chaque fournisseur](../providers.md#pre-configured-providers)

</details>

### Fournisseurs personnalisés

Suivez un autre fournisseur via son API de quota ou une estimation locale. [Demandez à votre agent d’ajouter un fournisseur personnalisé](../providers.md#custom-providers), puis activez-le dans `/quota_settings` → **Providers**. Les fournisseurs personnalisés sont désactivés par défaut.

### Sources externes

Les plugins complémentaires, les outils de rotation de comptes et les scripts peuvent déposer un fichier JSON dans le dossier `sources/` situé à côté de `snapshot-v6.json`. OpenCode Quota affiche automatiquement le quota. Voir le [format des sources](../external-integration.md#publish-quota-from-a-plugin-or-tool).

## Mise à jour

```bash
opencode plugin update
```

Redémarrez OpenCode. Si vous venez de la version 4.x ou 5.x, vos paramètres sont convertis automatiquement au premier démarrage. Les anciennes commandes `/tokens_*` fonctionnent toujours.

[Guide de mise à jour](../updating.md)

## Dépannage

Exécutez `/quota_status` pour vérifier vos connexions, fournisseurs et tarifs. Si OpenCode est fermé, exécutez `npx @slkiser/opencode-quota@latest status`.

| Problème | Points à vérifier |
| --- | --- |
| Fournisseur absent | Reconnectez-vous avec `/connect` dans OpenCode 2. |
| Plugin complémentaire Cursor ou Google | Placez-le **avant** `@slkiser/opencode-quota` dans `opencode.json`. |
| `claude` ou `bl` introuvable | Vérifiez [l’environnement du service](../troubleshooting.md#service-environment). |
| `/quota_usage` vide | Démarrez OpenCode et utilisez d’abord un modèle. |
| Interface absente dans Desktop | Utilisez OpenCode `2.6.0+` et activez Quota dans **Settings → Extensions → Plugins**. Web ne propose pas d’interface pour les plugins. |

[Autres solutions de dépannage](../troubleshooting.md)

## Références

[Configuration](../configuration.md) · [Fournisseurs](../providers.md) · [Dépannage](../troubleshooting.md) · [Intégration externe](../external-integration.md) · [Mise à jour](../updating.md)

[Documentation OpenCode](https://opencode.ai/docs/) · [Configuration OpenCode](https://opencode.ai/docs/config/) · [Plugins OpenCode](https://opencode.ai/docs/plugins/) · [TUI OpenCode](https://opencode.ai/docs/tui/) · [Données de tarifs models.dev](https://models.dev/) · [Téléchargements Node.js](https://nodejs.org/en/download)

## Contributeurs

Merci à toutes les personnes qui ont contribué à OpenCode Quota.

<a href="https://github.com/slkiser/opencode-quota/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=slkiser/opencode-quota" />
</a>

## Licence

MIT. OpenCode Quota n'est pas développé par l'équipe d'OpenCode et n'est affilié ni à OpenCode ni à aucun des fournisseurs listés ci-dessus.
