// The Browser's folders: folding a folder with its caret, and the Analysis folder's rows with their context menu
// (Edit, Hide / Show, Delete). main.js calls installBrowserFolders() where these listeners used to be registered.
import { analysisFolderModel, createAnalysisStore } from './analysis.js';
import { solidAnalysisUI } from './app-state.js';
import { canStartCommand } from './command-flow-ui.js';

const $ = (selector) => document.querySelector(selector);
// Analysis: the Inspect menu lists exactly the commands in the analysis registry (src/analysis.js), and the Browser's
// Analysis folder shows the retained items of the analysis store (none yet: Measure results are transient).
export const analysisStore = createAnalysisStore();
const analysisFolder = $('#browser-analysis');
let analysisSignature = '';
// Browser folders that open and close with their caret (Analysis, Joints, Canvases, Decals, Construction): a folded folder hides
// the depth-2 rows that follow it, up to the next folder-level row. Folded rows carry the `folded` class (display: none), apart
// from `hidden`, which the code that draws each folder's rows uses. Rows are redrawn by several modules, so a change to the tree's
// rows applies the folds again.
const foldedFolders = new Set();
function applyFolds() {
  for (const twist of document.querySelectorAll('#browser .tree-twist[data-fold]')) {
    const folded = foldedFolders.has(twist.dataset.fold);
    if (twist.getAttribute('aria-expanded') !== String(!folded)) twist.setAttribute('aria-expanded', String(!folded));
    let row = twist.closest('li').nextElementSibling;
    while (row && row.classList.contains('depth-2')) {
      if (row.classList.contains('folded') !== folded) row.classList.toggle('folded', folded);
      row = row.nextElementSibling;
    }
  }
}
const analysisContext=document.createElement('div');
function showAnalysisContext(event,item){
  event.preventDefault();analysisContext.replaceChildren();
  for(const [label,action] of [['Edit',()=>{if(canStartCommand())solidAnalysisUI.edit(item.id);}], [item.visible?'Hide':'Show',()=>analysisStore.toggle(item.id)],['Delete',()=>analysisStore.remove(item.id)]]){
    const button=document.createElement('button');button.type='button';button.setAttribute('role','menuitem');button.textContent=label;
    button.disabled=label==='Edit'&&!canStartCommand();
    button.onclick=()=>{analysisContext.hidden=true;action();};analysisContext.append(button);
  }
  analysisContext.style.left=Math.min(event.clientX,window.innerWidth-150)+'px';
  analysisContext.style.top=Math.min(event.clientY,window.innerHeight-120)+'px';
  analysisContext.hidden=false;analysisContext.querySelector('button:not(:disabled)')?.focus();
}
// Browser > Analysis: retained analyses from the store, each with an eye and a delete. With none the folder has no caret.
export function renderAnalysis() {
  const folder = analysisFolderModel(analysisStore.list());
  const signature = JSON.stringify([analysisStore.revision, folder]);
  if (signature === analysisSignature) return;
  analysisSignature = signature;
  analysisFolder.querySelector('.tree-twist').disabled = folder.empty;
  document.querySelectorAll('.analysis-row').forEach((row) => row.remove());
  let after = analysisFolder;
  for (const item of folder.rows) {
    const row = document.createElement('li');
    row.className = 'tree-row depth-2 analysis-row';
    row.dataset.analysis = item.id;
    row.dataset.status = item.status;
    row.addEventListener('contextmenu',event=>showAnalysisContext(event,item));
    const eye = document.createElement('button');
    eye.className = 'eye-button';
    eye.type = 'button';
    eye.setAttribute('aria-pressed', String(item.visible));
    eye.setAttribute('aria-label', `${item.name} visibility`);
    eye.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-eye" /></svg>';
    eye.addEventListener('click', () => analysisStore.toggle(item.id));
    const name = document.createElement('button');
    name.type='button';
    name.className = 'analysis-name';
    name.textContent = item.name;
    name.title = `${item.name}: ${item.statusText} · Edit`;
    name.setAttribute('aria-label','Edit '+item.name);
    name.addEventListener('click',()=>{if(canStartCommand())solidAnalysisUI?.edit(item.id);});
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'eye-button';
    remove.setAttribute('aria-label', `Delete ${item.name}`);
    remove.textContent = '×';
    remove.addEventListener('click', () => analysisStore.remove(item.id));
    row.append(eye, name, remove);
    after.after(row);
    after = row;
  }
}
export function installBrowserFolders({ inspectMenuButton }) {
  for (const twist of document.querySelectorAll('#browser .tree-twist[data-fold]')) {
    twist.addEventListener('click', () => {
      if (foldedFolders.has(twist.dataset.fold)) foldedFolders.delete(twist.dataset.fold); else foldedFolders.add(twist.dataset.fold);
      applyFolds();
    });
  }
  new MutationObserver(applyFolds).observe(document.querySelector('#browser .tree'), { childList: true });
  analysisContext.id='analysis-context';analysisContext.hidden=true;analysisContext.setAttribute('role','menu');document.body.append(analysisContext);
  document.addEventListener('pointerdown',event=>{if(!analysisContext.contains(event.target))analysisContext.hidden=true;});
  analysisContext.addEventListener('keydown',event=>{
    const items=[...analysisContext.querySelectorAll('button')],at=items.indexOf(document.activeElement);
    if(event.key==='Escape'){analysisContext.hidden=true;inspectMenuButton.focus();}
    else if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){
      const index=event.key==='Home'?0:event.key==='End'?items.length-1:(at+(event.key==='ArrowDown'?1:-1)+items.length)%items.length;
      items[index]?.focus();
    }else return;
    event.preventDefault();event.stopPropagation();
  });
}
