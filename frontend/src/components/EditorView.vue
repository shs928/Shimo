<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import {
  AlertTriangle,
  Bold,
  Brush,
  CheckSquare,
  ChevronDown,
  Code,
  Copy,
  ClipboardPaste,
  Eraser,
  Highlighter,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  MoreHorizontal,
  Palette,
  Paperclip,
  Plus,
  Redo2,
  Scissors,
  Search,
  Sparkles,
  Strikethrough,
  Table2,
  Trash2,
  Underline,
  Undo2,
  X,
} from 'lucide-vue-next'
import { EditorView, keymap, lineNumbers, placeholder } from '@codemirror/view'
import { EditorState, Transaction, type Text } from '@codemirror/state'
import { defaultKeymap, history, historyKeymap, indentWithTab, redo, redoDepth, undo, undoDepth } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { syntaxHighlighting, HighlightStyle } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import { api } from '../api'
import { state } from '../store'
import { renderAfter, renderMarkdown } from '../md'
import AiActionMenu from './AiActionMenu.vue'
import AppDialog from './AppDialog.vue'
import EditorCommandMenu, { type EditorMenuItem } from './EditorCommandMenu.vue'
import {
  applyCharacterStyle, clearInlineFormat, FONT_FAMILIES, indentLines, insertBlock, markdownBlock, paintFormat,
  replaceSelection, sampleFormat, selectDocument, setHeading, styleParagraph, toggleInline, toggleList, type FormatSample,
} from '../editorCommands'
import { loadEditorMode, saveEditorMode, type EditorMode } from '../workspace'
import { noteLabel } from '../presentation'
import type { FileContent } from '../types'

const props = defineProps<{ tabPath: string; mobile?: boolean; headerActions?: boolean }>()
const emit = defineEmits<{ (e: 'notify', message: string, kind: 'info' | 'error'): void }>()

const host = ref<HTMLElement | null>(null)
const previewEl = ref<HTMLElement | null>(null)
const wrapEl = ref<HTMLElement | null>(null)
const mode = ref<EditorMode>(editorTab()?.initialMode === 'edit' || !editorTab()?.content.trim() ? 'edit' : loadEditorMode(props.tabPath) ?? 'preview')
const compareOpen = ref(false)
const compareBusy = ref(false)
const diskVersion = ref<FileContent | null>(null)
const current = computed(() => editorTab())
const hasHeading = computed(() => /<h1[ >]/.test(rendered.value))

function editorTab() {
  return state.tabs.find((tab) => tab.path === props.tabPath) ?? null
}

const actionMenu = shallowRef<{ x: number; y: number; from: number; to: number; text: string; doc: Text } | null>(null)
const commandMenu = shallowRef<{ x: number; y: number; label: string; items: EditorMenuItem[]; opener: HTMLElement | null } | null>(null)
const inputCommand = shallowRef<{ title: string; label: string; multiline?: boolean; apply: (value: string) => boolean } | null>(null)
const inputValue = ref('')
const inputError = ref('')
const attachmentInput = ref<HTMLInputElement | null>(null)
const attachmentKind = ref<'image' | 'file'>('image')
const wordCount = ref<{ document: string; selection: string } | null>(null)
const historyState = ref({ undo: false, redo: false })
const brush = shallowRef<FormatSample | null>(null)
const findOpen = ref(false)
const findInput = ref<HTMLInputElement | null>(null)
const findQuery = ref('')
const findIndex = ref(-1)
const previewText = ref('')
let pendingAttachment: { view: EditorView; doc: Text; from: number; to: number } | null = null

/** 拖拽投放反馈 */
const dragging = ref(false)
const dragKind = ref<'image' | 'doc'>('doc')

let view: EditorView | null = null
let saveTimer: number | undefined
let renderTimer: number | undefined
let saveInFlight = false
let savePending = false
let resizeObserver: ResizeObserver | null = null

/** 响应式 isMobile（matchMedia，非一次性取值） */
const mobileMq = window.matchMedia('(max-width: 768px)')
const isMobile = ref(props.mobile ?? mobileMq.matches)
watch(() => props.mobile, value => { if (typeof value === 'boolean') { isMobile.value = value; if (value && mode.value === 'split') mode.value = 'preview' } })
/** 中央区域过窄时禁用分屏 */
const centerNarrow = ref(false)
/** 减少动态偏好 */
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
/** 主题变化时重渲染预览（Mermaid 明暗适配） */
const darkMq = window.matchMedia('(prefers-color-scheme: dark)')

function pickMode(next: 'edit' | 'preview' | 'split'): void {
  // 移动端 / 中央过窄不支持分屏，回退为阅读模式
  if ((isMobile.value || centerNarrow.value) && next === 'split') next = 'preview'
  mode.value = next
  saveEditorMode(props.tabPath, next)
}

const markdownHighlight = HighlightStyle.define([
  { tag: tags.heading, color: 'var(--color-text)', fontWeight: '600', textDecoration: 'none' },
  { tag: tags.strong, fontWeight: '600' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: [tags.link, tags.url], color: 'var(--color-accent)', textDecoration: 'underline' },
  { tag: [tags.meta, tags.comment, tags.punctuation], color: 'var(--color-text-dim)' },
  { tag: [tags.keyword, tags.bool, tags.atom], color: 'var(--color-accent)' },
  { tag: tags.string, color: 'var(--color-success)' },
  { tag: tags.number, color: 'var(--color-warning)' },
])

const editorTheme = EditorView.theme({
  '&': { height: '100%', fontSize: 'calc(var(--document-font-size, 17px) - 1px)', backgroundColor: 'transparent', color: 'var(--color-text)' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.7' },
  '.cm-gutters': {
    backgroundColor: 'var(--color-raised)',
    color: 'var(--color-text-faint)',
    borderRight: '1px solid var(--color-rule)',
  },
  '.cm-activeLine': { backgroundColor: 'var(--color-raised)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--color-raised)', color: 'var(--color-accent)' },
  '.cm-selectionBackground': { backgroundColor: 'var(--color-selection) !important' },
  '.cm-cursor': { borderLeftColor: 'var(--color-accent)' },
  '.cm-placeholder': { color: 'var(--color-text-faint)' },
  '&.cm-focused': { outline: 'none' },
})

/** 粘贴：只有图片才接管（同步返回，普通文本不受影响） */
function pasteUpload(event: ClipboardEvent): boolean {
  const files = Array.from(event.clipboardData?.files ?? [])
  const image = files.find((f) => f.type.startsWith('image/'))
  if (!image || !view) return false
  event.preventDefault()
  void uploadAndInsert(image)
  return true
}

/** 拖拽：图片 → 插入编辑器；文档 → 导入到当前笔记所在目录 */
function onEditorDragOver(event: DragEvent): boolean {
  const files = Array.from(event.dataTransfer?.files ?? [])
  if (!files.length || !view) return false
  event.preventDefault()
  dragging.value = true
  dragKind.value = files.some((f) => f.type.startsWith('image/')) ? 'image' : 'doc'
  return true
}

function onEditorDragLeave(): void {
  dragging.value = false
}

function onEditorDrop(event: DragEvent): boolean {
  dragging.value = false
  const files = Array.from(event.dataTransfer?.files ?? [])
  if (!files.length || !view) return false
  event.preventDefault()
  const image = files.find((f) => f.type.startsWith('image/'))
  if (image) {
    void uploadAndInsert(image)
    return true
  }
  const doc = files.find((f) => /\.(pdf|docx|txt|csv|md)$/i.test(f.name))
  if (doc) void importDocument(doc)
  return true
}

async function importDocument(file: File): Promise<void> {
  emit('notify', '正在导入文档…', 'info')
  try {
    const tab = editorTab()
    const dir = tab ? tab.path.split('/').slice(0, -1).join('/') : ''
    const r = await api.importFile(file, dir)
    emit('notify', `已导入：${r.name}`, 'info')
    window.dispatchEvent(new CustomEvent('tree-refresh'))
  } catch (e) {
    emit('notify', `导入失败：${(e as Error).message}`, 'error')
  }
}

function onContextMenu(event: MouseEvent, ev: EditorView): boolean {
  event.preventDefault()
  const position = ev.posAtCoords({ x: event.clientX, y: event.clientY }, false)
  const { from, to } = ev.state.selection.main
  if (position !== null && (position < from || position > to)) ev.dispatch({ selection: { anchor: position } })
  openContextMenu(event.clientX, event.clientY, ev)
  return true
}

function openAiSelection(x: number, y: number): void {
  if (!view) return
  const { from, to } = view.state.selection.main
  const text = view.state.sliceDoc(from, to)
  if (!text.trim()) { emit('notify', '先选中要交给助手的文字', 'info'); return }
  actionMenu.value = { x, y, from, to, text, doc: view.state.doc }
}

/** 将 AI 操作结果写回编辑器（替换选中或插入到选中后）并触发保存 */
function applyActionResult(result: string, replace: boolean): void {
  const menu = actionMenu.value
  if (!menu || !view) return
  if (menu.doc !== view.state.doc) {
    emit('notify', '文稿已修改，请重新选择原文并发起 AI 操作', 'error')
    actionMenu.value = null
    return
  }
  view.dispatch({
    changes: replace
      ? { from: menu.from, to: menu.to, insert: result }
      : { from: menu.to, insert: `\n${result}` },
    userEvent: 'input',
  })
}

const TEXT_COLORS = [
  { name: '红', value: '#e03e2d' },
  { name: '橙', value: '#e67e22' },
  { name: '黄', value: '#c99816' },
  { name: '绿', value: '#2e8b57' },
  { name: '蓝', value: '#2f6fa3' },
  { name: '紫', value: '#8e5bb8' },
  { name: '灰', value: '#7f8c8d' },
]
const HIGHLIGHT_COLORS = [
  { name: '浅黄', value: '#fff2bb' },
  { name: '浅绿', value: '#d5edc0' },
  { name: '浅蓝', value: '#d5e9fc' },
  { name: '浅粉', value: '#f7dfed' },
]

function runEditor(command: (editor: EditorView) => unknown): void {
  const editor = view
  if (!editor || mode.value === 'preview' || editor.composing) return
  command(editor)
}

function choose(event: Event, apply: (value: string) => void): void {
  const select = event.currentTarget as HTMLSelectElement
  apply(select.value)
  select.selectedIndex = 0
}

function toolbarMenu(event: MouseEvent, label: string, items: EditorMenuItem[]): void {
  const opener = event.currentTarget as HTMLElement
  const bounds = opener.getBoundingClientRect()
  commandMenu.value = { x: bounds.left, y: bounds.bottom + 6, label, items, opener }
}

function closeCommands(restore: boolean): void {
  const opener = commandMenu.value?.opener
  commandMenu.value = null
  if (restore) opener?.focus()
}

function colors(event: MouseEvent, highlight = false): void {
  const property = highlight ? 'background-color' : 'color'
  const palette = highlight ? HIGHLIGHT_COLORS : TEXT_COLORS
  const items = [{ name: '默认', value: '' }, ...palette].map(({ name, value }) => ({
    label: name,
    run: () => runEditor((editor) => applyCharacterStyle(editor, property, value)),
  }))
  toolbarMenu(event, highlight ? '文本高亮' : '文字颜色', items)
}

function useBrush(): void {
  runEditor((editor) => {
    if (brush.value) { brush.value = null; return }
    brush.value = sampleFormat(editor.state)
    editor.focus()
    emit('notify', '格式已取样，请选择要套用格式的文字', 'info')
  })
}

function applyBrush(): void {
  const format = brush.value
  if (!format || !view || view.state.selection.main.empty) return
  brush.value = null
  paintFormat(view, format)
}

function snapshot(editor: EditorView) {
  const { from, to } = editor.state.selection.main
  return { view: editor, doc: editor.state.doc, from, to }
}

function restoreSnapshot(target: ReturnType<typeof snapshot>): boolean {
  if (view !== target.view || view.state.doc !== target.doc || mode.value === 'preview') {
    emit('notify', '文稿或选区已变化，请重新执行操作', 'error')
    return false
  }
  view.dispatch({ selection: { anchor: target.from, head: target.to } })
  return true
}

function openInput(
  title: string, label: string, initial: string, apply: (value: string) => boolean, multiline = false,
): void {
  inputValue.value = initial
  inputError.value = ''
  inputCommand.value = { title, label, apply, multiline }
}

function applyInput(): void {
  if (inputCommand.value?.apply(inputValue.value)) inputCommand.value = null
}

function insertLink(thirdParty = false): void {
  runEditor((editor) => {
    const target = snapshot(editor)
    const selection = editor.state.sliceDoc(target.from, target.to)
    openInput(thirdParty ? '插入第三方链接' : '插入链接', '链接地址', '', (raw) => {
      const value = raw.trim()
      if (!/^https?:\/\/[^\s]+$/i.test(value) && !/^mailto:[^\s@]+@[^\s@]+$/i.test(value)) {
        inputError.value = '请输入完整的网页链接或邮件地址'
        return false
      }
      if (!restoreSnapshot(target)) return true
      const label = (selection || value).replace(/[\[\]\\]/g, '\\$&').replace(/\s+/g, ' ')
      const destination = value.replace(/[<>]/g, (symbol) => encodeURIComponent(symbol))
      replaceSelection(editor, `[${label}](<${destination}>)`)
      return true
    })
  })
}

function openAttachment(kind: 'image' | 'file'): void {
  runEditor((editor) => {
    pendingAttachment = snapshot(editor)
    attachmentKind.value = kind
    void nextTick(() => attachmentInput.value?.click())
  })
}

function chooseAttachment(event: Event): void {
  const input = event.currentTarget as HTMLInputElement
  const file = input.files?.[0]
  const target = pendingAttachment
  pendingAttachment = null
  if (file && target) void uploadAndInsert(file, attachmentKind.value === 'image', target)
  input.value = ''
}

async function uploadAndInsert(file: File, image = true, target = view ? snapshot(view) : null): Promise<void> {
  if (!target) return
  const label = image ? '图片' : '附件'
  emit('notify', `正在上传${label}…`, 'info')
  try {
    const { relative_path: rel } = await api.uploadAttachment(file)
    const name = file.name.replace(/[\[\]\\]/g, '\\$&')
    const path = rel.split('/').map(encodeURIComponent).join('/')
    if (!restoreSnapshot(target)) {
      emit('notify', `${label}已上传，可从 ${rel} 插入`, 'info')
      return
    }
    replaceSelection(target.view, `${image ? '!' : ''}[${name}](<${path}>)`)
    emit('notify', `${label}已插入`, 'info')
  } catch (e) {
    emit('notify', `${label}上传失败：${(e as Error).message}`, 'error')
  }
}

function codeBlock(editor: EditorView): void {
  const selected = editor.state.sliceDoc(editor.state.selection.main.from, editor.state.selection.main.to)
  const runs = selected.match(/`+/g) ?? []
  const fence = '`'.repeat(Math.max(3, ...runs.map((run) => run.length + 1)))
  insertBlock(editor, `${fence}\n${selected || '代码'}\n${fence}`)
}

const insertItems: EditorMenuItem[] = [
  { label: '图片', icon: ImagePlus, run: () => openAttachment('image') },
  { label: '表格', icon: Table2, run: () => runEditor((editor) => insertBlock(editor, '| 列一 | 列二 |\n| --- | --- |\n| 内容 | 内容 |')) },
  { label: 'AI 助手', icon: Sparkles, run: () => {
    const editor = view
    if (!editor) return
    const rect = editor.coordsAtPos(editor.state.selection.main.head) ?? editor.contentDOM.getBoundingClientRect()
    openAiSelection(rect.left, rect.bottom)
  } },
  { label: '链接', icon: Link2, run: () => insertLink() },
  { label: '附件', icon: Paperclip, run: () => openAttachment('file') },
  { label: '代码块', icon: Code, run: () => runEditor(codeBlock) },
  { label: '行内代码', run: () => runEditor((editor) => toggleInline(editor, 'inlineCode')) },
  { label: '引用', run: () => runEditor((editor) => toggleList(editor, 'quote')) },
  { label: '水平线', run: () => runEditor((editor) => insertBlock(editor, '***')) },
  { label: '高亮块', run: () => runEditor((editor) => applyCharacterStyle(editor, 'background-color', '#fff2bb')) },
  { label: '表情', run: () => runEditor((editor) => {
    const target = snapshot(editor)
    openInput('插入表情', '表情', '🙂', (text) => { if (restoreSnapshot(target)) replaceSelection(editor, text); return true })
  }) },
  { label: '代码绘图', run: () => runEditor((editor) => insertBlock(editor, '```mermaid\nsequenceDiagram\n    读者->>笔记: 查找\n    笔记-->>读者: 返回结果\n```')) },
  { label: '流程图源码', run: () => runEditor((editor) => insertBlock(editor, '```mermaid\nflowchart LR\n    A[开始] --> B[结束]\n```')) },
  { label: '脑图源码', run: () => runEditor((editor) => insertBlock(editor, '```mermaid\nmindmap\n  root((中心主题))\n    分支\n```')) },
  { label: '第三方链接', run: () => insertLink(true) },
]

const moreItems: EditorMenuItem[] = [
  { label: '左对齐', run: () => runEditor((editor) => styleParagraph(editor, 'text-align', 'left')) },
  { label: '居中对齐', run: () => runEditor((editor) => styleParagraph(editor, 'text-align', 'center')) },
  { label: '右对齐', run: () => runEditor((editor) => styleParagraph(editor, 'text-align', 'right')) },
  { label: '两端对齐', run: () => runEditor((editor) => styleParagraph(editor, 'text-align', 'justify')) },
  { label: '增加缩进', run: () => runEditor((editor) => indentLines(editor, true)) },
  { label: '减少缩进', run: () => runEditor((editor) => indentLines(editor, false)) },
  ...['1.2', '1.5', '1.8', '2'].map((height) => ({
    label: `${height} 倍行距`,
    run: () => runEditor((editor) => styleParagraph(editor, 'line-height', height)),
  })),
  { label: '字数统计', run: () => showWordCount(current.value?.content ?? '', view?.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to) ?? '') },
]

function showWordCount(content: string, selection: string): void {
  const count = (text: string) => Array.from(text.replace(/\s/g, '')).length.toLocaleString()
  wordCount.value = { document: count(content), selection: count(selection) }
}

async function writeClipboard(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true }
  catch { emit('notify', '无法使用系统剪贴板，请使用系统复制快捷键', 'error'); return false }
}

async function copySelection(editor: EditorView, cut: boolean): Promise<void> {
  const target = snapshot(editor)
  const text = editor.state.sliceDoc(target.from, target.to)
  if (!text) return
  if (await writeClipboard(text)) {
    if (cut && restoreSnapshot(target)) replaceSelection(editor, '')
    else if (view === editor) editor.focus()
  }
}

async function pasteText(editor: EditorView): Promise<void> {
  const target = snapshot(editor)
  let text = ''
  try { text = await navigator.clipboard.readText() } catch { /* clipboard may be unavailable on this origin */ }
  if (text) {
    if (restoreSnapshot(target)) replaceSelection(editor, text)
    return
  }
  if (view !== editor) return
  openInput('纯文本粘贴', '在此粘贴文字', '', (text) => {
    if (text && restoreSnapshot(target)) replaceSelection(editor, text)
    return true
  }, true)
}

function deleteSelectionOrLine(editor: EditorView): void {
  const { from, to, empty } = editor.state.selection.main
  if (!empty) { replaceSelection(editor, ''); return }
  const line = editor.state.doc.lineAt(from)
  if (line.from === line.to) return
  editor.dispatch({ changes: { from: line.from, to: line.to }, userEvent: 'delete.selection' })
  editor.focus()
}

function tableActions(editor: EditorView): EditorMenuItem[] {
  const table = markdownBlock(editor.state, 'Table')
  if (!table) return []
  const rows = editor.state.sliceDoc(table.from, table.to).split('\n')
  const separator = rows[1]?.trim().replace(/^\||\|$/g, '') ?? ''
  const columns = separator.split('|')
  if (!columns.every((column) => /^\s*:?-+:?\s*$/.test(column))) return []
  const header = editor.state.doc.lineAt(table.from)
  const currentLine = editor.state.doc.lineAt(editor.state.selection.main.head)
  const insertion = editor.state.doc.line(Math.max(header.number + 1, currentLine.number)).to
  const items: EditorMenuItem[] = [{
    label: '在下方插入数据行',
    run: () => editor.dispatch({ changes: { from: insertion, insert: `\n| ${columns.map(() => ' ').join(' | ')} |` }, userEvent: 'input' }),
  }]
  if (currentLine.number > header.number + 1) items.push({
    label: '删除当前数据行',
    run: () => editor.dispatch({ changes: { from: currentLine.from - 1, to: currentLine.to }, userEvent: 'delete.selection' }),
  })
  items.push(...tableColumnActions(editor, table, columns))
  return items
}

function tableColumnActions(
  editor: EditorView, table: NonNullable<ReturnType<typeof markdownBlock>>, separator: string[],
): EditorMenuItem[] {
  const rows: { from: number; to: number; cells: string[] }[] = []
  const position = editor.state.selection.main.head
  let column = -1
  for (let row = table.firstChild; row; row = row.nextSibling) {
    if (row.name === 'TableDelimiter') {
      rows.push({ from: row.from, to: row.to, cells: separator.map((cell) => cell.trim()) })
      continue
    }
    const delimiters = row.getChildren('TableDelimiter')
    const cells: { from: number; to: number }[] = []
    let start = row.from
    for (const delimiter of delimiters) {
      if (delimiter.from !== row.from) cells.push({ from: start, to: delimiter.from })
      start = delimiter.to
    }
    if (start < row.to) cells.push({ from: start, to: row.to })
    // Irregular GFM rows can have missing or supernumerary cells. Avoid moving their data.
    if (cells.length !== separator.length) return []
    rows.push({ from: row.from, to: row.to, cells: cells.map((cell) => editor.state.sliceDoc(cell.from, cell.to).trim()) })
    if (row.from <= position && position <= row.to) {
      const found = cells.findIndex((cell) => position <= cell.to)
      column = found < 0 ? cells.length - 1 : found
    }
  }
  if (column < 0) return []
  function changeColumn(remove: boolean): void {
    if (remove && separator.length === 1) return
    editor.dispatch({
      changes: rows.map((row, index) => {
        const cells = row.cells.slice()
        if (remove) cells.splice(column, 1)
        else cells.splice(column + 1, 0, index === 1 ? '---' : index === 0 ? '新列' : '')
        return { from: row.from, to: row.to, insert: `| ${cells.join(' | ')} |` }
      }), userEvent: 'input',
    })
    editor.focus()
  }
  const items: EditorMenuItem[] = [{ label: '在右侧插入一列', run: () => changeColumn(false) }]
  if (separator.length > 1) items.push({ label: '删除当前列', run: () => changeColumn(true) })
  return items
}

function codeActions(editor: EditorView): EditorMenuItem[] {
  const block = markdownBlock(editor.state, 'FencedCode')
  if (!block) return []
  const first = editor.state.doc.lineAt(block.from)
  const fence = /^(\s*)(`{3,}|~{3,})/.exec(first.text)
  if (!fence) return []
  const last = editor.state.doc.lineAt(block.to)
  const closed = last.number !== first.number && last.text.trim().startsWith(fence[2])
  const start = Math.min(first.to + 1, editor.state.doc.length)
  const end = closed ? last.from - 1 : block.to
  return [
    { label: '复制整块代码', run: () => void writeClipboard(editor.state.sliceDoc(start, Math.max(start, end))) },
    { label: '代码语言', run: () => {
      const target = snapshot(editor)
      const languageStart = first.from + fence[0].length
      openInput('代码语言', '语言标识', editor.state.sliceDoc(languageStart, first.to).trim(), (value) => {
        if (!/^[\w+.#-]*$/.test(value.trim())) { inputError.value = '请输入简短的语言标识'; return false }
        if (restoreSnapshot(target)) editor.dispatch({ changes: { from: languageStart, to: first.to, insert: value.trim() }, userEvent: 'input' })
        return true
      })
    } },
  ]
}

function openContextMenu(x: number, y: number, editor: EditorView): void {
  const { from, to, empty } = editor.state.selection.main
  const selection = editor.state.sliceDoc(from, to)
  const items: EditorMenuItem[] = []
  if (!empty) items.push(
    { label: '剪切', icon: Scissors, run: () => void copySelection(editor, true) },
    { label: '复制', icon: Copy, run: () => void copySelection(editor, false) },
  )
  items.push(
    { label: '纯文本粘贴', icon: ClipboardPaste, run: () => void pasteText(editor) },
    { label: '全选', run: () => selectDocument(editor) },
    { label: '字数统计', run: () => showWordCount(editor.state.doc.toString(), selection) },
    { label: empty ? '清空当前行' : '删除选区', icon: Trash2, run: () => deleteSelectionOrLine(editor) },
    ...codeActions(editor),
    ...tableActions(editor),
  )
  if (selection.trim()) items.push({ label: '选区 AI 操作', icon: Sparkles, run: () => openAiSelection(x, y) })
  actionMenu.value = null
  commandMenu.value = { label: '正文操作', items, x, y, opener: editor.contentDOM }
}

function previewContextMenu(event: MouseEvent | KeyboardEvent): void {
  if (!previewEl.value) return
  event.preventDefault()
  const rect = previewEl.value.getBoundingClientRect()
  const x = event instanceof MouseEvent ? event.clientX : rect.left + 8
  const y = event instanceof MouseEvent ? event.clientY : rect.top + 8
  const selection = window.getSelection()
  const text = selection?.anchorNode && previewEl.value.contains(selection.anchorNode) ? selection.toString() : ''
  const items: EditorMenuItem[] = []
  if (text) items.push({ label: '复制', icon: Copy, run: () => void writeClipboard(text) })
  items.push(
    { label: '全选', run: () => selection?.selectAllChildren(previewEl.value!) },
    { label: '字数统计', run: () => showWordCount(previewEl.value?.innerText ?? previewText.value, text) },
  )
  commandMenu.value = { label: '阅读操作', items, x, y, opener: previewEl.value }
}

const findMatches = computed(() => {
  if (!findQuery.value) return []
  const source = mode.value === 'preview' ? previewText.value : current.value?.content ?? ''
  const escape = '\\^$.*+?()[]{}|'
  const pattern = Array.from(findQuery.value).map((char) => escape.includes(char) ? `\\${char}` : char).join('')
  return Array.from(source.matchAll(new RegExp(pattern, 'giu')), (match) => ({
    from: match.index,
    to: match.index + match[0].length,
  }))
})

watch([findQuery, mode], () => { findIndex.value = -1 })

async function openFind(): Promise<void> {
  findOpen.value = true
  await nextTick()
  findInput.value?.focus()
  findInput.value?.select()
}

function closeFind(): void {
  findOpen.value = false
  if (mode.value === 'preview') previewEl.value?.focus()
  else view?.focus()
}

function previewMatch(from: number, to: number): void {
  const root = previewEl.value
  if (!root) return
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  let started = false
  let cursor = 0
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.textContent?.length ?? 0
    const end = cursor + length
    if (!started && from < end) {
      range.setStart(node, from - cursor)
      started = true
    }
    if (started && to <= end) {
      range.setEnd(node, to - cursor)
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
      node.parentElement?.scrollIntoView({ block: 'nearest' })
      return
    }
    cursor = end
  }
}

function jumpToMatch(delta: 1 | -1): void {
  const matches = findMatches.value
  if (!matches.length) return
  const previous = findIndex.value < 0 ? (delta === 1 ? -1 : 0) : findIndex.value
  findIndex.value = (previous + delta + matches.length) % matches.length
  const match = matches[findIndex.value]
  if (mode.value === 'preview') previewMatch(match.from, match.to)
  else view?.dispatch({ selection: { anchor: match.from, head: match.to }, scrollIntoView: true })
}

function editorKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && findOpen.value) { event.preventDefault(); closeFind(); return }
  if ((event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) && event.target === previewEl.value) {
    previewContextMenu(event)
    return
  }
  if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'f') {
    event.preventDefault()
    void openFind()
  }
}

function setEditorContent(content: string): void {
  if (!view || view.state.doc.toString() === content) return
  const { anchor, head } = view.state.selection.main
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: content },
    selection: { anchor: Math.min(anchor, content.length), head: Math.min(head, content.length) },
    annotations: Transaction.addToHistory.of(false),
  })
}

function buildState(content: string): EditorState {
  return EditorState.create({
    doc: content,
    extensions: [
      EditorView.lineWrapping,
      lineNumbers(),
      history(),
      keymap.of([
        { key: 'Mod-b', run: (editor) => { toggleInline(editor, 'bold'); return true } },
        { key: 'Mod-i', run: (editor) => { toggleInline(editor, 'italic'); return true } },
        { key: 'Mod-u', run: (editor) => { toggleInline(editor, 'underline'); return true } },
        { key: 'Mod-s', run: () => { void runSave(); return true } },
        { key: 'Escape', run: () => { if (!brush.value) return false; brush.value = null; return true } },
        { key: 'Shift-F10', run: (editor) => {
          const rect = editor.coordsAtPos(editor.state.selection.main.head) ?? editor.contentDOM.getBoundingClientRect()
          openContextMenu(rect.left, rect.bottom, editor)
          return true
        } },
        ...defaultKeymap,
        ...historyKeymap,
        indentWithTab,
      ]),
      markdown({ base: markdownLanguage }),
      syntaxHighlighting(markdownHighlight),
      placeholder('开始书写…'),
      editorTheme,
      EditorView.domEventHandlers({
        paste: pasteUpload,
        drop: onEditorDrop,
        dragover: onEditorDragOver,
        dragleave: onEditorDragLeave,
        contextmenu: onContextMenu,
        mouseup: () => { applyBrush(); return false },
        keyup: (event) => { if (event.key === 'Shift') applyBrush(); return false },
        keydown: (event, editor) => {
          if (event.key !== 'ContextMenu') return false
          const rect = editor.coordsAtPos(editor.state.selection.main.head) ?? editor.contentDOM.getBoundingClientRect()
          openContextMenu(rect.left, rect.bottom, editor)
          return true
        },
      }),
      EditorView.updateListener.of((update) => {
        historyState.value = { undo: undoDepth(update.state) > 0, redo: redoDepth(update.state) > 0 }
        if (update.docChanged) {
          // 实时同步到 tab.content，保证预览与未保存内容一致
          const tab = editorTab()
          if (tab) {
            tab.content = update.view.state.doc.toString()
            if (tab.saveState !== 'conflict') tab.saveState = tab.content === tab.savedContent ? 'saved' : 'dirty'
          }
          scheduleSave()
        }
      }),
    ],
  })
}

function mountEditor(): void {
  if (!host.value || view) return
  const tab = editorTab()
  if (!tab) return
  view = new EditorView({ state: buildState(tab.content), parent: host.value })
}

function unmountEditor(): void {
  view?.destroy()
  view = null
}

/** 将编辑器当前内容同步回 tab（切换/销毁前调用，避免静默丢失） */
function syncContent(): void {
  const tab = editorTab()
  if (tab && view) {
    tab.content = view.state.doc.toString()
    if (tab.saveState !== 'conflict') tab.saveState = tab.content === tab.savedContent ? 'saved' : 'dirty'
  }
}

function scheduleSave(): void {
  const tab = editorTab()
  if (!tab) return
  if (tab.saveState !== 'conflict') tab.saveState = tab.content === tab.savedContent ? 'saved' : 'dirty'
  if (tab.saveState === 'saved' || tab.saveState === 'conflict') return
  window.clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => void runSave(), 1200)
}

/** 串行化保存：保存进行中再有修改时标记 pending，完成后自动补一次 */
async function runSave(): Promise<void> {
  if (saveInFlight) {
    savePending = true
    return
  }
  saveInFlight = true
  try {
    await doSave()
  } finally {
    saveInFlight = false
    if (savePending) {
      savePending = false
      saveTimer = window.setTimeout(() => void runSave(), 300)
    }
  }
}

async function doSave(): Promise<void> {
  const tab = editorTab()
  if (!tab || tab.saveState === 'conflict') return
  syncContent()
  if (tab.content === tab.savedContent && tab.saveState !== 'error') {
    tab.saveState = 'saved'
    return
  }
  tab.saveState = 'saving'
  try {
    const submitted = tab.content
    const saved = await api.saveFile(tab.path, submitted, tab.etag)
    if (tab.content === submitted) tab.content = saved.content
    tab.savedContent = saved.content
    tab.etag = saved.etag
    tab.saveState = tab.content === saved.content ? 'saved' : 'dirty'
    if (tab.saveState === 'dirty') savePending = true
    if (saved.index_warning) {
      emit('notify', `已保存，但${saved.index_warning}`, 'error')
    }
    window.dispatchEvent(new CustomEvent('tab-saved', { detail: tab.path }))
  } catch (e) {
    const err = e as Error & { status?: number }
    tab.saveState = err.status === 412 ? 'conflict' : 'error'
    tab.error = err.message
    emit('notify', `保存失败：${err.message}`, 'error')
  }
}

/** 立即同步并等待保存完成，供离开模板编辑视图前安全刷新模板详情。 */
async function flushSave(): Promise<boolean> {
  window.clearTimeout(saveTimer)
  syncContent()
  if (saveInFlight) {
    savePending = true
    while (saveInFlight) await new Promise((resolve) => window.setTimeout(resolve, 25))
  }
  window.clearTimeout(saveTimer)
  savePending = false
  await runSave()
  while (saveInFlight) await new Promise((resolve) => window.setTimeout(resolve, 25))
  return editorTab()?.saveState === 'saved'
}

defineExpose({ flushSave, openFind })

const rendered = computed(() => {
  const tab = editorTab()
  return tab ? renderMarkdown(tab.content, tab.path).html : ''
})

/** 预览渲染：写 HTML 后异步补全 KaTeX/Mermaid */
async function updatePreview(): Promise<void> {
  if (!previewEl.value) return
  previewEl.value.innerHTML = rendered.value
  const heading = previewEl.value.firstElementChild
  if (props.headerActions && heading?.tagName === 'H1' && heading.textContent?.trim() === noteLabel(current.value?.name ?? '')) {
    heading.classList.add('duplicate-reading-title')
  }
  previewText.value = previewEl.value.textContent ?? ''
  window.clearTimeout(renderTimer)
  renderTimer = window.setTimeout(() => void renderAfter(previewEl.value as HTMLElement), 30)
}

function onOutlineJump(e: Event): void {
  const slug = (e as CustomEvent<string>).detail
  if (mode.value === 'edit') pickMode(centerNarrow.value || isMobile.value ? 'preview' : 'split')
  window.setTimeout(() => {
    document
      .getElementById(slug)
      ?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' })
  }, 60)
}

watch(mode, async () => {
  if (mode.value === 'preview') { brush.value = null; return }
  await nextTick()
  mountEditor()
  view?.requestMeasure()
})

watch(rendered, () => void updatePreview())
watch(() => current.value?.content, (content) => {
  if (content !== undefined && current.value?.saveState === 'saved') setEditorContent(content)
})

function onMobileMqChange(e: MediaQueryListEvent): void {
  isMobile.value = e.matches
  if (e.matches && mode.value === 'split') mode.value = 'preview'
}

function onDarkMqChange(): void {
  void updatePreview()
}

async function compareVersions(): Promise<void> {
  syncContent()
  compareOpen.value = true
  compareBusy.value = true
  diskVersion.value = null
  try { diskVersion.value = await api.readFile(props.tabPath) }
  catch (error) { emit('notify', `读取磁盘版本失败：${(error as Error).message}`, 'error') }
  finally { compareBusy.value = false }
}
function useDiskVersion(): void {
  const tab = editorTab(), disk = diskVersion.value
  if (!tab || !disk) return
  window.clearTimeout(saveTimer)
  tab.savedContent = disk.content
  tab.content = disk.content
  tab.etag = disk.etag
  tab.error = ''
  tab.saveState = 'saved'
  setEditorContent(disk.content)
  compareOpen.value = false
  void updatePreview()
}
async function useLocalVersion(): Promise<void> {
  const tab = editorTab(), disk = diskVersion.value
  if (!tab || !disk) return
  syncContent()
  tab.etag = disk.etag
  tab.savedContent = disk.content
  tab.saveState = 'dirty'
  compareBusy.value = true
  await runSave()
  compareBusy.value = false
  const result = editorTab()?.saveState
  if (result === 'saved') compareOpen.value = false
  else if (result === 'conflict') { diskVersion.value = null; emit('notify','文件再次发生变化，请重新读取并比较版本','error') }
}

onMounted(() => {
  if (mode.value !== 'preview') mountEditor()
  void updatePreview()
  window.addEventListener('outline-jump', onOutlineJump)
  mobileMq.addEventListener('change', onMobileMqChange)
  darkMq.addEventListener('change', onDarkMqChange)
  window.addEventListener('shimo-theme-changed', onDarkMqChange)
  // 中央宽度不足时禁用分屏
  resizeObserver = new ResizeObserver((entries) => {
    for (const entry of entries) {
      centerNarrow.value = entry.contentRect.width < 760
      if (centerNarrow.value && mode.value === 'split') mode.value = 'preview'
    }
  })
  if (wrapEl.value) resizeObserver.observe(wrapEl.value)
})

onBeforeUnmount(() => {
  window.clearTimeout(saveTimer)
  // 有未保存修改时，卸载前同步内容并立即触发保存（fire-and-forget）
  if (editorTab()?.saveState !== 'saved') {
    syncContent()
    if (editorTab()?.saveState === 'dirty') void runSave()
  }
  window.removeEventListener('outline-jump', onOutlineJump)
  mobileMq.removeEventListener('change', onMobileMqChange)
  darkMq.removeEventListener('change', onDarkMqChange)
  window.removeEventListener('shimo-theme-changed', onDarkMqChange)
  window.clearTimeout(renderTimer)
  resizeObserver?.disconnect()
  unmountEditor()
})
</script>

<template>
  <div ref="wrapEl" class="editor-wrap" @keydown="editorKeydown">
    <div class="editor-toolbar">
      <div class="seg editor-modes" aria-label="文稿模式">
        <button :class="{ on: mode === 'preview' }" :aria-pressed="mode === 'preview'" @click="pickMode('preview')">阅读</button>
        <button :class="{ on: mode === 'edit' }" :aria-pressed="mode === 'edit'" @click="pickMode('edit')">源码</button>
        <button v-if="!isMobile" :disabled="centerNarrow" :class="{ on: mode === 'split' }" :aria-pressed="mode === 'split'" :title="centerNarrow ? '文稿区域不足 760px，收起侧栏后可使用分屏' : '源码与阅读分屏'" @click="pickMode('split')">分屏</button>
      </div>
      <div v-if="!headerActions" class="editor-toolbar-end">
        <button class="fmt-btn" title="文内查找（Ctrl+F）" aria-label="文内查找" @click="openFind"><Search :size="16" /></button>
        <button v-if="mode !== 'preview'" class="btn save-btn" :disabled="current?.saveState === 'saving' || current?.saveState === 'conflict'" @click="runSave">{{ current?.saveState === 'saving' ? '保存中…' : '保存' }}</button>
      </div>
    </div>
    <div v-if="mode !== 'preview'" class="editor-format editor-format--commands" role="toolbar" aria-label="文本格式">
      <div class="fmt-group">
        <button class="fmt-btn" title="撤销" aria-label="撤销" :disabled="!historyState.undo" @click="runEditor(undo)"><Undo2 :size="16" /></button>
        <button class="fmt-btn" title="重做" aria-label="重做" :disabled="!historyState.redo" @click="runEditor(redo)"><Redo2 :size="16" /></button>
        <button class="fmt-btn" title="格式刷" aria-label="格式刷" :aria-pressed="!!brush" @click="useBrush"><Brush :size="16" /></button>
        <button class="fmt-btn" title="清除格式" aria-label="清除格式" @click="runEditor(clearInlineFormat)"><Eraser :size="16" /></button>
      </div>
      <div class="fmt-group">
        <button class="fmt-btn fmt-insert" title="插入" aria-label="插入" aria-haspopup="menu" :aria-expanded="commandMenu?.label === '插入'" @click="toolbarMenu($event, '插入', insertItems)"><Plus :size="16" /> 插入 <ChevronDown :size="12" /></button>
      </div>
      <div class="fmt-group">
        <select class="fmt-select" aria-label="段落类型" @change="choose($event, (value) => runEditor((editor) => setHeading(editor, Number(value))))">
          <option value="" disabled selected>段落</option><option value="0">正文</option>
          <option v-for="level in 6" :key="level" :value="level">标题 {{ level }}</option>
        </select>
        <select class="fmt-select" aria-label="字体" @change="choose($event, (value) => runEditor((editor) => applyCharacterStyle(editor, 'font-family', value)))">
          <option disabled selected>字体</option><option v-for="font in FONT_FAMILIES" :key="font.label" :value="font.value">{{ font.label }}</option>
        </select>
        <select class="fmt-select" aria-label="字号" @change="choose($event, (value) => runEditor((editor) => applyCharacterStyle(editor, 'font-size', value)))">
          <option disabled selected>字号</option><option value="">默认</option>
          <option v-for="size in [12, 14, 16, 18, 20, 24, 28, 32, 36, 48]" :key="size" :value="`${size}px`">{{ size }} px</option>
        </select>
      </div>
      <div class="fmt-group">
        <button class="fmt-btn" title="加粗（Ctrl+B）" aria-label="加粗" @click="runEditor((editor) => toggleInline(editor, 'bold'))"><Bold :size="15" /></button>
        <button class="fmt-btn" title="斜体（Ctrl+I）" aria-label="斜体" @click="runEditor((editor) => toggleInline(editor, 'italic'))"><Italic :size="15" /></button>
        <button class="fmt-btn" title="下划线（Ctrl+U）" aria-label="下划线" @click="runEditor((editor) => toggleInline(editor, 'underline'))"><Underline :size="15" /></button>
        <button class="fmt-btn" title="删除线" aria-label="删除线" @click="runEditor((editor) => toggleInline(editor, 'strike'))"><Strikethrough :size="15" /></button>
        <button class="fmt-btn" title="文字颜色" aria-label="文字颜色" aria-haspopup="menu" @click="colors($event)"><Palette :size="15" /></button>
        <button class="fmt-btn" title="文本高亮" aria-label="文本高亮" aria-haspopup="menu" @click="colors($event, true)"><Highlighter :size="15" /></button>
      </div>
      <div class="fmt-group">
        <button class="fmt-btn" title="选区 AI 操作" aria-label="选区 AI 操作" @click="openAiSelection($event.clientX, $event.clientY)"><Sparkles :size="16" /></button>
        <button class="fmt-btn" title="待办列表" aria-label="待办列表" @click="runEditor((editor) => toggleList(editor, 'task'))"><CheckSquare :size="16" /></button>
        <button class="fmt-btn" title="无序列表" aria-label="无序列表" @click="runEditor((editor) => toggleList(editor, 'bullet'))"><List :size="16" /></button>
        <button class="fmt-btn" title="有序列表" aria-label="有序列表" @click="runEditor((editor) => toggleList(editor, 'number'))"><ListOrdered :size="16" /></button>
        <button class="fmt-btn" title="更多格式" aria-label="更多格式" aria-haspopup="menu" :aria-expanded="commandMenu?.label === '更多格式'" @click="toolbarMenu($event, '更多格式', moreItems)"><MoreHorizontal :size="16" /></button>
      </div>
    </div>
    <input ref="attachmentInput" hidden type="file" :accept="attachmentKind === 'image' ? 'image/*' : undefined" @change="chooseAttachment">
    <div v-if="findOpen" class="editor-find" role="search" aria-label="文内查找">
      <input ref="findInput" v-model="findQuery" type="search" placeholder="搜索当前文稿" aria-label="查找文字" @keydown.enter.prevent="jumpToMatch($event.shiftKey ? -1 : 1)">
      <span role="status">{{ findIndex >= 0 && findMatches.length ? `${(findIndex % findMatches.length) + 1} / ${findMatches.length}` : `${findMatches.length} 处` }}</span>
      <button class="btn" :disabled="!findMatches.length" @click="jumpToMatch(-1)">上一处</button>
      <button class="btn" :disabled="!findMatches.length" @click="jumpToMatch(1)">下一处</button>
      <button class="fmt-btn" title="关闭查找" aria-label="关闭查找" @click="closeFind"><X :size="16" /></button>
    </div>
    <div v-if="current?.saveState === 'conflict' || current?.saveState === 'error'" class="save-alert" role="alert"><AlertTriangle :size="16" /><div><strong>{{ current.saveState === 'conflict' ? '文件已在其他位置修改' : '保存失败，修改仍保留在当前文稿' }}</strong><span>{{ current.saveState === 'conflict' ? '请比较版本后决定保留哪一份内容。' : current.error }}</span></div><button class="btn" @click="current?.saveState === 'conflict' ? compareVersions() : runSave()">{{ current.saveState === 'conflict' ? '比较版本' : '重试保存' }}</button></div>
    <div class="editor-body" :class="[mode, { dragover: dragging }]">
      <div v-show="mode === 'edit' || mode === 'split'" ref="host" class="cm-host" />
      <div v-show="mode === 'preview' || mode === 'split'" class="preview">
        <h1 v-if="!hasHeading && !headerActions" class="reading-title">{{ noteLabel(current?.name ?? '') }}</h1>
        <div ref="previewEl" class="preview-inner" tabindex="-1" @contextmenu="previewContextMenu" />
      </div>
      <div v-if="dragging" class="drop-overlay">
        {{ dragKind === 'image' ? '松开以上传图片' : '松开以导入文档到当前目录' }}
      </div>
    </div>
    <AppDialog :open="compareOpen" title="比较文稿版本" description="选择磁盘版本会替换当前未保存的内容；保存本地版本会覆盖所显示的磁盘版本，旧版本仍由历史记录保留。" :busy="compareBusy" wide @close="compareOpen = false">
      <div v-if="diskVersion" class="version-comparison"><label><span>本地未保存版本</span><textarea readonly :value="current?.content" aria-label="本地未保存版本" /></label><label><span>磁盘版本</span><textarea readonly :value="diskVersion.content" aria-label="磁盘版本" /></label></div><p v-else>{{ compareBusy ? '正在读取磁盘版本…' : '尚未获取到磁盘版本，请重新读取。' }}</p>
      <template #footer><button class="btn" :disabled="compareBusy" @click="compareOpen = false">取消</button><button v-if="!diskVersion" class="btn" :disabled="compareBusy" @click="compareVersions">重新读取</button><button class="btn" :disabled="compareBusy || !diskVersion" @click="useDiskVersion">使用磁盘版本</button><button class="btn btn--primary" :disabled="compareBusy || !diskVersion" @click="useLocalVersion">保存本地版本</button></template>
    </AppDialog>
    <EditorCommandMenu v-if="commandMenu" :key="`${commandMenu.label}-${commandMenu.x}-${commandMenu.y}`" :x="commandMenu.x" :y="commandMenu.y" :label="commandMenu.label" :items="commandMenu.items" @close="closeCommands" />
    <AppDialog :open="!!inputCommand" :title="inputCommand?.title ?? ''" @close="inputCommand = null">
      <form class="editor-input-form" @submit.prevent="applyInput">
        <label><span>{{ inputCommand?.label }}</span>
          <textarea v-if="inputCommand?.multiline" v-model="inputValue" rows="5" />
          <input v-else v-model="inputValue" type="text">
        </label>
        <p v-if="inputError" class="editor-input-error" role="alert">{{ inputError }}</p>
        <button class="btn btn--primary" type="submit">确定</button>
      </form>
    </AppDialog>
    <AppDialog :open="!!wordCount" title="字数统计" @close="wordCount = null">
      <p>全文 {{ wordCount?.document }} 字，选区 {{ wordCount?.selection }} 字（不含空白）</p>
      <template #footer><button class="btn" @click="wordCount = null">关闭</button></template>
    </AppDialog>
    <AiActionMenu
      v-if="actionMenu"
      :x="actionMenu.x"
      :y="actionMenu.y"
      :selected-text="actionMenu.text"
      @apply="applyActionResult"
      @close="actionMenu = null"
      @notify="(m, k) => emit('notify', m, k)"
    />
  </div>
</template>
