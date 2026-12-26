# Build & verify · 构建与复测

[中文](README.md) · [English](README.en.md) · [Releases](https://github.com/liningbest/alma-dsh-compat/releases)

## Get the source · 获取源码

Alma installs the default branch's archive. The root contains the shipped runtime. Git archive rules exclude development files from the installation. For source, **clone the repository** or use the explicit `alma-dsh-compat-0.8.2-source.zip` asset in Releases. The auto-generated GitHub archives may contain only the installable files.

根目录的构建产物供 Alma 直接下载。开发时请克隆仓库或下载 Release 中带 `-source.zip` 后缀的完整源码包。请在 `src/`、`ui/` 和 `scripts/` 修改源文件，避免直接编辑根目录构建产物。

```sh
git clone https://github.com/liningbest/alma-dsh-compat.git
cd alma-dsh-compat
git checkout v0.8.2
npm ci
npm test
```

Use Node.js 22.15+ and npm. The package lock and project npm configuration pin dependencies and disable install scripts. `npm test` builds into `dist/alma-dsh-compat` and runs the automated suite. `npm run test:market` requires network access and checks external package metadata and downloads.

构建要求 Node.js 22.15+。单元测试会先构建 `dist/alma-dsh-compat`。市场复测需要联网，依赖上游版本和网络状况。已发布的 ZIP 保留了打包时间等元数据，本地重新打包的摘要可能不同。

## Desktop tests · 桌面集成测试

The integration suite requires macOS, `/Applications/Alma.app`, Chrome, Python 3, curl, sandbox-exec and an npm-style global DSH installation. It creates disposable data and home directories, downloads the pinned fixtures and uses a local simulated chat model. Set `CHROME` to override the browser path. Never publish raw test logs, which may contain host prompts.

```sh
npm run accept
```

For a public URL test of the current stable version, use the official plugin ZIP as a reference. The test sends the **repository URL** to a fresh Alma server and compares the installed files against the reference ZIP. Use the current test harness on main. It restarts the isolated server without internet after the GitHub download, so the offline update test still exercises a network failure.

以下测试用官方 ZIP 校验安装结果。实际安装源是公开仓库 URL。请使用 main 分支的测试脚本，安装成功后它会以断网模式重启隔离服务，单独验证更新失败时的行为。若仓库已更新，请切换到新的稳定版并使用相应的校验值。

```sh
git switch main
mkdir -p release
(
  cd release
  for suffix in zip zip.sha256
  do
    curl -fLO "https://github.com/liningbest/alma-dsh-compat/releases/download/v0.8.2/alma-dsh-compat-0.8.2.${suffix}"
  done
  shasum -a 256 -c alma-dsh-compat-0.8.2.zip.sha256
)
ALMA_DSH_VERIFY_GITHUB=1 ALMA_DSH_ZIP=release/alma-dsh-compat-0.8.2.zip python3 test/accept.py
```

## Release files · 发布文件

1. Build and test on macOS. `npm run package` creates a new plugin ZIP and SHA-256 file using `zip`. Save the accepted artifact before rebuilding.
2. Record its version, checksum and evidence in `STABLE.json`. Run `node scripts/stage-release.mjs` to copy the verified build to the repository root. Use `node scripts/stage-release.mjs --check` for a read-only comparison.
3. Check that `git archive` contains only the runtime. Package the full tagged tree separately using `git ls-files` and `zip` in a clean checkout. Upload the plugin ZIP, source ZIP and their checksums.
4. Verify the public downloads without authentication and run the URL test above in an isolated profile. Recheck the source and version before publishing any compatibility claims.

发布前要确保根目录、构建目录与通过验收的 ZIP 内容一致。`STABLE.json` 记录发布包摘要。重新生成市场数据的步骤见[中文进阶手册](GUIDE.zh-CN.md)。
