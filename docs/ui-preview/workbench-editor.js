'use strict';

// Local interaction model for the planning wireframe. All edits belong to a demo note.
const paper = byId('reading');
const popup = byId('commandPopup');
const format = byId('format');
const actionDialog = byId('actionDialog');
const histories = new WeakMap();
let bookmark = null;
let brush = null;
let returnFocus = null;
let searchOffset = -1;
let localCommand = false;

function status(text) { byId('feedback').textContent = text; }
function resetEditorUI() {
  bookmark = null;
  brush = null;
  searchOffset = -1;
  byId('findbar').hidden = true;
  byId('needle').value = '';
  byId('found').textContent = '';
  popup.hidden = true;
  status('');
}
function rangeInPaper() {
  const selection = window.getSelection();
  if (!selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  return paper.contains(range.commonAncestorContainer) ? range : null;
}
function rememberSelection() {
  const range = rangeInPaper();
  if (range) bookmark = range.cloneRange();
}
function restoreSelection() {
  paper.focus({preventScroll:true});
  const range = bookmark && paper.contains(bookmark.commonAncestorContainer) ? bookmark : document.createRange();
  if (range !== bookmark) { range.selectNodeContents(paper); range.collapse(false); }
  const selection = window.getSelection();
  selection.removeAllRanges(); selection.addRange(range);
  return range;
}
document.addEventListener('selectionchange', rememberSelection);
function historyForNote() {
  if (!histories.has(current)) histories.set(current,{undo:[],redo:[]});
  return histories.get(current);
}
function rememberPrevious(html) {
  const history = historyForNote();
  if (history.undo.at(-1) !== html) history.undo.push(html);
  if (history.undo.length > 120) history.undo.shift();
  history.redo.length = 0;
}
function syncNote() {
  current.rich = paper.innerHTML; current.body = paper.innerText;
  current.dirty = true; markUpdated(); renderList(); byId('meta').textContent='本页有修改';
}
function change(action) {
  if (!editing) return;
  restoreSelection();
  const before = paper.innerHTML;
  localCommand = true;
  try { action(); } finally { localCommand = false; }
  if(before !== paper.innerHTML) { rememberPrevious(before); syncNote(); }
  rememberSelection();
}
function command(name,value) { change(()=>document.execCommand(name,false,value)); }
function travel(direction) {
  const history = historyForNote(), source = history[direction];
  if (!source.length) { status(direction==='undo'?'已到最早修改':'已到最新修改'); return; }
  history[direction==='undo'?'redo':'undo'].push(paper.innerHTML);
  paper.innerHTML=source.pop(); bookmark=null; restoreSelection(); syncNote();
}
paper.addEventListener('beforeinput',event=>{
  if(localCommand) return;
  if(event.inputType==='historyUndo'||event.inputType==='historyRedo'){
    event.preventDefault(); travel(event.inputType==='historyUndo'?'undo':'redo'); return;
  }
  rememberPrevious(paper.innerHTML);
});
paper.addEventListener('input',()=>{if(!localCommand) syncNote();});
paper.addEventListener('paste',event=>{
  if (!editing) return;
  event.preventDefault(); rememberSelection(); command('insertText',event.clipboardData.getData('text/plain'));
});
paper.addEventListener('dragover',event=>event.preventDefault());
paper.addEventListener('drop',event=>{event.preventDefault(); status('请通过“插入”选择本地图片或附件。');});
function undoShortcut(event) {
  if (!editing || !(event.ctrlKey||event.metaKey) || event.altKey) return;
  const key=event.key.toLowerCase();
  if (key==='z'||key==='y') { event.preventDefault(); travel(key==='y'||event.shiftKey?'redo':'undo'); }
}
paper.addEventListener('keydown',undoShortcut);

function ask(title,detail,initial,accept,caption='应用') {
  const originalNote=current, originalRange=bookmark?.cloneRange();
  byId('actionTitle').textContent=title; byId('actionDetail').textContent=detail;
  const field=byId('actionValue'); field.hidden=initial===null; field.value=initial??'';
  byId('actionOk').hidden=!accept; byId('actionOk').textContent=caption;
  actionDialog.returnValue='';
  actionDialog.querySelector('form').onsubmit=event=>{
    event.preventDefault();
    const confirmed=event.submitter?.value==='ok';
    actionDialog.close(confirmed?'ok':'cancel');
    if(confirmed && accept && current===originalNote){bookmark=originalRange;accept(field.value);}
  };
  actionDialog.showModal();
  if(initial!==null){field.focus(); field.select();}
}
function info(title,detail){ask(title,detail,null,null);}
function button(label,handler,title=label) {
  const element=make('button',label); element.type='button'; element.title=title; element.setAttribute('aria-label',title);
  element.onpointerdown=event=>{if(event.button===0){rememberSelection(); event.preventDefault();}};
  element.onclick=handler; return element;
}
function openMenu(items,x,y,opener=paper) {
  rememberSelection(); returnFocus=opener; popup.replaceChildren();
  for(const [label,action] of items){
    const item=button(label,()=>{popup.hidden=true; action();});
    item.setAttribute('role','menuitem'); popup.append(item);
  }
  popup.hidden=false;
  popup.style.left=Math.max(4,Math.min(x,innerWidth-popup.offsetWidth-5))+'px';
  popup.style.top=Math.max(4,Math.min(y,innerHeight-popup.offsetHeight-5))+'px';
  popup.firstElementChild?.focus({preventScroll:true});
}
function anchorMenu(element,items){
  const bounds=element.getBoundingClientRect(); openMenu(items,bounds.left,bounds.bottom+3,element);
}
function closeMenu(){ popup.hidden=true; returnFocus?.focus({preventScroll:true}); }
document.addEventListener('pointerdown',e=>{if(!popup.contains(e.target)) popup.hidden=true;});
popup.onkeydown=event=>{
  const items=Array.from(popup.children), index=items.indexOf(document.activeElement);
  if(event.key==='Escape'){event.preventDefault();closeMenu();}
  if(event.key==='Tab'){popup.hidden=true;}
  if(event.key==='ArrowDown'||event.key==='ArrowUp'){
    event.preventDefault(); items[(index+(event.key==='ArrowDown'?1:-1)+items.length)%items.length].focus();
  }
};
function selectTool(title,choices,run) {
  const select=document.createElement('select'); select.setAttribute('aria-label',title); select.title=title;
  select.add(new Option(title,'',true,true)); select.options[0].disabled=true;
  for(const [label,value] of choices) select.add(new Option(label,value));
  select.onpointerdown=rememberSelection;
  select.onchange=()=>{run(select.value); select.selectedIndex=0;};
  format.append(select);
}
function addTool(label,run,title){const element=button(label,run,title);format.append(element);return element;}
function menuTool(label,items){const element=addTool(label,()=>anchorMenu(element,items));return element;}
function sizeSelection(value) {
  change(()=>{
    document.execCommand('fontSize',false,'7');
    for(const el of paper.querySelectorAll('font[size="7"]')){el.removeAttribute('size');el.style.fontSize=value+'px';}
  });
}
function colorTool(label,cmd,initial) {
  const picker=document.createElement('input'); picker.type='color';picker.className='ink'; picker.value=initial;
  picker.setAttribute('aria-label',label); picker.title=label; picker.onpointerdown=rememberSelection;
  picker.onchange=()=>command(cmd,picker.value); format.append(picker);
}
function stripFormat(){
  change(()=>{document.execCommand('removeFormat');document.execCommand('unlink');});
}
function useBrush(){
  const range=restoreSelection(); const node=range.startContainer;
  const el=node.nodeType===Node.ELEMENT_NODE?node:node.parentElement;
  const style=getComputedStyle(el); brush={bold:Number(style.fontWeight)>=600,italic:style.fontStyle==='italic',
    underline:style.textDecorationLine.includes('underline'),strikeThrough:style.textDecorationLine.includes('line-through'),
    foreColor:style.color,fontName:style.fontFamily,fontSize:parseFloat(style.fontSize),hiliteColor:style.backgroundColor};
  status('格式刷已取样，请选中要套用的文字。Esc 取消。');
}
paper.addEventListener('mouseup',()=>{
  const range=rangeInPaper();
  if(!brush || !range || range.collapsed || !editing) return;
  const source=brush;brush=null;rememberSelection();
  change(()=>{
    for(const name of ['bold','italic','underline','strikeThrough']){
      if(document.queryCommandState(name)!==source[name])document.execCommand(name);
    }
    for(const name of ['foreColor','fontName','hiliteColor'])document.execCommand(name,false,source[name]);
    document.execCommand('fontSize',false,'7');
    for(const font of paper.querySelectorAll('font[size="7"]')){font.removeAttribute('size');font.style.fontSize=source.fontSize+'px';}
  });
  status('已套用文字格式');
});
function insertNode(node) {
  change(()=>{
    const range=window.getSelection().getRangeAt(0);range.deleteContents();range.insertNode(node);
    range.setStartAfter(node);range.collapse(true);
    const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
  });
}
function linkInput() {
  const label=restoreSelection().toString();
  ask('插入链接','输入网页地址。选中的文字将作为链接名称。','https://',raw=>{
    let url;try{url=new URL(raw);}catch{status('请输入完整的网址。');return;}
    if(!['http:','https:','mailto:'].includes(url.protocol)){status('支持网页和邮件地址。');return;}
    const a=make('a',label||raw);a.href=url.href;a.rel='noopener noreferrer';insertNode(a);
  });
}
function fileInput(image) {
  const input=document.createElement('input');input.type='file';if(image)input.accept='image/png,image/jpeg,image/gif,image/webp';
  const target=current, position=bookmark?.cloneRange();
  input.onchange=async()=>{
    const file=input.files[0];if(!file)return;
    if(image&&!['image/png','image/jpeg','image/gif','image/webp'].includes(file.type)){status('请选择 PNG、JPEG、GIF 或 WebP 图片。');return;}
    const reader=new FileReader();reader.onload=()=>{
      if(current!==target || !editing)return;
      bookmark=position;
      const node=document.createElement(image?'img':'a');
      if(image){node.alt=file.name;node.src=reader.result;}else{node.textContent=file.name;node.href=reader.result;node.download=file.name;}
      insertNode(node);
    };reader.readAsDataURL(file);
  };input.click();
}
function diagram(label,example) {
  ask(label,'线框保存可重编的源码。图形画布和渲染器列入正式版交付。',example,value=>{
    const block=make('pre',value);block.dataset.diagram=label;block.title=label;insertNode(block);
  },'插入源码');
}
function table() {
  const el=document.createElement('table');
  for(let r=0;r<3;r++){const row=el.insertRow();for(let c=0;c<2;c++)row.insertCell().textContent=r===0?'列 '+(c+1):'内容';}
  insertNode(el);
}
function checklist() { const p=make('p','');const cb=document.createElement('input');cb.type='checkbox';p.append(cb,' 待办事项');insertNode(p); }
paper.addEventListener('click',event=>{
  if(!editing && event.target.matches('input[type=checkbox]'))event.preventDefault();
});
paper.addEventListener('change',event=>{
  if(event.target.matches('input[type=checkbox]')){
    rememberPrevious(paper.innerHTML); event.target.toggleAttribute('checked',event.target.checked);syncNote();
  }
});
const inserts=[
  ['图片',()=>fileInput(true)],['表格',table],['AI 助手',()=>byId('openAgent').click()],
  ['Emoji',()=>ask('插入表情','选择或输入一个表情。','🙂',v=>command('insertText',v))],
  ['链接',linkInput],['代码块',()=>insertNode(make('pre',restoreSelection().toString()||'代码'))],
  ['代码绘图',()=>diagram('代码绘图','flowchart LR\n  A --> B')],['水平线',()=>insertNode(document.createElement('hr'))],
  ['引用',()=>command('formatBlock','blockquote')],['附件',()=>fileInput(false)],
  ['高亮块',()=>{const el=make('blockquote',restoreSelection().toString()||'重点');el.style.backgroundColor='#fff2bb';insertNode(el);}],
  ['脑图',()=>diagram('脑图','mindmap\n  root((中心主题))\n    分支')],
  ['流程图',()=>diagram('流程图','flowchart TD\n  开始 --> 结束')],
  ['白板',()=>info('白板','正式版支持绘制、再次编辑和保存画布附件。此线框用于核对入口。')],
  ['第三方内容',linkInput]
];
addTool('↶',()=>travel('undo'),'撤销'); addTool('↷',()=>travel('redo'),'重做');
addTool('格式刷',useBrush);addTool('清除',stripFormat,'清除格式');menuTool('插入 ▾',inserts);
selectTool('段落',[['正文','p'],...[1,2,3,4,5,6].map(n=>['标题 '+n,'h'+n])],v=>command('formatBlock',v));
selectTool('字体',[['默认字体','sans-serif'],['宋体','SimSun'],['微软雅黑','Microsoft YaHei'],['等宽','monospace']],v=>command('fontName',v));
selectTool('字号',[12,14,16,18,20,24,28,32,36,48].map(n=>[n+' px',String(n)]),sizeSelection);
for(const [label,name,title] of [['B','bold','加粗'],['I','italic','斜体'],['U','underline','下划线'],['S','strikeThrough','删除线']]){
  const el=addTool(label,()=>command(name),title);
  if(name==='bold')el.style.fontWeight='bold';if(name==='italic')el.style.fontStyle='italic';
  if(name==='underline'||name==='strikeThrough')el.style.textDecoration=name==='underline'?'underline':'line-through';
}
colorTool('文字颜色','foreColor','#285d4e');colorTool('文字高亮','hiliteColor','#ffe294');
addTool('AI',()=>byId('openAgent').click(),'AI 助手');addTool('☑',checklist,'待办列表');
addTool('• 列表',()=>command('insertUnorderedList'),'无序列表');addTool('1. 列表',()=>command('insertOrderedList'),'有序列表');
selectTool('对齐',[['左对齐','justifyLeft'],['居中','justifyCenter'],['右对齐','justifyRight'],['两端对齐','justifyFull']],v=>command(v));
menuTool('更多格式 ▾',[
  ['增加缩进',()=>command('indent')],['减少缩进',()=>command('outdent')],
  ...[1.2,1.5,1.8,2].map(n=>[n+' 倍行距',()=>change(()=>{
    const range=rangeInPaper();const blocks=[...paper.querySelectorAll('p,h1,h2,h3,h4,h5,h6,div,li,pre,blockquote')].filter(el=>range.intersectsNode(el));
    if(!blocks.length){document.execCommand('formatBlock',false,'p');const el=rangeInPaper()?.startContainer; (el?.parentElement?.closest('p')||paper.querySelector('p'))?.style.setProperty('line-height',String(n));}
    else for(const el of blocks)el.style.lineHeight=String(n);
  })]),['字数统计',statistics]
]);
function statistics() {
  const content=paper.innerText, selected=bookmark?.toString()||'';
  const count=text=>[...text.replace(/\s/gu,'')].length;
  info('字数统计','全文 '+count(content)+' 字，当前选区 '+count(selected)+' 字（不含空白）。');
}
function selectAll(){ const range=document.createRange();range.selectNodeContents(paper);bookmark=range;restoreSelection(); }
async function copySelection(cut=false){
  const range=restoreSelection(), text=range.toString(), note=current, before=paper.innerHTML;
  if(!text)return;
  let copied=false;
  try{copied=document.execCommand('copy');}catch{}
  if(!copied){try{await navigator.clipboard.writeText(text);copied=true;}catch{}}
  if(!copied){status('请用 Ctrl+C 或系统复制命令复制选区。');return;}
  if(cut && note===current && before===paper.innerHTML){bookmark=range;change(()=>range.deleteContents());}
  status(cut?'已剪切选区':'已复制选区');
}
function plainPaste(){
  ask('纯文本粘贴','将剪贴板内容粘到这里，确认后插入原光标位置。','',v=>command('insertText',v),'粘贴');
}
function objectActions(node){
  const tableCell=node?.closest('td,th');
  if(tableCell){
    const row=tableCell.parentElement, table=row.closest('table'), index=tableCell.cellIndex;
    return [
      ['在下方插入一行',()=>change(()=>{const added=table.insertRow(row.rowIndex+1); for(let i=0;i<row.cells.length;i++)added.insertCell().append(document.createElement('br'));})],
      ['在右侧插入一列',()=>change(()=>{for(const r of table.rows)r.insertCell(index+1).append(document.createElement('br'));})],
      ['删除当前行',()=>change(()=>{if(table.rows.length===1)table.remove();else row.remove();})],
      ['删除当前列',()=>change(()=>{if(row.cells.length===1)table.remove();else for(const r of table.rows)r.deleteCell(index);})]
    ];
  }
  const code=node?.closest('pre');
  if(code){
    return [
      ['复制整块代码',()=>{const r=document.createRange();r.selectNodeContents(code);bookmark=r;copySelection();}],
      ['代码语言',()=>ask('代码语言','填写代码块语言，例如 Python、SQL 或 Plain Text。',code.dataset.language||'Plain Text',value=>change(()=>{code.dataset.language=value;code.title=value;}))],
      ['切换代码主题',()=>change(()=>{const dark=code.dataset.theme!=='dark';code.dataset.theme=dark?'dark':'light';code.style.backgroundColor=dark?'#26342d':'#eff3ed';code.style.color=dark?'#f2f6f2':'#25322c';})],
      ['切换自动换行',()=>change(()=>{code.style.whiteSpace=code.style.whiteSpace==='pre'?'pre-wrap':'pre';code.style.overflowX='auto';})]
    ];
  }
  const link=node?.closest('a');
  if(link && !link.hasAttribute('download')){
    return [['编辑链接',()=>{const r=document.createRange();r.selectNode(link);bookmark=r;linkInput();}],
      ['取消链接',()=>change(()=>link.replaceWith(...link.childNodes))]];
  }
  if(node?.matches('img'))return [['调整图片宽度',()=>ask('图片宽度','输入 10 到 100 之间的百分比。',node.style.width.replace('%','')||'100',v=>{
    const size=Number(v);if(!Number.isFinite(size)||size<10||size>100){status('宽度应在 10% 到 100% 之间。');return;}
    change(()=>{node.style.width=size+'%';});
  })],['移除图片',()=>change(()=>node.remove())]];
  return [];
}
function contextual(x,y,target) {
  rememberSelection();
  const range=bookmark, selected=Boolean(range&&!range.collapsed);
  const actions=[];
  if(selected && editing)actions.push(['剪切',()=>copySelection(true)]);
  if(selected)actions.push(['复制',()=>copySelection()]);
  if(editing)actions.push(['纯文本粘贴',plainPaste]);
  actions.push(['全选',selectAll],['字数统计',statistics]);
  if(editing)actions.push(['删除',()=>change(()=>{
    const r=rangeInPaper();
    if(!r.collapsed){r.deleteContents();return;}
    const node=r.startContainer.nodeType===1?r.startContainer:r.startContainer.parentElement;
    const block=node.closest('pre,p,h1,h2,h3,h4,h5,h6,li,blockquote,td,div');
    if(block && block!==paper && paper.contains(block))block.remove();
  })]);
  if(editing)actions.push(...objectActions(target));
  openMenu(actions,x,y);
}
paper.oncontextmenu=event=>{
  event.preventDefault();
  const active=rangeInPaper();
  const point=document.caretRangeFromPoint?.(event.clientX,event.clientY);
  if(point && paper.contains(point.startContainer) && (!active || active.collapsed || !active.isPointInRange(point.startContainer,point.startOffset))){
    bookmark=point;restoreSelection();
  }
  contextual(event.clientX,event.clientY,event.target);
};
paper.addEventListener('keydown',event=>{
  if(event.key==='Escape'){brush=null;status('');}
  if(event.key==='ContextMenu'||(event.shiftKey&&event.key==='F10')){
    event.preventDefault();const rect=rangeInPaper()?.getBoundingClientRect()||paper.getBoundingClientRect();
    const n=rangeInPaper()?.startContainer;
    contextual(rect.left,rect.bottom,n?.nodeType===1?n:n?.parentElement);
  }
});
function download(name,blob){
  const anchor=document.createElement('a');const url=URL.createObjectURL(blob);
  anchor.href=url;anchor.download=name;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function saveCopy(){
  const doc=document.implementation.createHTMLDocument(current.title);
  doc.documentElement.lang='zh-CN';doc.head.prepend(doc.createElement('meta'));doc.head.firstChild.charset='utf-8';
  doc.body.append(make('h1',current.title));
  const copy=paper.cloneNode(true);copy.removeAttribute('contenteditable');copy.removeAttribute('id');doc.body.append(copy);
  download(current.title+'.html',new Blob(['<!doctype html>'+doc.documentElement.outerHTML],{type:'text/html;charset=utf-8'}));
  current.dirty=false;byId('meta').textContent='已导出本地副本';status('已生成可独立打开的 HTML 副本。');
}
byId('save').onclick=saveCopy;
byId('share').onclick=()=>ask('分享笔记','可复制以下纯文本，或用“保存”下载含格式的副本交给读者。',current.title+'\n\n'+paper.innerText,null);
function startFind(){byId('findbar').hidden=false;byId('needle').focus();byId('needle').select();}
function findMatch(direction){
  const needle=byId('needle').value.toLocaleLowerCase(); if(!needle)return;
  const walker=document.createTreeWalker(paper,NodeFilter.SHOW_TEXT);const matches=[];
  while(walker.nextNode()){
    const node=walker.currentNode,haystack=node.data.toLocaleLowerCase();let offset=0,index;
    while((index=haystack.indexOf(needle,offset))!==-1){matches.push([node,index]);offset=index+needle.length;}
  }
  if(!matches.length){byId('found').textContent='没有匹配';return;}
  if(searchOffset<0)searchOffset=direction>0?0:matches.length-1;
  else searchOffset=(searchOffset+direction+matches.length)%matches.length;
  const i=searchOffset,[node,offset]=matches[i],range=document.createRange();
  range.setStart(node,offset);range.setEnd(node,offset+needle.length);bookmark=range;restoreSelection();node.parentElement.scrollIntoView({block:'nearest'});
  byId('found').textContent=(i+1)+' / '+matches.length;
}
byId('find').onclick=startFind;byId('findNext').onclick=()=>findMatch(1);byId('findPrev').onclick=()=>findMatch(-1);
byId('needle').oninput=()=>{searchOffset=-1;byId('found').textContent='';};
byId('needle').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();findMatch(e.shiftKey?-1:1);}};
byId('findClose').onclick=()=>{byId('findbar').hidden=true;paper.focus();};
const plannedDocs={
  '设为自定义模板':'保存文稿结构和模板变量，之后可在新建笔记时选用。',
  '转为在线笔记':'正式版生成可撤回的在线副本，发布前选择可见范围。',
  '历史版本':'正式版显示保存时间、差异并允许恢复指定版本。',
  '阅读密码':'在线只读分享支持设置、更新及移除阅读密码。',
  '文本校对':'由已配置的 Agent 标记问题并逐项审阅建议。',
  '导出为 Word':'正式版生成 .docx，保留标题、文字样式、列表、图表说明和附件链接。',
  '翻译':'选择目标语言后预览译文，可创建译文副本。',
  '删除':'正式版把整篇笔记移入回收站，可从回收站恢复。'
};
function planItem(label){return [label,()=>info(label,'正式版规划 · '+plannedDocs[label])];}
function toggleNote(key,on,off){current[key]=!current[key];status(current[key]?on:off);renderList();}
function documentMenu(){
  const items=[
    planItem('设为自定义模板'),['标签',()=>ask('笔记标签','用逗号分隔标签。',current.tags||'',v=>{current.tags=v;status('已更新标签');})],
    ...['转为在线笔记','历史版本','阅读密码'].map(planItem),
    ['移动到',()=>anchorMenu(byId('docMenu'),folders.map(name=>[name,()=>{current.folder=folder=name;render();status('已移动到'+name);}] ))],
    ['打开所在文件夹',()=>{folder=current.folder;byId('search').value='';render();view('list');}],
    [current.pinned?'取消置顶':'置顶',()=>toggleNote('pinned','已置顶','已取消置顶')],
    [current.star?'取消加星':'加星',()=>toggleNote('star','已加星','已取消加星')],
    ['演示模式',()=>{paper.parentElement.requestFullscreen?.().catch(()=>status('此浏览器未允许全屏。'));}],
    ['文件信息',()=>info('文件信息',current.folder+' / '+current.title+' · '+current.date+'更新'+(current.tags?' · '+current.tags:''))],
    ...['文本校对','导出为 Word','翻译'].map(planItem),['打印',()=>window.print()],planItem('删除')
  ];
  anchorMenu(byId('docMenu'),items);
}
byId('docMenu').onclick=documentMenu;
document.addEventListener('keydown',e=>{
  if(actionDialog.open || agent.open)return;
  if((e.ctrlKey||e.metaKey)&&['s','f'].includes(e.key.toLowerCase())){
    e.preventDefault();if(e.key.toLowerCase()==='s')saveCopy();else startFind();
  }
});
