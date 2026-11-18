"""Vault 文件 API：目录树、读取、保存、移动、回收站、WikiLink 解析。"""
from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, Depends, Header, Query, Request
from pydantic import BaseModel, Field

from ..deps import csrf_guard, get_indexer, get_vault, require_auth
from ..services.doc_parser import is_document
from ..services.indexer import Indexer
from ..services.links import resolve_wiki_target
from ..services.link_refactor import collect_affected, refactor_links
from ..services.path_guard import is_templates_rel
from ..services.vault import FileContent, MovePlan, NodeInfo, Vault

router = APIRouter(prefix="/api/v1", tags=["files"], dependencies=[Depends(require_auth)])

_write_deps = [Depends(csrf_guard)]


def _rag(request: Request):
    return request.app.state.rag


def _health(request: Request):
    return request.app.state.index_health


def _mark_self_write(request: Request, rel: str) -> None:
    """登记应用内写入：watcher 在抑制窗口内跳过该路径（幂等）。"""
    watcher = getattr(request.app.state, "watcher", None)
    if watcher is not None:
        watcher.mark_self_write(rel)


def _notify_template_change(request: Request, *paths: str) -> None:
    if any(is_templates_rel(path) for path in paths):
        request.app.state.event_hub.publish({"type": "templates_changed"})


def _safe_index(request: Request, rel: str, kind: str = "index") -> str | None:
    """执行索引并返回失败信息；失败时记录到 index_failures（不撤销写入）。"""
    if is_templates_rel(rel):
        # 跳过新索引，同时移除升级前可能留下的派生记录。
        if kind == "index":
            request.app.state.indexer.delete_path(rel)
        else:
            _rag(request).delete_path(rel)
        return None
    try:
        if kind == "index":
            request.app.state.indexer.index_file(rel)
        else:
            _reindex_ai(request, rel)
        return None
    except Exception as exc:
        _health(request).record(rel, "index" if kind == "index" else "rag", str(exc))
        return str(exc)[:200]


def _reindex_ai(request: Request, rel: str) -> None:
    """重建单个文件的 AI 索引：.md 取原文；文档解析文本优先、扫描件用 OCR 结果。"""
    vault = get_vault(request)
    rag = _rag(request)
    if is_templates_rel(rel):
        return
    if rel.lower().endswith(".md"):
        fc = vault.read_markdown(rel)
        rag.reindex_file(rel, fc.content)
    elif is_document(rel):
        text = request.app.state.ocr_service.text_for_index(vault, rel)
        if text:
            rag.reindex_file(rel, text)


def _reindex_ai_tree(request: Request, rel: str) -> None:
    """重建目录下所有可索引文件（.md + 文档）的 AI 索引。

    目录移动/恢复时 files_meta 前缀删除会级联清空子孙 chunks，
    必须递归重建，否则该目录的 RAG 数据永久丢失。
    """
    import os

    vault = get_vault(request)
    root = vault.root / rel
    if not root.is_dir():
        _reindex_ai(request, rel)
        return
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if not d.startswith(".")]
        for name in filenames:
            child = (Path(dirpath) / name).relative_to(vault.root).as_posix()
            if name.lower().endswith(".md") or is_document(child):
                _reindex_ai(request, child)


# ---------- 请求 / 响应模型 ----------


class ContentIn(BaseModel):
    content: str


class CreateIn(BaseModel):
    path: str = Field(min_length=1)
    type: str = Field(default="file", pattern="^(file|dir)$")
    initial_content: str = ""


class MoveIn(BaseModel):
    src: str
    dst: str
    refactor_links: bool = False  # 是否同步更新引用


class RestoreIn(BaseModel):
    path: str
    target: str | None = None


class TrashEntryOut(BaseModel):
    name: str
    path: str
    type: str
    size: int
    mtime_ns: int


# ---------- 读取 ----------


@router.get("/tree")
def tree(request: Request, vault: Vault = Depends(get_vault), path: str = Query(default="")) -> dict:
    entries = vault.list_children(path)
    return {"entries": [e.__dict__ for e in entries]}


@router.get("/files/content")
def read_file(request: Request, vault: Vault = Depends(get_vault), path: str = Query(min_length=1)) -> FileContent:
    return vault.read_markdown(path)


@router.get("/trash")
def trash(request: Request, vault: Vault = Depends(get_vault)) -> dict:
    entries = vault.list_trash()
    return {"entries": [TrashEntryOut(**e.__dict__).model_dump() for e in entries]}


# ---------- 写入 ----------


def save_markdown(request: Request, vault: Vault, path: str, content: str, etag: str | None) -> FileContent:
    result = vault.write_markdown(
        path, content, etag,
        on_before_write=lambda rel, text, etag: request.app.state.history.save_snapshot(rel, text),
    )
    _mark_self_write(request, result.path)
    _notify_template_change(request, result.path)
    warning = _safe_index(request, result.path, "index")
    rag_warning = _safe_index(request, result.path, "rag")
    if warning and not rag_warning:
        result.index_warning = f"知识索引失败：{warning}"
    elif rag_warning:
        result.index_warning = f"AI 索引失败：{rag_warning}"
    return result


@router.put("/files/content", dependencies=_write_deps)
def save_file(
    request: Request,
    vault: Vault = Depends(get_vault),
    path: str = Query(min_length=1),
    payload: ContentIn = None,
    if_match: str | None = Header(default=None),
) -> FileContent:
    return save_markdown(request, vault, path, payload.content, if_match)


def create_entry(request: Request, vault: Vault, path: str, kind: str, content: str) -> NodeInfo:
    node = vault.create(path, kind, content)
    _mark_self_write(request, node.path)
    _notify_template_change(request, node.path)
    if node.type == "file":
        _safe_index(request, node.path, "index")
        _safe_index(request, node.path, "rag")
    return node


@router.post("/files", dependencies=_write_deps)
def create(
    request: Request,
    vault: Vault = Depends(get_vault),
    payload: CreateIn = None,
) -> NodeInfo:
    return create_entry(request, vault, payload.path, payload.type, payload.initial_content)


@router.post("/files/move/preview", dependencies=_write_deps)
def move_preview(request: Request, vault: Vault = Depends(get_vault), payload: MoveIn = None) -> dict:
    plan = vault.preview_move(payload.src, payload.dst)
    affected = []
    if plan.valid:
        affected = collect_affected(request.app.state.db, payload.src)
    return {
        **plan.__dict__,
        "affected_links": len(affected),
        "affected_files": [a for a in affected if a.lower().endswith(".md")],
    }


@router.post("/files/move", dependencies=_write_deps)
def move(
    request: Request,
    vault: Vault = Depends(get_vault),
    indexer: Indexer = Depends(get_indexer),
    payload: MoveIn = None,
) -> NodeInfo:
    # 先更新引用（旧目标文件仍在，可唯一解析），再执行移动
    if payload.refactor_links:
        try:
            refactor_links(
                vault, request.app.state.db, request.app.state.history,
                request.app.state.indexer, _rag(request),
                payload.src, payload.dst,
            )
        except Exception as exc:
            # 引用更新失败已回滚；移动本身成功，记录警告
            request.app.state.index_health.record(payload.dst, "index", str(exc))
    node = vault.move(payload.src, payload.dst)
    _mark_self_write(request, payload.src)
    _mark_self_write(request, payload.dst)
    _notify_template_change(request, payload.src, payload.dst)
    try:
        request.app.state.indexer.move_path(payload.src, payload.dst)
        _rag(request).delete_path(payload.src)
        if not is_templates_rel(payload.dst):
            if node.type == "file":
                _reindex_ai(request, node.path)
            else:
                # 目录移动：files_meta 前缀删除已级联清空子孙 chunks，需递归重建
                _reindex_ai_tree(request, node.path)
        _health(request).clear(payload.src)
    except Exception as exc:
        _health(request).record(payload.dst, "index", str(exc))
    return node


@router.delete("/files", dependencies=_write_deps)
def delete(
    request: Request,
    vault: Vault = Depends(get_vault),
    indexer: Indexer = Depends(get_indexer),
    path: str = Query(min_length=1),
) -> dict:
    vault.delete(path)
    _mark_self_write(request, path)
    _notify_template_change(request, path)
    try:
        request.app.state.indexer.delete_path(path)
        _rag(request).delete_path(path)
        _health(request).clear(path)
    except Exception as exc:
        _health(request).record(path, "index", str(exc))
    return {"ok": True}


@router.post("/trash/restore", dependencies=_write_deps)
def restore(
    request: Request,
    vault: Vault = Depends(get_vault),
    indexer: Indexer = Depends(get_indexer),
    payload: RestoreIn = None,
) -> NodeInfo:
    node = vault.restore(payload.path, payload.target)
    _mark_self_write(request, node.path)
    _notify_template_change(request, node.path)
    if node.type == "file":
        _safe_index(request, node.path, "index")
        _safe_index(request, node.path, "rag")
    else:
        # 目录恢复：递归重建子文件的普通与 AI 索引（删除时已级联清空）
        import os as _os

        vault_root = vault.root
        for dirpath, dirnames, filenames in _os.walk(vault_root / node.path):
            dirnames[:] = [d for d in dirnames if not d.startswith(".")]
            for name in filenames:
                child = (Path(dirpath) / name).relative_to(vault_root).as_posix()
                if name.lower().endswith(".md"):
                    _safe_index(request, child, "index")
                    _safe_index(request, child, "rag")
                elif is_document(child):
                    _safe_index(request, child, "rag")
    return node


@router.post("/trash/purge", dependencies=_write_deps)
def purge(request: Request, vault: Vault = Depends(get_vault)) -> dict:
    count = vault.purge_trash()
    return {"purged": count}


# ---------- WikiLink 解析 ----------


@router.get("/wiki/resolve")
def resolve_wiki(
    request: Request,
    vault: Vault = Depends(get_vault),
    link: str = Query(min_length=1),
    dir: str = Query(default=""),
) -> dict:
    """将 WikiLink 目标解析为 Vault 内真实路径。

    解析顺序：当前文档目录 → Vault 根目录 → 全库唯一文件名。
    歧义（多个同名文件且无显式路径）时返回 null，由前端提示用户。
    """
    return {"path": resolve_wiki_target(vault.root, dir, link)}
