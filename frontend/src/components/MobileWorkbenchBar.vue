<script setup lang="ts">
import { ref, watch } from 'vue'
import { Bot, Files, Home, LayoutTemplate, MoreHorizontal, Search, Settings2, SlidersHorizontal, Trash2 } from 'lucide-vue-next'
export type SheetKind = 'none' | 'index' | 'marginalia' | 'assistant'
const props = defineProps<{ sheet: SheetKind; templateActive?: boolean; indexMode?: 'files' | 'search' | 'trash' }>()
const emit = defineEmits<{
  (e: 'open', which: 'index' | 'marginalia' | 'assistant'): void
  (e: 'templates'): void
  (e: 'search'): void
  (e: 'settings'): void
  (e: 'home'): void
  (e: 'trash'): void
  (e: 'close'): void
}>()
const lastTrigger = ref<HTMLButtonElement | null>(null)
const more = ref<HTMLDetailsElement | null>(null)
function trigger(button: HTMLButtonElement, which: 'index' | 'marginalia' | 'assistant'): void {
  lastTrigger.value = button
  if (more.value) more.value.open = false
  if (props.sheet === which && (which !== 'index' || props.indexMode === 'files')) emit('close')
  else emit('open', which)
}
function closeMore(): void { if (more.value) more.value.open = false }
watch(() => props.sheet, (next, prev) => { if (prev !== 'none' && next === 'none') lastTrigger.value?.focus() })
</script>

<template>
  <nav class="mobile-workbench" aria-label="移动工作台">
    <button class="mw-btn" :class="{ on: sheet === 'index' && indexMode === 'files' }" :aria-expanded="sheet === 'index' && indexMode === 'files'" aria-controls="workspace-index" @click="trigger($event.currentTarget as HTMLButtonElement, 'index')"><Files :size="18" /><span>笔记</span></button>
    <button class="mw-btn" :class="{ on: sheet === 'index' && indexMode === 'search' }" :aria-expanded="sheet === 'index' && indexMode === 'search'" aria-controls="workspace-index" @click="lastTrigger = $event.currentTarget as HTMLButtonElement; emit('search')"><Search :size="18" /><span>搜索</span></button>
    <button class="mw-btn" :class="{ on: sheet === 'assistant' }" :aria-expanded="sheet === 'assistant'" aria-controls="workspace-right" @click="trigger($event.currentTarget as HTMLButtonElement, 'assistant')"><Bot :size="18" /><span>助手</span></button>
    <details ref="more" class="mobile-more" @keydown.esc="closeMore"><summary class="mw-btn"><MoreHorizontal :size="18" /><span>更多</span></summary><div class="workspace-menu mobile-more-menu"><button @click="emit('home'); closeMore()"><Home :size="16" /> 首页问答</button><button @click="emit('templates'); closeMore()"><LayoutTemplate :size="16" /> 模板中心</button><button @click="trigger($event.currentTarget as HTMLButtonElement, 'marginalia')"><SlidersHorizontal :size="16" /> 文稿信息</button><button @click="emit('trash'); closeMore()"><Trash2 :size="16" /> 回收站</button><button @click="emit('settings'); closeMore()"><Settings2 :size="16" /> 设置</button></div></details>
  </nav>
</template>
