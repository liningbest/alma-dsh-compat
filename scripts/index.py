"""Compile the offline market from plugins.json and the three scan exports."""

import csv
import gzip
import json
import sys
from pathlib import Path

catalog = json.loads(Path(sys.argv[1]).read_text())
directory = Path(sys.argv[2])
pool = {}
for f, mode in [
    ("首版整包候选", "native"),
    ("仅后端转换待测", "convert"),
    ("DSH-Agent事件插件待测", "agent"),
]:
    with (directory / (f + ".csv")).open(encoding="utf-8-sig") as file:
        for r in csv.DictReader(file):
            pool[int(r["序号"])] = mode
rows = []
with (directory / "全部插件.csv").open(encoding="utf-8-sig") as file:
    for i, (p, r) in enumerate(zip(catalog["plugins"], csv.DictReader(file)), 1):
        assert r["仓库"] == p["url"] and int(r["序号"]) == i
        mode = pool.get(i)
        item = dict(
            id=i,
            name=p["npm"] or p["name"],
            url=p["url"],
            description=(
                (p.get("description") or {}).get("zh")
                or (p.get("description") or {}).get("en")
                or ""
            )[:240],
            category=catalog["categories"]
            .get(p["category"], {})
            .get("zh", p["category"]),
            version=p["version"] or r["清单版本"],
            downloads=p["downloads"] or 0,
        )
        if mode:
            item.update(
                mode=mode,
                sha=r["压缩包SHA256"],
                source=r["来源"],
                pkg=r["清单包名"].lstrip("'"),
                cap=p.get("capabilities", []),
                risk=r["复核信号"],
                methods=r["调用方法"][:300],
                events=r["事件及扩展"][:260],
            )
            if r["来源"] == "release":
                item["archive"] = p.get("tarball")
        else:
            item["reason"] = r["不纳入整包原因"][:120] or r["结论"]
        rows.append(item)
assert len(rows) == catalog["count"]
Path("data/catalog.json.gz").write_bytes(
    gzip.compress(
        json.dumps(
            dict(date=catalog["updated"], rows=rows),
            ensure_ascii=False,
            separators=(",", ":"),
        ).encode(),
        mtime=0,
    )
)
