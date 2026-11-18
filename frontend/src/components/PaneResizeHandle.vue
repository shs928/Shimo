<script setup lang="ts">
import { onBeforeUnmount } from 'vue'

const props = withDefaults(defineProps<{
  modelValue: number
  min: number
  max: number
  label: string
  controls: string
  reverse?: boolean
  horizontal?: boolean
}>(), { reverse: false, horizontal: false })
const emit = defineEmits<{ (e: 'update:modelValue', value: number): void }>()
let stopDrag: (() => void) | undefined

function update(value: number): void {
  emit('update:modelValue', Math.round(Math.min(props.max, Math.max(props.min, value))))
}

function start(event: PointerEvent): void {
  if (event.button !== 0) return
  event.preventDefault()
  stopDrag?.()
  const origin = props.horizontal ? event.clientY : event.clientX
  const initial = props.modelValue
  const handle = event.currentTarget as HTMLElement
  handle.focus()
  handle.setPointerCapture?.(event.pointerId)
  const move = (next: PointerEvent) => {
    const delta = (props.horizontal ? next.clientY : next.clientX) - origin
    update(initial + delta * (props.reverse ? -1 : 1))
  }
  const stop = () => {
    handle.removeEventListener('pointermove', move)
    handle.removeEventListener('pointerup', stop)
    handle.removeEventListener('pointercancel', stop)
    handle.removeEventListener('lostpointercapture', stop)
    if (handle.hasPointerCapture?.(event.pointerId)) handle.releasePointerCapture(event.pointerId)
    stopDrag = undefined
  }
  stopDrag = stop
  handle.addEventListener('pointermove', move)
  handle.addEventListener('pointerup', stop)
  handle.addEventListener('pointercancel', stop)
  handle.addEventListener('lostpointercapture', stop)
}

function onKey(event: KeyboardEvent): void {
  const negative = props.horizontal ? 'ArrowUp' : 'ArrowLeft'
  const positive = props.horizontal ? 'ArrowDown' : 'ArrowRight'
  if (![negative, positive, 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  if (event.key === 'Home') update(props.min)
  else if (event.key === 'End') update(props.max)
  else update(props.modelValue + (event.key === positive ? 1 : -1) * (props.reverse ? -1 : 1) * (event.shiftKey ? 30 : 10))
}

onBeforeUnmount(() => stopDrag?.())
</script>

<template>
  <div
    class="pane-resizer"
    :class="{ 'pane-resizer--horizontal': horizontal }"
    role="separator"
    tabindex="0"
    :aria-label="label"
    :aria-controls="controls"
    :aria-orientation="horizontal ? 'horizontal' : 'vertical'"
    :aria-valuenow="modelValue"
    :aria-valuemin="min"
    :aria-valuemax="max"
    :aria-valuetext="`${modelValue} 像素`"
    @pointerdown="start"
    @keydown="onKey"
  />
</template>
