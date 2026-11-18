import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import PaneResizeHandle from '../../src/components/PaneResizeHandle.vue'
import { loadWorkspace, getDeviceId, saveEditorMode, loadEditorMode } from '../../src/workspace'

afterEach(() => { localStorage.clear() })

describe('工作区布局恢复', () => {
  it('旧工作区使用安全默认值，异常宽度受到限制', () => {
    const key = `shimo.workspace.${getDeviceId()}.desktop`
    localStorage.setItem(key, JSON.stringify({tabs:['a.md',123], expanded:null, sidebarWidth:9999, rightWidth:'broken', documentFontSize:1}))
    const restored = loadWorkspace()
    expect(restored?.tabs).toEqual(['a.md'])
    expect(restored?.expanded).toEqual([])
    expect(restored?.sidebarWidth).toBe(360)
    expect(restored?.rightWidth).toBe(304)
    expect(restored?.documentFontSize).toBe(15)
    expect(restored?.rightOpen).toBe(false)
  })
  it('每篇文稿独立恢复阅读模式，且不保存正文', () => {
    saveEditorMode('a.md', 'preview'); saveEditorMode('b.md', 'edit')
    expect(loadEditorMode('a.md')).toBe('preview')
    expect(loadEditorMode('b.md')).toBe('edit')
    expect(loadEditorMode('other.md')).toBeNull()
  })
})

describe('可调整分栏', () => {
  it('支持键盘缩放、反向右栏和范围边界', async () => {
    const wrapper = mount(PaneResizeHandle, {props:{modelValue:304,min:280,max:420,label:'右栏',controls:'right',reverse:true}})
    await wrapper.trigger('keydown',{key:'ArrowLeft'})
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([314])
    await wrapper.trigger('keydown',{key:'Home'})
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([280])
    await wrapper.setProps({modelValue:420})
    await wrapper.trigger('keydown',{key:'ArrowLeft',shiftKey:true})
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([420])
    wrapper.unmount()
  })
})
