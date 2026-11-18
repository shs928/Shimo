"""三栏工作台的目录范围、摘要、搜索及分页。"""
from __future__ import annotations

import os

from fastapi.testclient import TestClient


def _create(client: TestClient, path: str, content: str) -> None:
    response = client.post("/api/v1/files", json={"path": path, "initial_content": content})
    assert response.status_code == 200, response.text


def _list(client: TestClient, **params) -> dict:
    response = client.get("/api/v1/notes", params=params)
    assert response.status_code == 200, response.text
    return response.json()


def test_lists_immediate_supported_documents(client: TestClient):
    _create(client, "项目/笔记.md", "---\ntitle: 项目说明\n---\n# 文件标题\n\n阅读 **原文** 和 [参考](https://example.com)。")
    _create(client, "项目/子目录/补充.md", "子目录正文")
    _create(client, "首页.md", "首页正文")
    _create(client, "templates/模板.md", "仅在模板中心可用")
    attachment = client.post("/api/v1/import", params={"dir": "项目"}, files={
        "file": ("来源.txt", "附录文字".encode(), "text/plain"),
    })
    assert attachment.status_code == 200, attachment.text

    vault = client.app.state.vault.root
    (vault / "项目" / ".隐私.md").write_text("隐藏文件", encoding="utf-8")
    (vault / "项目" / "图片.png").touch()

    page = _list(client, directory="项目/", sort="title")
    by_path = {item["path"]: item for item in page["items"]}
    assert set(by_path) == {"项目/笔记.md", "项目/来源.txt"}
    assert by_path["项目/笔记.md"]["title"] == "项目说明"
    assert by_path["项目/笔记.md"]["kind"] == "markdown"
    assert by_path["项目/笔记.md"]["snippet"] == "阅读 原文 和 参考。"
    assert by_path["项目/来源.txt"]["kind"] == "document"
    assert by_path["项目/来源.txt"]["snippet"] == "附录文字"
    assert by_path["项目/来源.txt"]["size"] > 0
    assert by_path["项目/来源.txt"]["mtime_ns"] > 0
    assert _list(client, directory="")["items"][0]["path"] == "首页.md"
    assert len(_list(client)["items"]) == 4


def test_search_matches_indexed_text_with_exact_literal_and_scope(client: TestClient):
    _create(client, "周报/重复.md", "# 同名\n\n生产使用实测负载，增长 15%。")
    _create(client, "草稿/重复.md", "# 同名\n\n这是实测负载草稿，增长 10。")
    _create(client, "草稿/子目录/详情.md", "实测负载归档")

    assert {item["path"] for item in _list(client, q="实测负载")["items"]} == {
        "周报/重复.md", "草稿/重复.md", "草稿/子目录/详情.md",
    }
    assert [item["path"] for item in _list(client, q="实测", directory="草稿")["items"]] == ["草稿/重复.md"]
    assert [item["path"] for item in _list(client, q="%")["items"]] == ["周报/重复.md"]
    assert [item["path"] for item in _list(client, q="子目录/详情")["items"]] == ["草稿/子目录/详情.md"]


def test_pagination_uses_path_to_break_title_and_timestamp_ties(client: TestClient):
    paths = ["分组/a.md", "分组/b.md", "分组/c.md"]
    timestamp = 1_700_000_000_000_000_000
    for path in reversed(paths):
        _create(client, path, "# 同名\n")
        os.utime(client.app.state.vault.root / path, ns=(timestamp, timestamp))

    for order in ("title", "updated"):
        options = {"directory": "分组", "sort": order, "limit": 1}
        found = []
        page = _list(client, **options)
        first_cursor = page["next_cursor"]
        while True:
            found.extend(item["path"] for item in page["items"])
            if page["next_cursor"] is None:
                break
            page = _list(client, **options, cursor=page["next_cursor"])
            assert len(found) < len(paths)
        assert found == paths
        rejected = client.get("/api/v1/notes", params={**options, "q": "同名", "cursor": first_cursor})
        assert rejected.status_code == 422


def test_listing_rejects_invalid_directories_and_cursor(client: TestClient):
    for directory in ("../", "/tmp", ".trash", "templates"):
        response = client.get("/api/v1/notes", params={"directory": directory})
        assert response.status_code == 422, response.text
    assert client.get("/api/v1/notes", params={"directory": "未创建"}).status_code == 404
    assert client.get("/api/v1/notes", params={"cursor": "!"}).status_code == 422
    assert client.get("/api/v1/notes", params={"q": "abc\x00"}).status_code == 422
