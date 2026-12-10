<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { AlertTriangle, ArrowLeft, Bot, Check, Home, Copy, Download, Feather, Files, FileText, GitBranch, History, LayoutTemplate, Link2, ListTree, LogOut, Moon, MoreHorizontal, PanelLeftClose, PanelLeftOpen, RefreshCw, Search, Settings2, Share2, SlidersHorizontal, Sun, Trash2, X } from 'lucide-vue-next'
import { api } from './api'
import { currentTheme, toggleTheme, type ThemeName } from './theme'
import LoginView from './components/LoginView.vue'
import FileTree from './components/FileTree.vue'
import NoteListPane from './components/NoteListPane.vue'
import EditorView from './components/EditorView.vue'
import TrashPanel from './components/TrashPanel.vue'
import OutlinePanel from './components/OutlinePanel.vue'
import MetaPanel from './components/MetaPanel.vue'
import SearchPanel from './components/SearchPanel.vue'
import BacklinksPanel from './components/BacklinksPanel.vue'
import OutgoingPanel from './components/OutgoingPanel.vue'
import LocalGraphPanel from './components/LocalGraphPanel.vue'
import AiPanel from './components/AiPanel.vue'
import AgentChat from './components/AgentChat.vue'
import AppHeader from './components/AppHeader.vue'
import MobileWorkbenchBar, { type SheetKind } from './components/MobileWorkbenchBar.vue'
import IconButton from './components/IconButton.vue'
import EmptyState from './components/EmptyState.vue'
import DocumentPreview from './components/DocumentPreview.vue'
import HistoryPanel from './components/HistoryPanel.vue'
import TemplateCenter from './components/TemplateCenter.vue'
import { activeTab, applyDiskContent, closePathAndDescendants, deletePath, findTab, openTab, persistDraft, refreshTree, renameOpenTab, state } from './store'
import { loadWorkspace, saveWorkspace } from './workspace'
import { noteLabel } from './presentation'
import WorkspaceDock from './components/WorkspaceDock.vue'
import PaneResizeHandle from './components/PaneResizeHandle.vue'
import AppDialog from './components/AppDialog.vue'
import AiSettings from './components/AiSettings.vue'
import HomeView from './components/HomeView.vue'

const booting = ref(true)
const notifyMsg = ref('')
const notifyKind = ref<'info' | 'error'>('info')
const theme = ref<ThemeName>(currentTheme())

function onToggleTheme(): void {
  toggleTheme()
  theme.value = currentTheme()
}

/** 目录索引（文件 / 搜索 / 回收站合并为单一 mode） */
const indexMode = ref<'files' | 'search' | 'trash'>('files')
/** 右侧两个领域：边注（上下文）/ 助手（AI） */
const rightDomain = ref<'marginalia' | 'assistant'>('marginalia')
const marginaliaView = ref<'meta' | 'backlinks' | 'outgoing' | 'graph' | 'history' | 'outline'>('meta')
const assistantView = ref<'ai' | 'agent'>('ai')
/** 桌面左侧是否展开 */
const leftOpen = ref(true)
/** 移动端 sheet：同一时刻只允许一个 */
const mobileSheet = ref<SheetKind>('none')
/** 中央区在文稿与模板中心之间切换，不改变已打开标签。 */
const centerView = ref<'home' | 'document' | 'templates'>('document')
const notebookLayout = ref(true)
const noteDirectory = ref('')
const noteCollection = ref<'directory' | 'recent'>('recent')
const mobileList = ref(true)
const noteRevision = ref(0)
const noteListRef = ref<{ focusSearch: () => void } | null>(null)
const documentMenu = ref<HTMLDetailsElement | null>(null)
const showNoteList = computed(() => notebookLayout.value && (isMobile.value
  ? mobileList.value && centerView.value === 'document'
  : leftOpen.value && indexMode.value === 'files'))
const rightOpen = ref(false)
const templatesOpen = ref(false)
const sidebarWidth = ref(248)
const rightWidth = ref(304)
const outlineHeight = ref(210)
const documentFontSize = ref(17)
const aiMode = ref<'rag' | 'free'>('rag')
const assistantBusy = ref(false)
const settingsOpen = ref(false)
const settingsTab = ref<'appearance' | 'ai'>('appearance')
const mainEl = ref<HTMLElement | null>(null)
const fileTreeRef = ref<{ createNote: () => void } | null>(null)
const templateCenterRef = ref<{ createFromNote: () => void } | null>(null)
const windowWidth = ref(window.innerWidth)
const assistantMode = computed({
  get: () => assistantView.value === 'agent' ? 'agent' : aiMode.value,
  set: (value: 'rag' | 'free' | 'agent') => {
    assistantView.value = value === 'agent' ? 'agent' : 'ai'
    if (value !== 'agent') aiMode.value = value
  },
})
const leftItems = [
  { id: 'home', label: '首页', icon: Home },
  { id: 'files', label: '文档', icon: Files },
  { id: 'search', label: '搜索', icon: Search },
  { id: 'templates', label: '模板中心', icon: LayoutTemplate },
  { id: 'trash', label: '回收站', icon: Trash2, bottom: true },
  { id: 'settings', label: '设置', icon: Settings2 },
]
const rightItems = [
  { id: 'meta', label: '属性', icon: SlidersHorizontal },
  { id: 'backlinks', label: '反向链接', icon: Link2 },
  { id: 'outgoing', label: '出链', icon: FileText },
  { id: 'graph', label: '关系图谱', icon: GitBranch },
  { id: 'history', label: '版本历史', icon: History },
  { id: 'outline', label: '文稿大纲', icon: ListTree },
  { id: 'assistant', label: 'AI 助手', icon: Bot },
]
const activeRight = computed(() => rightDomain.value === 'assistant' ? 'assistant' : marginaliaView.value)
const panelTitle = computed(() => rightItems.find(item => item.id === activeRight.value)?.label ?? '属性')
const indexTitle = computed(() => ({ files: '文档', search: '搜索', trash: '回收站' }[indexMode.value]))
const appStyle = computed(() => ({
  '--width-sidebar': `${sidebarWidth.value}px`,
  '--width-right': `${rightWidth.value}px`,
  '--header-left': notebookLayout.value
    ? leftOpen.value ? 'calc(var(--width-sidebar) + var(--width-notelist))' : '42px'
    : `${leftOpen.value && !isMobile.value ? sidebarWidth.value + 44 : 36}px`,
  '--document-font-size': `${documentFontSize.value}px`,
}))
const wordCount = computed(() => currentTab.value?.content.replace(/\s/g, '').length ?? 0)
const documentDirectory = computed(() => currentTab.value?.path.split('/').slice(0, -1).join(' / ') || '知识库')
function onWindowResize(): void { windowWidth.value = mainEl.value?.clientWidth ?? window.innerWidth }
function openSettings(tab: 'appearance' | 'ai' = 'appearance'): void { settingsTab.value = tab; settingsOpen.value = true }
function selectLeft(id: string): void {
  if (id === 'home') { openHome(); return }
  if (id === 'templates') { void openTemplates(); return }
  if (id === 'settings') { openSettings(); return }
  if (id !== 'files' && id !== 'search' && id !== 'trash') return
  if (isMobile.value) { indexMode.value = id; mobileSheet.value = 'index' }
  else { leftOpen.value = !leftOpen.value || indexMode.value !== id; indexMode.value = id }
}
function openSearch(): void {
  leftOpen.value = true
  if (notebookLayout.value) {
    indexMode.value = 'files'
    mobileSheet.value = 'none'
    if (isMobile.value) { centerView.value = 'document'; mobileList.value = true }
    void nextTick(() => noteListRef.value?.focusSearch())
  } else {
    indexMode.value = 'search'
    if (isMobile.value) mobileSheet.value = 'index'
  }
}
function chooseDirectory(path: string): void {
  noteDirectory.value = path
  noteCollection.value = 'directory'
  indexMode.value = 'files'
  if (notebookLayout.value) {
    centerView.value = 'document'
    mobileList.value = true
    mobileSheet.value = 'none'
  }
}
function showRecent(): void {
  noteCollection.value = 'recent'
  centerView.value = 'document'
  mobileList.value = true
  indexMode.value = 'files'
  mobileSheet.value = 'none'
}
function selectRight(id: string): void {
  const wasOpen = activeRight.value === id && (isMobile.value ? mobileSheet.value !== 'none' : rightOpen.value)
  if (id === 'assistant') rightDomain.value = 'assistant'
  else if (['meta', 'backlinks', 'outgoing', 'graph', 'history', 'outline'].includes(id)) {
    rightDomain.value = 'marginalia'; marginaliaView.value = id as typeof marginaliaView.value
  } else return
  centerView.value = 'document'
  if (isMobile.value) mobileSheet.value = wasOpen ? 'none' : rightDomain.value
  else rightOpen.value = !wasOpen
}
async function newNote(): Promise<void> {
  leftOpen.value = true; indexMode.value = 'files'
  if (isMobile.value) mobileSheet.value = 'index'
  await nextTick(); fileTreeRef.value?.createNote()
}
function onNavigated(): void { selectDocument(); noteRevision.value++ }
function onAiOpen(): void { rightDomain.value = 'assistant'; rightOpen.value = true; centerView.value = 'document'; if (isMobile.value) mobileSheet.value = 'assistant' }
function closeTemplates(): void { templatesOpen.value = false; centerView.value = currentTab.value ? 'document' : 'home' }
function openHome(): void { centerView.value = 'home'; mobileSheet.value = 'none' }
async function onHomeOpen(path: string): Promise<void> { try { await openTab(path); selectDocument() } catch (e) { notify(e as Error) } }
function onAiSettingsSaved(): void { window.dispatchEvent(new CustomEvent('ai-settings-changed')); settingsOpen.value = false }
function setAssistantBusy(value: boolean): void { assistantBusy.value = value }

watch(() => state.root, () => { noteRevision.value++ })
let draftTimer: number | undefined
watch(() => state.tabs.map(tab => [tab.path, tab.content, tab.saveState, tab.etag] as const), (tabs, previous) => {
  const old = new Map(previous.map(tab => [tab[0], tab]))
  for (const [path, , saveState] of tabs) {
    if (saveState === 'saved' && old.get(path)?.[2] !== 'saved') {
      const tab = findTab(path)
      if (tab) persistDraft(tab)
    }
  }
  if (tabs.some(([, , saveState]) => saveState !== 'saved')) {
    window.clearTimeout(draftTimer)
    draftTimer = window.setTimeout(() => {
      for (const tab of state.tabs) if (tab.saveState !== 'saved') persistDraft(tab)
    }, 200)
  }
  if (tabs.some(([path, , saveState, etag]) => saveState === 'saved' && old.has(path) && old.get(path)?.[3] !== etag)) noteRevision.value++
})
watch(() => state.activePath, (_, previous) => {
  const tab = findTab(previous)
  if (tab) persistDraft(tab)
})

const isMobile = ref(window.matchMedia('(max-width: 768px)').matches)
const mobileMq = window.matchMedia('(max-width: 768px)')
const isCompact = computed(() => !isMobile.value &&
  windowWidth.value - (leftOpen.value ? sidebarWidth.value + (notebookLayout.value ? 280 : 8) : 0) - rightWidth.value - 48 < 640)

let layoutObserver: ResizeObserver | null = null
watch(mainEl, element => {
  layoutObserver?.disconnect()
  if (!element) return
  const measure = () => {
    windowWidth.value = element.clientWidth
    const mobile = element.clientWidth <= 768
    if (isMobile.value !== mobile) { isMobile.value = mobile; mobileSheet.value = 'none' }
  }
  measure()
  layoutObserver = new ResizeObserver(measure)
  layoutObserver.observe(element)
}, { flush: 'post' })

let overlayTrigger: HTMLElement | null = null
watch(() => [mobileSheet.value !== 'none' || (!isMobile.value && isCompact.value && rightOpen.value && centerView.value === 'document')], async ([open], [previous]) => {
  if (open && !previous) {
    overlayTrigger = document.activeElement as HTMLElement | null
    await nextTick()
    document.getElementById(mobileSheet.value === 'index' ? 'workspace-index' : 'workspace-right')?.querySelector<HTMLButtonElement>('button')?.focus()
  } else if (!open && previous) { overlayTrigger?.focus(); overlayTrigger = null }
})

interface EditorHandle {
  flushSave: () => Promise<boolean>
  openFind: () => void
}
const editorRef = ref<EditorHandle | null>(null)
const currentTab = computed(() => activeTab())
const editingTemplate = computed(() => currentTab.value?.path.startsWith('templates/') ?? false)
const currentNote = computed(() => {
  const tab = currentTab.value
  if (!tab || tab.kind !== 'md' || tab.path.startsWith('templates/')) return null
  return { path: tab.path, name: tab.name, content: tab.content }
})

/** 索引失败项（非阻塞警告条） */
interface HealthFailure {
  path: string
  subsystem: string
  error: string
  attempts: number
  updated_at: string
}
const healthFailures = ref<HealthFailure[]>([])
const healthBusy = ref(false)

async function loadHealth(): Promise<void> {
  try {
    const s = await api.indexStats()
    healthFailures.value = s.failures ?? []
  } catch {
    /* 诊断信息不可用不阻断 */
  }
}

async function retryHealth(): Promise<void> {
  if (healthBusy.value) return
  healthBusy.value = true
  try {
    const r = await api.indexRetryFailed()
    notify(`索引重试完成：成功 ${r.cleared}，仍失败 ${r.still_failed}`, r.still_failed ? 'error' : 'info')
    await loadHealth()
  } catch (e) {
    notify(e as Error)
  } finally {
    healthBusy.value = false
  }
}

function notify(message: unknown, kind: 'info' | 'error' = 'error'): void {
  notifyMsg.value = String(message)
  notifyKind.value = kind
  window.setTimeout(() => (notifyMsg.value = ''), 5000)
}

async function boot(): Promise<void> {
  try {
    const status = await api.status()
    state.initialized = status.initialized
    state.authenticated = status.authenticated
    if (status.authenticated) {
      await refreshTree()
      await loadHealth()
      await restoreWorkspace()
      await openLinkedNote()
      void connectEvents()
    }
  } catch (e) {
    notify(e as Error)
  } finally {
    booting.value = false
  }
}

async function onAuthed(): Promise<void> {
  state.authenticated = true
  try {
    await refreshTree()
    await loadHealth()
  } catch (e) {
    notify(e as Error)
  }
  await restoreWorkspace()
  await openLinkedNote()
  void connectEvents()
}

async function openLinkedNote(): Promise<void> {
  const path = new URL(window.location.href).searchParams.get('note')
  if (!path) return
  await onHomeOpen(path)
}

/** 工作区恢复：重新打开上次的标签与面板状态（不恢复未提交正文）。 */
async function restoreWorkspace(): Promise<void> {
  const ws = loadWorkspace()
  if (!ws) return
  // 逐个恢复标签；失效路径安全跳过
  for (const path of ws.tabs) {
    try {
      await openTab(path)
    } catch {
      /* 文件已不存在：跳过 */
    }
  }
  // 恢复面板状态
  leftOpen.value = ws.leftOpen
  rightOpen.value = ws.rightOpen ?? false
  sidebarWidth.value = ws.sidebarWidth ?? 248
  rightWidth.value = ws.rightWidth ?? 304
  outlineHeight.value = ws.outlineHeight ?? 210
  documentFontSize.value = ws.documentFontSize ?? 17
  aiMode.value = ws.aiMode === 'free' ? 'free' : 'rag'
  templatesOpen.value = ws.templatesOpen ?? false
  notebookLayout.value = ws.notebookLayout !== false
  if (['files', 'search', 'trash'].includes(ws.indexMode)) indexMode.value = ws.indexMode === 'search' && notebookLayout.value ? 'files' : ws.indexMode
  if (['marginalia', 'assistant'].includes(ws.rightDomain)) rightDomain.value = ws.rightDomain
  if (['meta', 'backlinks', 'outgoing', 'graph', 'history', 'outline'].includes(ws.marginaliaView)) marginaliaView.value = ws.marginaliaView
  if (['ai', 'agent'].includes(ws.assistantView)) assistantView.value = ws.assistantView
  centerView.value = ws.centerView === 'templates' ? 'templates' : ws.centerView === 'home' && !notebookLayout.value ? 'home' : 'document'
  for (const p of ws.expanded) state.expanded.add(p)
  // 恢复活动路径（失效则回退到第一个标签）
  if (ws.activePath && state.tabs.some((t) => t.path === ws.activePath)) {
    state.activePath = ws.activePath
  } else if (state.tabs.length) {
    state.activePath = state.tabs[0].path
  }
  noteDirectory.value = typeof ws.noteDirectory === 'string' ? ws.noteDirectory : state.activePath.split('/').slice(0, -1).join('/')
  noteCollection.value = ws.noteCollection === 'directory' || (!ws.noteCollection && !!state.activePath) ? 'directory' : 'recent'
  mobileList.value = !state.activePath
}

function clearWorkspace(): void {
  state.tabs = []
  state.activePath = ''
  state.root = []
  state.rootLoaded = false
  state.treeChildren.clear()
  state.trash = []
  state.showTrash = false
  centerView.value = 'document'
  noteDirectory.value = ''
  noteCollection.value = 'recent'
  mobileList.value = true
  mobileSheet.value = 'none'
  rightOpen.value = false
}

function onLogout(): void {
  state.tabs.forEach(persistDraft)
  disconnectEvents()
  void api.logout().then(() => {
    state.authenticated = false
    clearWorkspace()
  })
}

function onBeforeUnload(e: BeforeUnloadEvent): void {
  const snapshots = state.tabs.map(persistDraft)
  if (state.tabs.some((t) => t.saveState !== 'saved') || snapshots.includes(false)) {
    e.preventDefault()
    e.returnValue = ''
  }
}

function onGlobalKeydown(e: KeyboardEvent): void {
  if (document.querySelector('.app-dialog-layer')) return
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); openSearch() }
  if ((e.ctrlKey || e.metaKey) && e.key === '\\') { e.preventDefault(); leftOpen.value = !leftOpen.value }
  if (e.key === 'Tab' && (mobileSheet.value !== 'none' || (isCompact.value && rightOpen.value))) {
    const panel = document.getElementById(mobileSheet.value === 'index' ? 'workspace-index' : 'workspace-right')
    const items = Array.from(panel?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]') ?? []).filter(item => item.getClientRects().length > 0)
    const first = items[0], last = items[items.length - 1]
    if (first && (!panel?.contains(document.activeElement) || (!e.shiftKey && document.activeElement === last))) { e.preventDefault(); first.focus() }
    else if (last && e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
  }
  if (e.key === 'Escape' && (mobileSheet.value !== 'none' || rightOpen.value)) {
    closeRightPanels()
  }
}

const saveStateLabel = computed(() => {
  const tab = activeTab()
  if (!tab) return ''
  switch (tab.saveState) {
    case 'saved':
      return '已保存'
    case 'dirty':
      return '有修改'
    case 'saving':
      return '保存中…'
    case 'error':
      return '保存失败'
    case 'conflict':
      return '冲突'
  }
})

/** 关闭所有移动端 sheet（焦点由 MobileWorkbenchBar 归还触发按钮） */
function closeSheets(): void {
  mobileSheet.value = 'none'
}

/* ---------- 实时事件（外部文件变化） ---------- */

let eventsController: AbortController | null = null

function handleEvent(payload: Record<string, unknown>): void {
  if (payload.type === 'tree_changed') {
    noteRevision.value++
    void refreshTree().catch(() => undefined)
  } else if (payload.type === 'templates_changed') {
    window.dispatchEvent(new CustomEvent('templates-changed'))
  } else if (payload.type === 'file_changed') {
    noteRevision.value++
    const path = String(payload.path ?? '')
    const tab = findTab(path)
    if (tab?.kind !== 'md') return
    void api.readFile(path).then(file => {
      if (findTab(path) !== tab || tab.etag === file.etag) return
      applyDiskContent(tab, file)
      if (tab.saveState === 'conflict') notify(`「${tab.name}」已被外部修改，请比较版本后保存`, 'error')
    }).catch(() => undefined)
  }
}

async function connectEvents(): Promise<void> {
  eventsController?.abort()
  eventsController = new AbortController()
  try {
    const resp = await api.events(eventsController.signal)
    if (!resp.ok || !resp.body) return
    const reader = resp.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    void (async () => {
      try {
        while (true) {
          const { value, done } = await reader.read()
          if (done) break
          buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done })
          const events = buffer.split('\n\n')
          buffer = events.pop() ?? ''
          for (const ev of events) {
            const line = ev.trim()
            if (!line.startsWith('data:')) continue
            try {
              handleEvent(JSON.parse(line.slice(5).trim()))
            } catch {
              /* 忽略不完整帧 */
            }
          }
        }
      } catch {
        /* 断开由登录态控制重连 */
      }
    })()
  } catch {
    /* SSE 不可用时静默降级 */
  }
}

function disconnectEvents(): void {
  eventsController?.abort()
  eventsController = null
}

function onMobileOpen(which: 'index' | 'marginalia' | 'assistant'): void {
  centerView.value = 'document'
  if (which === 'index') {
    indexMode.value = 'files'
    if (notebookLayout.value) { mobileList.value = true; mobileSheet.value = 'none' }
    else mobileSheet.value = 'index'
  } else {
    rightDomain.value = which
    mobileSheet.value = which
  }
}

async function openTemplates(): Promise<void> {
  templatesOpen.value = true
  mobileSheet.value = 'none'
  rightOpen.value = false
  if (editingTemplate.value) {
    await returnToTemplates()
    return
  }
  centerView.value = 'templates'
}

function selectDocument(): void {
  centerView.value = 'document'
  mobileList.value = false
  mobileSheet.value = 'none'
  if (isCompact.value) rightOpen.value = false
}

async function onTemplateCreated(path: string): Promise<void> {
  try {
    await refreshTree()
    await openTab(path, 'edit')
    const opened = state.tabs.find(tab => tab.path === path)
    if (opened) opened.initialMode = 'edit'
    noteRevision.value++
    selectDocument()
  } catch (e) {
    notify(`文档已创建，但打开失败：${(e as Error).message}`, 'error')
  }
}

async function editTemplate(path: string): Promise<void> {
  try {
    await openTab(path, 'edit')
    const opened = state.tabs.find(tab => tab.path === path)
    if (opened) opened.initialMode = 'edit'
    selectDocument()
  } catch (e) {
    notify(`模板打开失败：${(e as Error).message}`, 'error')
  }
}

function onTemplateMoved(oldPath: string, newPath: string): void {
  renameOpenTab(oldPath, newPath)
}

function onTemplateDeleted(path: string): void {
  closePathAndDescendants(path)
}

function resetTemplateTabs(): void {
  closePathAndDescendants('templates')
}

async function returnToTemplates(): Promise<void> {
  templatesOpen.value = true
  if (editorRef.value && currentTab.value?.saveState !== 'saved') {
    const saved = await editorRef.value.flushSave()
    if (!saved) {
      notify('模板尚未保存成功，请处理保存错误后再返回模板中心', 'error')
      return
    }
  }
  centerView.value = 'templates'
}

function closeRightPanels(): void {
  mobileSheet.value = 'none'
  rightOpen.value = false
}

/** 文稿头：点击路径复制 */
async function copyPath(path = currentTab.value?.path): Promise<void> {
  if (!path) return
  try {
    await navigator.clipboard.writeText(path)
    notify('路径已复制', 'info')
  } catch {
    notify('复制失败', 'error')
  }
}

function closeDocumentMenu(): void {
  if (documentMenu.value) documentMenu.value.open = false
}
function onDocumentPointer(event: PointerEvent): void {
  if (event.target instanceof Node && !documentMenu.value?.contains(event.target)) closeDocumentMenu()
}
watch(() => state.activePath, closeDocumentMenu)

function showDocumentPanel(id: typeof marginaliaView.value): void {
  closeDocumentMenu()
  selectRight(id)
}

function downloadMarkdown(): void {
  closeDocumentMenu()
  const tab = currentTab.value
  if (tab?.kind !== 'md') return
  const url = URL.createObjectURL(new Blob([tab.content], { type: 'text/markdown;charset=utf-8' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = tab.name
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const shareOpen = ref(false)
const noteLink = computed(() => {
  const url = new URL(window.location.pathname, window.location.origin)
  const tab = currentTab.value
  if (tab) url.searchParams.set('note', tab.path)
  return url.toString()
})

async function copyNoteLink(): Promise<void> {
  try {
    await navigator.clipboard.writeText(noteLink.value)
    shareOpen.value = false
    notify('笔记链接已复制', 'info')
  } catch { notify('无法访问剪贴板，可手动复制链接') }
}

const moveDialog = ref<'rename' | 'move' | null>(null)
const targetPath = ref('')
const moveBusy = ref(false)
const moveError = ref('')
let sourcePath = ''
function startMove(kind: 'rename' | 'move'): void {
  closeDocumentMenu()
  if (!currentTab.value) return
  sourcePath = currentTab.value.path
  targetPath.value = kind === 'rename' ? noteLabel(currentTab.value.name) : sourcePath
  moveError.value = ''
  moveDialog.value = kind
}

async function commitMove(): Promise<void> {
  const tab = findTab(sourcePath)
  if (moveBusy.value || !tab || !targetPath.value.trim()) return
  let text = targetPath.value.trim()
  if (moveDialog.value === 'rename' && /[/\\]/.test(text)) { moveError.value = '请在此处输入文件名。'; return }
  if (tab.kind === 'md' && !/\.md$/i.test(text)) text += '.md'
  const dst = moveDialog.value === 'rename' ? sourcePath.slice(0, sourcePath.lastIndexOf('/') + 1) + text : text
  if (dst === sourcePath) { moveDialog.value = null; return }
  moveBusy.value = true
  moveError.value = ''
  try {
    if (tab.saveState !== 'saved' && (tab !== currentTab.value || !await editorRef.value?.flushSave())) {
      moveError.value = '请先保存文稿，再移动或重命名。'
      return
    }
    const plan = await api.movePreview(sourcePath, dst)
    if (!plan.valid) { moveError.value = plan.message || '无法移动到该位置。'; return }
    const rewrite = plan.affected_links > 0 && window.confirm(`同时更新 ${plan.affected_links} 处指向此文稿的引用？`)
    await api.move(sourcePath, dst, rewrite)
    renameOpenTab(sourcePath, dst)
    await refreshTree()
    noteDirectory.value = dst.split('/').slice(0, -1).join('/')
    noteCollection.value = 'directory'
    moveDialog.value = null
    notify('已更新文稿位置', 'info')
  } catch (error) { moveError.value = (error as Error).message }
  finally { moveBusy.value = false }
}

async function trashCurrent(): Promise<void> {
  closeDocumentMenu()
  const tab = currentTab.value
  if (!tab || !window.confirm(`将「${tab.name}」移入回收站？`)) return
  if (tab.saveState !== 'saved' && !await editorRef.value?.flushSave()) {
    notify('请先处理未保存的修改')
    return
  }
  try {
    await deletePath(tab.path)
    if (!currentTab.value) mobileList.value = true
    notify('已移入回收站', 'info')
  } catch (error) { notify(error) }
}

function showCurrentFolder(): void {
  closeDocumentMenu()
  leftOpen.value = true
  chooseDirectory(currentTab.value?.path.split('/').slice(0, -1).join('/') ?? '')
}

async function onNoteListAction(path: string, action: 'rename' | 'trash' | 'copy' | 'folder'): Promise<void> {
  if (action === 'copy') { await copyPath(path); return }
  if (action === 'folder') { chooseDirectory(path.split('/').slice(0, -1).join('/')); return }
  try {
    await openTab(path)
    selectDocument()
    if (action === 'rename') startMove('rename')
    else await trashCurrent()
  } catch (error) { notify(error) }
}

function setNotebookLayout(enabled: boolean): void {
  notebookLayout.value = enabled
  indexMode.value = 'files'
  leftOpen.value = true
  centerView.value = 'document'
  mobileList.value = !currentTab.value
  mobileSheet.value = 'none'
}

async function saveCurrentAsTemplate(): Promise<void> {
  closeDocumentMenu()
  await openTemplates()
  await nextTick()
  templateCenterRef.value?.createFromNote()
}

function onMobileMqChange(e: MediaQueryListEvent): void {
  isMobile.value = e.matches
  if (!e.matches) mobileSheet.value = 'none'
}


onMounted(() => {
  void boot()
  window.addEventListener('beforeunload', onBeforeUnload)
  window.addEventListener('keydown', onGlobalKeydown)
  mobileMq.addEventListener('change', onMobileMqChange)
  window.addEventListener('resize', onWindowResize)
  window.addEventListener('ai-open', onAiOpen)
  window.addEventListener('pointerdown', onDocumentPointer)
  // 工作区自动保存（防抖；只存路径元数据，不存未提交正文）
  watch(
    () => [
      state.tabs.map((t) => t.path),
      state.activePath,
      leftOpen.value,
      indexMode.value,
      rightDomain.value,
      marginaliaView.value,
      assistantView.value,
      centerView.value,
      notebookLayout.value, noteDirectory.value, noteCollection.value,
      rightOpen.value, sidebarWidth.value, rightWidth.value, outlineHeight.value, documentFontSize.value, aiMode.value, templatesOpen.value,
      Array.from(state.expanded),
    ],
    () => {
      saveWorkspace({
        tabs: state.tabs.map((t) => t.path),
        activePath: state.activePath,
        leftOpen: leftOpen.value,
        indexMode: indexMode.value,
        rightDomain: rightDomain.value,
        marginaliaView: marginaliaView.value,
        assistantView: assistantView.value,
        centerView: centerView.value,
        notebookLayout: notebookLayout.value, noteDirectory: noteDirectory.value, noteCollection: noteCollection.value,
        rightOpen: rightOpen.value, sidebarWidth: sidebarWidth.value, rightWidth: rightWidth.value, outlineHeight: outlineHeight.value, documentFontSize: documentFontSize.value, aiMode: aiMode.value, templatesOpen: templatesOpen.value,
        expanded: state.expanded,
      })
    },
  )
  window.addEventListener('auth-expired', () => {
    disconnectEvents()
    state.authenticated = false
    clearWorkspace()
  })
  window.addEventListener('open-note', (e) => {
    const rel = (e as CustomEvent<string>).detail
    void openTab(rel)
      .then(() => { selectDocument() })
      .catch((err) => notify(err as Error))
  })
  window.addEventListener('wiki-open', (e) => {
    const { target, anchor, dir } = (e as CustomEvent<{ target: string; anchor: string; dir: string }>).detail
    void api
      .resolveWiki(target, dir)
      .then((res) => {
        if (!res.path) {
          notify(`未找到笔记：${target}`, 'error')
          return
        }
        return openTab(res.path).then(() => {
          selectDocument()
          if (anchor) {
            window.setTimeout(
              () => window.dispatchEvent(new CustomEvent('outline-jump', { detail: anchor })),
              200,
            )
          }
        })
      })
      .catch((err) => notify(err as Error))
  })
})

onBeforeUnmount(() => {
  window.clearTimeout(draftTimer)
  layoutObserver?.disconnect()
  window.removeEventListener('beforeunload', onBeforeUnload)
  window.removeEventListener('keydown', onGlobalKeydown)
  mobileMq.removeEventListener('change', onMobileMqChange)
  window.removeEventListener('resize', onWindowResize)
  window.removeEventListener('ai-open', onAiOpen)
  window.removeEventListener('pointerdown', onDocumentPointer)
  disconnectEvents()
})
</script>

<template>
  <div v-if="booting" class="boot">正在打开工作区…</div>
  <LoginView v-else-if="!state.authenticated" :initialized="state.initialized" @done="onAuthed" />
  <div v-else class="app app--siyuan" :class="{ 'app--left-collapsed': !leftOpen, 'app--notebook': notebookLayout }" :style="appStyle">
    <AppHeader :template-active="centerView === 'templates'" :template-open="templatesOpen" :home-active="centerView === 'home'" @home="openHome" @templates="openTemplates" @close-templates="closeTemplates" @select="selectDocument">
      <template #toolbar>
        <button v-if="notebookLayout && !leftOpen && !isMobile" class="toolbar-brand" title="展开笔记栏" aria-label="展开笔记栏" @click="leftOpen = true"><PanelLeftOpen :size="17" /></button>
        <button v-else class="toolbar-brand" :title="notebookLayout ? '打开笔记工作台' : '回到首页'" @click="notebookLayout ? showRecent() : openHome()"><span class="brand-badge" aria-hidden="true"><Feather :size="14" /></span><span class="brand-title">拾墨</span><span class="workspace-name">个人知识库</span></button>
      </template>
      <template #actions>
        <IconButton title="搜索笔记（Ctrl+Shift+F）" @click="openSearch"><Search :size="16" /></IconButton>
        <IconButton :title="theme === 'midnight' ? '切换到日光主题' : '切换到午夜主题'" @click="onToggleTheme"><Sun v-if="theme === 'midnight'" :size="16" /><Moon v-else :size="16" /></IconButton>
        <IconButton title="设置" @click="openSettings()"><Settings2 :size="16" /></IconButton>
      </template>
    </AppHeader>
    <div ref="mainEl" class="main" :class="{ 'main--compact': isCompact, 'main--overlay': !isMobile && isCompact && rightOpen }">
      <WorkspaceDock v-if="!notebookLayout" label="主导航" :items="leftItems" :active="centerView === 'home' ? 'home' : centerView === 'templates' ? 'templates' : leftOpen ? indexMode : ''" controls="workspace-index" @select="selectLeft" />
      <aside id="workspace-index" class="sidebar" :aria-label="indexTitle" :data-index-mode="indexMode" :class="{ open: mobileSheet === 'index' }" :aria-hidden="isMobile && mobileSheet !== 'index' ? true : undefined" :inert="isMobile && mobileSheet !== 'index' ? true : undefined" v-show="leftOpen || isMobile">
        <div class="sidebar-head"><span class="sidebar-title">{{ indexTitle }}</span><div class="panel-header-actions"><IconButton title="收起文档栏" class="desktop-only" @click="leftOpen = false"><PanelLeftClose :size="15" /></IconButton><IconButton title="关闭文档栏" class="sidebar-close" @click="closeSheets"><X :size="16" /></IconButton></div></div>
        <div v-if="healthFailures.length" class="health-bar"><div class="health-bar-head"><AlertTriangle :size="13" /><span>{{ healthFailures.length }} 个文件索引失败</span><button class="health-retry" :disabled="healthBusy" @click="retryHealth"><RefreshCw :size="12" :class="{ spin: healthBusy }" /> 重试</button></div></div>
        <div class="sidebar-scroll">
          <button v-if="notebookLayout && indexMode !== 'files'" class="notebook-navigation-button" type="button" @click="showRecent"><ArrowLeft :size="15" /> 返回目录</button>
          <button v-if="notebookLayout && indexMode === 'files'" type="button" class="notebook-navigation-button notebook-recent" :aria-current="noteCollection === 'recent' ? 'page' : undefined" @click="showRecent"><History :size="15" /> 最近笔记</button>
          <FileTree v-if="indexMode === 'files'" ref="fileTreeRef" :directory-only="notebookLayout" :directory="notebookLayout ? noteDirectory : undefined" :recent-active="notebookLayout && noteCollection === 'recent'" @directory="chooseDirectory" @notify="notify" @navigated="onNavigated" @templates="openTemplates" />
          <SearchPanel v-else-if="indexMode === 'search'" @notify="notify" @navigated="onNavigated" />
          <TrashPanel v-else @notify="notify" />
        </div>
        <template v-if="!notebookLayout && indexMode === 'files' && currentTab?.kind === 'md' && centerView === 'document'">
          <PaneResizeHandle v-model="outlineHeight" :min="100" :max="360" label="调整大纲高度" controls="workspace-outline" horizontal reverse />
          <div id="workspace-outline" class="sidebar-outline" :style="{ height: `${outlineHeight}px` }"><OutlinePanel :tab-path="currentTab.path" /></div>
        </template>
        <nav v-if="notebookLayout" class="notebook-nav" aria-label="主导航">
          <button class="notebook-navigation-button" :aria-current="centerView === 'home' ? 'page' : undefined" type="button" @click="openHome"><Bot :size="15" /> 知识库问答</button>
          <button class="notebook-navigation-button" :aria-current="centerView === 'templates' ? 'page' : undefined" type="button" @click="openTemplates"><LayoutTemplate :size="15" /> 模板中心</button>
          <button class="notebook-navigation-button" :aria-current="indexMode === 'trash' ? 'page' : undefined" type="button" @click="selectLeft('trash')"><Trash2 :size="15" /> 回收站</button>
        </nav>
      </aside>
      <PaneResizeHandle v-if="leftOpen && !isMobile" v-model="sidebarWidth" :min="220" :max="360" label="调整文档栏宽度" controls="workspace-index" />
      <div v-if="mobileSheet === 'index'" class="scrim" @click="closeSheets" />
      <NoteListPane v-if="notebookLayout" v-show="showNoteList" ref="noteListRef" :directory="noteDirectory"
        :recent="noteCollection === 'recent'" :active-path="state.activePath" :revision="noteRevision" :mobile="isMobile"
        @open="onHomeOpen" @new-note="newNote" @note-action="onNoteListAction" @directories="indexMode = 'files'; mobileSheet = 'index'" @root="chooseDirectory('')" />
      <KeepAlive><HomeView v-if="centerView === 'home'" @notify="notify" @new="newNote" @templates="openTemplates" @open="onHomeOpen" @settings="openSettings('ai')" /></KeepAlive>
      <TemplateCenter v-if="centerView === 'templates'" ref="templateCenterRef" :current-note="currentNote" @notify="notify" @created="onTemplateCreated" @edit="editTemplate" @moved="onTemplateMoved" @deleted="onTemplateDeleted" @reset-template-tabs="resetTemplateTabs" />
      <section v-if="centerView === 'document'" v-show="!isMobile || !showNoteList" class="content" aria-label="文稿">
        <template v-if="currentTab">
          <header v-if="notebookLayout" class="notebook-doc-header">
            <IconButton v-if="isMobile" title="返回笔记列表" @click="mobileList = true"><ArrowLeft :size="18" /></IconButton>
            <div class="notebook-doc-title">
              <button class="doc-path" :title="`${currentTab.path}（点击复制）`" @click="copyPath()">{{ documentDirectory }}<Copy :size="12" /></button>
              <h1 :title="currentTab.path">{{ noteLabel(currentTab.name) }}</h1>
            </div>
            <span v-if="currentTab.kind === 'md'" class="notebook-header-state">{{ saveStateLabel }}</span>
            <div class="notebook-doc-actions">
              <button v-if="editingTemplate" class="btn" type="button" @click="returnToTemplates">返回模板中心</button>
              <button v-if="currentTab.kind === 'md'" class="btn notebook-save" type="button" :disabled="currentTab.saveState === 'saving' || currentTab.saveState === 'conflict'" @click="editorRef?.flushSave()">保存</button>
              <IconButton title="分享笔记" @click="shareOpen = true"><Share2 :size="16" /></IconButton>
              <IconButton v-if="currentTab.kind === 'md'" title="文内查找" @click="editorRef?.openFind()"><Search :size="16" /></IconButton>
              <IconButton title="笔记助手" @click="selectRight('assistant')"><Bot :size="17" /></IconButton>
              <details ref="documentMenu" class="notebook-doc-menu" @keydown.esc.stop="closeDocumentMenu">
                <summary aria-label="更多文稿操作" title="更多文稿操作"><MoreHorizontal :size="19" /></summary>
                <div class="workspace-menu">
                  <button v-if="currentNote" type="button" @click="saveCurrentAsTemplate">设为自定义模板</button>
                  <button type="button" @click="startMove('rename')">重命名</button>
                  <button type="button" @click="startMove('move')">移动到</button>
                  <button type="button" @click="showCurrentFolder">打开所在文件夹</button>
                  <button type="button" @click="closeDocumentMenu(); copyPath()">复制文件路径</button>
                  <button v-if="currentTab.kind === 'md'" type="button" @click="downloadMarkdown"><Download :size="14" /> 保存 Markdown 副本</button>
                  <button v-for="item in currentTab.kind === 'md' ? rightItems.filter(item => item.id !== 'assistant') : []" :key="item.id"
                    type="button" @click="showDocumentPanel(item.id as typeof marginaliaView)"><component :is="item.icon" :size="14" />{{ item.label }}</button>
                  <button class="danger-text" type="button" @click="trashCurrent"><Trash2 :size="14" /> 移入回收站</button>
                </div>
              </details>
            </div>
          </header>
          <div v-else class="doc-header">
            <button class="doc-path" :title="`${currentTab.path}（点击复制）`" @click="copyPath()"><FileText :size="14" /><span>{{ documentDirectory }}</span><span class="crumb-sep">/</span><span>{{ noteLabel(currentTab.name) }}</span><Copy :size="12" /></button>
            <button v-if="editingTemplate" class="btn doc-template-back" @click="returnToTemplates"><LayoutTemplate :size="13" /> 返回模板中心</button>
          </div>
          <EditorView v-if="currentTab.kind === 'md'" :key="currentTab.path" ref="editorRef" :tab-path="currentTab.path" :mobile="isMobile" :header-actions="notebookLayout" @notify="notify" />
          <DocumentPreview v-else :key="currentTab.path" :tab-path="currentTab.path" />
        </template>
        <EmptyState v-else class="workspace-welcome"><template #icon><Feather :size="26" /></template><strong>拾起墨迹，开始记录</strong><span>从左侧笔记列表选择一篇文稿，或立即新建一篇灵感记录。</span><template #actions><button class="btn btn--primary" @click="newNote">新建笔记</button><button class="btn" @click="openTemplates"><LayoutTemplate :size="14" /> 从模板开始</button><button class="btn btn--quiet" @click="openHome"><Bot :size="14" /> 知识库问答</button></template></EmptyState>
      </section>
      <PaneResizeHandle v-if="rightOpen && !isMobile && !isCompact && centerView === 'document'" v-model="rightWidth" :min="280" :max="420" label="调整辅助面板宽度" controls="workspace-right" reverse />
      <aside id="workspace-right" class="right-panel" v-show="centerView === 'document' && (isMobile || rightOpen)" :class="{ open: isMobile ? mobileSheet === 'marginalia' || mobileSheet === 'assistant' : rightOpen, 'right-panel--compact': isCompact, 'right-panel--full': isMobile && rightDomain === 'marginalia' && marginaliaView === 'graph' }" :aria-hidden="isMobile && mobileSheet !== 'marginalia' && mobileSheet !== 'assistant' ? true : undefined" :inert="isMobile && mobileSheet !== 'marginalia' && mobileSheet !== 'assistant' ? true : undefined">
        <div class="right-head">
          <div class="context-heading"><span>{{ panelTitle }}</span><div class="panel-header-actions"><IconButton v-if="rightDomain === 'assistant'" title="AI 设置" @click="openSettings('ai')"><Settings2 :size="15" /></IconButton><IconButton title="关闭辅助面板" @click="closeRightPanels"><X :size="15" /></IconButton></div></div>
          <label v-if="rightDomain === 'assistant'" class="assistant-mode"><span class="sr-only">助手模式</span><select v-model="assistantMode" :disabled="assistantBusy" aria-label="助手模式"><option value="rag">知识库问答</option><option value="free">自由对话</option><option value="agent">Agent · 执行任务</option></select></label>
          <label v-else-if="isMobile" class="assistant-mode"><span class="sr-only">辅助面板</span><select v-model="marginaliaView" aria-label="辅助面板"><option v-for="item in rightItems.filter(item => item.id !== 'assistant')" :key="item.id" :value="item.id">{{ item.label }}</option></select></label>
        </div>
        <div class="right-body">
          <div v-show="rightDomain === 'marginalia'" class="context-body">
            <EmptyState v-if="!currentTab || currentTab.kind !== 'md'" class="empty-state--fill"><template #icon><FileText :size="26" /></template>打开一篇 Markdown 笔记以查看{{ panelTitle }}</EmptyState>
            <MetaPanel v-else-if="marginaliaView === 'meta'" :tab-path="currentTab.path" />
            <BacklinksPanel v-else-if="marginaliaView === 'backlinks'" :tab-path="currentTab.path" @notify="notify" />
            <OutgoingPanel v-else-if="marginaliaView === 'outgoing'" :tab-path="currentTab.path" @notify="notify" />
            <LocalGraphPanel v-else-if="marginaliaView === 'graph'" :tab-path="currentTab.path" @notify="notify" />
            <OutlinePanel v-else-if="marginaliaView === 'outline'" :tab-path="currentTab.path" />
            <HistoryPanel v-else :tab-path="currentTab.path" @notify="notify" />
          </div>
          <div v-show="rightDomain === 'assistant'" class="assistant-body"><KeepAlive><AiPanel v-if="assistantView === 'ai'" :mode="aiMode" @notify="notify" @busy="setAssistantBusy" @settings="openSettings('ai')" /><AgentChat v-else :note-path="currentNote?.path" @notify="notify" @busy="setAssistantBusy" /></KeepAlive></div>
        </div>
      </aside>
      <div v-if="centerView === 'document' && ((isMobile && (mobileSheet === 'marginalia' || mobileSheet === 'assistant')) || (!isMobile && isCompact && rightOpen))" class="scrim scrim--compact" @click="closeRightPanels" />
      <WorkspaceDock v-if="!notebookLayout && centerView === 'document'" label="文稿辅助工具" :items="rightItems" :active="rightOpen ? activeRight : ''" controls="workspace-right" @select="selectRight" />
    </div>
    <footer class="workspace-status"><span class="workspace-save" :class="currentTab?.saveState" role="status" aria-live="polite"><Check v-if="!currentTab || currentTab.saveState === 'saved'" :size="12" /><AlertTriangle v-else-if="currentTab.saveState === 'error' || currentTab.saveState === 'conflict'" :size="12" />{{ centerView === 'home' ? '知识库问答' : currentTab ? currentTab.kind === 'md' ? saveStateLabel : '只读文档' : '工作区已就绪' }}</span><span v-if="centerView === 'document' && currentTab" class="workspace-count">{{ currentTab.kind === 'md' ? 'Markdown' : '文档预览' }}<span>字数 {{ wordCount.toLocaleString() }}</span></span><span v-else>拾起墨迹，收集知识碎片。</span></footer>
    <MobileWorkbenchBar v-if="isMobile" :sheet="mobileSheet" :index-mode="indexMode" :template-active="centerView === 'templates'" @open="onMobileOpen" @search="openSearch" @templates="openTemplates" @settings="openSettings()" @home="openHome" @trash="selectLeft('trash')" @close="closeSheets" />
    <AppDialog :open="shareOpen" title="分享笔记" description="工作区链接需要在同一拾墨实例登录后打开。" @close="shareOpen = false">
      <label class="notebook-share-field">笔记链接<input :value="noteLink" readonly @focus="($event.target as HTMLInputElement).select()" /></label>
      <template #footer>
        <button v-if="currentTab?.kind === 'md'" class="btn" type="button" @click="downloadMarkdown">下载 Markdown</button>
        <button class="btn btn--primary" type="button" @click="copyNoteLink">复制链接</button>
      </template>
    </AppDialog>
    <AppDialog :open="!!moveDialog" :title="moveDialog === 'rename' ? '重命名文稿' : '移动文稿'" :busy="moveBusy" @close="moveDialog = null">
      <form class="dialog-form" @submit.prevent="commitMove">
        <label><span>{{ moveDialog === 'rename' ? '文稿名' : '目标路径（相对于知识库）' }}</span><input v-model="targetPath" autofocus :disabled="moveBusy" /></label>
        <p v-if="moveError" class="field-error" role="alert">{{ moveError }}</p>
      </form>
      <template #footer><button class="btn" type="button" :disabled="moveBusy" @click="moveDialog = null">取消</button><button class="btn btn--primary" type="button" :disabled="moveBusy || !targetPath.trim()" @click="commitMove">确认</button></template>
    </AppDialog>
    <AppDialog :open="settingsOpen" title="设置" description="管理外观主题、工作台布局与 AI 模型服务" wide @close="settingsOpen = false">
      <div class="settings-tabs" role="tablist" aria-label="设置分组">
        <button type="button" role="tab" class="settings-tab" :class="{ on: settingsTab === 'appearance' }" :aria-selected="settingsTab === 'appearance'" @click="settingsTab = 'appearance'">外观与工作区</button>
        <button type="button" role="tab" class="settings-tab" :class="{ on: settingsTab === 'ai' }" :aria-selected="settingsTab === 'ai'" @click="settingsTab = 'ai'">AI 与模型</button>
      </div>
      <AiSettings v-if="settingsTab === 'ai'" @notify="notify" @saved="onAiSettingsSaved" />
      <div v-else class="appearance-settings">
        <div class="settings-card">
          <label class="settings-slider">
            <span class="settings-label-row">
              <span><strong>正文字号</strong><small>同时作用于阅读排版与源码编辑器</small></span>
              <span class="settings-badge">{{ documentFontSize }}px</span>
            </span>
            <input v-model.number="documentFontSize" type="range" min="15" max="20" aria-label="正文字号" />
          </label>
          <div class="settings-row">
            <label for="workspace-layout" class="settings-row-copy"><strong>工作台布局</strong><small>三栏笔记本或经典文件树工作台</small></label>
            <select id="workspace-layout" :value="notebookLayout ? 'notebook' : 'tree'" @change="setNotebookLayout(($event.target as HTMLSelectElement).value === 'notebook')"><option value="notebook">三栏笔记本</option><option value="tree">文件树工作台</option></select>
          </div>
          <div class="settings-row">
            <span class="settings-row-copy"><strong>界面主题</strong><small>支持宣纸日光与深邃午夜双主题</small></span>
            <button type="button" class="btn" @click="onToggleTheme"><Sun v-if="theme === 'midnight'" :size="14" /><Moon v-else :size="14" /><span>{{ theme === 'midnight' ? '午夜 · 切换为日光' : '日光 · 切换为午夜' }}</span></button>
          </div>
        </div>
        <div class="settings-card settings-card--quiet">
          <div class="settings-row">
            <span class="settings-row-copy"><strong>重置工作区尺寸</strong><small>恢复默认分栏宽度、字号与面板状态</small></span>
            <button type="button" class="btn" @click="sidebarWidth = 248; rightWidth = 304; outlineHeight = 210; documentFontSize = 17; rightOpen = false; leftOpen = true">恢复默认布局</button>
          </div>
          <div class="settings-row settings-session">
            <span class="settings-row-copy"><strong>当前会话</strong><small>退出后需要重新输入访问密码</small></span>
            <button type="button" class="btn btn--danger-quiet" @click="onLogout(); settingsOpen = false"><LogOut :size="14" /> 退出登录</button>
          </div>
        </div>
      </div>
    </AppDialog>
    <div v-if="notifyMsg" class="toast" :class="`toast--${notifyKind}`" role="status" aria-live="polite">{{ notifyMsg }}</div>
  </div>
</template>
