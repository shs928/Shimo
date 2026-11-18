/**
 * E2E 冒烟：桌面与移动项目串行使用同一套后端状态，但使用各自唯一的测试名和文档名。
 */
import { expect, test, type Browser, type Page } from '@playwright/test'

const PASSWORD = 'e2e-password-123'

test.describe.configure({ mode: 'serial' })

async function authenticate(page: Page, mobile: boolean, url = '/'): Promise<void> {
  await page.goto(url)
  await expect(page.getByRole('heading', { name: '拾墨' })).toBeVisible()

  await page.getByLabel('访问密码').fill(PASSWORD)
  const confirm = page.getByLabel('确认密码')
  if (await confirm.isVisible()) {
    await confirm.fill(PASSWORD)
    await page.getByRole('button', { name: '初始化并进入' }).click()
  } else {
    await page.getByRole('button', { name: '登录', exact: true }).click()
  }

  if (mobile) {
    await expect(page.getByRole('navigation', { name: '移动工作台' })).toBeVisible()
  } else {
    await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible()
  }
}

async function openDirectories(page: Page, mobile: boolean): Promise<void> {
  if (mobile) await page.locator('.notebook-list').getByRole('button', { name: '目录', exact: true }).click()
  await expect(page.locator('aside.sidebar')).toBeVisible()
}

async function verifySharedNote(page: Page, browser: Browser, path: string, title: string, phrase: string): Promise<void> {
  await page.getByRole('button', { name: '分享笔记', exact: true }).click()
  const share = page.getByRole('dialog', { name: '分享笔记' })
  const link = await share.getByRole('textbox', { name: '笔记链接' }).inputValue()
  expect(new URL(link).searchParams.get('note')).toBe(path)
  await page.keyboard.press('Escape')
  await expect(share).not.toBeVisible()

  const context = await browser.newContext()
  try {
    const linked = await context.newPage()
    await authenticate(linked, false, link)
    await expect(linked.locator('.notebook-doc-title').getByRole('heading')).toHaveText(title)
    await expect(linked.locator('.preview-inner')).toContainText(phrase)
  } finally {
    await context.close()
  }
}

async function runSmoke(page: Page, browser: Browser, mobile: boolean, documentName: string): Promise<void> {
  await authenticate(page, mobile)
  const noteList = page.locator('.notebook-list')
  await expect(noteList.getByRole('heading', { name: '最近笔记' })).toBeVisible()
  await openDirectories(page, mobile)
  const sidebar = page.locator('aside.sidebar')
  const folder = documentName + '目录'
  await sidebar.getByLabel('更多文档操作', { exact: true }).click()
  await sidebar.getByRole('button', { name: '新建文件夹' }).click()
  await sidebar.getByPlaceholder('文件夹名').fill(folder)
  await sidebar.getByRole('button', { name: '确定' }).click()
  await sidebar.getByText(folder, { exact: true }).click()
  await expect(noteList.getByRole('heading', { name: folder })).toBeVisible()
  await noteList.getByRole('button', { name: '新建笔记' }).click()
  await sidebar.getByPlaceholder('笔记名（自动补 .md）').fill(documentName)
  await sidebar.getByRole('button', { name: '确定' }).click()
  await expect(page.locator('.cm-content')).toContainText(documentName)
  if (mobile) await expect(noteList).not.toBeVisible()

  const editor = page.locator('.cm-content')
  const phrase = `独特检索词 ${documentName}`
  await editor.click()
  await editor.press('ControlOrMeta+End')
  await page.keyboard.insertText(phrase)
  await expect(page.locator('.workspace-save')).toHaveText(/已保存/, { timeout: 5_000 })

  if (!mobile) {
    await editor.press('Shift+Home')
    await page.getByRole('toolbar', { name: '文本格式' }).getByRole('button', { name: '加粗' }).click()
    await expect(editor).toContainText(`**${phrase}**`)
    await page.getByRole('button', { name: '撤销', exact: true }).click()
    await expect(editor).not.toContainText('**')
    await editor.press('Shift+F10')
    const commands = page.getByRole('menu', { name: '正文操作' })
    await expect(commands.getByRole('menuitem', { name: '纯文本粘贴' })).toBeVisible()
    await commands.getByRole('menuitem', { name: '字数统计' }).click()
    const count = page.getByRole('dialog', { name: '字数统计' })
    await expect(count).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(count).not.toBeVisible()
  }

  if (mobile) await page.getByRole('button', { name: '返回笔记列表' }).click()
  const search = noteList.getByRole('searchbox', { name: '搜索笔记' })
  await search.fill('独特检索词')
  await noteList.getByLabel('仅当前目录').check()
  const row = noteList.locator('.notebook-row').filter({ hasText: documentName })
  await expect(row).toHaveCount(1)
  await expect(row).toContainText(documentName)
  if (mobile) await row.click()
  else {
    await row.click({ button: 'right' })
    const rowMenu = page.getByRole('menu', { name: '笔记列表操作' })
    await rowMenu.getByRole('menuitem', { name: '重命名', exact: true }).click()
    const rename = page.getByRole('dialog', { name: '重命名文稿' })
    await expect(rename.getByRole('textbox', { name: '文稿名' })).toHaveValue(documentName)
    await rename.getByRole('button', { name: '取消' }).click()
    await row.press('Enter')
  }
  await expect(page.getByRole('heading', { name: documentName, exact: true })).toBeVisible()
  if (!mobile) await verifySharedNote(page, browser, `${folder}/${documentName}.md`, documentName, phrase)

  await page.getByLabel('更多文稿操作', { exact: true }).click()
  page.once('dialog', dialog => void dialog.accept())
  await page.getByRole('button', { name: '移入回收站', exact: true }).click()
  await expect(row).toHaveCount(0, { timeout: 5_000 })

  const navigation = page.getByRole('navigation', { name: mobile ? '移动工作台' : '主导航' })
  if (mobile) await navigation.getByText('更多', { exact: true }).click()
  await navigation.getByRole('button', { name: '回收站', exact: true }).click()
  await expect(sidebar.getByText(`${folder}/${documentName}.md`, { exact: true })).toBeVisible()
}

async function runTemplateFlow(page: Page, mobile: boolean, documentName: string): Promise<void> {
  await authenticate(page, mobile)

  if (mobile) {
    await page
      .getByRole('navigation', { name: '移动工作台' })
      .getByText('更多', {exact:true})
      .click()
    await page.getByRole('navigation', {name:'移动工作台'}).getByRole('button', {name:'模板中心',exact:true}).click()
  } else {
    await page
      .getByRole('navigation', { name: '主导航' })
      .getByRole('button', { name: '模板中心' })
      .click()
  }

  await expect(page.getByRole('heading', { name: '模板中心' })).toBeVisible()
  await page.getByRole('button', { name: /会议纪要/ }).click()
  await expect(page.getByRole('heading', { name: '会议纪要', exact: true })).toBeVisible()
  await page.getByRole('button', { name: /使用此模板/ }).click()

  const dialog = page.getByRole('dialog', { name: '使用模板创建文档' })
  await expect(dialog).toBeVisible()
  await dialog.getByLabel('文档名').fill(documentName)
  await dialog.getByRole('treeitem', { name: '知识库根目录', exact: true }).click()
  await dialog.getByRole('button', { name: '创建文档' }).click()

  await expect(page.getByRole('heading', { name: documentName, exact: true })).toBeVisible()
  await expect(page.locator('.cm-content')).toContainText(documentName)
  await expect(page.locator('.cm-content')).toContainText('会议议题')
}

test('[desktop] 初始化、笔记、搜索与回收站', async ({ page, browser }) => {
  await runSmoke(page, browser, false, 'E2E桌面测试')
})

test('[desktop] 从会议模板在根目录创建文档', async ({ page }) => {
  await runTemplateFlow(page, false, 'E2E桌面会议')
})

test('[mobile] 登录、目录抽屉、笔记、搜索与回收站', async ({ page, browser }) => {
  await runSmoke(page, browser, true, 'E2E移动测试')
})

test('[mobile] 从更多菜单的模板入口在根目录创建文档', async ({ page }) => {
  await runTemplateFlow(page, true, 'E2E移动会议')
})
