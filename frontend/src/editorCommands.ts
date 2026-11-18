import { syntaxTree } from '@codemirror/language'
import { EditorSelection, type ChangeSpec, type EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { isolateHistory } from '@codemirror/commands'

export const FONT_FAMILIES = [
  { label: '默认', value: '' },
  { label: '宋体', value: 'SimSun, Songti SC, serif' },
  { label: '黑体', value: 'SimHei, Microsoft YaHei, PingFang SC, sans-serif' },
  { label: '楷体', value: 'KaiTi, Kaiti SC, STKaiti, serif' },
  { label: '等宽', value: 'Cascadia Code, Consolas, Courier New, monospace' },
]

export const INLINE_FORMATS = [
  { id: 'bold', before: '**', after: '**', placeholder: '加粗文字' },
  { id: 'italic', before: '*', after: '*', placeholder: '斜体文字' },
  { id: 'underline', before: '<u>', after: '</u>', placeholder: '下划线文字' },
  { id: 'strike', before: '~~', after: '~~', placeholder: '删除线文字' },
  { id: 'inlineCode', before: '`', after: '`', placeholder: '代码' },
] as const

type InlineFormat = typeof INLINE_FORMATS[number]
type CharacterStyle = 'color' | 'background-color' | 'font-family' | 'font-size'
type InlineStyles = Partial<Record<CharacterStyle, string>>
const spanPattern = /<span style="([^"]*)">([\s\S]*?)<\/span>/gi
const characterProperties = ['color', 'background-color', 'font-family', 'font-size'] as const

export function replaceSelection(view: EditorView, replacement: string): void {
  view.dispatch(view.state.replaceSelection(replacement), {
    scrollIntoView: true,
    annotations: isolateHistory.of('full'),
    userEvent: 'input',
  })
  view.focus()
}

function replaceRange(view: EditorView, from: number, to: number, insert: string, prefix = 0, length = insert.length): void {
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: from + prefix, head: from + prefix + length },
    annotations: isolateHistory.of('full'),
    userEvent: 'input.format',
    scrollIntoView: true,
  })
  view.focus()
}

function surroundingFormat(state: EditorState, format: InlineFormat): { from: number; to: number; inner: string } | null {
  const { from, to } = state.selection.main
  const { before, after } = format
  const selected = state.sliceDoc(from, to)
  const selectedBold = format.id === 'italic' && selected.startsWith('**') && selected.endsWith('**')
  if (!selectedBold && selected.length >= before.length + after.length && selected.startsWith(before) && selected.endsWith(after)) {
    return { from, to, inner: selected.slice(before.length, -after.length) }
  }
  const start = from - before.length
  const end = to + after.length
  const looksBold = (format.id === 'italic' && (state.sliceDoc(Math.max(0, start - 1), from) === '**'
    || state.sliceDoc(to, Math.min(end + 1, state.doc.length)) === '**'))
  if (start >= 0 && end <= state.doc.length && !looksBold && state.sliceDoc(start, from) === before && state.sliceDoc(to, end) === after) {
    return { from: start, to: end, inner: selected }
  }
  return null
}

export function toggleInline(view: EditorView, id: InlineFormat['id']): void {
  const format = INLINE_FORMATS.find((candidate) => candidate.id === id)!
  const existing = surroundingFormat(view.state, format)
  if (existing) {
    replaceRange(view, existing.from, existing.to, existing.inner)
    return
  }
  const { from, to } = view.state.selection.main
  const text = view.state.sliceDoc(from, to) || format.placeholder
  replaceRange(view, from, to, format.before + text + format.after, format.before.length, text.length)
}

function parseStyles(css: string): InlineStyles {
  const values: InlineStyles = {}
  const declarations = css.split(';').map((entry) => entry.trim())
  for (const property of characterProperties) {
    const declaration = declarations.find((entry) => entry.startsWith(`${property}:`))
    if (declaration) values[property] = declaration.slice(property.length + 1).trim()
  }
  return values
}

function spanFor(styles: InlineStyles): string {
  const declarations = Object.entries(styles).filter(([, value]) => value)
  if (!declarations.length) return ''
  const css = declarations.map(([property, value]) => `${property}: ${value}`).join('; ')
  return `<span style="${css}">`
}

function selectionSpan(state: EditorState): { from: number; to: number; text: string; styles: InlineStyles } {
  const { from, to } = state.selection.main
  const text = state.sliceDoc(from, to)
  const styled = Array.from(text.matchAll(spanPattern)).find((match) => match[0] === text)
  if (styled) return { from, to, text: styled[2], styles: parseStyles(styled[1]) }
  const start = state.doc.lineAt(from).from
  const line = state.sliceDoc(start, state.doc.lineAt(to).to)
  for (const match of line.matchAll(spanPattern)) {
    const wrapperStart = start + match.index!
    const wrapperEnd = wrapperStart + match[0].length
    if (wrapperStart + match[0].indexOf('>') + 1 === from && wrapperEnd - '</span>'.length === to) {
      return { from: wrapperStart, to: wrapperEnd, text: match[2], styles: parseStyles(match[1]) }
    }
  }
  return { from, to, text, styles: {} }
}

export function applyCharacterStyle(view: EditorView, property: CharacterStyle, value: string): void {
  const span = selectionSpan(view.state)
  if (!value && !span.styles[property]) return
  const wrapper = spanFor({ ...span.styles, [property]: value })
  const text = span.text || '文字'
  replaceRange(view, span.from, span.to, wrapper ? `${wrapper}${text}</span>` : text, wrapper.length, text.length)
}

export type FormatSample = { styles: InlineStyles; formats: InlineFormat[] }

export function sampleFormat(state: EditorState): FormatSample {
  const { from, to } = state.selection.main
  const line = state.doc.lineAt(from)
  let styles = selectionSpan(state).styles
  for (const match of line.text.matchAll(spanPattern)) {
    const open = line.from + match.index! + match[0].indexOf('>') + 1
    if (open <= from && to <= open + match[2].length) styles = { ...styles, ...parseStyles(match[1]) }
  }
  const nodes = new Set<string>()
  for (let node = syntaxTree(state).resolveInner(from, 1); node && to <= node.to; node = node.parent!) {
    nodes.add(node.name)
  }
  const formats = INLINE_FORMATS.filter((format) => {
    switch (format.id) {
      case 'bold': return nodes.has('StrongEmphasis') || !!surroundingFormat(state, format)
      case 'italic': return nodes.has('Emphasis') || !!surroundingFormat(state, format)
      case 'strike': return nodes.has('Strikethrough') || !!surroundingFormat(state, format)
      case 'underline': {
        const before = line.text.lastIndexOf(format.before, from - line.from)
        const after = line.text.indexOf(format.after, Math.max(before + format.before.length, to - line.from))
        return before >= 0 && before + format.before.length <= from - line.from && after >= to - line.from
      }
      default: return false
    }
  })
  return { styles, formats }
}

function stripInline(text: string): string {
  return text.split(/(`+[^`\n]+`+)/g).map((part, index) => {
    if (index % 2) return part
    return part
      .replace(spanPattern, '$2')
      .replace(/<(u|b|i|strong|em|s|del|mark)>([^\n]*?)<\/\1>/gi, '$2')
      .replace(/(\*\*|__|~~)([^\n]*?)\1/g, '$2')
      .replace(/(?<!\w)(\*|_)(?!\s)([^\n]*?\S)\1(?!\w)/g, '$2')
  }).join('')
}

export function clearInlineFormat(view: EditorView): void {
  const span = selectionSpan(view.state)
  if (!span.text) return
  const { from, to } = view.state.selection.main
  const exact = INLINE_FORMATS.filter((format) => format.id !== 'inlineCode')
    .flatMap((format) => {
      const match = surroundingFormat(view.state, format)
      return match && match.from < from && match.to > to ? [match] : []
    }).sort((a, b) => a.from - b.from)[0]
  replaceRange(view, exact?.from ?? span.from, exact?.to ?? span.to, stripInline(exact?.inner ?? span.text))
}

export function paintFormat(view: EditorView, sample: FormatSample): void {
  if (view.state.selection.main.empty) return
  const span = selectionSpan(view.state)
  let text = stripInline(span.text)
  for (const format of sample.formats) text = format.before + text + format.after
  const wrapper = spanFor(sample.styles)
  replaceRange(view, span.from, span.to, wrapper ? `${wrapper}${text}</span>` : text)
}

function lineRange(state: EditorState): { first: number; last: number } {
  const { from, to } = state.selection.main
  return { first: state.doc.lineAt(from).number, last: state.doc.lineAt(to > from ? to - 1 : to).number }
}

function changeLines(view: EditorView, transform: (text: string, index: number) => string): void {
  const { first, last } = lineRange(view.state)
  const changes: ChangeSpec[] = []
  for (let number = first; number <= last; number++) {
    const line = view.state.doc.line(number)
    const replacement = transform(line.text, number - first)
    if (replacement !== line.text) changes.push({ from: line.from, to: line.to, insert: replacement })
  }
  if (changes.length) view.dispatch({ changes, annotations: isolateHistory.of('full'), userEvent: 'input.format', scrollIntoView: true })
  view.focus()
}

export function setHeading(view: EditorView, level: number): void {
  changeLines(view, (line) => {
    const body = line.replace(/^ {0,3}#{1,6}[ \t]+/, '')
    return level === 0 ? body : `${'#'.repeat(level)} ${body}`
  })
}

export function toggleList(view: EditorView, kind: 'bullet' | 'number' | 'task' | 'quote'): void {
  const prefix = kind === 'number'
    ? /^(\s*)\d+[.)] /
    : kind === 'task'
      ? /^(\s*)[-+*] \[[ xX]\] /
      : kind === 'quote' ? /^(\s*)> / : /^(\s*)[-+*] (?!\[[ xX]\] )/
  const first = view.state.doc.line(lineRange(view.state).first).text
  const remove = prefix.test(first)
  changeLines(view, (line, index) => {
    if (remove) return line.replace(prefix, '$1')
    const [, space, content] = /^(\s*)(.*)$/.exec(line)!
    const body = kind === 'quote' ? content : content.replace(/^(?:[-+*]|\d+[.)]) (?:\[[ xX]\] )?/, '')
    const mark = kind === 'number' ? `${index + 1}. ` : kind === 'task' ? '- [ ] ' : kind === 'quote' ? '> ' : '- '
    return space + mark + body
  })
}

export function indentLines(view: EditorView, more: boolean): void {
  changeLines(view, (line) => more ? `  ${line}` : line.replace(/^(?: {1,2}|\t)/, ''))
}

export function styleParagraph(view: EditorView, property: 'text-align' | 'line-height', value: string): void {
  const { first, last } = lineRange(view.state)
  const start = view.state.doc.line(first).from
  const end = view.state.doc.line(last).to
  const text = view.state.sliceDoc(start, end)
  const preceding = first > 2 ? view.state.doc.line(first - 2) : null
  const following = last + 2 <= view.state.doc.lines ? view.state.doc.line(last + 2) : null
  const wrapper = /^<div style="((?:(?:text-align|line-height): [\w.-]+;? ?)+)">$/.exec(preceding?.text ?? '')
  if (preceding && following?.text === '</div>' && wrapper && !view.state.doc.line(first - 1).text && !view.state.doc.line(last + 1).text) {
    const declarations = wrapper[1].split(';').map((item) => item.trim()).filter((item) => item && !item.startsWith(`${property}:`))
    declarations.push(`${property}: ${value}`)
    const opening = `<div style="${declarations.join('; ')}">\n\n`
    replaceRange(view, preceding.from, following.to, `${opening}${text}\n\n</div>`, opening.length, text.length)
    return
  }
  const opening = `<div style="${property}: ${value}">\n\n`
  replaceRange(view, start, end, text ? `${opening}${text}\n\n</div>` : `${opening}段落\n\n</div>`, opening.length, text.length || 2)
}

export function insertBlock(view: EditorView, source: string): void {
  const { from, to } = view.state.selection.main
  const prefix = from > 0 && !view.state.sliceDoc(Math.max(0, from - 2), from).endsWith('\n\n') ? '\n\n' : ''
  const suffix = to < view.state.doc.length ? '\n\n' : '\n'
  replaceSelection(view, prefix + source + suffix)
}

export function selectDocument(view: EditorView): void {
  view.dispatch({ selection: EditorSelection.range(0, view.state.doc.length) })
  view.focus()
}

export function markdownBlock(state: EditorState, type: 'FencedCode' | 'Table') {
  let node = syntaxTree(state).resolveInner(state.selection.main.head, -1)
  while (node.parent && node.name !== type) node = node.parent
  return node.name === type ? node : null
}
