import {useState} from 'react';
import {list,store,snapshot,revise,type ShelfEntry,recovery,importLibrary} from './library';
import {native} from './native';
import {trash,undelete,type Deletion} from './library';
import {blank,restoreBooks,send,stats,selectRows,exportBook} from './tools';
import type {Chapter} from '../types';
import type {Book} from '../utils/bookSync';

type Run=(label:string,work:()=>Promise<void>)=>Promise<void>;
export function LibraryTools({books,run,reload}:{books:ShelfEntry[];run:Run;reload:()=>Promise<void>}){
  const [summary,set]=useState('');
  const [files,show]=useState<string[]>([]);
  const [deleted,bin]=useState<Deletion[]>([]);
  const [ratio,change]=useState(4);
  return <><aside><h2>Library</h2>
    <button onClick={()=>run('Creating book',async()=>{const name=prompt('New novel name');if(name?.trim()){await store(blank(name));await reload();}})}>Create book</button>
    <details><summary>Token estimate settings</summary><label>Approximate characters per token<input type="number" min="1" max="10" step="0.1" value={ratio} onChange={e=>change(Number(e.target.value))}/></label></details>
    <button disabled={ratio<1} onClick={()=>run('Counting',async()=>{
      const lines=[];for(const b of books)lines.push(b.name+'\n'+stats((await snapshot(b)).chapters,ratio));set(lines.join('\n\n'));
    })}>Statistics · {books.length} books · {books.reduce((n,b)=>n+b.contents.length,0)} chapters</button>
    {summary&&<pre>{summary}</pre>}</aside><aside><h2>Backup & recovery</h2>
    {native&&<><button onClick={()=>run('Loading',async()=>{const items=(await trash()).filter(t=>t.title);bin(items);set(items.length?'Choose an item to restore':'Recycle bin empty');})}>Recycle bin · 30 days</button>
    {deleted.map(t=><button key={t.project+'/'+t.id} onClick={()=>run('Restoring',async()=>{await undelete(t);bin([]);await reload();})}>Restore {t.title}</button>)}</>}
    {native&&<><button onClick={()=>run('Saving',async()=>{await recovery('backup');set('SQLite snapshot saved on this phone.');})}>Save local SQLite snapshot</button>
    <button onClick={()=>run('Listing',async()=>{const f=(await recovery('snapshots')).files;show(f.sort().reverse());set(f.length?'Select a snapshot':'No snapshots yet.');})}>Recovery snapshots</button>
    {files.map(id=><button key={id} onClick={()=>run('Restoring',async()=>{if(confirm('Replace the library? A safety snapshot will be saved first.')){await recovery('recover',id);await reload();}})}>Restore {new Date(parseInt(id)).toLocaleString()}</button>)}</>}
    <button disabled={!books.length} onClick={()=>run('Backing up',async()=>{
      if(!confirm('Share all books, notes and translations as plain text? Keep the file private.'))return;
      const data=[];for(const b of books)data.push(await snapshot(b));
      await send('Lingua-'+Date.now()+'.json',new Blob([JSON.stringify({format:'lingua-library-1',books:data})],{type:'application/json'}));
    })}>Back up all books</button>
    <label>Restore library backup<input type="file" accept=".json" onChange={e=>{
      const file=e.target.files?.[0];e.target.value='';if(file)void run('Restoring',async()=>{
        const incoming=restoreBooks(await file.text());
        if(!confirm(`Restore ${incoming.length} books? Existing IDs will be copied separately.\n`+incoming.map(b=>`${b.project.name}: ${b.chapters.length} chapters`).join('\n')))return;
        const existing=new Set((await list()).map(b=>b.id));
        try{for(const b of incoming){
          if(existing.has(b.project.id)){
            b.project.id=crypto.randomUUID();b.project.name+=' (restored)';
            for(const c of b.chapters)c.projectId=b.project.id;
          }
        }await importLibrary(incoming);}finally{await reload();}
      });
    }}/></label>
  </aside></>;
}
export function ImportPreview({data,books,save,cancel}:{data:Book;books:ShelfEntry[];save:(data:Book)=>void;cancel:()=>void}){
  const [spec,set]=useState(''),[dest,to]=useState(''),[titles,edit]=useState<Record<string,string>>({});
  let rows:Chapter[]=[];try{rows=selectRows(data.chapters,spec);}catch{}
  const [offset,move]=useState(0);
  return <aside><h2>{data.project.name}</h2><label>Chapters · {rows.length} selected<input placeholder="All, or 1, 3-10" value={spec} onChange={e=>{set(e.target.value);move(0);}}/></label>
    <select aria-label="Import into" value={dest} onChange={e=>to(e.target.value)}><option value="">New book</option>{books.map(b=><option key={b.id} value={b.id}>Append to {b.name}</option>)}</select>
    {rows.slice(offset,offset+8).map(c=><label key={c.id}>Chapter {c.chapterNumber}<input value={titles[c.id]??c.title} onChange={e=>edit({...titles,[c.id]:e.target.value})}/></label>)}
    <section><button disabled={!offset} onClick={()=>move(offset-8)}>Previous</button><button disabled={offset+8>=rows.length} onClick={()=>move(offset+8)}>Next</button></section>
    <section><button onClick={cancel}>Cancel</button><button className="primary" disabled={!rows.length} onClick={()=>save({...data,project:{...data.project,id:dest||data.project.id},chapters:rows.map((c,i)=>({...c,chapterNumber:i+1,title:titles[c.id]?.trim()||c.title,projectId:dest||data.project.id}))})}>Import selected</button></section></aside>;
}
export function ChapterTools({entry,row,run,open,target,dirty,draft,changed}:{entry:ShelfEntry;row:Chapter;run:Run;open:(b:ShelfEntry,id:string)=>Promise<void>;target:string;dirty:boolean;draft:boolean;changed:(v:boolean)=>void}){
  const [spec,set]=useState(''),[summary,show]=useState('');
  const perform=(action:string)=>run(action,async()=>{
    if(draft)throw Error('Save or reset the current chapter first.');
    const data=await snapshot(entry);
    if(action==='Statistics')return show(stats(data.chapters));
    if(action==='EPUB'||action==='PDF')return exportBook(data,spec,action==='PDF',target);
    if(dirty)throw Error('Save notes before editing chapters.');
    if(action==='New chapter'){
      const title=prompt('Chapter title',`Chapter ${data.chapters.length+1}`);if(!title?.trim())return;
      const c={...blank('New').chapters[0],title:title.trim(),projectId:entry.id,chapterNumber:data.chapters[data.chapters.length-1].chapterNumber+1};
      return open(await revise(entry,[c]),c.id);
    }
    if(action==='Delete chapter'&&confirm('Move chapter to the recycle bin? This deletion will sync.')){
      const next=await revise(entry,[],row.id);return open(next,next.lastChapterId);
    }
    if(action==='Replace in translations'){
      const old=prompt('Exact text to replace');if(!old)return;
      const value=prompt('Replace with');if(!value)return;
      const changed=selectRows(data.chapters,spec).filter(c=>c.translatedText.includes(old));
      if(!changed.length)throw Error('No matches.');
      if(confirm(`Replace “${old}” with “${value}” in ${changed.length} chapters? This includes partial word matches. Back up first.`))return open(await revise(entry,changed.map(c=>({...c,translatedText:c.translatedText.split(old).join(value)}))),row.id);
    }
  });
  return <details><summary>Chapter editor & export</summary>
    <label>Local cover (PNG or JPEG, max 256 KB)<input type="file" accept="image/png,image/jpeg" disabled={dirty} onChange={e=>{
      const f=e.target.files?.[0];if(f)void run('Saving cover',async()=>{
        if(f.size>262144||!['image/png','image/jpeg'].includes(f.type))throw Error('Choose a PNG or JPEG up to 256 KB.');
        const profilePic=await new Promise<string>((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result));r.onerror=()=>reject(Error('Cannot read image'));r.readAsDataURL(f);});
        await open(await revise({...entry,profilePic},[]),row.id);
      });
    }}/></label>
    <form key={row.id+':'+row.updatedAt} onChange={()=>changed(true)} onReset={()=>changed(false)} onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);const get=(k:string)=>String(f.get(k));void run('Saving',async()=>{
      if(dirty)throw Error('Save glossary edits first.');
      await open(await revise({...entry,name:get('name').trim()},[{...row,title:get('title').trim(),originalText:get('original'),translatedText:get('translation')}]),row.id);
      changed(false);
    });}}>
      <label>Book name<input required name="name" defaultValue={entry.name}/></label><label>Chapter title<input required name="title" defaultValue={row.title}/></label>
      <label>Original<textarea name="original" rows={7} defaultValue={row.originalText}/></label><label>Translation<textarea name="translation" rows={7} defaultValue={row.translatedText}/></label>
      <section><button className="primary">Save chapter</button><button type="reset">Reset edits</button></section><p>Save before leaving this chapter or starting translation.</p>
    </form>
    <section>{['New chapter','Delete chapter','Statistics'].map(a=><button key={a} disabled={a==='Delete chapter'&&entry.contents.length===1} onClick={()=>perform(a)}>{a}</button>)}</section>
    <pre>{stats([row])}</pre>{summary&&<pre>Book · {summary}</pre>}
    <label>Export or replacement range<input value={spec} placeholder="All, or 1, 4-9" onChange={e=>set(e.target.value)}/></label>
    <section>{['EPUB','PDF','Replace in translations'].map(a=><button key={a} onClick={()=>perform(a)}>{a}</button>)}</section>
  </details>;
}
