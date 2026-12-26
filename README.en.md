# DSH Plugin Center for Alma Desktop

[简体中文](README.md) · [Download v0.8.2](https://github.com/liningbest/alma-dsh-compat/releases/tag/v0.8.2) · [Build & verify](DEVELOPMENT.md) · [Report an issue](https://github.com/liningbest/alma-dsh-compat/issues)

Add **DeepSeek Harness (DSH)** tools and skills to Alma chats. Browse a local catalog, preview what a plugin can do, then choose which chats and agents can use it. Regular tools work without the `dsh` command. A dedicated DSH agent handles plugins that depend on the DSH event loop.

This independent community plugin runs inside Alma without patching the app. The manifest requires Alma 0.4.2985 or later. We tested Alma 0.4.3089 on Apple Silicon macOS. Other platforms remain unverified.

## Install by URL

Copy the repository address below.

```text
https://github.com/liningbest/alma-dsh-compat
```

1. In **Alma → Settings → Plugins → + Install**, select **URL**. Paste the address above and choose **Install**.
2. Review the [permissions](manifest.json) and enable **DSH 插件中心 · DSH Plugin Center**.
3. Open an Alma chat. Click the **stacked layers** icon on the toolbar or run **Open DSH Plugin Center** from the command palette.

Alma's Installed tab lists the center as one plugin. The center has its own Marketplace in the chat sidebar. This is where you install individual DSH packages.

| Find a plugin | Try a tool | Review updates |
| :---: | :---: | :---: |
| <img src="docs/v082-market-en.png" width="275" alt="DSH marketplace with category and capability filters"> | <img src="docs/v082-usage-en.png" width="275" alt="Usage guide for the table_ingest tool and its copyable example"> | <img src="docs/v082-available.png" width="275" alt="Three npm updates pending confirmation"> |

**Need a fixed version or have trouble with GitHub downloads?** Download the [v0.8.2 plugin ZIP](https://github.com/liningbest/alma-dsh-compat/releases/download/v0.8.2/alma-dsh-compat-0.8.2.zip) and its [SHA-256 checksum](https://github.com/liningbest/alma-dsh-compat/releases/download/v0.8.2/alma-dsh-compat-0.8.2.zip.sha256). Extract the ZIP. In **Install → Local**, select the `alma-dsh-compat` folder directly containing `manifest.json`. No Git, npm or build step is required. Use the repository URL in the URL tab. A release page or ZIP address is intended for your browser.

## Your first tool call

1. Start a regular chat with a model that supports tool calling.
2. Open **Marketplace → Tested** and search for `dsh-unitverse`. Click **Install**. Check the author, version and source before choosing **Install & enable**.
3. In the **Usage guide**, find `convert`. If you use a custom tool list, choose **Use in this chat** and confirm. With automatic selection the tool may already be available.
4. Send the prompt below. Look for the actual `convert` call in the conversation and check for a result of **59.545728 km**. A model can also calculate this answer on its own.

> Call convert once to convert 37 miles (mi) to kilometers (km). Show six decimal places.

| 1. Find the tested package | 2. Review the source | 3. Try the example |
| :---: | :---: | :---: |
| <img src="docs/v082-find-en.png" width="275" alt="1. Find the tested package"> | <img src="docs/v082-approve-en.png" width="275" alt="2. Review the source"> | <img src="docs/v082-ready-en.png" width="275" alt="3. Try the example"> |

For a file example, save [routes.csv](https://raw.githubusercontent.com/liningbest/alma-dsh-compat/main/examples/routes.csv) locally and enable `dsh-table-ingest`. Give the tool a readable local path and ask it to show the headers and first two rows. The headers are `线路` and `英里`. The comma inside `海,风` belongs in one cell. Respond to any macOS file access prompt before the call times out.

## Pick a compatible package

Use **All categories** to narrow by purpose, such as Design, Product, Development or Data analysis. Use **All capabilities** to filter by tools, skills, commands or events. Open **Details** to see the compatibility decision. A capability listed in upstream metadata can depend on the original client.

| Mode | Entries | What to expect | Examples |
| --- | ---: | --- | --- |
| Native | 1,024 | Alma tools, on-demand skills and supported static prompts | `dsh-table-ingest`, `dsh-research-skills` |
| Adapted | 148 | Portable backend functions. Original DSH screens may be unavailable. | `dsh-unitverse`, `dsh-suggest-actions` |
| Agent | 369 | DSH events and lifecycle hooks in a dedicated profile | `dsh-answer-timing`, `dsh-message-datetime` |
| Listed only | 16,008 | Source and screening information. Direct install unavailable. | See Details for the reason |

The bundled [Awesome DSH Plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) snapshot dated 2026-12-25 contains **17,549 listings**. Of those, **1,541** passed initial screening. We exercised [nine pinned packages](test/fixtures.json) in integration tests. Screening cannot guarantee compatibility or safety. Browsing works offline. Package installation and update checks need network access.

## Connect a model or agent

| Chat type | Setup |
| --- | --- |
| Regular API model | Open **Installed → Usage guide**. Add the tool or skill to this chat. Tool IDs may begin with `plugin--alma-dsh-compat--`. |
| Local ACP agent such as Codex or Antigravity | First confirm the agent works on its own. Choose **Share with agents** on the tool card, allow the required provider and start a fresh chat. Look for `alma_dsh`. Review any approval prompt before accepting. |
| Per-chat ACP tool selection | In **Runtime**, turn on **Link ACP tool selection**. Start a new chat once, then open **Tools & Skills → MCP Servers → dsh-pick**. Select `tool_convert` to allow `convert`. |
| Dedicated DSH agent | Install `dsh` separately. Under **Runtime**, add the dedicated agent, configure its model credentials, then use its ACP chat. For timing, enable `dsh-answer-timing` and request a `timing_report` for this session. |

Local ACP agents need a working command, authentication and support for per-session stdio MCP. Connecting an agent may change its launch command or local MCP configuration. The center keeps the original settings for disconnect. An existing DeepSeek Harness provider can coexist with the separate `DSH_HOME` used for event plugins. Credentials are not copied into the dedicated profile.

| Combine filters | Find a skill | Inspect runtime options |
| :---: | :---: | :---: |
| <img src="docs/v082-design-en.png" width="275" alt="Design and Tools filters used together"> | <img src="docs/v082-skills-en.png" width="275" alt="Installed research skills with links to usage guides"> | <img src="docs/v082-runtime-en.png" width="275" alt="Runtime options including ACP tool selection and dedicated DSH agent"> |

### Sharing, selection and memory

- **Sharing** determines which providers can access a tool. With ACP selection linked, a custom chat selection narrows that set. Selecting only Read and Glob grants no DSH tools. The agent's built-in tools and unrelated MCP servers remain separate.
- **Selection changes** apply to subsequent calls. Wait for running tasks to finish before switching. A provider may cache its tool list. After initial setup or launch-command changes, open a fresh chat. The advanced first-turn option is off by default and is usually unnecessary in desktop chats.
- **Memory** for native and adapted tools is isolated by plugin and chat, with separate ACP provider scopes. Deselecting a tool can preserve its live state until eviction. The default cache holds up to 24 instances and releases idle instances after 30 minutes. Plugin-owned files, databases and external services have their own sharing policies.
- **Restart recovery** is optional and off by default. It supports a subset of serializable state, up to 256 KiB per snapshot with a 30-day expiry. It cannot restore open connections, timers or arbitrary code. Use it only with trusted plugins. Incognito chats are excluded.

## Language and maintenance

**Language.** Select **Follow Alma**, **简体中文** or **English** at the top. A manual choice persists across restarts. The center includes a bilingual reference for 52 built-in skills. A managed personal skill uses the author's original description in English mode. Chinese notes are preserved for switching back. Third-party text may remain in its original language. Alma's own skill files are untouched.

**Package updates.** In **Installed**, choose **Check all updates** or set **Auto-check** to daily or weekly. The default is off. Checks cover installed npm packages, including disabled ones. Review each update and confirm installation. Check sharing again after an upgrade. Local folders and Git packages may require manual re-import. To import a built package, use **Import** and select a `.tgz`, `.tar.gz` or folder with `package.json`.

**Center updates.** Follow [GitHub Releases](https://github.com/liningbest/alma-dsh-compat/releases). Re-entering the same URL can return the already installed version. Back up the existing center directory, global storage and edited skills. Disable the center, replace the program files with the extracted release in the same location, then refresh, re-enable and verify the version. Keep your data directory.

## Permissions and removal

The center registers tools, reads chat context, writes confirmed selections, manages local files and providers, downloads packages and can issue notifications. Third-party code runs locally with access to the host's resources. Workers manage execution and lifetime without providing a security sandbox. Verify the source before enabling code. Archive checksums detect changed bytes but do not establish trust.

Before removing or moving the center, stop the dedicated agent, turn off ACP selection linking and any enabled first-turn option, restore settings and disconnect each provider. Remove child packages in the center, then remove the dedicated provider and the center in Alma. This avoids leaving commands that reference deleted files. Personal credentials, chat history and generated files can remain on disk.

## Troubleshooting and evidence

- **Can't see the center?** Refresh Settings → Plugins, verify it is enabled, open a chat and search for the command.
- **A tool is missing?** In Installed, use Refresh to confirm the active model and chat. Check the chat selection and provider sharing. A legacy REST send route may reuse an outdated tool list. The desktop chat path supplies the current list.
- **An update fails?** Check the source, checksum, dependency requirements and network access. Keep the working version until the replacement passes review.
- **Reporting a problem?** [Open an issue](https://github.com/liningbest/alma-dsh-compat/issues/new) with OS, Alma version, center version, package and version, chat type, steps and expected behavior. Remove tokens, personal paths and chat data.

[Release checks](STABLE.json) · [Per-turn results](docs/live-0.8.2.json) · [Detailed report in Chinese](docs/live-0.8.2.md) · [Source](src/) · [Third-party notices](NOTICE.txt)

The v0.8.2 regression covered 87 automated tests, nine real packages with a simulated model and 16 live-model turns. The regular API and Codex called the conversion tool. DSH preserved its counter. Antigravity reported tool visibility before and after deselection. This run did not authorize an Antigravity conversion.
