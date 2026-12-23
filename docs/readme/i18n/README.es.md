<p align="center">
  <a href="https://github.com/slkiser/opencode-quota">
    <picture>
      <source srcset="https://shawnkiser.com/opencode-quota/opencode-quota-logo-dark.svg" media="(prefers-color-scheme: dark)">
      <source srcset="https://shawnkiser.com/opencode-quota/opencode-quota-logo-light.svg" media="(prefers-color-scheme: light)">
      <img src="https://shawnkiser.com/opencode-quota/opencode-quota-logo-light.svg" alt="Logo de OpenCode Quota">
    </picture>
  </a>
</p>
<p align="center">Cuotas, uso y costos en la TUI, la CLI, Web y Desktop de OpenCode.</p>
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
  <a href="https://github.com/slkiser/opencode-quota"><img src="https://shawnkiser.com/opencode-quota/opencode-quota-hero.webp" alt="OpenCode Quota en OpenCode: la barra lateral, las pestañas Usage y Limits de la ventana de cuota y sus ajustes" /></a>
</p>

---

## Instalación

```bash
opencode plugin add @slkiser/opencode-quota
```

Reinicia OpenCode y escribe `/quota` para ver tus límites. En la TUI, haz clic en una pestaña o pulsa `Tab` para cambiar de vista. Pulsa `Esc` para cerrar.

> [!IMPORTANT]
> **OpenCode 2.x (`2.0.28+`)** usa la versión 6 (`@latest`). Los comandos de terminal también requieren Node.js `22.13+` o `23.4+`.
>
> **OpenCode 1.x** requiere la versión 4. En su lugar, ejecuta `npx @slkiser/opencode-quota@4 init`. Consulta el [README de OpenCode 1](https://github.com/slkiser/opencode-quota/blob/release/4.x/README.md).

<details>
<summary>Instalación manual con <code>opencode.json</code></summary>

Agrega el plugin a `opencode.json` u `opencode.jsonc` sin quitar los plugins existentes. Guarda el archivo en `~/.config/opencode` para todos los proyectos o en la carpeta de un proyecto para usarlo solo allí.

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["@slkiser/opencode-quota"],
}
```

Una sola entrada carga tanto el servidor como la TUI.

</details>

## Funciones

- **TUI** — Un panel lateral, una línea de estado debajo o encima del cuadro de mensajes, notificaciones y la ventana `/quota`.
- **Desktop** (experimental, OpenCode `2.6.0+`) — Consulta los límites en el panel lateral, la barra de título, el cuadro de mensaje, la barra inferior y las notificaciones. También puedes ver el consumo diario y cambiar los ajustes.
- **Web** — `/quota`, `/quota_usage` y `/quota_status` publican informes en el chat. La IA nunca los ve.
- **Terminal** — Consulta tu cuota incluso con OpenCode cerrado.

Para scripts y barras de estado, Quota también ofrece [salida JSON, un archivo de exportación y métricas](../external-integration.md).

## Comandos

| Comando | Pestaña de la ventana de la TUI | Informe en el chat de Desktop y Web |
| --- | --- | --- |
| `/quota` | Limits | Límites y uso de los últimos 7 días |
| `/quota_usage [range]` | Usage | Tokens y costo de la API |
| `/quota_status` | Plugin | Inicios de sesión, proveedores, precios y avisos de configuración |
| `/quota_settings` | Settings | Solo en la TUI |

**Desktop** — En la paleta de comandos, abre **Quota** para ver **Limits** o **Quota Usage** para ver **Cost**. Cambia a **Tokens**, filtra por proveedor, intervalo o sesión y selecciona un modelo para ver los detalles.<br>
**Web** — Solo informes en el chat. Tanto en Desktop como en Web, los comandos con barra publican informes sin generar una respuesta de la IA.

**Períodos de uso** — `today` (por defecto), `24h`, `7d`, `30d`, `90d`, `all`, `session` (incluidos los subagentes) o `between YYYY-MM-DD YYYY-MM-DD`.

Los precios de OpenCode de tu proyecto tienen prioridad en el historial de uso. Consulta [los precios personalizados y los de proveedores conectados](../configuration.md).

### Terminal

Con OpenCode abierto o cerrado:

```bash
npx @slkiser/opencode-quota@latest show
npx @slkiser/opencode-quota@latest status
```

`show` muestra la cuota. `status` comprueba la configuración. Ambos aceptan `--provider <id>` y `--json`. `show --json` también acepta `--threshold <pct>` para avisarte cuando quede poca cuota.

Consulta [las diferencias entre los comandos de terminal](../troubleshooting.md#terminal-commands).

## Ajustes

Abre `/quota_settings` en la TUI o **Settings → Quota** (**Quota Settings**) en Rune Desktop para personalizar la barra lateral abierta o contraída, la línea de estado y las notificaciones en una vista previa 1:1. Arrastra proveedores, filas y separadores en la barra lateral, prueba colores en directo y simula avisos, cuota baja o errores.

En la TUI, elige **Classic** en **Plugin → Settings menu** para recuperar las pestañas **Layout** y **Colors**.

Quota guarda los ajustes en `opencode-quota/settings.jsonc` dentro de la carpeta de configuración de OpenCode y conserva tus comentarios. Edita el archivo directamente para configurar proveedores personalizados, la ruta de Claude CLI o la ruta de exportación.

Añade `"---"` a `sidebar.providerOrder` para insertar un separador. Para redondear los extremos de las barras, cambia `layout.bar` de `blocks` (extremos rectos por defecto) a `rounded-blocks` o `rounded-shades`. En la terminal necesitas una Nerd Font o una fuente adaptada para Powerline con glifos redondeados. [Ajustes, valores predeterminados y ubicación en la TUI y Desktop](../configuration.md)

## Proveedores

Inicia sesión con `/connect` y el proveedor aparece. Activa o desactiva proveedores en `/quota_settings` → **Providers**.

<details>
<summary>25 proveedores compatibles, planes e instrucciones de configuración</summary>

<table>
<tr>
<td valign="top">

| Estadounidenses | Planes |
| --- | --- |
| [Anthropic (Claude)](../providers.md#anthropic-claude)\* | Personal · Empresa |
| [Claude API](../providers.md#claude-api)\* | Personal · Empresa |
| Command Code | Personal · Empresa |
| [Cursor](../providers.md#cursor)\* | Personal · Empresa |
| [Gemini CLI](../providers.md#gemini-cli)\* | Empresa |
| GitHub Copilot | Personal · [Empresa](../providers.md#github-copilot)\* |
| [Google AGY](../providers.md#google-agy-quick-setup)\* | Personal · Empresa |
| [Google AGY (ACP)](../providers.md#google-agy-acp)\* | Personal · Empresa |
| Google AI Plan | Personal |
| Ollama Cloud | Personal |
| OpenAI | Personal · Empresa |
| OpenCode Go | Personal |
| OpenCode Zen | Personal · Empresa |
| OpenRouter | Personal · Empresa |
| xAI | Personal · Empresa |

</td>
<td valign="top">

| Chinos | Planes |
| --- | --- |
| [Alibaba Coding Plan](../providers.md#alibaba-coding-plan)\* | Personal |
| [Alibaba Token Plan](../providers.md#alibaba-token-plan)\* | Personal · Empresa |
| DeepSeek | Personal |
| Kimi Code | Personal · Empresa |
| Kimi Code (CN) | Personal · Empresa |
| MiniMax Token Plan | Personal · Empresa |
| MiniMax Token Plan (CN) | Personal · Empresa |
| [Xiaomi MiMo](../providers.md#xiaomi-mimo)\* | Personal |
| Z.ai Coding Plan | Personal · Empresa |
| Zhipu Coding Plan | Personal · Empresa |

</td>
</tr>
</table>

\* Para los proveedores o planes marcados con un asterisco, sigue las instrucciones del enlace. Los demás funcionan en cuanto inicias sesión.

- **ChatGPT** — Inicia sesión con Codex en OpenCode. Si usas **Sign in with ChatGPT**, [activa la cuota de Codex CLI](../providers.md#openai-and-xai).
- **Gemini** — Gemini CLI solo funciona con cuentas de organización de Gemini Code Assist Standard o Enterprise. Para cuentas personales de Google, usa Google AGY o Google AI Plan.
- **Planes empresariales de proveedores chinos** — Solo ves el uso de tu propia clave de API. Alibaba Token Plan muestra una fila de créditos por puesto.
- **Claves de API** — Quota usa las claves de OpenCode o de una [variable de entorno](../providers.md#api-keys).

[Datos que proporciona cada proveedor](../providers.md#pre-configured-providers)

</details>

### Proveedores personalizados

Consulta la cuota de otro proveedor mediante su API de cuota o una estimación local. [Pídele a tu agente que agregue un proveedor personalizado](../providers.md#custom-providers) y actívalo en `/quota_settings` → **Providers**. Los proveedores personalizados empiezan desactivados.

### Fuentes externas

Los plugins complementarios, las herramientas de rotación de cuentas y los scripts pueden guardar un archivo JSON en la carpeta `sources/` junto a `snapshot-v6.json`. OpenCode Quota muestra la cuota automáticamente. Consulta el [formato de las fuentes](../external-integration.md#publish-quota-from-a-plugin-or-tool).

## Actualizar

```bash
opencode plugin update
```

Reinicia OpenCode. Si vienes de la versión 4.x o 5.x, tus ajustes se convierten automáticamente al iniciar por primera vez. Los comandos anteriores `/tokens_*` siguen funcionando.

[Guía de actualización](../updating.md)

## Solución de problemas

Ejecuta `/quota_status` para comprobar tus inicios de sesión, proveedores y precios. Si OpenCode está cerrado, ejecuta `npx @slkiser/opencode-quota@latest status`.

| Problema | Qué revisar |
| --- | --- |
| Falta un proveedor | Vuelve a iniciar sesión con `/connect` en OpenCode 2. |
| Plugin complementario de Cursor o Google | Colócalo **antes** de `@slkiser/opencode-quota` en `opencode.json`. |
| No se encuentra `claude` o `bl` | Comprueba el [entorno del servicio](../troubleshooting.md#service-environment). |
| `/quota_usage` está vacío | Primero inicia OpenCode y usa un modelo. |
| Falta la interfaz en Desktop | Usa OpenCode `2.6.0+` y activa Quota en **Settings → Extensions → Plugins**. Web no tiene interfaz para plugins. |

[Más soluciones](../troubleshooting.md)

## Referencia

[Configuración](../configuration.md) · [Proveedores](../providers.md) · [Solución de problemas](../troubleshooting.md) · [Integración externa](../external-integration.md) · [Actualizar](../updating.md)

[Documentación de OpenCode](https://opencode.ai/docs/) · [Configuración de OpenCode](https://opencode.ai/docs/config/) · [Plugins de OpenCode](https://opencode.ai/docs/plugins/) · [TUI de OpenCode](https://opencode.ai/docs/tui/) · [Datos de precios de models.dev](https://models.dev/) · [Descargas de Node.js](https://nodejs.org/en/download)

## Colaboradores

Gracias a todas las personas que han contribuido a OpenCode Quota.

<a href="https://github.com/slkiser/opencode-quota/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=slkiser/opencode-quota" />
</a>

## Licencia

MIT. OpenCode Quota no lo desarrolla el equipo de OpenCode y no está afiliado a OpenCode ni a ninguno de los proveedores mencionados arriba.
