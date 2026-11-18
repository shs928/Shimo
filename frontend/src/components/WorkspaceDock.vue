<script setup lang="ts">
import type { Component } from 'vue'
defineProps<{
  label: string
  items: { id: string; label: string; icon: Component; bottom?: boolean }[]
  active?: string
  controls: string
}>()
defineEmits<{ (e: 'select', id: string): void }>()
</script>

<template>
  <nav class="workspace-dock" :aria-label="label">
    <template v-for="item in items" :key="item.id">
      <span v-if="item.bottom" class="dock-spacer" />
      <button
        type="button"
        class="dock-button"
        :class="{ on: active === item.id }"
        :title="item.label"
        :aria-label="item.label"
        :aria-pressed="active === item.id"
        :aria-controls="controls"
        @click="$emit('select', item.id)"
      ><component :is="item.icon" :size="18" /></button>
    </template>
  </nav>
</template>
