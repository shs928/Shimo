<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  ArrowDown,
  MoreHorizontal,
  LayoutTemplate,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Home,
  Link2,
  Pencil,
  Trash2,
  Upload,
} from 'lucide-vue-next'
import AppDialog from './AppDialog.vue'
import IconButton from './IconButton.vue'
import { api } from '../api'
import {
  basename,
  createDir,
  createFile,
  deletePath,
  openTab,
  refreshTree,
  renameOpenTab,
  state,
} from '../store'
import type { NodeInfo } from '../types'

const props = defineProps<{ directoryOnly?: boolean; directory?: string; recentActive?: boolean }>()
const emit = defineEmits<{
  (e: 'notify', message: string, kind: 'info' | 'error'): void
  (e: 'navigated'): void
  (e: 'templates'): void
  (e: 'directory', path: string): void
}>()

const actionMenu = ref<HTMLDetailsElement | null>(null)
const rowMenu = ref('')
async function beginCreate(kind: 'file' | 'dir'): Promise<void> {
  creating.value = kind
  if (actionMenu.value) actionMenu.value.open = false
  await nextTick()
  treeEl.value?.querySelector<HTMLInputElement>('.create-row input')?.focus()
}
defineExpose({ createNote: () => void beginCreate('file') })
const newName = ref('')
const creating = ref<'file' | 'dir' | null>(null)
/** 当前工作目录（新建/上传的目标位置），空 = 根目录 */
const activeDir = ref(props.directory ?? '')
watch(() => props.directory, path => {
  if (path !== undefined) activeDir.value = path
})
const uploading = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
const treeEl = ref<HTMLElement | null>(null)
const dragging = ref(false)
/** 拖拽中的文件类型，用于投放提示文案 */
const dragKind = ref<'image' | 'doc' | 'other'>('other')
/** 链接导入弹窗 */
const importUrlOpen = ref(false)
const importUrlValue = ref('')
const importUrlBusy = ref(false)
const importUrlError = ref('')

const IMPORT_ACCEPT = '.pdf,.docx,.txt,.csv,.md'

function openImportUrlDialog(): void {
  importUrlValue.value = ''
  importUrlError.value = ''
  importUrlOpen.value = true
}

async function submitImportUrl(): Promise<void> {
  const url = importUrlValue.value.trim()
  if (!url) {
    importUrlError.value = '请输入网页链接'
    return
  }
  importUrlBusy.value = true
  importUrlError.value = ''
  try {
    const res = await api.importUrl(url, activeDir.value)
    importUrlOpen.value = false
    await refreshTree()
    await reloadActiveDir()
    emit('notify', `已导入：${res.title || res.name}`, 'info')
  } catch (e) {
    importUrlError.value = (e as Error).message
  } finally {
    importUrlBusy.value = false
  }
}

/** 扁平化的树行（含深度），供渲染与键盘导航 */
const flat = computed(() => renderTree(state.root))

function isExpanded(path: string): boolean {
  return state.expanded.has(path)
}

function toggle(path: string): void {
  if (state.expanded.has(path)) state.expanded.delete(path)
  else state.expanded.add(path)
}

/** 当前目录面包屑（根 → … → 当前） */
const dirCrumbs = computed(() => {
  const parts = activeDir.value ? activeDir.value.split('/') : []
  let acc = ''
  return parts.map((p) => {
    acc = acc ? `${acc}/${p}` : p
    return { name: p, path: acc }
  })
})

function dirLabel(): string {
  return activeDir.value || '知识库根目录'
}

async function uploadFiles(files: FileList | File[] | null): Promise<void> {
  if (!files || !files.length || uploading.value) return
  uploading.value = true
  let ok = 0
  let skipped = 0
  try {
    for (const file of Array.from(files)) {
      const ext = (file.name.split('.').pop() ?? '').toLowerCase()
      if (!['pdf', 'docx', 'txt', 'csv', 'md'].includes(ext)) {
        skipped++
        emit('notify', `跳过不支持的类型：${file.name}`, 'error')
        continue
      }
      try {
        await api.importFile(file, activeDir.value)
        ok++
        emit('notify', `已导入：${file.name}`, 'info')
      } catch (e) {
        skipped++
        emit('notify', `导入失败：${file.name} — ${(e as Error).message}`, 'error')
      }
    }
  } finally {
    uploading.value = false
    if (fileInput.value) fileInput.value.value = ''
    await refreshTree()
    await reloadActiveDir()
  }
  if (ok && skipped) emit('notify', `导入完成：成功 ${ok} 个，跳过/失败 ${skipped} 个`, 'info')
}

function onFilePicked(event: Event): void {
  const input = event.target as HTMLInputElement
  void uploadFiles(input.files)
}

function onDragOver(event: DragEvent): void {
  const files = event.dataTransfer?.files
  if (!files || !files.length) return
  event.preventDefault()
  event.dataTransfer.dropEffect = 'copy'
  dragging.value = true
  dragKind.value = Array.from(files).some((f) => f.type.startsWith('image/')) ? 'image' : 'doc'
}

function onDragLeave(): void {
  dragging.value = false
}

function onDrop(event: DragEvent): void {
  event.preventDefault()
  dragging.value = false
  void uploadFiles(event.dataTransfer?.files ?? null)
}

async function toggleDir(path: string): Promise<void> {
  toggle(path)
  if (isExpanded(path) && !state.treeChildren.has(path)) {
    try {
      const { entries } = await api.tree(path)
      state.treeChildren.set(path, entries)
    } catch (e) {
      emit('notify', (e as Error).message, 'error')
    }
  }
}

async function openDir(path: string): Promise<void> {
  activeDir.value = path
  emit('directory', path)
  if (!props.directoryOnly || !isExpanded(path)) await toggleDir(path)
}

function goRoot(): void {
  activeDir.value = ''
  emit('directory', '')
}

function childrenOf(dir: NodeInfo | null): NodeInfo[] {
  if (!dir) return state.root
  return state.treeChildren.get(dir.path) ?? []
}

function renderTree(dirs: NodeInfo[]): Array<{ node: NodeInfo; depth: number }> {
  const out: Array<{ node: NodeInfo; depth: number }> = []
  const walk = (items: NodeInfo[], depth: number) => {
    for (const item of items) {
      if (!props.directoryOnly || item.type === 'dir') out.push({ node: item, depth })
      if (item.type === 'dir' && isExpanded(item.path)) {
        walk(childrenOf(item), depth + 1)
      }
    }
  }
  walk(dirs, 0)
  return out
}

function targetBase(): string {
  return activeDir.value ? activeDir.value + '/' : ''
}

async function handleCreate(type: 'file' | 'dir'): Promise<void> {
  let name = newName.value.trim()
  if (!name) return
  // 笔记自动补 .md 扩展名
  if (type === 'file' && !name.toLowerCase().endsWith('.md')) name += '.md'
  const path = targetBase() + name
  try {
    if (type === 'file') {
      await createFile(path, `# ${name.replace(/\.md$/i, '')}\n\n`)
    } else {
      await createDir(path)
    }
    newName.value = ''
    creating.value = null
    await reloadActiveDir()
    emit('notify', '已创建', 'info')
    if (type === 'file') emit('navigated')
  } catch (e) {
    emit('notify', (e as Error).message, 'error')
  }
}

async function reloadActiveDir(): Promise<void> {
  if (!activeDir.value) return
  try {
    const { entries } = await api.tree(activeDir.value)
    state.treeChildren.set(activeDir.value, entries)
  } catch {
    /* 目录可能已被删除，忽略 */
  }
}

function onTreeRefresh(): void {
  void refreshTree()
  void reloadActiveDir()
}

const restoringDirectories = new Set<string>()
watch(() => [state.root, ...state.expanded], async () => {
  for (const path of [...state.expanded].sort((a, b) => a.length - b.length)) {
    if (state.treeChildren.has(path) || restoringDirectories.has(path)) continue
    restoringDirectories.add(path)
    try { state.treeChildren.set(path, (await api.tree(path)).entries) }
    catch { state.expanded.delete(path) }
    finally { restoringDirectories.delete(path) }
  }
}, { immediate: true })
function closeRowMenu(event: MouseEvent): void { if (!(event.target as Element).closest('.tree-ops')) rowMenu.value = '' }
onMounted(() => document.addEventListener('mousedown', closeRowMenu))
onBeforeUnmount(() => document.removeEventListener('mousedown', closeRowMenu))

onMounted(() => window.addEventListener('tree-refresh', onTreeRefresh))
onBeforeUnmount(() => window.removeEventListener('tree-refresh', onTreeRefresh))

async function openFile(path: string): Promise<void> {
  try {
    await openTab(path)
    emit('navigated')
  } catch (e) {
    emit('notify', (e as Error).message, 'error')
  }
}

async function onRowClick(node: NodeInfo): Promise<void> {
  if (node.type === 'dir') await openDir(node.path)
  else await openFile(node.path)
}

/** 树键盘导航：↑↓ 移动、→ 展开、← 折叠、Enter 打开 */
function onTreeKeydown(e: KeyboardEvent): void {
  const rows = Array.from(treeEl.value?.querySelectorAll<HTMLElement>('[data-tree-row]') ?? [])
  const idx = rows.indexOf(document.activeElement as HTMLElement)
  const row = flat.value[idx]
  if (!row || idx < 0) return
  const node = row.node
  switch (e.key) {
    case 'ArrowDown':
      e.preventDefault()
      rows[Math.min(idx + 1, rows.length - 1)]?.focus()
      break
    case 'ArrowUp':
      e.preventDefault()
      rows[Math.max(idx - 1, 0)]?.focus()
      break
    case 'ArrowRight':
      if (node.type === 'dir' && !isExpanded(node.path)) {
        e.preventDefault()
        void (props.directoryOnly ? toggleDir(node.path) : openDir(node.path))
      }
      break
    case 'ArrowLeft':
      if (node.type === 'dir' && isExpanded(node.path)) {
        e.preventDefault()
        toggle(node.path)
      }
      break
    case 'Enter':
    case ' ':
      e.preventDefault()
      void onRowClick(node)
      break
  }
}

async function rename(path: string, name: string): Promise<void> {
  const input = window.prompt('重命名：', name)
  if (!input) return
  const next = input.trim()
  if (!next || next === name) return
  let target = next
  if (path.endsWith('.md') && !target.toLowerCase().endsWith('.md')) target += '.md'
  const dst = path.slice(0, path.length - name.length) + target
  try {
    const plan = await api.movePreview(path, dst)
    if (!plan.valid) {
      emit('notify', plan.message || '目标已存在', 'error')
      return
    }
    // 引用同步更新：预览给出受影响数量，用户确认后执行
    let refactor = false
    if (plan.affected_links > 0) {
      refactor = window.confirm(
        `重命名后将同步更新 ${plan.affected_links} 处引用（${plan.affected_files.length} 个文件）。继续？`,
      )
    }
    await api.move(path, dst, refactor)
    renameOpenTab(path, dst)
    if (activeDir.value === path || activeDir.value.startsWith(path + '/')) {
      activeDir.value = dst + activeDir.value.slice(path.length)
      emit('directory', activeDir.value)
    }
    await refreshTree()
    await reloadActiveDir()
    emit('notify', refactor ? `已重命名，并更新 ${plan.affected_links} 处引用` : '已重命名', 'info')
  } catch (e) {
    emit('notify', (e as Error).message, 'error')
  }
}

async function remove(path: string): Promise<void> {
  if (!window.confirm(`移入回收站？\n${path}`)) return
  try {
    await deletePath(path)
    if (activeDir.value.startsWith(path + '/') || activeDir.value === path) goRoot()
    await reloadActiveDir()
    emit('notify', '已移入回收站', 'info')
  } catch (e) {
    emit('notify', (e as Error).message, 'error')
  }
}
</script>

<template>
  <div
    ref="treeEl"
    class="file-tree"
    :class="{ dragover: dragging }"
    role="tree"
    aria-label="知识库文件树"
    @drop="onDrop"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @keydown="onTreeKeydown"
    @keydown.esc="rowMenu = ''"
  >
    <!-- 当前目录面包屑 + 返回根目录 -->
    <div v-if="!directoryOnly" class="tree-pathbar">
      <button class="tree-pathseg" title="返回根目录" @click="goRoot">
        <Home :size="12" /> 根目录
      </button>
      <template v-for="c in dirCrumbs" :key="c.path">
        <span class="tree-pathsep">/</span>
        <button class="tree-pathseg" :title="c.path" @click="openDir(c.path)">{{ c.name }}</button>
      </template>
    </div>
    <button v-if="directoryOnly" type="button" class="tree-root-folder" :aria-current="!recentActive && activeDir === '' ? 'location' : undefined" @click="goRoot">
      <Home :size="15" /> 知识库根目录
    </button>

    <div class="tree-createbar">
      <button class="tree-new-note" title="新建笔记" @click="beginCreate('file')"><FilePlus2 :size="15" /> 新建笔记</button>
      <details ref="actionMenu" class="tree-actions-menu" @keydown.esc="actionMenu && (actionMenu.open = false)">
        <summary title="更多文档操作" aria-label="更多文档操作"><MoreHorizontal :size="17" /></summary>
        <div class="workspace-menu">
          <button @click="beginCreate('dir')"><FolderPlus :size="14" /> 新建文件夹</button>
          <button @click="emit('templates'); actionMenu && (actionMenu.open = false)"><LayoutTemplate :size="14" /> 从模板新建</button>
          <button :disabled="uploading" @click="fileInput?.click(); actionMenu && (actionMenu.open = false)"><Upload :size="14" /> 上传文档</button>
          <button @click="openImportUrlDialog(); actionMenu && (actionMenu.open = false)"><Link2 :size="14" /> 从链接导入</button>
        </div>
      </details>
      <input ref="fileInput" type="file" class="hidden-input" :accept="IMPORT_ACCEPT" multiple @change="onFilePicked" />
    </div>

    <div v-if="creating" class="create-row">
      <input
        v-model="newName"
        :placeholder="creating === 'file' ? '笔记名（自动补 .md）' : '文件夹名'"
        @keyup.enter="handleCreate(creating)"
        @keyup.esc="creating = null"
      />
      <button class="btn btn--primary" @click="handleCreate(creating)">确定</button>
    </div>

    <div v-if="!state.rootLoaded" class="tree-empty">加载中…</div>
    <div v-else-if="state.root.length === 0" class="tree-empty">
      暂无目录，可点击上方「新建笔记」开始写作
    </div>

    <div class="tree-root">
      <div
        v-for="row in flat"
        :key="row.node.path"
        class="tree-row"
        :class="{ active: row.node.type === 'dir' ? directoryOnly && !recentActive && activeDir === row.node.path : state.activePath === row.node.path }"
        :style="{ paddingLeft: 8 + row.depth * 14 + 'px' }"
        :data-tree-row="row.node.path"
        role="treeitem"
        :aria-level="row.depth + 1"
        :aria-expanded="row.node.type === 'dir' ? isExpanded(row.node.path) : undefined"
        :aria-selected="row.node.type === 'file' ? state.activePath === row.node.path : directoryOnly ? activeDir === row.node.path : undefined"
        tabindex="0"
        @click="onRowClick(row.node)"
      >
        <template v-if="row.node.type === 'dir'">
          <button v-if="directoryOnly" type="button" class="tree-caret tree-expand" :aria-label="isExpanded(row.node.path) ? '折叠目录' : '展开目录'" tabindex="-1" @click.stop="toggleDir(row.node.path)">
            <ChevronRight v-if="!isExpanded(row.node.path)" :size="13" />
            <ChevronDown v-else :size="13" />
          </button>
          <span v-else class="tree-caret" title="展开/折叠">
            <ChevronRight v-if="!isExpanded(row.node.path)" :size="13" />
            <ChevronDown v-else :size="13" />
          </span>
          <span class="tree-icon">
            <FolderOpen v-if="isExpanded(row.node.path)" :size="14" />
            <Folder v-else :size="14" />
          </span>
          <span class="tree-dir">{{ row.node.name }}</span>
          <span class="tree-ops" @click.stop>
            <IconButton :title="`更多操作：${row.node.name}`" :aria-expanded="rowMenu === row.node.path" @click.stop="rowMenu = rowMenu === row.node.path ? '' : row.node.path"><MoreHorizontal :size="14" /></IconButton>
            <div v-if="rowMenu === row.node.path" class="workspace-menu tree-row-menu" @keydown.esc.stop="rowMenu = ''">
              <button @click.stop="rowMenu = ''; rename(row.node.path, row.node.name)"><Pencil :size="13" /> 重命名</button>
              <button class="danger-text" @click.stop="rowMenu = ''; remove(row.node.path)"><Trash2 :size="13" /> 移入回收站</button>
            </div>
          </span>
        </template>
        <template v-else>
          <span class="tree-caret" />
          <span class="tree-icon"><FileText :size="14" /></span>
          <button class="tree-file" @click.stop="openFile(row.node.path)">{{ basename(row.node.path).replace(/\.md$/i, '') }}</button>
          <span class="tree-ops" @click.stop>
            <IconButton :title="`更多操作：${row.node.name}`" :aria-expanded="rowMenu === row.node.path" @click.stop="rowMenu = rowMenu === row.node.path ? '' : row.node.path"><MoreHorizontal :size="14" /></IconButton>
            <div v-if="rowMenu === row.node.path" class="workspace-menu tree-row-menu" @keydown.esc.stop="rowMenu = ''">
              <button @click.stop="rowMenu = ''; rename(row.node.path, row.node.name)"><Pencil :size="13" /> 重命名</button>
              <button class="danger-text" @click.stop="rowMenu = ''; remove(row.node.path)"><Trash2 :size="13" /> 移入回收站</button>
            </div>
          </span>
        </template>
      </div>
    </div>

    <!-- 拖拽导入反馈 -->
    <div v-if="dragging" class="tree-drop-hint">
      <span>{{ dragKind === 'image' ? '松开以上传图片' : '松开以导入文档' }}</span>
      <ArrowRight :size="13" />
      <span>{{ dirLabel() }}</span>
    </div>

    <!-- 链接导入弹窗 -->
    <AppDialog
      :open="importUrlOpen"
      title="从链接导入"
      :description="`目标目录：${dirLabel()}（HTML 存为 Markdown，PDF 走文档解析）`"
      :busy="importUrlBusy"
      @close="importUrlOpen = false"
    >
      <form class="dialog-form" @submit.prevent="submitImportUrl">
        <label>
          <span>网页链接</span>
          <input
            v-model="importUrlValue"
            type="url"
            placeholder="https://example.com/article"
            autocomplete="off"
            :disabled="importUrlBusy"
            autofocus
          />
        </label>
        <p v-if="importUrlError" class="field-error" role="alert">{{ importUrlError }}</p>
      </form>
      <template #footer>
        <button class="btn" :disabled="importUrlBusy" @click="importUrlOpen = false">取消</button>
        <button class="btn btn--primary" :disabled="importUrlBusy" @click="submitImportUrl">
          {{ importUrlBusy ? '导入中…' : '导入' }}
        </button>
      </template>
    </AppDialog>
  </div>
</template>
