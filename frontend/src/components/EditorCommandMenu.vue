<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import type { Component } from 'vue'

export interface EditorMenuItem {
  label: string
  icon?: Component
  run: () => void
}

const props = defineProps<{ x: number; y: number; label: string; items: EditorMenuItem[] }>()
const emit = defineEmits<{ (e: 'close', restoreFocus: boolean): void }>()
const menu = ref<HTMLElement | null>(null)

function place(): void {
  const element = menu.value
  if (!element) return
  element.style.left = `${Math.max(8, Math.min(props.x, innerWidth - element.offsetWidth - 8))}px`
  element.style.top = `${Math.max(8, Math.min(props.y, innerHeight - element.offsetHeight - 8))}px`
}

function outside(event: PointerEvent): void {
  if (!menu.value?.contains(event.target as Node)) emit('close', false)
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' || event.key === 'Tab') {
    if (event.key === 'Escape') event.preventDefault()
    emit('close', true)
    return
  }
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const items = Array.from(menu.value?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])
  const active = items.indexOf(document.activeElement as HTMLButtonElement)
  let next = 0
  if (event.key === 'End') next = items.length - 1
  else if (event.key === 'ArrowDown') next = (active + 1) % items.length
  else if (event.key === 'ArrowUp') next = (active + items.length - 1) % items.length
  items[next]?.focus()
}

onMounted(async () => {
  document.addEventListener('pointerdown', outside)
  window.addEventListener('resize', place)
  await nextTick()
  place()
  menu.value?.querySelector('button')?.focus({ preventScroll: true })
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', outside)
  window.removeEventListener('resize', place)
})
</script>

<template>
  <Teleport to="body">
    <div ref="menu" class="editor-command-menu" role="menu" :aria-label="label" @keydown="onKeydown">
      <button v-for="item in items" :key="item.label" type="button" role="menuitem" tabindex="-1" @click="emit('close', false); item.run()">
        <component :is="item.icon" v-if="item.icon" :size="15" aria-hidden="true" />
        {{ item.label }}
      </button>
    </div>
  </Teleport>
</template>
