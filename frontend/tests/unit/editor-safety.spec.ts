import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import EditorView from '../../src/components/EditorView.vue'
import { EditorView as CodeMirrorView } from '@codemirror/view'
import { state } from '../../src/store'
import { api } from '../../src/api'

beforeEach(() => {
  localStorage.clear()
  state.tabs = [{path:'test.md',name:'test.md',kind:'md',content:'# 本地修改',savedContent:'# 原始内容',etag:'old',saveState:'dirty',error:''}]
  state.activePath = 'test.md'
})
afterEach(() => { vi.useRealTimers(); if (vi.isMockFunction(api.saveFile)) vi.mocked(api.saveFile).mockRestore(); state.tabs = []; state.activePath = '' })

describe('文稿保存边界', () => {
  it('源码输入停止后自动保存最新内容并更新保存状态', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    state.tabs[0].initialMode = 'edit'
    state.tabs[0].content = state.tabs[0].savedContent = '# 原始内容'
    state.tabs[0].saveState = 'saved'
    const save = vi.spyOn(api, 'saveFile').mockImplementation(async (path, content) => ({
      path, content, etag: 'saved-etag', mtime_ns: 0, size: 30, bom: false, newline: '\n',
    }))
    const wrapper = mount(EditorView, {props:{tabPath:'test.md'}})
    try {
      const content = wrapper.get('.cm-content').element as HTMLElement
      const editor = CodeMirrorView.findFromDOM(content)!
      editor.dispatch({changes:{from:editor.state.doc.length,insert:'\n\n墨迹回声'}})
      expect(state.tabs[0].saveState).toBe('dirty')
      await vi.advanceTimersByTimeAsync(1199)
      expect(save).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(save).toHaveBeenCalledWith('test.md', '# 原始内容\n\n墨迹回声', 'old')
      expect(state.tabs[0].saveState).toBe('saved')
      expect(state.tabs[0].etag).toBe('saved-etag')
    } finally {
      state.tabs[0].saveState = 'saved'
      wrapper.unmount()
    }
  })
  it('冲突状态不会因切换阅读或 flushSave 被清除或自动覆盖磁盘', async () => {
    state.tabs[0].saveState = 'conflict'
    const save = vi.spyOn(api, 'saveFile')
    const wrapper = mount(EditorView, {props:{tabPath:'test.md'}})
    const handle = wrapper.vm as unknown as {flushSave:()=>Promise<boolean>}
    expect(await handle.flushSave()).toBe(false)
    expect(state.tabs[0].saveState).toBe('conflict')
    expect(wrapper.text()).toContain('比较版本')
    expect(save).not.toHaveBeenCalled()
    wrapper.unmount()
  })
  it('保存进行中新增的内容不会被较早的服务端响应覆盖', async () => {
    let finish!: (value: Awaited<ReturnType<typeof api.saveFile>>) => void
    const save = vi.spyOn(api, 'saveFile').mockImplementationOnce(() => new Promise(resolve => {finish=resolve}))
    const wrapper = mount(EditorView, {props:{tabPath:'test.md'}})
    const handle = wrapper.vm as unknown as {flushSave:()=>Promise<boolean>}
    const pending = handle.flushSave()
    await flushPromises()
    state.tabs[0].content = '# 保存期间继续输入'
    finish({path:'test.md',content:'# 本地修改',etag:'new',mtime_ns:0,size:10,bom:false,newline:'\n'})
    await pending
    expect(state.tabs[0].content).toBe('# 保存期间继续输入')
    expect(state.tabs[0].savedContent).toBe('# 本地修改')
    expect(state.tabs[0].saveState).toBe('dirty')
    expect(save).toHaveBeenCalledTimes(1)
    // Mark the test's in-memory buffer settled so teardown does not initiate a new save.
    state.tabs[0].savedContent = state.tabs[0].content
    state.tabs[0].saveState = 'saved'
    wrapper.unmount()
  })
})
