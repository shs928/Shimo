<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { AlertCircle, ArrowRight, Eye, EyeOff, Feather, Lock, Moon, ShieldCheck, Sun } from 'lucide-vue-next'
import { api } from '../api'
import { currentTheme, toggleTheme, type ThemeName } from '../theme'

const emit = defineEmits<{ (e: 'done'): void }>()
const props = defineProps<{ initialized: boolean }>()

const password = ref('')
const confirm = ref('')
const showPassword = ref(false)
const busy = ref(false)
const error = ref('')
const theme = ref<ThemeName>(currentTheme())

function onToggleTheme(): void {
  toggleTheme()
  theme.value = currentTheme()
}

function onThemeChanged(e: Event): void {
  theme.value = (e as CustomEvent<ThemeName>).detail
}

onMounted(() => window.addEventListener('shimo-theme-changed', onThemeChanged))
onBeforeUnmount(() => window.removeEventListener('shimo-theme-changed', onThemeChanged))

async function submit(): Promise<void> {
  error.value = ''
  if (!password.value || password.value.length < 6) {
    error.value = '密码至少需要 6 位'
    return
  }
  if (!props.initialized && password.value !== confirm.value) {
    error.value = '两次输入的密码不一致'
    return
  }
  busy.value = true
  try {
    if (props.initialized) {
      await api.login(password.value)
    } else {
      await api.init(password.value)
    }
    emit('done')
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="login-wrap">
    <button
      type="button"
      class="icon-btn login-theme-toggle"
      :title="theme === 'midnight' ? '切换到日光主题' : '切换到午夜主题'"
      :aria-label="theme === 'midnight' ? '切换到日光主题' : '切换到午夜主题'"
      @click="onToggleTheme"
    >
      <Sun v-if="theme === 'midnight'" :size="17" />
      <Moon v-else :size="17" />
    </button>

    <form class="login-card" @submit.prevent="submit">
      <div class="login-head">
        <span class="login-emblem" aria-hidden="true"><Feather :size="24" /></span>
        <div class="login-brand">
          <h1>拾墨</h1>
          <small>Shimo</small>
        </div>
        <p class="login-hint">
          {{ initialized ? '拾起墨迹，收集知识碎片' : '首次使用，请为你的个人知识库设置访问密码' }}
        </p>
      </div>

      <div class="login-fields">
        <label class="login-field">
          <span>访问密码</span>
          <div class="login-input-wrap">
            <Lock class="login-input-icon" :size="15" aria-hidden="true" />
            <input
              v-model="password"
              :type="showPassword ? 'text' : 'password'"
              placeholder="请输入访问密码"
              :autocomplete="initialized ? 'current-password' : 'new-password'"
              autofocus
            />
            <button
              type="button"
              class="login-eye-btn"
              :aria-label="showPassword ? '隐藏密码' : '显示密码'"
              :title="showPassword ? '隐藏密码' : '显示密码'"
              @click="showPassword = !showPassword"
            >
              <EyeOff v-if="showPassword" :size="15" />
              <Eye v-else :size="15" />
            </button>
          </div>
        </label>

        <label v-if="!initialized" class="login-field">
          <span>确认密码</span>
          <div class="login-input-wrap">
            <Lock class="login-input-icon" :size="15" aria-hidden="true" />
            <input
              v-model="confirm"
              :type="showPassword ? 'text' : 'password'"
              placeholder="请再次输入密码"
              autocomplete="new-password"
            />
          </div>
        </label>
      </div>

      <p v-if="error" class="login-error" role="alert">
        <AlertCircle :size="14" aria-hidden="true" />
        <span>{{ error }}</span>
      </p>

      <button class="btn btn--primary login-submit" type="submit" :disabled="busy">
        <span>{{ busy ? '请稍候…' : initialized ? '进入知识库' : '初始化并进入' }}</span>
        <ArrowRight v-if="!busy" :size="15" aria-hidden="true" />
      </button>

      <div class="login-footer">
        <ShieldCheck :size="13" aria-hidden="true" />
        <span>私有文档工作台 · 文件优先存储</span>
      </div>
    </form>
  </div>
</template>
