# 新增 145 个可安装版本

在插件中心的「市场」搜索下表中的包名。v0.8.5 的安装候选从 1,541 个增加到 1,686 个。

- 128 个版本使用转换模式，17 个使用原生模式。与本轮改动前的源码相比，82 个版本从注册失败变为成功，另 63 个已可在本地注册，本轮核对归档后开放市场安装。
- 在隔离进程中逐包检查来源、SHA-256、入口、工具注册、技能文件、停用与清理。共计 551 个工具入口（含 12 个命令）和 93 个技能条目（含 22 个静态提示词）。这些是逐包相加的数量，同时启用可能遇到重名。
- 只通过注册检查的版本不会获得「已实测」标签。原网页面板、服务回调、第三方账号和本机应用都不在注册检查范围内。只安装信任的插件，并确认所需依赖和权限。
- [固定版本、来源和校验值](../data/backend-registrations.json)对应 2026-12-25 的市场快照，后续版本需要单独验证。

## 真实模型会话抽测

在独立 Alma 0.4.3121 实例中同时启用以下五个插件。每个场景新建会话，开放相同的五个目标工具、Skill 和宿主内置工具。中文请求要求使用工具，但没有指定工具名。服务返回的模型名为 `deepseek-flash`，选用 `tool_choice=auto`。核对模型请求、工具返回值和回答，并比较三份输入文件的原始字节。

| 插件版本 | 模型选中的工具 | 结果 |
| --- | --- | --- |
| `dsh-design-leapavid` 1.36.17 | `design_md` | 查到 Linear 的标识 `linear.app`、分类和风格关键词。 |
| `dsh-ai-diagrams` 0.2.0 | `diagram_types` | 加载图表技能并返回 `architecture` 和 `architecture-delta` 两种图的用途。 |
| `dsh-latex-delimiter-fixer` 0.1.0 | `fix_latex_delimiters` | 预览 Markdown 公式定界符转换，报告 2 处替换，文件未改。 |
| `dsh-docx2md` 0.6.8 | `docx2md_inspect` | 识别 2 个段落、1 个 Word 原生公式、0 个 OLE 对象。 |
| `dsh-policy-linter` 0.1.0 | `policy_lint` | 从 2 条中文规则中检出 1 处回复语言冲突。 |

Word 插件初次扫描缺少 Python 依赖。仅在隔离环境安装 `olefile 0.47`、`Pillow 11.3.0` 后通过。插件中心不自动安装这些依赖。

规则检查另有一组英文反例。使用同一插件归档和相同文件，在原生 DSH 0.3.0-rc.5 与 Alma 中均识别 4 条规则，均漏报冲突。中文对照在两端均报告 1 个问题。保留上游行为。

## 按市场分类查找

「入口示例」取自实际注册结果，每个版本最多显示三个。工具和技能数包含命令与静态提示词。类别沿用市场元数据，例如「UI 增强」中的插件只保留可独立使用的聊天能力。

### 工具与能力（34）

| 包名 | 版本 | 模式 | 工具 | 技能 | 入口示例 |
| --- | --- | --- | ---: | ---: | --- |
| [`@local/dsh-weather`](https://github.com/BukSeong/dsh-weather) | 1.3.0 | 转换 | 2 | 0 | `weather_forecast`、`weather_cities` |
| [`@ninkch/dsh-artcraft`](https://github.com/NINKCH/dsh-artcraft) | 0.3.6 | 转换 | 10 | 0 | `artcraft_status`、`artcraft_cli`、`artcraft_control` |
| [`@y9931666/dsh-plugin-treeroute-kb`](https://github.com/9931666/dsh-plugin-TreeRouteKB) | 0.2.3 | 转换 | 8 | 0 | `trkb_init`、`trkb_query`、`trkb_status` |
| [`dsh-ai-diagrams`](https://github.com/xuedipiaofei/dsh-ai-diagrams) | 0.2.0 | 转换 | 7 | 1 | `diagram_save`、`diagram_svg`、`diagram_validate` |
| [`dsh-ai-library`](https://github.com/Instant-KING/dsh-ai-library) | 0.3.39 | 转换 | 17 | 0 | `library_search`、`library_get`、`library_read` |
| [`dsh-ai-nav`](https://github.com/naturalth2012/dsh-ai-nav) | 1.0.1 | 转换 | 6 | 0 | `ai_nav_search`、`ai_nav_recommend`、`ai_nav_browse` |
| [`dsh-ask-around`](https://github.com/ColinCNC/dsh-ask-around) | 0.1.0 | 转换 | 3 | 0 | `ask_ai`、`ask_ai_check`、`ask_ai_stop` |
| [`dsh-bayes-predict`](https://github.com/pg527322814/dsh-bayes-predict) | 1.1.0 | 转换 | 1 | 0 | `bayes_stock_predict` |
| [`dsh-booth-search`](https://github.com/Where227-arch/dsh-booth-search) | 1.5.0 | 转换 | 2 | 0 | `booth_search`、`booth_item` |
| [`dsh-cli-doctor`](https://github.com/MaxHou-infinity/cli-doctor/tree/main/dsh) | 0.4.0 | 转换 | 1 | 0 | `cli_doctor_report` |
| [`dsh-codemap`](https://github.com/vip-pan/dsh-codemap) | 0.1.1 | 原生 | 9 | 0 | `find_symbol`、`get_call_chain`、`get_dependencies` |
| [`dsh-db-mcp`](https://github.com/halcyon6669/dsh-db-mcp) | 3.7.1 | 转换 | 0 | 1 | `db-relations-from-code` |
| [`dsh-deskresume`](https://github.com/FrogFlaying/dsh-deskresume) | 0.2.0 | 转换 | 1 | 0 | `deskresume` |
| [`dsh-dota2bp`](https://github.com/wunianqiebing/dsh-dota2bp) | 1.1.0 | 转换 | 1 | 0 | `dota2_bp` |
| [`dsh-drawio-chat`](https://github.com/xuedipiaofei/dsh-drawio-chat) | 0.4.0 | 转换 | 6 | 0 | `drawio_create`、`drawio_read`、`drawio_apply` |
| [`dsh-figma-mcp`](https://github.com/lubanqihao9875/dsh-figma-mcp) | 1.0.0 | 转换 | 1 | 1 | `cmd_dsh-figma-mcp`、`dsh-figma-mcp-skill` |
| [`dsh-fish-notes`](https://github.com/yeahmahao/dsh-fish-notes) | 0.3.0 | 转换 | 3 | 0 | `record_thought`、`list_thoughts`、`capture_page` |
| [`dsh-handoff-pack`](https://github.com/dingchenhui0618-arch/dsh-handoff-pack) | 0.1.0 | 转换 | 1 | 0 | `handoff_pack` |
| [`dsh-link-collect`](https://github.com/suomir1995/dsh-link-collect) | 0.1.1 | 转换 | 3 | 0 | `link_collect_search`、`link_collect_add`、`link_collect_list` |
| [`dsh-lit-fetch`](https://github.com/loyalchiiina/dsh-lit-fetch) | 1.1.2 | 转换 | 4 | 0 | `search_papers`、`download_papers`、`generate_manifest` |
| [`dsh-local-kb`](https://github.com/hql6662/dsh-local-kb) | 0.2.0 | 转换 | 1 | 0 | `kb` |
| [`dsh-loop-habits`](https://github.com/alnxd/dsh-loop-habits) | 1.0.2 | 转换 | 6 | 0 | `habit_list`、`habit_create`、`habit_checkin` |
| [`dsh-midi-analyze`](https://github.com/dafeiyu-games/dsh-midi-analyze) | 0.1.0 | 原生 | 1 | 0 | `midi_analyze` |
| [`dsh-plugin-onenote`](https://github.com/hestudio-community/dsh-plugin-onenote) | 0.2.5 | 转换 | 4 | 0 | `onenote_status`、`onenote_list_pages`、`onenote_search` |
| [`dsh-plugin-snapshot`](https://github.com/Uesccda/dsh-plugin-snapshot) | 0.4.0 | 转换 | 3 | 0 | `plugin_updates`、`plugin_snapshot`、`plugin_doctor` |
| [`dsh-postman-desktop`](https://github.com/zhounian6688-like/dsh-postman-desktop) | 1.1.0 | 转换 | 1 | 0 | `http_request_desktop` |
| [`dsh-r-workbench`](https://github.com/HougeLangley/dsh-r-workbench) | 1.0.0 | 原生 | 6 | 0 | `r_env`、`r_ingest`、`r_assess` |
| [`dsh-rss`](https://github.com/weixshaw/dsh-rss) | 0.6.1 | 转换 | 2 | 0 | `rss_recent_digest`、`rss_article_digest` |
| [`dsh-rulebook`](https://github.com/474885697-alt/dsh-kit/tree/main/plugins/dsh-rulebook) | 0.1.0 | 转换 | 2 | 0 | `rulebook_extract`、`rulebook_check` |
| [`dsh-split-proof`](https://github.com/dingchenhui0618-arch/dsh-split-proof) | 0.1.0 | 转换 | 1 | 0 | `split_proof` |
| [`dsh-video-clip`](https://github.com/jhao0413/dsh-video-clip) | 0.1.1 | 原生 | 3 | 1 | `video_clip_download`、`video_clip_verify`、`file_share` |
| [`dsh-video-merger`](https://github.com/a-mochis/dsh-video-merger) | 1.1.0 | 转换 | 1 | 0 | `merge_folder_videos` |
| [`dsh-windows-toolbox`](https://github.com/Jessicaisleep/dsh-windows-toolbox) | 0.2.2 | 转换 | 12 | 0 | `wpm_status`、`wpm_list`、`wpm_detail` |
| [`dsh-zhihu-digest`](https://github.com/lightchaser211/dsh-zhihu-digest) | 2.5.0 | 转换 | 1 | 0 | `zhihu_digest` |

### UI 增强（23）

| 包名 | 版本 | 模式 | 工具 | 技能 | 入口示例 |
| --- | --- | --- | ---: | ---: | --- |
| [`@focus-daima/gis-workbench`](https://github.com/yinchuanqi/gis-workbench) | 0.9.11 | 转换 | 2 | 0 | `gis_add_layer`、`gis_set_view` |
| [`@forfeeling/dsh-media-player`](https://github.com/forfeeling/dsh-media-player) | 0.2.2 | 转换 | 1 | 1 | `media_show`、`prompt-1` |
| [`@local/dsh-bookshelf`](https://github.com/lima1217/dsh-bookshelf) | 1.2.0 | 转换 | 5 | 0 | `bookshelf_list`、`bookshelf_stats`、`bookshelf_add` |
| [`@philomelcc/dsh-ui-design`](https://github.com/philomelcc/dsh-ui-design) | 0.3.8 | 转换 | 1 | 1 | `ui_design`、`prompt-1` |
| [`dsh-better-todo`](https://github.com/lewisyoung0914/dsh-better-todo) | 1.8.4 | 转换 | 6 | 0 | `cmd_todo`、`todo_list`、`todo_add` |
| [`dsh-cad-viewer`](https://github.com/CMoyuer/dsh-cad-viewer) | 0.2.0 | 转换 | 5 | 0 | `add_3dmodel`、`list_3dmodels`、`delete_3dmodel` |
| [`dsh-calendar-lite`](https://github.com/secwsstest/dsh-calendar-lite) | 0.2.2 | 转换 | 6 | 0 | `calendar_add`、`calendar_add_many`、`calendar_query` |
| [`dsh-chat-tags`](https://github.com/Zi-Kong/dsh-tag) | 0.1.0 | 转换 | 3 | 0 | `chat_tags_list`、`chat_tags_mark`、`chat_tags_delete` |
| [`dsh-copper-oil`](https://github.com/xinyuzi/copper-oil-plugin) | 1.7.5 | 转换 | 1 | 0 | `copper_oil_snapshot` |
| [`dsh-design-leapavid`](https://github.com/magiccyclingz/dsh-design-leapavid) | 1.36.17 | 转换 | 1 | 0 | `design_md` |
| [`dsh-edu-workbench`](https://github.com/waowoo/dsh-edu-workbench) | 0.24.0 | 转换 | 8 | 11 | `edu_workbench_status`、`edu_classes`、`edu_seats` |
| [`dsh-freebie-radar`](https://github.com/stallenlu/dsh-freebie-radar) | 0.1.0 | 转换 | 1 | 0 | `freebie_radar` |
| [`dsh-hardware-monitor`](https://github.com/tyvtjhj/system-resource-monitor/tree/main/plugins/dsh-hardware-monitor) | 2.0.0 | 转换 | 1 | 0 | `hardware_monitor_status` |
| [`dsh-lanhu-proto`](https://github.com/qq304379685/dsh-lanhu-dashboard-x) | 0.1.2 | 转换 | 4 | 0 | `lanhu_proto_docs`、`lanhu_proto_teams`、`lanhu_proto_pages` |
| [`dsh-memo`](https://github.com/LohriX/dsh-memo) | 0.2.1 | 转换 | 1 | 0 | `memo` |
| [`dsh-note-wall`](https://github.com/dream-office/dsh-note-wall) | 1.2.0 | 转换 | 1 | 0 | `note_wall_add` |
| [`dsh-plugin-sticky-wall`](https://github.com/zmengle/dsh-plugin-sticky-wall) | 1.8.0 | 转换 | 5 | 0 | `sticky_wall_list`、`sticky_wall_add`、`sticky_wall_update` |
| [`dsh-raindrop`](https://github.com/houdinicc/dsh-raindrop) | 0.1.1 | 转换 | 2 | 0 | `raindrop_overview`、`raindrop_search` |
| [`dsh-sticky-notes`](https://github.com/charrywhite/dsh-sticky-notes) | 0.1.0 | 转换 | 2 | 0 | `sticky_notes_read`、`sticky_notes_add` |
| [`dsh-system-monitor`](https://github.com/AnthonyMura/dsh-system-monitor) | 0.1.0 | 转换 | 1 | 0 | `system_stats` |
| [`dsh-todo-inbox`](https://github.com/lumoping/dsh-todo-inbox) | 0.2.2 | 转换 | 4 | 1 | `inbox_add`、`inbox_update`、`inbox_done` |
| [`dsh-ui-design-pro`](https://github.com/xuekele0717/dsh-ui-design-pro) | 1.0.0 | 转换 | 1 | 1 | `ui_design_pro`、`prompt-1` |
| [`dshjieqi-card`](https://github.com/SDSAEWQ/yueling) | 0.13.3 | 转换 | 0 | 1 | `jieqi` |

### 开发与运行时（11）

| 包名 | 版本 | 模式 | 工具 | 技能 | 入口示例 |
| --- | --- | --- | ---: | ---: | --- |
| [`@yggizz/dsh-sync-panel`](https://github.com/yggizz/dsh-plugins/tree/main/packages/dsh-sync-panel) | 0.1.0 | 转换 | 1 | 0 | `dsh_sync` |
| [`cadence-skill`](https://github.com/myd74108520/cadence-skill) | 1.10.0 | 转换 | 6 | 0 | `skill_api`、`skill_check`、`skill_generate` |
| [`dsh-build-ship`](https://github.com/474885697-alt/dsh-kit/tree/main/plugins/dsh-build-ship) | 0.1.0 | 转换 | 3 | 0 | `ship_build`、`ship_collect`、`ship_run` |
| [`dsh-housekeeper`](https://github.com/guo6x/dsh-housekeeper) | 0.3.4 | 转换 | 3 | 0 | `housekeeper_report`、`housekeeper_plan`、`housekeeper_clean` |
| [`dsh-kit-guardian`](https://github.com/474885697-alt/dsh-kit/tree/main/plugins/dsh-kit-guardian) | 0.1.0 | 转换 | 3 | 0 | `plugin_health`、`plugin_backup`、`plugin_rollback` |
| [`dsh-plugin-kit`](https://github.com/maxisoft-git/dsh-plugin-kit) | 0.1.0 | 原生 | 3 | 0 | `cmd_new-plugin`、`cmd_verify-plugin`、`plugin_kit` |
| [`dsh-policy-linter`](https://github.com/Yyhy110421/dsh-policy-linter) | 0.1.0 | 转换 | 1 | 1 | `policy_lint`、`prompt-1` |
| [`dsh-preflight`](https://github.com/mouyu6508-hue/dsh-preflight) | 0.1.1 | 转换 | 3 | 0 | `preflight_check`、`preflight_inventory`、`preflight_updates` |
| [`dsh-shipcheck`](https://github.com/guo6x/dsh-shipcheck) | 0.4.2 | 转换 | 5 | 0 | `shipcheck_run`、`shipcheck_matrix`、`shipcheck_flow` |
| [`dsh-ue-asset`](https://github.com/Sumcam-L/dsh-ue-asset/tree/main/plugin) | 0.1.11 | 转换 | 17 | 0 | `uea_open_game`、`uea_paks`、`uea_get_tag` |
| [`dsh-workbuddy-publish`](https://github.com/horhehuhe/dsh-workbuddy-publish) | 0.1.0 | 原生 | 5 | 0 | `workbuddy_status`、`workbuddy_publish_cloud_app`、`workbuddy_list_cloud_apps` |

### 工作流与自动化（10）

| 包名 | 版本 | 模式 | 工具 | 技能 | 入口示例 |
| --- | --- | --- | ---: | ---: | --- |
| [`@bushizhanghan/dsh-weapp-loop`](https://github.com/bushizhanghan/dsh-weapp-loop) | 0.1.4 | 转换 | 6 | 0 | `weapp_status`、`weapp_projects`、`weapp_open` |
| [`@local/gcua`](https://github.com/zhaochengbiao005/dsh-gcua) | 1.0.2 | 原生 | 3 | 1 | `gcua_step`、`gcua_status`、`gcua_reset` |
| [`dsh-agent-todo`](https://github.com/329604421/dsh-agent-todo) | 0.1.2 | 转换 | 1 | 0 | `agent_todo` |
| [`dsh-bmad-method`](https://github.com/ph1996-cn/dsh-BMAD-Method) | 0.4.0 | 转换 | 3 | 39 | `bmad_modules_list`、`bmad_module_toggle`、`bmad_update` |
| [`dsh-content-hub`](https://github.com/flyingHX/DSH-Content-Hub) | 1.0.0 | 原生 | 5 | 0 | `ingest_source`、`extract_atoms`、`adapt_for_medium` |
| [`dsh-quadrant-todo`](https://github.com/ZIYE-JK/dsh-quadrant-todo) | 1.8.5 | 转换 | 1 | 0 | `personal_todo` |
| [`dsh-sort-out-the-thoughts`](https://github.com/hulibuld/dsh-sort-out-the-thoughts) | 0.3.10 | 转换 | 1 | 0 | `sort_out_thoughts` |
| [`dsh-speccode`](https://github.com/vip-pan/dsh-speccode) | 0.1.1 | 原生 | 11 | 0 | `read-config`、`write-config`、`backup-config` |
| [`dsh-todo-list`](https://github.com/Zcc50/dsh-rebuild/tree/main/todo-list) | 1.4.0 | 转换 | 3 | 0 | `todo_list`、`todo_add`、`todo_update` |
| [`recowork-dsh`](https://github.com/recoluan/recowork/tree/main/packages/recowork-dsh) | 0.4.0 | 转换 | 3 | 1 | `recowork_init`、`recowork_status`、`recowork_import` |

### 娱乐（10）

| 包名 | 版本 | 模式 | 工具 | 技能 | 入口示例 |
| --- | --- | --- | ---: | ---: | --- |
| [`@dsh-external/dsh-music`](https://github.com/xiekai886/dsh-MusicPlayer) | 0.1.0 | 转换 | 1 | 0 | `music` |
| [`@kidlab/dsh-kid-coder`](https://github.com/baixiaoustc/dsh-kidlab/tree/main/plugins/kid-coder) | 0.2.0 | 转换 | 5 | 0 | `kid_run`、`kid_explain`、`kid_practice` |
| [`@kidlab/dsh-kid-memory`](https://github.com/baixiaoustc/dsh-kidlab/tree/main/plugins/kid-memory) | 0.2.0 | 转换 | 4 | 0 | `mem_workbench`、`mem_now`、`mem_top` |
| [`@kidlab/dsh-kid-process`](https://github.com/baixiaoustc/dsh-kidlab/tree/main/plugins/kid-process) | 0.2.0 | 转换 | 4 | 0 | `proc_count`、`proc_busiest`、`proc_family` |
| [`@kidlab/dsh-kid-storage`](https://github.com/baixiaoustc/dsh-kidlab/tree/main/plugins/kid-storage) | 0.2.0 | 转换 | 3 | 0 | `storage_boxes`、`storage_home`、`storage_heavy` |
| [`@kidlab/dsh-kid-sysmon`](https://github.com/baixiaoustc/dsh-kidlab/tree/main/plugins/kid-sysmon) | 0.2.0 | 转换 | 1 | 0 | `system_status` |
| [`@naturalth2012/middle-earth-atlas`](https://github.com/naturalth2012/middle-earth-atlas) | 1.0.0 | 转换 | 12 | 0 | `middle_earth_theme`、`middle_earth_analysis`、`middle_earth_progress` |
| [`dsh-gonic`](https://github.com/omdsh-dev/dsh-gonic) | 0.3.1 | 转换 | 8 | 1 | `gonic_status`、`gonic_search`、`gonic_browse` |
| [`dsh-liuyao`](https://github.com/lctfwyt/dsh-liuyao) | 0.2.2 | 转换 | 2 | 1 | `liuyao_cast`、`liuyao_cases`、`liuyao-divination` |
| [`dsh-pet-coo-link`](https://github.com/huang2000di/dsh-pet-coo-link) | 0.4.0 | 转换 | 5 | 0 | `pet_coo_status`、`pet_coo_toggle`、`pet_coo_say` |

### 记忆（9）

| 包名 | 版本 | 模式 | 工具 | 技能 | 入口示例 |
| --- | --- | --- | ---: | ---: | --- |
| [`deepseek-plastic-memory`](https://github.com/Yixianqzm/deepseek-plastic-memory) | 3.12.1 | 转换 | 12 | 0 | `plastic_memory_classify`、`plastic_memory_all`、`plastic_memory_idx` |
| [`dsh-decay-memory`](https://github.com/ZyxQl-Ala/dsh-decay-memory) | 0.3.0 | 转换 | 6 | 0 | `memory_add`、`memory_search`、`memory_touch` |
| [`dsh-flomo`](https://github.com/zhengjy01/dsh-flomo) | 0.2.2 | 转换 | 3 | 1 | `flomo_send`、`flomo_config`、`flomo_status` |
| [`dsh-memory-markdown`](https://github.com/WYR-233/dsh-memory-lite) | 0.8.5 | 转换 | 2 | 1 | `memory_find`、`cmd_memory`、`memory-library` |
| [`dsh-notes`](https://github.com/suomir1995/dsh-notes) | 0.1.1 | 转换 | 6 | 0 | `note_root`、`note_list`、`note_rules` |
| [`dsh-notion-connector`](https://github.com/zhengjy01/dsh-notion-connector) | 0.1.2 | 转换 | 6 | 1 | `notion_search`、`notion_read_page`、`notion_query_database` |
| [`dsh-obsidian-memory`](https://github.com/aoyamabf-max/dsh-obsidian-memory) | 0.3.2 | 转换 | 7 | 1 | `obsidian_remember`、`obsidian_search`、`obsidian_context` |
| [`dsh-source-inbox`](https://github.com/Jessicaisleep/dsh-source-inbox) | 0.2.2 | 转换 | 17 | 0 | `inbox_status`、`inbox_sources`、`inbox_list` |
| [`lv999-dsh-memo`](https://github.com/silverwolf2me/dsh-memo) | 0.5.0 | 转换 | 12 | 0 | `memo_guide`、`memo_outline`、`memo_section` |

### 文档与渲染（8）

| 包名 | 版本 | 模式 | 工具 | 技能 | 入口示例 |
| --- | --- | --- | ---: | ---: | --- |
| [`@longbowzz/dsh-codegraph`](https://github.com/longbowzz/CodeGraph) | 0.4.1 | 转换 | 3 | 1 | `codegraph_build`、`codegraph_walkthrough_build`、`codegraph_list` |
| [`@qiyaogongfang/dsh-kb`](https://github.com/qiyaogongfang/dsh-kb) | 1.0.4 | 转换 | 5 | 0 | `kb_search`、`kb_get`、`kb_save` |
| [`babeldoc-on-dsh`](https://github.com/Alex-yuanli/babeldoc-on-dsh) | 0.2.4 | 原生 | 2 | 0 | `babeldoc_translate`、`cmd_babeldoc` |
| [`dsh-docx2md`](https://github.com/stallenlu/dsh-docx2md) | 0.6.8 | 原生 | 3 | 1 | `docx2md_inspect`、`docx2md_extract`、`docx2md_build` |
| [`dsh-latex-delimiter-fixer`](https://github.com/Mach1ne333/dsh-latex-delimiter-fixer) | 0.1.0 | 原生 | 2 | 0 | `fix_latex_delimiters`、`cmd_fixlatex` |
| [`dsh-local-kb-host`](https://github.com/YE-LIGHT/local-kb-mcp/tree/main/packages/dsh-ai-kb) | 0.3.0 | 转换 | 7 | 1 | `aikb_search`、`aikb_overview`、`aikb_stats` |
| [`dsh-paper-dual`](https://github.com/mount9527/paper-dual-reducer) | 0.8.3 | 转换 | 5 | 0 | `paper_dual_status`、`paper_dual_diagnose`、`paper_dual_rewrite` |
| [`dsh-textbook-parser`](https://github.com/teanuky/dsh-textbook-parser) | 1.3.0 | 转换 | 1 | 1 | `textbook_archive`、`textbook-parser` |

### 视觉与多模态（7）

| 包名 | 版本 | 模式 | 工具 | 技能 | 入口示例 |
| --- | --- | --- | ---: | ---: | --- |
| [`dsh-draw-router`](https://github.com/xiaozhe7772222/dsh-draw-router) | 0.1.1 | 转换 | 2 | 0 | `draw_image`、`draw_list_sources` |
| [`dsh-eyesight`](https://github.com/yanming119/dsh-spectacles/tree/main/eyesight) | 1.1.0 | 转换 | 3 | 1 | `sight_see`、`sight_fonts`、`sight_check` |
| [`dsh-feiyu-vision`](https://github.com/XXGJ666/dsh-feiyu-vision) | 0.1.4 | 转换 | 1 | 0 | `see_image` |
| [`dsh-novelai`](https://github.com/ysiguu/dsh-novelai) | 1.2.0 | 转换 | 3 | 0 | `nai_image`、`nai_status`、`nai_prompt` |
| [`dsh-ocr-assist`](https://github.com/twxpda/dsh-ocr-assist) | 1.0.1 | 转换 | 3 | 1 | `ocr_probe`、`ocr_image`、`ocr_selfcheck` |
| [`dsh-spectacles`](https://github.com/yanming119/dsh-spectacles) | 1.1.2 | 转换 | 3 | 1 | `look`、`read_text`、`see` |
| [`dsh-video-prompt`](https://github.com/mujizi/dsh-video-prompt) | 0.3.2 | 转换 | 3 | 0 | `video_prompt_index`、`video_prompt_list`、`video_prompt_get` |

### 用量与计费（6）

| 包名 | 版本 | 模式 | 工具 | 技能 | 入口示例 |
| --- | --- | --- | ---: | ---: | --- |
| [`@chen-001/dsh-opencode-usage`](https://github.com/vinyumao/dsh-opencode-usage) | 0.1.0 | 转换 | 1 | 1 | `opencode_go_usage`、`prompt-1` |
| [`@local/dsh-magpie-monitor`](https://github.com/msudustin/dsh-magpie-monitor) | 1.8.0 | 转换 | 1 | 0 | `magpie_usage` |
| [`dsh-daylens`](https://github.com/zuoyunlai/dsh-daylens) | 0.2.1 | 转换 | 1 | 0 | `habit_read` |
| [`dsh-plugin-token-usage`](https://github.com/Hjay1101/dsh-plugin-token-usage) | 2.3.1 | 转换 | 1 | 0 | `usage_report` |
| [`dsh-token-ledger`](https://github.com/LohriX/dsh-token-ledger) | 0.9.0 | 转换 | 1 | 0 | `token_ledger` |
| [`dsh-usage-heatmap`](https://github.com/zeng6125-rgb/dsh-usage-heatmap) | 0.2.0 | 转换 | 1 | 0 | `_dsh_usage_heatmap_status` |

### 技能包（6）

| 包名 | 版本 | 模式 | 工具 | 技能 | 入口示例 |
| --- | --- | --- | ---: | ---: | --- |
| [`dsh-aesthetics-os`](https://github.com/Greatbeing/Aesthetics-OS) | 0.2.0 | 原生 | 23 | 2 | `aos_probe`、`aos_init`、`aos_propose` |
| [`dsh-guizang-design`](https://github.com/op7418/dsh-guizang-design) | 0.1.4 | 转换 | 2 | 5 | `guizang_library_add`、`guizang_voice`、`guizang-page-skill` |
| [`dsh-skill-author`](https://github.com/Apq/dsh-skill-author) | 1.4.1 | 原生 | 1 | 0 | `skill_manage` |
| [`dsh-stock-jt`](https://github.com/westwind2022/dsh-stock-jt) | 0.1.0 | 转换 | 0 | 1 | `technical-analysis` |
| [`dsh-video-narrator`](https://github.com/t1897/dsh-video-narrator) | 0.1.0 | 转换 | 1 | 1 | `cmd_vcn-history`、`video-narrator` |
| [`go-develope-master`](https://github.com/mengzhuo/go-develope-master) | 0.3.1 | 原生 | 1 | 3 | `modern_go_guidelines`、`go-performance`、`use-modern-go` |

### 语音与音频（4）

| 包名 | 版本 | 模式 | 工具 | 技能 | 入口示例 |
| --- | --- | --- | ---: | ---: | --- |
| [`dsh-audio-player`](https://github.com/15060899827/dsh-audio-player) | 1.0.0 | 转换 | 1 | 0 | `play_audio` |
| [`dsh-audio-post`](https://github.com/474885697-alt/dsh-kit/tree/main/plugins/dsh-audio-post) | 0.1.0 | 转换 | 4 | 0 | `audio_info`、`audio_convert`、`audio_preset` |
| [`dsh-meeting-local`](https://github.com/Ethan-lamlam/dsh-meeting) | 0.2.1 | 转换 | 2 | 0 | `meeting_list`、`meeting_transcript` |
| [`dsh-sheet-music`](https://github.com/Z-Zoneh/dsh-sheet-music) | 1.1.0 | 原生 | 1 | 0 | `sheet` |

### 通知与集成（4）

| 包名 | 版本 | 模式 | 工具 | 技能 | 入口示例 |
| --- | --- | --- | ---: | ---: | --- |
| [`dsh-feishu-cli`](https://github.com/hoyin-law/dsh-feishu-cli) | 1.0.0 | 转换 | 2 | 1 | `feishu_cli`、`feishu_auth`、`prompt-1` |
| [`dsh-localnotify`](https://github.com/yakoylp/dsh-localnotify) | 1.4.1 | 转换 | 1 | 0 | `notify_add` |
| [`dsh-qq-notify`](https://github.com/wodongx123/dsh-qq-notify) | 1.0.0 | 转换 | 8 | 0 | `qq_send`、`qq_status`、`qq_napcat` |
| [`dsh-tc-mail`](https://github.com/HughPython/dsh-tc-mail) | 0.1.0 | 转换 | 5 | 1 | `mail_list`、`mail_read`、`mail_search` |

### 模型与账号接入（3）

| 包名 | 版本 | 模式 | 工具 | 技能 | 入口示例 |
| --- | --- | --- | ---: | ---: | --- |
| [`@aleixrocal/dsh-subagent-routing`](https://github.com/AleixRocal/dsh-subagent-routing) | 0.6.1 | 转换 | 3 | 2 | `cmd_dsh-subagent-routing`、`subagent_route`、`subagent_team_plan` |
| [`@hongmaple0820/dsh-aihot`](https://github.com/hongmaple0820/dsh-plugin-pack/tree/main/packages/dsh-aihot) | 2.4.1 | 转换 | 8 | 0 | `aihot_latest`、`aihot_search`、`aihot_hot` |
| [`dsh-kit-ai-gateway`](https://github.com/474885697-alt/dsh-kit/tree/main/plugins/dsh-kit-ai-gateway) | 0.1.0 | 转换 | 3 | 0 | `gateway_keys`、`gateway_pick`、`gateway_usage` |

### 会话与消息（3）

| 包名 | 版本 | 模式 | 工具 | 技能 | 入口示例 |
| --- | --- | --- | ---: | ---: | --- |
| [`dsh-kit-session-hygiene`](https://github.com/474885697-alt/dsh-kit/tree/main/plugins/dsh-kit-session-hygiene) | 0.1.0 | 转换 | 3 | 0 | `session_report`、`session_archive`、`session_delete` |
| [`dsh-rollover`](https://github.com/ZyxQl-Ala/dsh-rollover) | 0.2.0 | 转换 | 2 | 0 | `rollover_status`、`rollover_handoff` |
| [`dsh-web-share`](https://github.com/huang13113/dsh-web-share) | 0.3.1 | 转换 | 1 | 0 | `read_deepseek_web` |

### Git 与代码评审（3）

| 包名 | 版本 | 模式 | 工具 | 技能 | 入口示例 |
| --- | --- | --- | ---: | ---: | --- |
| [`dsh-gitdeck`](https://github.com/hulibuld/dsh-gitdeck) | 0.1.1 | 转换 | 1 | 1 | `github_api`、`prompt-1` |
| [`dsh-github-manager`](https://github.com/LLL-lyh0/dsh-github-manager) | 1.2.1 | 转换 | 2 | 0 | `github_accounts`、`github_api` |
| [`dsh-worktree-audit`](https://github.com/tony-aikit/dsh-worktree-audit) | 0.1.0 | 原生 | 2 | 0 | `worktree_audit`、`cmd_worktrees` |

### 浏览器与网页（2）

| 包名 | 版本 | 模式 | 工具 | 技能 | 入口示例 |
| --- | --- | --- | ---: | ---: | --- |
| [`dsh-pilot`](https://github.com/guo6x/dsh-pilot) | 0.7.4 | 转换 | 17 | 0 | `pilot_open`、`pilot_snapshot`、`pilot_diff` |
| [`dsh-web-pick`](https://github.com/Chenghui-Liang/dsh-web-pick) | 1.3.1 | 转换 | 1 | 0 | `webpick_status` |

### 安全与权限（2）

| 包名 | 版本 | 模式 | 工具 | 技能 | 入口示例 |
| --- | --- | --- | ---: | ---: | --- |
| [`dsh-wechat-draft-gate`](https://github.com/dingchenhui0618-arch/dsh-wechat-draft-gate) | 0.1.0 | 转换 | 3 | 0 | `wechat_stage_draft`、`cmd_send`、`cmd_drafts` |
| [`privacy-policy-checker`](https://github.com/qianyu0620/Privacy-Policy-Checker) | 2.0.1-beta | 转换 | 6 | 0 | `privacy_compliance_probe`、`privacy_compliance_analyze`、`privacy_compliance_export` |
