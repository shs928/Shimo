"""三栏工作台的文稿列表。磁盘提供当前条目，索引提供标题和全文匹配。"""
from __future__ import annotations

import base64
import binascii
import hashlib
import html
import json
import re
import sqlite3
from dataclasses import dataclass
from pathlib import PurePosixPath
from typing import Iterator, Literal

from .doc_parser import is_document, parse_document
from .indexer import Indexer
from .metadata import body_without_frontmatter
from .path_guard import PathError, is_hidden_rel, is_templates_rel, normalize_rel, resolve_in_root
from .vault import NodeInfo, NotFoundError, Vault, VaultError

NoteOrder = Literal["updated", "title"]
_SortKey = tuple[int | str, str]
_SNIPPET_LENGTH = 160
_PREVIEW_READ_SIZE = 64 * 1024
_TITLE_LENGTH = 240
_MARKDOWN_LINK = re.compile(r"!?\[([^\]\n]*)\]\([^\)\n]*\)")
_WIKI_LINK = re.compile(r"!?\[\[([^\]\n]+)\]\]")
_HTML_TAG = re.compile(r"</?[A-Za-z][^<>]*>")
_QUOTE_MARKER = re.compile(r"^\s*(?:>\s*)+")
_LIST_MARKER = re.compile(r"^\s*(?:[-+*]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)")
_EMPHASIS = re.compile(r"(?<!\w)([*_])(?=\S)(.+?)(?<=\S)\1(?!\w)")


@dataclass(frozen=True)
class NoteListItem:
    path: str
    title: str
    snippet: str
    mtime_ns: int
    size: int
    kind: Literal["markdown", "document"]


@dataclass(frozen=True)
class NoteListPage:
    items: list[NoteListItem]
    next_cursor: str | None


def list_notes(
    indexer: Indexer,
    directory: str | None,
    query: str,
    sort: NoteOrder,
    cursor: str | None,
    limit: int,
) -> NoteListPage:
    if directory:
        directory = normalize_rel(directory)
        if is_hidden_rel(directory) or is_templates_rel(directory):
            raise PathError("不允许列出隐藏目录或模板目录")
    query = query.strip()
    if "\x00" in query:
        raise PathError("搜索词不能包含空字符")
    scope = hashlib.sha256(json.dumps([directory, query, sort]).encode()).hexdigest()
    after = _decode_cursor(cursor, scope, sort) if cursor is not None else None

    conn = indexer.db.connect()
    entries = list(_list_entries(indexer.vault, directory))
    if query:
        indexed = _matching_paths(conn, indexer.db.fts_tokenizer, query)
        needle = query.casefold()
        entries = [entry for entry in entries if entry.path in indexed or needle in entry.path.casefold()]

    titles = _titles(conn, entries) if sort == "title" else {}

    def ordering(entry: NodeInfo) -> _SortKey:
        return (_title(entry, titles).casefold() if sort == "title" else -entry.mtime_ns, entry.path)

    if after is not None:
        entries = [entry for entry in entries if ordering(entry) > after]
    entries.sort(key=ordering)
    page = entries[:limit]
    next_cursor = _encode_cursor(scope, ordering(page[-1])) if len(entries) > limit else None
    if sort == "updated":
        titles = _titles(conn, page)

    return NoteListPage(
        items=[_item(indexer.vault, conn, entry, titles, query) for entry in page],
        next_cursor=next_cursor,
    )


def _list_entries(vault: Vault, directory: str | None) -> Iterator[NodeInfo]:
    if directory is not None:
        try:
            children = vault.list_children(directory)
        except (FileNotFoundError, NotADirectoryError):
            raise NotFoundError(f"目录不存在：{directory}") from None
        except OSError:
            raise VaultError(f"无法读取目录：{directory}") from None
        yield from (entry for entry in children if _is_note(entry))
        return

    stack = [""]
    while stack:
        path = stack.pop()
        try:
            children = vault.list_children(path)
        except (NotFoundError, PathError, OSError):
            # 一个目录可能在扫描时被移走或变得不可读。
            if not path:
                raise
            continue
        for child in children:
            if child.type == "dir":
                stack.append(child.path)
            elif _is_note(child):
                yield child


def _is_note(entry: NodeInfo) -> bool:
    return entry.type == "file" and (
        _is_markdown(entry) or is_document(entry.path)
    )


def _is_markdown(entry: NodeInfo) -> bool:
    return entry.path.lower().endswith(".md")


def _title(entry: NodeInfo, titles: dict[str, str]) -> str:
    if not _is_markdown(entry):
        return entry.name
    return (titles.get(entry.path) or PurePosixPath(entry.path).stem)[:_TITLE_LENGTH]


def _titles(conn: sqlite3.Connection, entries: list[NodeInfo]) -> dict[str, str]:
    paths = [entry.path for entry in entries if _is_markdown(entry)]
    titles: dict[str, str] = {}
    # SQLite 旧版本对单条语句的参数数目有限制。
    for start in range(0, len(paths), 500):
        batch = paths[start:start + 500]
        marks = ",".join("?" for _ in batch)
        rows = conn.execute(f"SELECT path,title FROM files_meta WHERE path IN ({marks})", batch)
        titles.update((row["path"], row["title"]) for row in rows)
    return titles


def _matching_paths(conn: sqlite3.Connection, tokenizer: str, query: str) -> set[str]:
    if tokenizer == "trigram" and len(query) >= 3:
        phrase = '"' + query.replace('"', '""') + '"'
        rows = conn.execute("SELECT path FROM files_fts WHERE files_fts MATCH ?", (phrase,))
    else:
        # Trigram 索引无法匹配短词。instr 仍以字面匹配，不把 % 和 _ 当通配符。
        rows = conn.execute(
            """SELECT path FROM files_fts
               WHERE instr(lower(title), lower(?)) OR instr(lower(body), lower(?))
                  OR instr(lower(tags), lower(?))""",
            (query, query, query),
        )
    paths = {row["path"] for row in rows}
    # 已导入的只读文档内容由现有分块索引提供，无需请求期间解析 PDF/Word。
    paths.update(row["file_path"] for row in conn.execute(
        """SELECT DISTINCT file_path FROM chunks
           WHERE lower(file_path) NOT GLOB '*.md' AND instr(lower(text), lower(?))""",
        (query,),
    ))
    return paths


def _item(
    vault: Vault,
    conn: sqlite3.Connection,
    entry: NodeInfo,
    titles: dict[str, str],
    query: str,
) -> NoteListItem:
    markdown = _is_markdown(entry)
    if markdown:
        raw = _read_prefix(vault, entry.path)
        content = body_without_frontmatter(raw.decode("utf-8-sig", errors="ignore"))
        content = re.sub(r"(?m)^\s*#{1,6}\s+.+$", "", content)
        content = re.sub(r"(?m)^\s*(?:```|~~~).*?$", "", content)
        content = "\n".join(_LIST_MARKER.sub("", _QUOTE_MARKER.sub("", line)) for line in content.splitlines())
        content = _MARKDOWN_LINK.sub(r"\1", content)
        content = _WIKI_LINK.sub(lambda match: match[1].split("|", 1)[-1], content)
        content = _HTML_TAG.sub("", content).replace("**", "").replace("__", "").replace("~~", "").replace("`", "")
        content = html.unescape(_EMPHASIS.sub(r"\2", content))
    else:
        row = conn.execute(
            """SELECT text FROM chunks WHERE file_path=?
               ORDER BY CASE WHEN instr(lower(text), lower(?)) THEN 0 ELSE 1 END, idx LIMIT 1""",
            (entry.path, query),
        ).fetchone()
        content = row["text"] if row else ""
        if not content and PurePosixPath(entry.path).suffix.lower() in (".txt", ".csv"):
            content = parse_document(entry.path, _read_prefix(vault, entry.path))
    return NoteListItem(
        path=entry.path,
        title=_title(entry, titles),
        snippet=_snippet(content, query),
        mtime_ns=entry.mtime_ns,
        size=entry.size,
        kind="markdown" if markdown else "document",
    )


def _read_prefix(vault: Vault, path: str) -> bytes:
    # 只读当前页的短前缀，避免大笔记拖慢列表。
    try:
        with resolve_in_root(vault.root, path).open("rb") as file:
            return file.read(_PREVIEW_READ_SIZE)
    except (PathError, OSError):
        return b""


def _snippet(content: str, query: str) -> str:
    text = " ".join(content.split())
    match = re.search(re.escape(query), text, re.IGNORECASE) if query else None
    start = max(0, match.start() - 32) if match and match.start() > _SNIPPET_LENGTH / 2 else 0
    end = start + _SNIPPET_LENGTH
    return ("…" if start else "") + text[start:end] + ("…" if end < len(text) else "")


def _encode_cursor(scope: str, key: _SortKey) -> str:
    data = json.dumps([scope, *key], ensure_ascii=False).encode()
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def _decode_cursor(value: str, scope: str, sort: NoteOrder) -> _SortKey:
    try:
        cursor_scope, key, path = json.loads(base64.b64decode(
            value + "=" * (-len(value) % 4), altchars=b"-_", validate=True,
        ))
        expected_type = int if sort == "updated" else str
        if cursor_scope != scope or type(key) is not expected_type or not isinstance(path, str):
            raise ValueError
        return key, path
    except (ValueError, TypeError, binascii.Error):
        raise PathError("笔记分页游标无效，请刷新列表") from None
