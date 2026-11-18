import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import AiPanel from '../../src/components/AiPanel.vue'
import HomeView from '../../src/components/HomeView.vue'
import { state } from '../../src/store'

const mock = vi.hoisted(() => ({
  aiStatus: vi.fn().mockResolvedValue({enabled:true, chat_configured:true}),
  aiChatSessions: vi.fn().mockResolvedValue({sessions:[]}),
  aiChat: vi.fn(),
}))
vi.mock('../../src/api', () => ({api:mock}))

afterEach(() => { vi.clearAllMocks(); localStorage.clear(); state.tabs = []; state.activePath = '' })

describe('知识库问答', () => {
  it('全库问答不传文件夹限制，并安全渲染流式 Markdown 和引用', async () => {
    mock.aiChat.mockResolvedValue(new Response([
      'data: '+JSON.stringify({type:'delta',content:'**要点** <script>unsafe()</script>'}),
      'data: '+JSON.stringify({type:'done',sources:[{index:1,path:'产品设计/a.md',heading:'章节'}]}),
      '',
    ].join('\n\n')))
    const wrapper = mount(AiPanel, {props:{mode:'rag',home:true}})
    await flushPromises()
    await wrapper.get('textarea').setValue('有哪些设计原则？')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(mock.aiChat).toHaveBeenCalledWith('有哪些设计原则？','rag',undefined,expect.anything())
    expect(wrapper.find('.ai-markdown').html()).toContain('<strong>要点</strong>')
    expect(wrapper.find('.ai-markdown').html()).not.toContain('<script')
    expect(wrapper.find('.ai-source').text()).toContain('a.md')
    expect(wrapper.emitted('busy')).toEqual([[true],[false]])
    wrapper.unmount()
  })
  it('首页忽略旧文件夹偏好，提问灵感只填入草稿，继续阅读保留实际路径', async () => {
    localStorage.setItem('shimo.home.directory', '旧范围')
    state.tabs = [{path:'产品设计/阅读.md',name:'阅读.md',kind:'md',content:'',savedContent:'',etag:null,saveState:'saved',error:''}]
    const wrapper = mount(HomeView)
    await flushPromises()
    expect(localStorage.getItem('shimo.home.directory')).toBeNull()
    expect(wrapper.text()).toContain('整个知识库')
    expect(wrapper.text()).not.toContain('更改范围')
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    await wrapper.get('.home-suggestions button').trigger('click')
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toContain('梳理以下主题')
    expect(mock.aiChat).not.toHaveBeenCalled()
    expect(wrapper.get('.home-note-copy').text()).toContain('产品设计')
    await wrapper.get('.home-opened-list button').trigger('click')
    expect(wrapper.emitted('open')).toEqual([['产品设计/阅读.md']])
    wrapper.unmount()
  })
  it('回答可复制，并可开始新问答后回到输入框', async () => {
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {configurable:true,value:{writeText}})
    mock.aiChat.mockResolvedValue(new Response('data: '+JSON.stringify({type:'delta',content:'**回答**'})+'\n\n'))
    const wrapper = mount(AiPanel, {props:{mode:'rag',home:true},attachTo:document.body})
    try {
      await flushPromises()
      await wrapper.get('textarea').setValue('一个问题')
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      await wrapper.get('[aria-label="复制回答"]').trigger('click')
      await flushPromises()
      expect(writeText).toHaveBeenCalledWith('**回答**')
      expect(wrapper.find('[aria-label="已复制回答"]').exists()).toBe(true)
      await wrapper.get('.ai-conversation-toolbar button').trigger('click')
      expect(wrapper.findAll('.ai-msg')).toHaveLength(0)
      expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('')
      expect(document.activeElement).toBe(wrapper.get('textarea').element)
      expect(wrapper.emitted('activity')?.at(-1)).toEqual([false])
    } finally {
      wrapper.unmount()
      if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
      else Reflect.deleteProperty(navigator, 'clipboard')
    }
  })
  it('未配置模型时提供设置入口并阻止请求', async () => {
    mock.aiStatus.mockResolvedValueOnce({enabled:false,chat_configured:false})
    const wrapper = mount(AiPanel)
    await flushPromises()
    await wrapper.get('textarea').setValue('问题')
    await wrapper.get('form').trigger('submit')
    expect(mock.aiChat).not.toHaveBeenCalled()
    const configure = wrapper.findAll('button').find(button => button.text().includes('配置 AI'))!
    await configure.trigger('click')
    expect(wrapper.emitted('settings')).toEqual([[]])
    wrapper.unmount()
  })
})
