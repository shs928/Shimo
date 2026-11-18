<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Bot, Check, Copy, Database, History, RefreshCw, Send, Settings2, Square, Plus, Trash2 } from 'lucide-vue-next'
import { api } from '../api'
import { openTab } from '../store'
import MarkdownPreview from './MarkdownPreview.vue'
import IconButton from './IconButton.vue'
import EmptyState from './EmptyState.vue'

const props = withDefaults(defineProps<{ mode?: 'rag' | 'free'; home?: boolean }>(), { mode: 'rag', home: false })
const emit = defineEmits<{ (e: 'notify', message: string, kind: 'info' | 'error'): void; (e: 'busy', value: boolean): void; (e: 'settings'): void; (e: 'activity', value: boolean): void }>()

interface Status {
  enabled: boolean
  chat_configured: boolean
  embed_configured: boolean
  embedding_active: boolean
  agent_configured: boolean
  providers: number
  chunks: number
  embedded: number
  has_vectors: boolean
  worker_alive: boolean
  mcp_servers: number
}

interface Source {
  index: number
  path: string
  heading: string
  line_start?: number
  line_end?: number
}

interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
  sources: Source[]
}

const status = ref<Status | null>(null)
const mode = computed(() => props.mode)
const statusError = ref(false)
const composer = ref<HTMLTextAreaElement | null>(null)
const messageRoot = ref<HTMLElement | null>(null)
const banks: Record<'rag' | 'free', ChatMessage[]> = { rag: [], free: [] }
const sessionId = ref<string | null>(null)

const input = ref('')
const messages = ref<ChatMessage[]>([])
const busy = ref(false)
const copied = ref<number | null>(null)
let controller: AbortController | null = null
let statTimer: number | undefined
let copyTimer: number | undefined

async function loadStatus(): Promise<void> {
  try {
    statusError.value = false
    status.value = await api.aiStatus()
  } catch {
    status.value = null
    statusError.value = true
  }
}

function onAiOpen(): void {
  void loadStatus()
}

function pollStat(): void {
  const st = status.value
  // 仅在嵌入真正 active（启用且已配置）时轮询；调度器存活 ≠ 嵌入中
  if (!st || !st.embedding_active || (!st.worker_alive && !(st.chunks > st.embedded))) return
  void api.aiEmbeddingStat().then((s) => {
    if (status.value) {
      status.value.worker_alive = s.running
      status.value.embedded = s.embedded
      status.value.chunks = s.total
    }
  }).catch(() => undefined)
}

async function newFreeSession(): Promise<void> {
  try {
    const r = await api.aiNewSession()
    sessionId.value = r.session_id
    messages.value = []
    showSessions.value = false
    await loadFreeSessions()
  } catch (e) {
    emit('notify', (e as Error).message, 'error')
  }
}

interface FreeSession {
  id: string
  title: string
  updated_at: string
}
const freeSessions = ref<FreeSession[]>([])
const showSessions = ref(false)

async function loadFreeSessions(): Promise<void> {
  try {
    const r = await api.aiChatSessions()
    freeSessions.value = r.sessions
  } catch {
    /* ignore */
  }
}

async function openFreeSession(id: string): Promise<void> {
  try {
    const r = await api.aiChatGetSession(id)
    if (!r.session) {
      emit('notify', '会话不存在', 'error')
      return
    }
    sessionId.value = id
    messages.value = (r.session.messages ?? []).map((raw) => {
      const m = raw as { role?: string; content?: string }
      return { role: m.role === 'user' ? 'user' : 'assistant', content: m.content ?? '', sources: [] }
    })
    showSessions.value = false
  } catch (e) {
    emit('notify', (e as Error).message, 'error')
  }
}

async function deleteFreeSession(id: string): Promise<void> {
  try {
    await api.aiClearSession(id)
    if (sessionId.value === id) {
      sessionId.value = null
      messages.value = []
    }
    await loadFreeSessions()
  } catch (e) {
    emit('notify', (e as Error).message, 'error')
  }
}

async function send(): Promise<void> {
  const text = input.value.trim()
  if (!text || busy.value || !status.value?.enabled || !status.value.chat_configured) return
  const requestMode = mode.value
  input.value = ''
  messages.value.push({ role: 'user', content: text, sources: [] })
  messages.value.push({ role: 'assistant', content: '', sources: [] })
  const assistant = messages.value[messages.value.length - 1]
  busy.value = true
  controller = new AbortController()

  try {
    const resp = await api.aiChat(text, requestMode, requestMode === 'free' ? sessionId.value ?? undefined : undefined, controller.signal)
    if (!resp.ok || !resp.body) {
      const responseText = await resp.text()
      let detail = responseText
      try { const body = JSON.parse(responseText); detail = typeof body.detail === 'string' ? body.detail : '请检查输入内容与 AI 配置' } catch { /* 非 JSON 错误仍给出简短说明 */ }
      assistant.content = `请求未完成：${detail.slice(0, 180)}`
      emit('notify', assistant.content, 'error')
      return
    }
    const reader = resp.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let done = false

    while (!done) {
      const { value, done: d } = await reader.read()
      done = d
      buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done })
      const events = buffer.split('\n\n')
      buffer = events.pop() ?? ''
      for (const ev of events) {
        const line = ev.trim()
        if (!line.startsWith('data:')) continue
        try {
          const payload = JSON.parse(line.slice(5).trim())
          if (payload.type === 'session') {
            sessionId.value = payload.session_id
          } else if (payload.type === 'delta') {
            assistant.content += payload.content
          } else if (payload.type === 'done') {
            assistant.sources = payload.sources ?? []
          } else if (payload.type === 'error') {
            assistant.content = `错误：${payload.error}`
          }
        } catch {
          /* 忽略不完整事件 */
        }
      }
    }
  } catch (e) {
    const err = e as Error
    if (err.name !== 'AbortError') {
      assistant.content = `错误：${err.message}`
    }
  } finally {
    busy.value = false
    controller = null
  }
}

function stop(): void {
  controller?.abort()
}

function retry(): void {
  if (busy.value) return
  const index = messages.value.map(message => message.role).lastIndexOf('user')
  const last = messages.value[index]
  if (!last) return
  input.value = last.content
  messages.value = messages.value.slice(0, index)
  void send()
}

async function ask(question: string): Promise<void> { input.value = question; await nextTick(); composer.value?.focus() }

async function newQuestion(): Promise<void> {
  if (busy.value) return
  messages.value = []
  copied.value = null
  input.value = ''
  await nextTick()
  composer.value?.focus()
}

async function copyAnswer(message: ChatMessage, index: number): Promise<void> {
  try {
    await navigator.clipboard.writeText(message.content)
    copied.value = index
    window.clearTimeout(copyTimer)
    copyTimer = window.setTimeout(() => { copied.value = null }, 2000)
  } catch {
    emit('notify', '复制未完成，请选中回答后手动复制', 'error')
  }
}
defineExpose({ ask })
watch(mode, (next, previous) => { banks[previous] = messages.value; messages.value = banks[next] })
watch(busy, value => emit('busy', value))
watch(() => messages.value.length, value => emit('activity', value > 0))
watch(() => messages.value.at(-1)?.content, async () => {
  const target = messageRoot.value
  const nearBottom = target ? target.scrollHeight - target.scrollTop - target.clientHeight < 120 : false
  await nextTick()
  if (nearBottom && target) target.scrollTop = target.scrollHeight
})

/** 来源显示：标题 · 章节 · 行号 */
function sourceLabel(s: Source): { title: string; meta: string } {
  const seg = s.path.split('/')
  const title = seg[seg.length - 1] || s.path
  const heading = s.heading ? ` · ${s.heading}` : ''
  const line = s.line_start ? ` · 行 ${s.line_start}${s.line_end && s.line_end > s.line_start ? `-${s.line_end}` : ''}` : ''
  return { title, meta: `${heading}${line}` }
}

function jumpSource(s: Source): void {
  // 非 Markdown 文档走只读预览标签；Markdown 正常打开
  window.dispatchEvent(new CustomEvent('open-note', { detail: s.path }))
  void openTab(s.path).catch((e) => emit('notify', (e as Error).message, 'error'))
}

onMounted(() => {
  void loadStatus()
  void loadFreeSessions()
  window.addEventListener('ai-open', onAiOpen)
  window.addEventListener('ai-settings-changed', onAiOpen)
  statTimer = window.setInterval(pollStat, 3000)
})

onBeforeUnmount(() => {
  controller?.abort()
  window.clearInterval(statTimer)
  window.clearTimeout(copyTimer)
  window.removeEventListener('ai-open', onAiOpen)
  window.removeEventListener('ai-settings-changed', onAiOpen)
})
</script>

<template>
  <div class="ai-panel" :class="{ 'ai-panel--home': home, 'ai-panel--empty': !messages.length }">
    <div v-if="mode === 'rag' && messages.length" class="ai-conversation-toolbar"><span><Database :size="14" /> 知识库问答</span><button type="button" class="btn btn--quiet" :disabled="busy" @click="newQuestion"><Plus :size="14" /> 新问答</button></div>
    <div v-if="mode === 'free'" class="ai-session-toolbar"><span>{{ sessionId ? '当前对话' : '新对话' }}</span><div><IconButton title="会话历史" @click="showSessions = !showSessions"><History :size="14" /></IconButton><IconButton title="新会话" :disabled="busy" @click="newFreeSession"><Plus :size="14" /></IconButton></div></div>
    <div v-if="showSessions && mode === 'free'" class="agent-sessions"><div v-for="s in freeSessions" :key="s.id" class="agent-session-row"><button class="agent-session-name" :disabled="busy" :class="{ on: s.id === sessionId }" @click="openFreeSession(s.id)">{{ s.title }}</button><IconButton title="删除" :disabled="busy" kind="danger" @click="deleteFreeSession(s.id)"><Trash2 :size="12" /></IconButton></div><div v-if="!freeSessions.length" class="panel-empty">暂无会话</div></div>
    <div v-if="statusError" class="ai-configuration"><span>暂时无法获取 AI 状态</span><button class="btn" @click="loadStatus">重新加载</button></div>
    <div v-else-if="status && (!status.enabled || !status.chat_configured)" class="ai-configuration"><Bot :size="19" /><div><strong>连接你的 AI 助手</strong><span>配置模型后，即可基于知识库提问。</span></div><button class="btn" @click="emit('settings')"><Settings2 :size="13" /> 配置 AI</button></div>
    <div ref="messageRoot" class="ai-messages" aria-label="问答记录" :aria-busy="busy">
      <template v-if="messages.length === 0"><slot name="welcome"><EmptyState><template #icon><Bot :size="28" /></template><strong>让知识回应你的问题</strong><span>{{ mode === 'rag' ? '基于知识库寻找答案，引用可回到原文。' : '开始一段自由对话，继续探索你的想法。' }}</span></EmptyState></slot></template>
      <div v-for="(m, i) in messages" :key="i" class="ai-msg" :class="m.role">
        <div class="ai-msg-role">{{ m.role === 'user' ? '你' : '拾墨助手' }}<button v-if="m.role === 'assistant' && m.content && !busy" type="button" class="ai-copy-answer" :aria-label="copied === i ? '已复制回答' : '复制回答'" @click="copyAnswer(m, i)"><Check v-if="copied === i" :size="13" /><Copy v-else :size="13" /><span>{{ copied === i ? '已复制' : '复制' }}</span></button></div>
        <MarkdownPreview v-if="m.role === 'assistant' && m.content" :content="m.content" current-path="__assistant__.md" class="ai-markdown" />
        <div v-else class="ai-msg-content">{{ m.content || (busy ? '正在思考…' : '已停止生成') }}</div>
        <details v-if="m.role === 'assistant' && m.sources.length" class="ai-sources" open><summary>参考了 {{ m.sources.length }} 处内容</summary><button v-for="source in m.sources" :key="source.index" class="ai-source" :title="source.path" @click="jumpSource(source)"><span class="source-number">{{ source.index }}</span><span><span class="ai-source-path">{{ sourceLabel(source).title }}</span><span class="ai-source-meta">{{ sourceLabel(source).meta.replace(/^ · /, '') }}</span></span></button></details>
      </div>
    </div>
    <form class="ai-composer" @submit.prevent="send">
      <div v-if="mode === 'rag'" class="ai-composer-scope"><Database :size="13" /><span>整个知识库</span><span class="ai-scope-detail">自动检索相关笔记</span></div>
      <textarea ref="composer" v-model="input" rows="2" maxlength="4000" aria-label="输入问题" :placeholder="mode === 'rag' ? '向你的知识库提问…' : '聊聊你的想法…'" :disabled="busy" @keydown.enter.exact="!$event.isComposing && ($event.preventDefault(), send())" />
      <div class="ai-composer-footer"><span><kbd>Enter</kbd> 发送 <span class="ai-keyboard-extra">· <kbd>Shift + Enter</kbd> 换行</span></span><div><IconButton v-if="messages.length && !busy" title="重新生成上个回答" @click="retry"><RefreshCw :size="14" /></IconButton><button v-if="busy" type="button" class="ai-send" aria-label="停止生成" @click="stop"><Square :size="15" /></button><button v-else type="submit" class="ai-send" aria-label="发送问题" :disabled="!input.trim() || !status?.enabled || !status?.chat_configured"><Send :size="15" /></button></div></div>
    </form>
    <div v-if="!messages.length && $slots.suggestions" class="ai-suggestions"><slot name="suggestions" /></div>
  </div>
</template>
