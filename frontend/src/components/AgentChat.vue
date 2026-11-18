<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { AlertTriangle, History, Plus, Send, Square, Trash2, Wrench } from 'lucide-vue-next'
import { api } from '../api'
import { findTab } from '../store'
import IconButton from './IconButton.vue'
import EmptyState from './EmptyState.vue'
import MarkdownPreview from './MarkdownPreview.vue'

const emit = defineEmits<{ (e: 'notify', message: string, kind: 'info' | 'error'): void; (e: 'busy', value: boolean): void }>()
const props = defineProps<{ notePath?: string }>()

interface ToolCall {
  tool: string
  args: Record<string, unknown>
  status?: string
  result?: string
}

interface ConfirmItem {
  request_id: string
  tool: string
  summary: string
  preview?: { path: string; content?: string; diff?: string }
  submitting: boolean
}

interface Msg {
  role: 'user' | 'assistant'
  content: string
  tools: ToolCall[]
  confirms: ConfirmItem[]
  error?: string
}

interface SessionInfo {
  id: string
  title: string
  updated_at: string
}

/** 工具状态本地化 */
const STATUS_LABEL: Record<string, string> = {
  pending: '执行中',
  ok: '完成',
  error: '失败',
  denied: '已拒绝',
  conflict: '版本冲突',
  awaiting_confirm: '确认已结束',
}

const sessions = ref<SessionInfo[]>([])
const activeId = ref('')
const messages = ref<Msg[]>([])
const input = ref('')
const busy = ref(false)
const showSessions = ref(false)
const currentSessionTitle = ref('新会话')
const scope = ref<'library' | 'note'>('library')
const taskPath = ref<string>()
const scopePath = computed(() => busy.value ? taskPath.value : props.notePath)
let controller: AbortController | null = null
watch(busy, value => emit('busy', value))
watch([busy, () => props.notePath], ([running, path]) => { if (!running && !path) scope.value = 'library' })

function argPreview(args: Record<string, unknown>): string {
  const s = JSON.stringify(args) ?? ''
  return s.length > 120 ? s.slice(0, 120) + '…' : s
}

async function loadSessions(): Promise<void> {
  try {
    const r = await api.aiAgentSessions()
    sessions.value = r.sessions
  } catch (e) {
    emit('notify', (e as Error).message, 'error')
  }
}

/** 新会话：真正调用后端创建 */
async function newSession(): Promise<void> {
  if (busy.value) return
  try {
    const r = await api.aiAgentCreateSession()
    activeId.value = r.session_id
    messages.value = []
    currentSessionTitle.value = '新会话'
    showSessions.value = false
    await loadSessions()
  } catch (e) {
    emit('notify', (e as Error).message, 'error')
  }
}

function clearLocal(): void {
  activeId.value = ''
  messages.value = []
  currentSessionTitle.value = '新会话'
  showSessions.value = false
}

function restoreMessages(entries: unknown[]): Msg[] {
  const restored: Msg[] = []
  for (const raw of entries) {
    if (!raw || typeof raw !== 'object') continue
    const event = raw as Partial<ToolCall> & { role?: string; content?: string }
    if (event.role === 'user') {
      restored.push({ role: 'user', content: String(event.content ?? ''), tools: [], confirms: [] })
      continue
    }
    if (event.role !== 'assistant' && event.role !== 'tool_call') continue
    let assistant = restored[restored.length - 1]
    if (!assistant || assistant.role === 'user') {
      assistant = { role: 'assistant', content: '', tools: [], confirms: [] }
      restored.push(assistant)
    }
    if (event.role === 'assistant') {
      if (assistant.content) assistant.content += '\n\n'
      assistant.content += String(event.content ?? '')
    } else {
      assistant.tools.push({
        tool: String(event.tool ?? ''),
        args: event.args ?? {},
        status: event.status,
        result: event.result,
      })
    }
  }
  return restored
}

async function openSession(id: string): Promise<void> {
  if (busy.value) return
  try {
    const r = await api.aiAgentSession(id)
    if (!r.session) {
      emit('notify', '会话不存在', 'error')
      return
    }
    activeId.value = id
    currentSessionTitle.value = r.session.title || '新会话'
    messages.value = restoreMessages(r.session.messages ?? [])
    showSessions.value = false
  } catch (e) {
    emit('notify', (e as Error).message, 'error')
  }
}

async function deleteSession(id: string): Promise<void> {
  if (busy.value) return
  try {
    await api.aiAgentDeleteSession(id)
    if (activeId.value === id) clearLocal()
    await loadSessions()
  } catch (e) {
    emit('notify', (e as Error).message, 'error')
  }
}

async function send(): Promise<void> {
  const text = input.value.trim()
  if (!text || busy.value) return
  const documentPath = scope.value === 'note' ? props.notePath : undefined
  if (scope.value === 'note' && !documentPath) {
    emit('notify', '当前笔记不可用，请重新选择资料范围', 'error')
    return
  }
  input.value = ''
  messages.value.push({ role: 'user', content: text, tools: [], confirms: [] })
  const assistant = reactive<Msg>({ role: 'assistant', content: '', tools: [], confirms: [] })
  messages.value.push(assistant)
  taskPath.value = documentPath
  busy.value = true
  controller = new AbortController()

  try {
    if (!activeId.value) {
      const session = await api.aiAgentCreateSession()
      activeId.value = session.session_id
    }
    const resp = await api.aiAgentChat(text, activeId.value, controller.signal, documentPath)
    if (!resp.ok || !resp.body) {
      assistant.error = (await resp.text()).slice(0, 160) || '请求失败'
      return
    }
    const body = resp.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    while (true) {
      const { value, done } = await body.read()
      if (done) break
      buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done })
      const events = buffer.split('\n\n')
      buffer = events.pop() ?? ''
      for (const ev of events) {
        const line = ev.trim()
        if (!line.startsWith('data:')) continue
        let payload: Record<string, unknown>
        try {
          payload = JSON.parse(line.slice(5).trim())
        } catch {
          continue
        }
        handleEvent(payload, assistant)
      }
    }
  } catch (e) {
    const err = e as Error
    if (err.name !== 'AbortError') assistant.error = err.message
  } finally {
    assistant.confirms = []
    busy.value = false
    controller = null
    void loadSessions()
    if (activeId.value) {
      try {
        const r = await api.aiAgentSession(activeId.value)
        if (r.session?.title && r.session.title !== '新会话') currentSessionTitle.value = r.session.title
      } catch {
        /* ignore */
      }
    }
  }
}

function approvalIssue(confirmation: ConfirmItem): string {
  if (confirmation.tool !== 'update_note' || !confirmation.preview) return ''
  const tab = findTab(confirmation.preview.path)
  if (tab?.kind === 'md' && tab.saveState !== 'saved') {
    return '这篇笔记有未保存的修改。请先处理草稿，应用时将重新检查版本。'
  }
  return ''
}

function handleEvent(payload: Record<string, unknown>, assistant: Msg): void {
  switch (payload.type) {
    case 'delta':
      assistant.content += String(payload.content ?? '')
      break
    case 'tool_call':
      assistant.tools.push({
        tool: String(payload.tool ?? ''),
        args: (payload.args as Record<string, unknown>) ?? {},
        status: 'pending',
      })
      break
    case 'confirm':
      assistant.confirms.push({
        request_id: String(payload.request_id ?? ''),
        tool: String(payload.tool ?? ''),
        summary: String(payload.summary ?? ''),
        preview: payload.preview == null ? undefined : payload.preview as ConfirmItem['preview'],
        submitting: false,
      })
      break
    case 'confirm_denied':
      assistant.confirms = []
      break
    case 'tool_result':
      assistant.confirms = []
      if (assistant.tools.length) {
        const last = assistant.tools[assistant.tools.length - 1]
        last.status = String(payload.status ?? 'ok')
        last.result = String(payload.result ?? '')
      }
      break
    case 'error':
      assistant.error = String(payload.error ?? '')
      break
  }
}

async function confirmAction(confirmation: ConfirmItem, decision: 'allow' | 'deny', assistant: Msg): Promise<void> {
  if (confirmation.submitting || (decision === 'allow' && approvalIssue(confirmation))) return
  confirmation.submitting = true
  try {
    const result = await api.aiAgentConfirm(confirmation.request_id, decision)
    assistant.confirms = assistant.confirms.filter((c) => c.request_id !== confirmation.request_id)
    if (!result.ok) emit('notify', result.message ?? '此确认已处理或过期', 'error')
  } catch (e) {
    emit('notify', (e as Error).message, 'error')
  } finally {
    confirmation.submitting = false
  }
}

function stop(): void {
  controller?.abort()
}

onMounted(() => {
  void loadSessions()
})

onBeforeUnmount(() => controller?.abort())
</script>

<template>
  <div class="ai-panel">
    <div class="panel-header">
      <span class="panel-header-title">AI Agent{{ currentSessionTitle !== '新会话' ? ` · ${currentSessionTitle}` : '' }}</span>
      <div class="panel-header-actions">
        <IconButton title="会话历史" @click="showSessions = !showSessions"><History :size="14" /></IconButton>
        <IconButton title="新会话" :disabled="busy" @click="newSession"><Plus :size="14" /></IconButton>
      </div>
    </div>

    <div v-if="showSessions" class="agent-sessions">
      <div v-for="s in sessions" :key="s.id" class="agent-session-row">
        <button class="agent-session-name" :class="{ on: s.id === activeId }" :disabled="busy" @click="openSession(s.id)">
          {{ s.title }}
        </button>
        <IconButton title="删除" kind="danger" :disabled="busy" @click="deleteSession(s.id)"><Trash2 :size="12" /></IconButton>
      </div>
      <div v-if="!sessions.length" class="panel-empty">暂无会话</div>
    </div>

    <div class="ai-messages">
      <EmptyState v-if="messages.length === 0">
        <template #icon><Wrench :size="22" /></template>
        向 Agent 提问，可检索/读写知识库、调用工具；写操作会先请求确认
      </EmptyState>
      <div v-for="(m, i) in messages" :key="i" class="ai-msg" :class="m.role">
        <div class="ai-msg-role">{{ m.role === 'user' ? '你' : 'Agent' }}</div>
        <div class="ai-msg-content">
          <MarkdownPreview v-if="m.content" :content="m.content" current-path="__assistant__.md" class="ai-markdown" />
          <span v-else>…</span>
          <div v-if="m.error" class="agent-error"><AlertTriangle :size="13" /> {{ m.error }}</div>
        </div>

        <!-- 工具执行日志 -->
        <details v-if="m.tools.length" class="agent-tools"><summary>工具执行记录 · {{ m.tools.length }} 项</summary>
          <div v-for="(t, ti) in m.tools" :key="ti" class="agent-tool-card">
            <div class="agent-tool-head">
              <Wrench :size="11" />
              <span class="agent-tool-name">{{ t.tool }}</span>
              <span class="agent-tool-status" :class="t.status">{{ STATUS_LABEL[t.status ?? 'pending'] ?? t.status }}</span>
            </div>
            <div class="agent-tool-body">
              <div class="agent-tool-args">{{ argPreview(t.args) }}</div>
              <div v-if="t.result" class="agent-tool-result">{{ t.result }}</div>
            </div>
          </div>
        </details>

        <!-- 写操作确认（朱批） -->
        <div v-for="c in m.confirms" :key="c.request_id" class="agent-confirm">
          <div class="agent-confirm-text">
            <strong>Agent 请求执行写操作</strong>
            <span>{{ c.summary }}</span>
          </div>
          <details v-if="c.preview" class="agent-write-preview" open>
            <summary>{{ c.preview.diff !== undefined ? '修改预览' : '新笔记预览' }}</summary>
            <pre tabindex="0">{{ c.preview.diff ?? c.preview.content }}</pre>
          </details>
          <p v-if="approvalIssue(c)" class="agent-draft-warning" role="status">{{ approvalIssue(c) }}</p>
          <div class="agent-confirm-actions">
            <button class="btn btn--danger agent-confirm-allow" :disabled="c.submitting || Boolean(approvalIssue(c))" @click="confirmAction(c, 'allow', m)">应用</button>
            <button class="btn" :disabled="c.submitting" @click="confirmAction(c, 'deny', m)">拒绝</button>
          </div>
        </div>
      </div>
    </div>

    <form class="ai-composer" @submit.prevent="send">
      <div class="ai-composer-scope">
        <Wrench :size="13" />
        <label v-if="scopePath && !busy">
          <span>资料范围</span>
          <select v-model="scope" :disabled="busy" aria-label="Agent 资料范围">
            <option value="library">全库</option>
            <option value="note">仅本文</option>
          </select>
        </label>
        <span v-if="scope === 'note' && scopePath" class="agent-scope-path" :title="scopePath">{{ scopePath }}</span>
        <span v-else>写入需确认</span>
      </div>
      <textarea v-model="input" rows="2" maxlength="4000" aria-label="向 Agent 提问" placeholder="描述你想完成的任务…" :disabled="busy" @keydown.enter.exact="!$event.isComposing && ($event.preventDefault(), send())" />
      <div class="ai-composer-footer"><span>Enter 发送 · Shift+Enter 换行</span><button v-if="busy" type="button" class="ai-send" aria-label="停止任务" @click="stop"><Square :size="15" /></button><button v-else type="submit" class="ai-send" aria-label="发送任务" :disabled="!input.trim()"><Send :size="15" /></button></div>
    </form>
  </div>
</template>

<style scoped>
.ai-composer-scope label { display: flex; align-items: center; gap: 0.375rem; }
.ai-composer-scope select { font: inherit; color: inherit; background: var(--color-paper); }
.agent-tool-status.conflict { color: var(--color-warning); }
.agent-draft-warning { margin-block: 0.5rem; color: var(--color-danger-strong); }
.agent-scope-path { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.agent-write-preview { margin-block: 0.5rem; }
.agent-write-preview pre {
  max-height: 14rem;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--color-text);
  font: 0.75rem/1.5 var(--font-mono);
}
</style>
