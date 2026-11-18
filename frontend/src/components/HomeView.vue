<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowUpRight, BookOpen, Feather, FilePlus2, FileText, GitCompareArrows, LayoutTemplate, ListChecks, ScanSearch } from 'lucide-vue-next'
import AiPanel from './AiPanel.vue'
import { state } from '../store'
import { noteLabel } from '../presentation'

const emit = defineEmits<{
  (e: 'notify', message: string, kind: 'info' | 'error'): void
  (e: 'new'): void
  (e: 'templates'): void
  (e: 'open', path: string): void
  (e: 'settings'): void
}>()
// 清理旧版偏好；首页始终查询整个知识库。
try { localStorage.removeItem('shimo.home.directory') } catch { /* 不影响问答 */ }
const busy = ref(false)
const chatting = ref(false)
const chat = ref<{ ask: (question: string) => Promise<void> } | null>(null)
const opened = computed(() => state.tabs.filter(tab => !tab.path.startsWith('templates/')).slice(-4).reverse())
const suggestions = [
  { title: '梳理主题', description: '串联笔记里的关键观点', icon: ScanSearch, question: '请帮我梳理以下主题的核心观点，并列出相关笔记：' },
  { title: '比较观点', description: '发现不同资料间的联系', icon: GitCompareArrows, question: '请对比笔记中关于以下主题的不同观点，并注明各自的来源：' },
  { title: '找到行动', description: '把已有知识变成下一步', icon: ListChecks, question: '请根据知识库中关于以下主题的资料，整理可执行的行动建议：' },
]
function parentLabel(path: string): string { return path.split('/').slice(0, -1).join(' / ') || '知识库根目录' }
</script>

<template>
  <section class="home-view" :class="{ 'home-view--chatting': chatting }" aria-label="知识库首页">
    <header class="home-page-header">
      <div class="home-breadcrumb"><Feather :size="16" /><span>拾墨</span><span class="home-breadcrumb-separator">/</span><span>首页</span></div>
      <div class="home-page-actions">
        <button class="btn btn--quiet" @click="emit('templates')"><LayoutTemplate :size="14" /><span>模板</span></button>
        <button class="btn btn--quiet" @click="emit('new')"><FilePlus2 :size="14" /><span>新建笔记</span></button>
      </div>
    </header>
    <div class="home-chat">
      <AiPanel ref="chat" home mode="rag" @busy="busy = $event" @activity="chatting = $event" @notify="(m, k) => emit('notify', m, k)" @settings="emit('settings')">
        <template #welcome>
          <div class="home-hero">
            <div class="home-eyebrow"><span class="home-mark"><Feather :size="18" /></span> 你的知识，随时可用</div>
            <h1>今天，想探索什么？</h1>
            <p class="home-description">向整个知识库提问，让零散的笔记连成答案。</p>
          </div>
        </template>
        <template #suggestions>
          <div class="home-suggestions" aria-label="提问灵感">
            <button v-for="suggestion in suggestions" :key="suggestion.title" :disabled="busy" @click="chat?.ask(suggestion.question)">
              <component :is="suggestion.icon" :size="17" />
              <span><strong>{{ suggestion.title }}</strong><small>{{ suggestion.description }}</small></span>
              <ArrowUpRight class="suggestion-arrow" :size="14" />
            </button>
          </div>
        </template>
      </AiPanel>
      <p v-if="!chatting" class="home-answer-hint"><BookOpen :size="13" /> 回答附带笔记来源，随时回到原文。</p>
      <section v-if="opened.length && !chatting" class="home-opened" aria-label="已打开的文稿">
        <div class="home-section-heading"><h2>继续阅读</h2><span>已打开的文稿</span></div>
        <div class="home-opened-list">
          <button v-for="tab in opened" :key="tab.path" :title="tab.path" @click="emit('open', tab.path)">
            <span class="home-note-icon"><FileText :size="17" /></span>
            <span class="home-note-copy"><strong>{{ noteLabel(tab.name) }}</strong><small>{{ parentLabel(tab.path) }}</small></span>
            <ArrowUpRight class="home-note-arrow" :size="15" />
          </button>
        </div>
      </section>
    </div>
  </section>
</template>
