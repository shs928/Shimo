/** 仅改变显示名；真实路径、文件名和保存内容保持独立。 */
export function noteLabel(name: string): string {
  return name.replace(/\.md$/i, '')
}
