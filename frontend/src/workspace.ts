/**
 * 工作区状态持久化：打开标签（不含正文）、活动路径、面板模式、树展开。
 *
 * - 浏览器生成 device_id（localStorage，跨会话稳定）。
 * - 桌面 / 移动端状态隔离（不同 key）。
 * - 只保存路径元数据，不保存未提交正文。
 * - 恢复时逐路径验证，失效路径安全跳过。
 */

export interface WorkspaceState {
  tabs: string[]
  activePath: string
  leftOpen: boolean
  indexMode: 'files' | 'search' | 'trash'
  rightDomain: 'marginalia' | 'assistant'
  marginaliaView: 'meta' | 'backlinks' | 'outgoing' | 'graph' | 'history' | 'outline'
  assistantView: 'ai' | 'agent'
  centerView?: 'home' | 'document' | 'templates'
  rightOpen?: boolean
  sidebarWidth?: number
  rightWidth?: number
  outlineHeight?: number
  documentFontSize?: number
  aiMode?: 'rag' | 'free'
  templatesOpen?: boolean
  notebookLayout?: boolean
  noteDirectory?: string
  noteCollection?: 'directory' | 'recent'
  expanded: string[]
  savedAt: number
}

const DEVICE_KEY = 'shimo.device_id'
const WS_PREFIX = 'shimo.workspace.'
const SAVE_DEBOUNCE = 500

export function getDeviceId(): string {
  let id = localStorage.getItem(DEVICE_KEY)
  if (!id) {
    id = crypto.randomUUID?.() ?? `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
    localStorage.setItem(DEVICE_KEY, id)
  }
  return id
}

export function isMobileView(): boolean {
  return window.matchMedia('(max-width: 768px)').matches
}

function wsKey(): string {
  // device_id（浏览器身份）+ 设备类型（桌面/移动隔离）
  return `${WS_PREFIX}${getDeviceId()}.${isMobileView() ? 'mobile' : 'desktop'}`
}

let saveTimer: number | undefined

export function saveWorkspace(state: {
  tabs: string[]
  activePath: string
  leftOpen: boolean
  indexMode: 'files' | 'search' | 'trash'
  rightDomain: 'marginalia' | 'assistant'
  marginaliaView: WorkspaceState['marginaliaView']
  assistantView: 'ai' | 'agent'
  centerView?: 'home' | 'document' | 'templates'
  rightOpen?: boolean
  sidebarWidth?: number
  rightWidth?: number
  outlineHeight?: number
  documentFontSize?: number
  aiMode?: 'rag' | 'free'
  templatesOpen?: boolean
  notebookLayout?: boolean
  noteDirectory?: string
  noteCollection?: 'directory' | 'recent'
  expanded: Set<string>
}): void {
  window.clearTimeout(saveTimer)
  const storageKey = wsKey()
  saveTimer = window.setTimeout(() => {
    const payload: WorkspaceState = {
      tabs: state.tabs,
      activePath: state.activePath,
      leftOpen: state.leftOpen,
      indexMode: state.indexMode,
      rightDomain: state.rightDomain,
      marginaliaView: state.marginaliaView,
      assistantView: state.assistantView,
      centerView: state.centerView ?? 'document',
      rightOpen: state.rightOpen ?? false,
      sidebarWidth: state.sidebarWidth ?? 248,
      rightWidth: state.rightWidth ?? 304,
      outlineHeight: state.outlineHeight ?? 210,
      documentFontSize: state.documentFontSize ?? 17,
      aiMode: state.aiMode ?? 'rag',
      templatesOpen: state.templatesOpen ?? false,
      notebookLayout: state.notebookLayout,
      noteDirectory: state.noteDirectory,
      noteCollection: state.noteCollection,
      expanded: Array.from(state.expanded),
      savedAt: Date.now(),
    }
    try {
      localStorage.setItem(storageKey, JSON.stringify(payload))
    } catch {
      /* 存储不可用时静默降级 */
    }
  }, SAVE_DEBOUNCE)
}

export function loadWorkspace(): WorkspaceState | null {
  try {
    const raw = localStorage.getItem(wsKey())
    if (!raw) return null
    const data = JSON.parse(raw) as WorkspaceState
    if (!Array.isArray(data.tabs)) return null
    data.tabs = data.tabs.filter((path): path is string => typeof path === 'string')
    data.expanded = Array.isArray(data.expanded) ? data.expanded.filter((path): path is string => typeof path === 'string') : []
    const clamp = (value: unknown, min: number, max: number, fallback: number) =>
      typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback
    data.sidebarWidth = clamp(data.sidebarWidth, 220, 360, 248)
    data.rightWidth = clamp(data.rightWidth, 280, 420, 304)
    data.outlineHeight = clamp(data.outlineHeight, 100, 360, 210)
    data.documentFontSize = clamp(data.documentFontSize, 15, 20, 17)
    data.rightOpen = data.rightOpen === true
    data.leftOpen = data.leftOpen !== false
    data.templatesOpen = data.templatesOpen === true || data.centerView === 'templates'
    return data
  } catch {
    return null
  }
}

export type EditorMode = 'edit' | 'preview' | 'split'

export function loadEditorMode(path: string): EditorMode | null {
  try {
    const mode = JSON.parse(localStorage.getItem(`${wsKey()}.editor-modes`) ?? '{}')[path]
    return ['edit', 'preview', 'split'].includes(mode) ? mode : null
  } catch { return null }
}

export function saveEditorMode(path: string, mode: EditorMode): void {
  try {
    const key = `${wsKey()}.editor-modes`
    const raw = JSON.parse(localStorage.getItem(key) ?? '{}')
    const entries = Object.entries(raw && typeof raw === 'object' ? raw : {}).filter(([name]) => name !== path).slice(-199)
    localStorage.setItem(key, JSON.stringify(Object.fromEntries([...entries, [path, mode]])))
  } catch { /* 界面偏好存储失败不影响文稿 */ }
}

export function clearWorkspaceState(): void {
  try {
    localStorage.removeItem(wsKey())
  } catch {
    /* ignore */
  }
}
