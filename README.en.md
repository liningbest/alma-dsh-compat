# DSH Plugin Center for Alma Desktop

[简体中文](README.md) · [Releases](https://github.com/liningbest/alma-dsh-compat/releases) · [Build and verification](DEVELOPMENT.md) · [Issue tracker](https://github.com/liningbest/alma-dsh-compat/issues)

DSH Plugin Center manages DeepSeek Harness (DSH) plugins in Alma Desktop. It supports regular API models, local ACP agents and a dedicated DSH agent.

**A fresh installation includes the center and its catalog. No third-party DSH plugins are installed or enabled by default.** Users select each package and decide whether to enable it. Sharing tools with agents requires separate authorization.

## Installation and access

**URL installation** — In **Alma → Settings → Plugins → + Install → URL**, enter the repository address below. Confirm installation, review the permissions and enable DSH Plugin Center.

```text
https://github.com/liningbest/alma-dsh-compat
```

**Local installation** — Download the [v0.8.5 plugin ZIP](https://github.com/liningbest/alma-dsh-compat/releases/download/v0.8.5/alma-dsh-compat-0.8.5.zip) and [SHA-256 checksum](https://github.com/liningbest/alma-dsh-compat/releases/download/v0.8.5/alma-dsh-compat-0.8.5.zip.sha256). Verify and extract the ZIP. In **Settings → Plugins → + Install → Local**, select the folder directly containing `manifest.json`. URL installation retrieves the current `main` branch. Release ZIPs provide fixed versions.

**Panel access** — Run **Open DSH Plugin Center** from the command palette. Alma’s **Settings → Plugins** manages the center itself. The center’s sidebar manages individual DSH packages.

Click the stacked layers icon below the message box to browse plugins beside the conversation. The sample chat below shows a search for table tools in the Chinese interface.

![Alma chat with the DSH Plugin Center open on the right](docs/v083-search.png)

[Plugin details](docs/v083-detail.png) · [Command palette](docs/v085-command.png) · [Settings and version](docs/v085-settings.png) · [Update confirmation](docs/v085-update.png)

| Marketplace | Installed | Runtime |
| :---: | :---: | :---: |
| <img src="docs/v082-empty-market-en.png" width="275" alt="Catalog with category, capability and compatibility filters"> | <img src="docs/v082-empty-installed-en.png" width="275" alt="Fresh profile with zero DSH plugins installed"> | <img src="docs/v082-empty-agent-en.png" width="275" alt="Runtime settings with ACP tool selection off"> |

## Plugin management

The following paths start in the DSH Plugin Center panel unless otherwise specified.

| Action | Location and behavior |
| --- | --- |
| Find a package | **Marketplace** supports search by name and filters for category, capability and compatibility. **Details** shows the source, version and limitations. |
| Install from the catalog | **Marketplace → Selected package → Install**. Review the source, version, operating mode and access requirements. After confirming trust, select **Install only** to leave the package disabled or **Install & enable** to activate it. |
| Import a local package | **Import → Check plugin** accepts a `.tgz` or `.tar.gz` archive or a built folder containing `package.json`. Installation requires confirmation after inspection. |
| Enable or disable | **Installed → Selected package → Enable / Disable**. Disabling a package retains its installation record. |
| View available features | **Installed → Selected package → Usage guide** lists tools, required arguments, skills and mode-specific limitations. |
| Add a tool or skill | **Installed → Usage guide → Tool or skill → Use in this chat**. Confirm the target chat. Automatic selection may already include the tool. |
| Change chat selection | In Alma, open **More options → Tools & Skills**. In custom mode, select or deselect individual items. **Installed → Refresh** updates the active chat and model in the panel. |
| Remove a package | **Installed → Selected package → Manage → Uninstall**. Confirm removal. |

## Models and agents

| Scope | Configuration |
| --- | --- |
| Regular API models | Select enabled tools and skills in a chat with a model that supports tool calling. Native and adapted plugins operate without the `dsh` command. |
| Local ACP agents, including Codex and Antigravity | Under **Installed → Selected package → Share with agents**, select and authorize providers. After connecting a provider, open a new chat with it. Shared tools use the `alma_dsh` service. |
| Per-chat ACP selection | Enable **Runtime → Link ACP tool selection**. In a new chat, open **Tools & Skills → MCP Servers → dsh-pick**. Selection can narrow the provider’s access but cannot grant additional permissions. |
| DSH event plugins | Install `dsh` separately. Use **Runtime → Add dedicated agent to Alma**, configure model credentials and select that ACP provider for the chat. The dedicated profile uses its own `DSH_HOME`. |

Local ACP agents require a working local command, authentication and session-level stdio MCP support. External agents determine how they load skills. Provider integration may change launch commands or local MCP settings. The center retains the original settings for disconnection.

**Selection and memory.** ACP selection linking, first-turn compatibility and restart recovery are off by default. Selection changes apply to subsequent calls. Native and adapted plugins use separate runtime instances by chat and ACP provider. Deselecting a tool can preserve its state until eviction. The cache holds up to 24 instances with a 30-minute idle timeout. Plugin-owned files, databases and external services follow their own sharing policies.

Optional restart recovery supports a subset of serializable state, up to 256 KiB per snapshot with a 30-day expiry. It excludes incognito chats, unverified sessions and globally shared instances. Open connections and timers cannot be restored.

## Catalog and compatibility

The bundled [Awesome DSH Plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) snapshot dated 2026-12-25 contains 17,549 entries. In v0.8.5, 1,686 passed initial installation screening. Integration tests cover [nine pinned package versions](test/fixtures.json). Screening does not guarantee compatibility or safety.

Version 0.8.5 adds [145 installable versions](docs/backend-coverage.md) (Chinese), resolves bundled skill resources and suggests relevant skills within the current chat’s permissions.

| Mode | Entries | Supported scope |
| --- | ---: | --- |
| Native | 1,041 | Alma tools, on-demand skills and supported static prompts |
| Adapted | 276 | Portable backend functions. Original DSH screens may be unavailable. |
| Agent | 369 | Event handlers and lifecycle hooks in a dedicated DSH profile |
| Listed only | 15,863 | Source and screening information. Direct installation is unavailable. |

## Language and updates

- **Language** — The panel defaults to **Follow Alma**. Manual choices of **简体中文** or **English** persist across restarts. Third-party content without a translation retains its original language.
- **Skills** — The **Skills** tab includes managed skill descriptions and a bilingual reference for 52 built-in Alma skills. Editing a Chinese summary leaves the skill body and Alma’s built-in files unchanged.
- **Package updates** — Once a package is installed, **Installed → Auto-check** offers Off, Daily and Weekly. The default is Off. **Check all updates** queries installed npm packages on demand. Each update requires confirmation. Other sources may require manual re-import.
- **Center updates** — Use **Check for updates** below the panel title to check GitHub Releases. Daily checks are on by default and can be switched off. Confirm before installing. Uncheck immediate reload to defer activation until the next Alma restart. Versions through v0.8.3 require a first manual upgrade from [GitHub Releases](https://github.com/liningbest/alma-dsh-compat/releases). Submitting an existing URL may return the installed version. Back up the program directory, global storage and edited skills. Disable the center, replace the program files in the same directory, refresh, re-enable and verify the version.

## Permissions and removal

The [manifest](manifest.json) lists permissions to register tools, read chat context, write confirmed selections, manage files and providers, download packages and issue notifications. Third-party code runs locally. Workers do not provide a security sandbox. Checksums verify file integrity only.

Before moving or removing the center, stop the dedicated agent, disable first-turn compatibility and restore ACP selection settings if enabled. Disconnect linked providers to restore their launch commands. Remove individual packages, then remove the dedicated provider and the center in Alma. Personal credentials, chat history and generated files may remain on disk.

## Platform support and technical references

This independent community plugin runs without modifying Alma. The manifest requires Alma 0.4.2985 or later. Testing covered Alma 0.4.3121 on Apple Silicon macOS. Other platforms remain unverified.

[Release checks](STABLE.json) · [Test report in Chinese](docs/live-0.8.5.md) · [Build and verification](DEVELOPMENT.md) · [Source](src/) · [Third-party notices](NOTICE.txt)

Issue reports should include the operating system, Alma and center versions, package name and version, chat type, and reproduction steps. Remove credentials, personal paths and chat content before submitting.
