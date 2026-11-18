<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { FileText, LayoutTemplate, ChevronDown, Home, X } from 'lucide-vue-next'
import { closeTab, state } from '../store'
import { noteLabel } from '../presentation'

const props = defineProps<{ templateActive?: boolean; templateOpen?: boolean; homeActive?: boolean }>()
const emit = defineEmits<{
  (e: 'home'): void
  (e: 'select', path: string): void
  (e: 'templates'): void
  (e: 'close-templates'): void
}>()
const header = ref<HTMLElement | null>(null)
const listOpen = ref(false)
const activeTab = computed(() => state.tabs.find(tab => tab.path === state.activePath))
const keys = computed(() => ['@home', ...state.tabs.map(tab => tab.path), ...(props.templateOpen ? ['@templates'] : [])])
const selected = computed(() => props.homeActive ? '@home' : props.templateActive ? '@templates' : state.activePath)

function select(path: string): void {
  listOpen.value = false
  if (path === '@home') emit('home')
  else if (path === '@templates') emit('templates')
  else { state.activePath = path; emit('select', path) }
}

function close(path: string): void {
  if (path === '@home') return
  if (path === '@templates') { emit('close-templates'); return }
  const tab = state.tabs.find(tab => tab.path === path)
  if (tab && tab.saveState !== 'saved' && !window.confirm(`「${tab.name}」有未保存的修改，关闭后将丢失？`)) return
  closeTab(path)
  if (!state.tabs.length && !props.templateActive) emit('home')
}

async function onTabKey(event: KeyboardEvent, path: string): Promise<void> {
  const index = keys.value.indexOf(path)
  let next = index
  if (event.key === 'ArrowLeft') next = (index - 1 + keys.value.length) % keys.value.length
  else if (event.key === 'ArrowRight') next = (index + 1) % keys.value.length
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = keys.value.length - 1
  else if (event.key === 'Delete') {
    event.preventDefault()
    close(path)
    await nextTick()
    header.value?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')?.focus()
    return
  } else return
  event.preventDefault()
  select(keys.value[next])
  await nextTick()
  header.value?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus()
}
</script>

<template>
  <header ref="header" class="topbar">
    <div class="toolbar"><slot name="toolbar" /></div>
    <div class="tabs" role="tablist" aria-label="打开的笔记">
      <div class="tab tab-home" :class="{ active: homeActive }"><button type="button" class="tab-select" role="tab" :aria-selected="!!homeActive" :tabindex="homeActive ? 0 : -1" aria-label="首页" @click="select('@home')" @keydown="onTabKey($event, '@home')"><Home :size="14" /><span>首页</span></button></div>
      <div v-for="tab in state.tabs" :key="tab.path" class="tab" :class="{ active: selected === tab.path, dirty: tab.saveState !== 'saved', error: tab.saveState === 'error' || tab.saveState === 'conflict' }">
        <button
          type="button" class="tab-select" role="tab" :aria-selected="selected === tab.path"
          :tabindex="selected === tab.path ? 0 : -1" :title="tab.path"
          @click="select(tab.path)" @keydown="onTabKey($event, tab.path)"
        >
          <FileText :size="14" />
          <span class="tab-text">{{ tab.kind === 'md' ? noteLabel(tab.name) : tab.name }}</span>
          <span v-if="tab.saveState !== 'saved'" class="tab-unsaved" :aria-label="tab.saveState === 'conflict' ? '保存冲突' : '尚未保存'" />
        </button>
        <button type="button" class="tab-close" :aria-label="`关闭 ${tab.name}`" @click="close(tab.path)"><X :size="12" /></button>
      </div>
      <div v-if="templateOpen" class="tab" :class="{ active: templateActive }">
        <button type="button" class="tab-select" role="tab" :aria-selected="!!templateActive" :tabindex="templateActive ? 0 : -1" @click="select('@templates')" @keydown="onTabKey($event, '@templates')"><LayoutTemplate :size="14" /><span>模板中心</span></button>
        <button type="button" class="tab-close" aria-label="关闭模板中心" @click="close('@templates')"><X :size="12" /></button>
      </div>
      <span v-if="!keys.length" class="tabs-placeholder">工作区</span>
    </div>
    <div class="mobile-doc">
      <button class="mobile-doc-title" :aria-expanded="listOpen" aria-controls="opened-documents" @click="listOpen = !listOpen"><span>{{ homeActive ? '首页' : templateActive ? '模板中心' : noteLabel(activeTab?.name ?? '拾墨') }}</span><ChevronDown :size="14" /></button>
    </div>
    <div class="global-actions"><slot name="actions" /></div>
    <div v-if="listOpen" id="opened-documents" class="tablist-sheet" @keydown.esc="listOpen = false">
      <button class="tablist-item" @click="select('@home')"><Home :size="14" /> 首页</button>
      <div v-for="tab in state.tabs" :key="tab.path" class="tablist-item" :class="{ on: selected === tab.path }">
        <button class="tablist-name" @click="select(tab.path)">{{ noteLabel(tab.name) }}</button>
        <button class="icon-btn" :aria-label="`关闭 ${tab.name}`" @click="close(tab.path)"><X :size="14" /></button>
      </div>
      <button v-if="templateOpen" class="tablist-item" @click="select('@templates')"><LayoutTemplate :size="14" /> 模板中心</button>
      <div v-if="!keys.length" class="panel-empty">尚未打开笔记</div>
    </div>
  </header>
</template>
