import { openDB, type DBSchema } from 'idb';
import { registerPlugin } from '@capacitor/core';
import { native } from './native';
import type { Project, Chapter } from '../types';
import { book, merge, type Book, type Notes } from '../utils/bookSync';

export interface ShelfEntry extends Project {
  notesAt?:number;
  readAt?:number;
  notes?: Notes;
  contents: { id: string; title: string }[];
  opened: number;
}
interface Library extends DBSchema {
  shelf: { key: string; value: ShelfEntry };
  chapters: { key: [string, string]; value: Chapter };
}
const database = openDB<Library>('lingua-reader', 1, {
  upgrade(db) {
    db.createObjectStore('shelf', { keyPath: 'id' });
    db.createObjectStore('chapters', { keyPath: ['projectId', 'id'] });
  },
});
const sqlite = registerPlugin<{
  access(args: {action:string;trash?:Deletion[];replace?:boolean;project?:string;id?:string;offset?:number;entry?:ShelfEntry;rows?:Chapter[]}): Promise<{
    trash:Deletion[];
    files:string[];
    ready:boolean;entries:ShelfEntry[];row?:Chapter;rows:Chapter[];
  }>;
}>('Library');
export const recovery=(action:'backup'|'recover'|'snapshots',id?:string)=>serial(()=>sqlite.access({action,id}));
export type Deletion={project:string;id:string;title?:string;time:number};
export const trash=()=>serial(async()=>(await sqlite.access({action:'trash'})).trash);
export const undelete=({project,id}:Deletion)=>serial(()=>sqlite.access({action:'undelete',project,id}));
export async function importLibrary(books:Book[],replace=false,trash?:Deletion[]){
  const entries=books.map(b=>({...b.project,opened:Date.now(),notes:b.notes,contents:b.chapters.map(({id,title})=>({id,title}))}));
  if(native)return serial(async()=>{
    await sqlite.access({action:'stageStart'});
    const local=(await sqlite.access({action:'list'})).entries;
    for(const [i,entry] of entries.entries()){
      const project=entry.id,rows=books[i].chapters;
      entry.profilePic=local.find(b=>b.id===project)?.profilePic;
      await sqlite.access({action:'stage',project,entry});
      for(let n=0;n<rows.length;n+=15)await sqlite.access({action:'stage',project,rows:rows.slice(n,n+15)});
    }
    await sqlite.access({action:'commit',replace,trash});
  });
  const tx=(await database).transaction(['shelf','chapters'],'readwrite');
  for(const [i,entry] of entries.entries()){
    if(replace){await tx.objectStore('chapters').delete(range(entry.id));await tx.objectStore('shelf').put(entry);}
    else await tx.objectStore('shelf').add(entry);
    for(const row of books[i].chapters)await tx.objectStore('chapters').add(row);
  }
  await tx.done;
}
async function sqlRows(project:string) {
  const rows:Chapter[]=[];
  for (;;) {
    const page=await sqlite.access({action:'page',project,offset:rows.length});
    if (!page.rows.length) return rows;
    rows.push(...page.rows);
  }
}
async function migrate() {
  if ((await sqlite.access({action:'ready'})).ready) return;
  const db=await database;
  for (const entry of await db.getAll('shelf')) {
    const project=entry.id;
    const rows=await db.getAll('chapters',range(project));
    for (let i=0;i<rows.length;i+=20) {
      await sqlite.access({action:'save',project,rows:rows.slice(i,i+20)});
    }
    const copied=await sqlRows(project);
    if (copied.length!==rows.length || copied.some((c,i)=>c.id!==rows[i].id || c.originalText!==rows[i].originalText || c.translatedText!==rows[i].translatedText)) {
      throw Error('SQLite migration verification failed. Original books retained.');
    }
    await sqlite.access({action:'save',project,entry});
  }
  await sqlite.access({action:'finish'});
}
let initialized=false;
let tail=Promise.resolve();
function serial<T>(fn:()=>Promise<T>) {
  const result=tail.then(async()=>{
    if (!initialized) { await migrate(); initialized=true; }
    return fn();
  });
  tail=result.then(()=>{},()=>{});
  return result;
}
export async function list() {
  if (native) return serial(async()=> (await sqlite.access({action:'list'})).entries.sort((a,b)=>b.opened-a.opened));
  return (await (await database).getAll('shelf')).sort((a, b) => b.opened - a.opened);
}
const range = (id: string) => IDBKeyRange.bound([id, ''], [id, '\uffff']);

export async function store(incoming: Book) {
  if (native) return serial(async()=>{
    const project=incoming.project.id;
    const result=merge(await sqlRows(project),incoming);
    const existing=(await sqlite.access({action:'list'})).entries.find(e=>e.id===project);
    const entry={...result.project,profilePic:existing?.profilePic,notes:result.notes??existing?.notes,opened:Date.now(),contents:result.chapters.map(({id,title})=>({id,title}))};
    await sqlite.access({action:'save',project,entry,rows:result.chapters});
    return entry;
  });
  const tx = (await database).transaction(['shelf', 'chapters'], 'readwrite');
  const chapters = tx.objectStore('chapters');
  const result = merge(await chapters.getAll(range(incoming.project.id)), incoming);
  const existing=await tx.objectStore('shelf').get(result.project.id);
  const entry = { ...result.project, profilePic:existing?.profilePic, notes:result.notes??existing?.notes, opened: Date.now(), contents: result.chapters.map(({ id, title }) => ({ id, title })) };
  await Promise.all([tx.done, tx.objectStore('shelf').put(entry), ...result.chapters.map(c => chapters.put(c))]);
  return entry;
}
export async function snapshot(entry: ShelfEntry) {
  if (native) return serial(async()=>({...book(entry,await sqlRows(entry.id)),notes:entry.notes}));
  return { ...book(entry, await (await database).getAll('chapters', range(entry.id))), notes: entry.notes };
}
export async function saveNotes(entry: ShelfEntry, notes: Notes) {
  const updated = { ...entry, notes,notesAt:Date.now() };
  if (native) return serial(async()=>{await sqlite.access({action:'save',project:entry.id,entry:updated});return updated;});
  await (await database).put('shelf', updated);
  return updated;
}
export async function batchRows(entry: ShelfEntry, start: number, count: number) {
  const db = await database;
  const rows: Chapter[] = [];
  for (let i = start; i < entry.contents.length && rows.length < count; i++) {
    const id=entry.contents[i].id;
    const row = native ? await serial(async()=> (await sqlite.access({action:'chapter',project:entry.id,id})).row) : await db.get('chapters', [entry.id,id]);
    if (row?.originalText.trim() && !row.translatedText.trim()) rows.push(row);
  }
  return rows;
}
export type BatchResult = Pick<Chapter, 'projectId'|'id'|'updatedAt'> & { text: string; replace?:boolean };
export async function applyBatch(result: BatchResult) {
  if (native) return serial(async()=>{
    const project=result.projectId;
    const {row}=await sqlite.access({action:'chapter',project,id:result.id});
    if(!row || row.updatedAt!==result.updatedAt || (!result.replace && row.translatedText.trim())) return;
    const updated={...row,translatedText:result.text,updatedAt:Math.max(Date.now(),row.updatedAt+1)};
    await sqlite.access({action:'save',project,rows:[updated]});
    return updated;
  });
  const tx = (await database).transaction('chapters', 'readwrite');
  const row = await tx.store.get([result.projectId, result.id]);
  if (!row || row.updatedAt !== result.updatedAt || (!result.replace && row.translatedText.trim())) return;
  const updated = { ...row, translatedText: result.text, updatedAt: Math.max(Date.now(), row.updatedAt+1) };
  await tx.store.put(updated);
  await tx.done;
  return updated;
}
export async function remove(id: string) {
  if (native) return serial(async()=>{await sqlite.access({action:'remove',project:id});});
  const tx = (await database).transaction(['shelf', 'chapters'], 'readwrite');
  await Promise.all([tx.done, tx.objectStore('shelf').delete(id), tx.objectStore('chapters').delete(range(id))]);
}
export async function openChapter(entry: ShelfEntry, index: number) {
  if (native) return serial(async()=>{
    const project=entry.id;
    const {row:chapter}=await sqlite.access({action:'chapter',project,id:entry.contents[index].id});
    if(!chapter) throw Error('Chapter unavailable. Reimport the book.');
    const current={...entry,lastChapterId:chapter.id,lastChapterTitle:chapter.title,opened:Date.now(),readAt:Date.now()};
    await sqlite.access({action:'save',project,entry:current});
    return {current,chapter,index};
  });
  const db = await database;
  const chapter = await db.get('chapters', [entry.id, entry.contents[index].id]);
  if (!chapter) throw Error('Chapter unavailable. Reimport the book.');
  const current = { ...entry, lastChapterId: chapter.id, lastChapterTitle: chapter.title, opened: Date.now() };
  await db.put('shelf', current);
  return { current, chapter, index };
}
export async function saveTranslation(chapter: Chapter, translatedText: string) {
  const updated = { ...chapter, translatedText, updatedAt: Math.max(Date.now(), chapter.updatedAt + 1) };
  if (native) return serial(async()=>{
    const project=chapter.projectId;
    const {row}=await sqlite.access({action:'chapter',project,id:chapter.id});
    if(row?.updatedAt!==chapter.updatedAt) throw Error('Chapter changed. Reopen it and retry.');
    await sqlite.access({action:'save',project,rows:[updated]});
    return updated;
  });
  const tx=(await database).transaction('chapters','readwrite');
  if ((await tx.store.get([chapter.projectId,chapter.id]))?.updatedAt!==chapter.updatedAt) throw Error('Chapter changed. Reopen it and retry.');
  await tx.store.put(updated);
  await tx.done;
  return updated;
}

// Commit shelf metadata and edited rows together, without rewriting unrelated chapters.
export async function revise(entry:ShelfEntry, changes:Chapter[], deleted?:string) {
  const ids=new Set(entry.contents.map(c=>c.id));
  const titles=new Map(changes.map(c=>[c.id,c.title]));
  const contents=entry.contents.filter(c=>c.id!==deleted).map(c=>({...c,title:titles.get(c.id)??c.title}));
  for(const {id,title} of changes) if(!ids.has(id)) contents.push({id,title});
  if(!contents.length || !entry.name.trim() || changes.some(c=>c.projectId!==entry.id || !c.title.trim())) throw Error('Keep a named book with at least one chapter.');
  const last=contents.find(c=>c.id===entry.lastChapterId)??contents[0];
  const next={...entry,contents,lastChapterId:last.id,lastChapterTitle:last.title,updatedAt:Math.max(Date.now(),entry.updatedAt+1)};
  const rows=changes.map(c=>({...c,updatedAt:Math.max(Date.now(),c.updatedAt+1)}));
  const project=entry.id;
  const check=(c:Chapter,old?:Chapter)=>{
    if(ids.has(c.id)?old?.updatedAt!==c.updatedAt:!!old) throw Error('Chapter changed. Reopen the book before editing.');
  };
  if(native) return serial(async()=>{
    for(const c of changes) if(ids.has(c.id)) check(c,(await sqlite.access({action:'chapter',project,id:c.id})).row);
    await sqlite.access({action:'save',project,entry:next,rows,id:deleted});
    return next;
  });
  const tx=(await database).transaction(['chapters','shelf'],'readwrite');
  const chapters=tx.objectStore('chapters');
  for(const c of changes) check(c,await chapters.get([project,c.id]));
  if(deleted) await chapters.delete([project,deleted]);
  for(const row of rows) await chapters.put(row);
  await tx.objectStore('shelf').put(next);
  await tx.done;
  return next;
}
