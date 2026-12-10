<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ArrowLeft, FilePlus2, FileText, Search, X } from 'lucide-vue-next'
import { api } from '../api'
import { basename } from '../store'
import type { NoteListItem } from '../types'
import IconButton from './IconButton.vue'
import EditorCommandMenu, { type EditorMenuItem } from './EditorCommandMenu.vue'

const props = defineProps<{
  directory: string
  recent: boolean
  activePath: string
  revision: number
  mobile?: boolean
}>()
const emit = defineEmits<{
  (e: 'open', path: string): void
  (e: 'new-note'): void
  (e: 'directories'): void
  (e: 'root'): void
  (e: 'note-action', path: string, action: 'rename' | 'trash' | 'copy' | 'folder'): void
}>()

const query = ref('')
const inDirectory = ref(false)
const sort = ref<'updated' | 'title'>('updated')
const rows = ref<NoteListItem[]>([])
const cursor = ref<string | null>(null)
const loading = ref(true)
const error = ref('')
const menu = ref<{ x: number; y: number; items: EditorMenuItem[]; returnFocus: HTMLElement }>()
const search = ref<HTMLInputElement>()
const scroller = ref<HTMLDivElement>()
const scope = computed(() => props.recent && !query.value.trim() ? undefined :
  query.value.trim() && !inDirectory.value ? undefined : props.directory)
const title = computed(() => query.value.trim() ? '搜索结果' :
  props.recent ? '最近笔记' : props.directory ? basename(props.directory) : '知识库根目录')
const dateFormat = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' })
const time = (value: number) => value > 0 ? dateFormat.format(value / 1e6) : ''
const scrollPositions = new Map<string, number>()
let scrollKey = ''
let controller: AbortController | undefined
let requestNumber = 0

async function load(append = false, anchor = 0): Promise<void> {
  if (append && (loading.value || !cursor.value)) return
  controller?.abort()
  const request = new AbortController()
  const id = ++requestNumber
  controller = request
  loading.value = true
  error.value = ''
  if (!append) cursor.value = null
  try {
    const page = await api.listNotes({
      directory: scope.value, query: query.value.trim(), sort: sort.value,
      cursor: append ? cursor.value ?? undefined : undefined, signal: request.signal,
    })
    if (id !== requestNumber) return
    rows.value = append ? [...rows.value, ...page.items.filter(item => !rows.value.some(row => row.path === item.path))] : page.items
    cursor.value = page.next_cursor
    if (!append) {
      await nextTick()
      if (id === requestNumber && scroller.value) scroller.value.scrollTop = anchor
    }
  } catch (reason) {
    if (id === requestNumber && !request.signal.aborted) error.value = (reason as Error).message
  } finally {
    if (id === requestNumber) loading.value = false
  }
}

watch([() => props.directory, () => props.recent], () => { query.value = '' })
watch([scope, () => props.recent, sort, () => query.value.trim(), () => props.revision], (values, previous, onCleanup) => {
  const key = JSON.stringify(values.slice(0, 4))
  let anchor = scroller.value?.scrollTop ?? 0
  if (key !== scrollKey) {
    if (scrollKey) scrollPositions.set(scrollKey, anchor)
    scrollKey = key
    anchor = scrollPositions.get(key) ?? 0
    rows.value = []
    cursor.value = null
  }
  requestNumber++
  controller?.abort()
  loading.value = true
  const timer = window.setTimeout(() => { void load(false, anchor) }, previous?.[3] !== values[3] && values[3] ? 200 : 0)
  onCleanup(() => { window.clearTimeout(timer); controller?.abort() })
}, { immediate: true })

function onRowKey(event: KeyboardEvent): void {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
  const buttons = Array.from(scroller.value?.querySelectorAll<HTMLButtonElement>('.notebook-row') ?? [])
  const index = buttons.indexOf(event.target as HTMLButtonElement)
  if (index < 0) return
  event.preventDefault()
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
    Math.max(0, Math.min(buttons.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))
  buttons[next]?.focus()
}

function openRowMenu(event: MouseEvent | KeyboardEvent, path: string): void {
  if (event instanceof KeyboardEvent && event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
  event.preventDefault()
  event.stopPropagation()
  const element = event.currentTarget as HTMLElement
  const bounds = element.getBoundingClientRect()
  menu.value = {
    x: event instanceof MouseEvent ? event.clientX : bounds.left,
    y: event instanceof MouseEvent ? event.clientY : bounds.bottom,
    returnFocus: element,
    items: [
      { label: '打开笔记', run: () => emit('open', path) },
      { label: '打开所在文件夹', run: () => emit('note-action', path, 'folder') },
      { label: '复制文件路径', run: () => emit('note-action', path, 'copy') },
      { label: '重命名', run: () => emit('note-action', path, 'rename') },
      { label: '移入回收站', run: () => emit('note-action', path, 'trash') },
    ],
  }
}

function closeRowMenu(restoreFocus: boolean): void {
  if (restoreFocus) menu.value?.returnFocus.focus()
  menu.value = undefined
}

defineExpose({ focusSearch: () => search.value?.focus() })
</script>

<template>
  <section class="notebook-list" aria-labelledby="notebook-list-title">
    <div class="notebook-list-toolbar">
      <button v-if="mobile" class="notebook-folders" type="button" @click="emit('directories')"><ArrowLeft :size="15" /> 目录</button>
      <div class="notebook-search">
        <Search :size="15" aria-hidden="true" />
        <input ref="search" v-model="query" type="search" placeholder="搜索笔记" aria-label="搜索笔记" @keydown.esc.stop="query = ''" />
        <IconButton v-if="query" title="退出搜索" @click="query = ''; search?.focus()"><X :size="14" /></IconButton>
      </div>
      <label v-if="query.trim() && !recent" class="notebook-search-scope"><input v-model="inDirectory" type="checkbox" /> 仅当前目录</label>
      <div class="notebook-list-heading">
        <h2 id="notebook-list-title" :title="directory">{{ title }}</h2>
        <select v-model="sort" aria-label="笔记排序"><option value="updated">最近修改</option><option value="title">标题顺序</option></select>
      </div>
    </div>
    <div ref="scroller" class="notebook-rows" :aria-busy="loading" @keydown="onRowKey">
      <button v-for="row in rows" :key="row.path" class="notebook-row" type="button" :title="row.path"
        :aria-current="activePath === row.path ? 'page' : undefined" @click="emit('open', row.path)"
        @contextmenu="openRowMenu($event, row.path)" @keydown="openRowMenu($event, row.path)">
        <FileText :size="16" aria-hidden="true" />
        <span>
          <strong>{{ row.title }}</strong>
          <span v-if="row.snippet" class="notebook-snippet">{{ row.snippet }}</span>
          <small>{{ time(row.mtime_ns) }}<template v-if="recent || query.trim() && !inDirectory"> · {{ row.path.split('/').slice(0, -1).join(' / ') || '根目录' }}</template></small>
        </span>
      </button>
      <div v-if="error" class="notebook-list-state" role="status">
        {{ error }}<div><button class="btn" type="button" @click="load()">重试</button>
        <button v-if="directory" class="btn" type="button" @click="emit('root')">返回根目录</button></div>
      </div>
      <div v-else-if="loading && !rows.length" class="notebook-list-state" role="status">正在加载笔记…</div>
      <div v-else-if="!rows.length" class="notebook-list-state notebook-list-empty">
        <span class="notebook-empty-icon" aria-hidden="true"><FileText :size="20" /></span>
        <strong>{{ query.trim() ? '没有匹配的笔记' : '暂无笔记' }}</strong>
        <p>{{ query.trim() ? '换个关键词试试，或检查目录范围。' : '写下第一篇笔记，开启你的知识积累。' }}</p>
        <button v-if="!query.trim()" class="btn btn--quiet notebook-empty-action" type="button" @click="emit('new-note')"><FilePlus2 :size="14" /> 新建笔记</button>
      </div>
      <button v-if="cursor" class="btn notebook-more" type="button" :disabled="loading" @click="load(true)">{{ loading ? '加载中…' : '加载更多' }}</button>
    </div>
    <footer v-if="rows.length" class="notebook-list-count">{{ rows.length }} 篇{{ cursor ? '已加载' : '' }}</footer>
    <EditorCommandMenu v-if="menu" :x="menu.x" :y="menu.y" :items="menu.items" label="笔记列表操作" @close="closeRowMenu" />
  </section>
</template>
