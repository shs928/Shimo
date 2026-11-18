"""Agent 写操作确认注册表（跨线程：SSE 生成器线程等待，确认端点唤醒）。"""
from __future__ import annotations

import threading
import time
from dataclasses import dataclass, field


@dataclass
class PendingConfirm:
    event: threading.Event = field(default_factory=threading.Event)
    decision: str | None = None  # "allow" | "deny"
    tool: str = ""
    summary: str = ""
    expires_at: float = field(default_factory=lambda: time.monotonic() + 60.0)


class AgentRegistry:
    def __init__(self):
        self._pending: dict[str, PendingConfirm] = {}
        self._decisions: dict[str, tuple[str, float]] = {}
        self._lock = threading.Lock()

    def register(self, request_id: str, pending: PendingConfirm) -> None:
        with self._lock:
            self._pending[request_id] = pending

    def resolve(self, request_id: str, decision: str) -> bool:
        """确认端点调用：记录决策并唤醒等待中的生成器线程。"""
        with self._lock:
            now = time.monotonic()
            receipt = self._decisions.get(request_id)
            if receipt and now < receipt[1]:
                return receipt[0] == decision
            pend = self._pending.get(request_id)
            if pend is None or pend.expires_at <= now:
                return False
            if pend.decision is not None:
                return pend.decision == decision
            pend.decision = decision
            pend.event.set()
            return True

    def wait(self, request_id: str, timeout: float = 60.0) -> str:
        """生成器线程阻塞等待确认；超时或已被消费返回 deny。"""
        with self._lock:
            pend = self._pending.get(request_id)
            if pend is None:
                return "deny"
        pend.event.wait(max(0.0, min(timeout, pend.expires_at - time.monotonic())))
        with self._lock:
            if self._pending.pop(request_id, None) is not pend:
                return "deny"
            if pend.decision is not None:
                self._decisions[request_id] = (pend.decision, pend.expires_at)
                if len(self._decisions) > 128:
                    self._decisions.pop(next(iter(self._decisions)))
            return pend.decision or "deny"

    def discard(self, request_id: str) -> None:
        with self._lock:
            self._pending.pop(request_id, None)
