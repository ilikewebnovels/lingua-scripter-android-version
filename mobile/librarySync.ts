import jsQR from 'jsqr';
import {reader} from './native';
import {list, snapshot, trash, importLibrary,type Deletion} from './library';
import {book,cleanNotes,type Book,type Notes} from '../utils/bookSync';
import {send} from './tools';
import {defaults,type Options,type Provider} from './translation';
import type {Chapter,Project} from '../types';

export async function scanPair(file:File){
  const image=await createImageBitmap(file);
  try{
    const canvas=document.createElement('canvas');
    const scale=Math.min(1,1600/Math.max(image.width,image.height));
    canvas.width=image.width*scale;canvas.height=image.height*scale;
    const ctx=canvas.getContext('2d')!;
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
    const pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
    const code=jsQR(pixels.data,pixels.width,pixels.height)?.data;
    if(!code?.startsWith('library:'))throw Error('Cannot read library QR. Try a closer photo or paste the code.');
    return code;
  }finally{image.close();}
}
const names:Record<string,Provider>={gemini:'Gemini',deepseek:'DeepSeek',openrouter:'OpenRouter',openai:'OpenAI'};
type Profile={name:string;provider:Provider;model:string;target:string;options:Options};
type Settings=Record<string,string|number|boolean>;
type Meta={format:string;id:string;versions:Record<string,number>;projects:(Project&{readAt?:number;notesAt?:number})[];
  glossaries:Record<string,Notes['glossary']>;characterDBs:Record<string,Notes['characters']>;trash:Deletion[];
  presets:{name:string;settings:Settings}[];settings:Settings};
const key=(c:Chapter)=>c.projectId+'/'+c.id;
export function rememberSettings(provider:Provider,model:string,target:string,o:Options,autoGlossary:boolean,mode:string,gp:Provider,gm:string){
  localStorage.syncProvider=provider;localStorage.syncModel=model;localStorage.syncTarget=target;
  const value=JSON.stringify({...(provider!=='OpenAI-compatible'&&{provider:provider.toLowerCase(),model}),targetLanguage:target,
    sourceLanguage:o.source||'Auto-detect',systemInstruction:o.instruction,temperature:o.temperature===''?0.5:Number(o.temperature),
    isStreamingEnabled:o.stream,isTranslationMemoryEnabled:o.memory,isAutoCharacterDetectionEnabled:o.characters,
    openRouterModelProviders:o.order,reasoningEffort:o.effort||'auto',autoGlossary,isGlossaryModelEnabled:mode==='separate',
    ...(gp!=='OpenAI-compatible'&&{glossaryProvider:gp.toLowerCase(),glossaryModel:gm})});
  if(localStorage.sharedSettings&&localStorage.sharedSettings!==value)localStorage.syncTime=String(Date.now());
  localStorage.sharedSettings=value;
}
function applySettings(meta:Meta,profiles:Profile[]){
  const s=meta.settings;
  if(Number(s.syncTime)>=Number(localStorage.syncTime||0)){
    if(Object.prototype.hasOwnProperty.call(names,String(s.provider))&&localStorage.syncProvider!=='OpenAI-compatible'){
      localStorage.syncProvider=names[String(s.provider)];localStorage.syncModel=String(s.model);
    }
    if(Object.prototype.hasOwnProperty.call(names,String(s.glossaryProvider))&&localStorage.glossaryProvider!=='OpenAI-compatible'){
      localStorage.glossaryProvider=names[String(s.glossaryProvider)];localStorage.glossaryModel=String(s.glossaryModel);
    }
    localStorage.autoGlossary=String(!!s.autoGlossary);localStorage.glossaryMode=s.isGlossaryModelEnabled?'separate':'same';
    localStorage.syncTarget=String(s.targetLanguage||'English');localStorage.syncTime=String(s.syncTime);
    localStorage.aiOptions=JSON.stringify({...JSON.parse(localStorage.aiOptions||'{}'),source:s.sourceLanguage==='Auto-detect'?'':s.sourceLanguage||'',
      instruction:s.systemInstruction||'',temperature:String(s.temperature??''),effort:s.reasoningEffort==='auto'?'':s.reasoningEffort||'',
      order:s.openRouterModelProviders||'',stream:!!s.isStreamingEnabled,memory:!!s.isTranslationMemoryEnabled,characters:!!s.isAutoCharacterDetectionEnabled});
    localStorage.removeItem('sharedSettings');
  }
  for(const {name,settings:p} of meta.presets){
    if(!Object.prototype.hasOwnProperty.call(names,String(p.provider))||profiles.some(v=>v.name===name))continue;
    profiles.push({name,provider:names[String(p.provider)],model:String(p.model),target:String(p.targetLanguage||'English'),options:{...defaults,source:String(p.sourceLanguage||'')},...{base:''}});
  }
  localStorage.aiProfiles=JSON.stringify(profiles);
}
type Exchange=(request:object)=>Promise<Meta&{rows?:Chapter[]}>;
export async function exchangeBooks(local:Book[],meta:Partial<Meta>,send:Exchange,progress:(text:string)=>void=()=>{}){
  progress('Connecting to PC');
  const remote=await send({action:'begin'});
  if(remote.format!=='lingua-sync-1'||!remote.id)throw Error('Enable entire-library sharing on PC.');
  const id=remote.id,rows=new Map<string,Chapter>();
  const uploads:Chapter[]=[];
  for(const b of local)for(const c of b.chapters){
    rows.set(key(c),c);
    if((remote.versions[key(c)]??-1)<c.updatedAt)uploads.push(c);
  }
  let count=0;
  for(let n=0;n<uploads.length;n+=20){
    progress(`Uploading chapters · ${n} of ${uploads.length}`);
    await send({action:'upload',id,index:count++,rows:uploads.slice(n,n+20)});
  }
  progress('Merging library on PC');
  const merged=await send({action:'commit',id,count,meta});
  if(merged.id!==id||merged.format!==remote.format)throw Error('Sync interrupted. Retry.');
  const notes=new Map(merged.projects.map(({id})=>[id,cleanNotes({glossary:merged.glossaries[id]||[],characters:merged.characterDBs[id]||[]})]));
  const missing=Object.keys(merged.versions).filter(k=>rows.get(k)?.updatedAt!==merged.versions[k]);
  for(let n=0;n<missing.length;n+=20){
    progress(`Downloading chapters · ${n} of ${missing.length}`);
    const keys=missing.slice(n,n+20),page=await send({action:'read',id,keys});
    if(page.id!==id||page.rows?.length!==keys.length)throw Error('Incomplete chapter transfer. Retry.');
    for(const [i,c] of page.rows.entries()){
      if(!c||key(c)!==keys[i]||c.updatedAt!==merged.versions[key(c)])throw Error('Chapter changed. Retry.');
      rows.set(key(c),c);
    }
  }
  const groups=new Map<string,Chapter[]>();
  for(const k of Object.keys(merged.versions)){
    const c=rows.get(k)!;
    if(!groups.has(c.projectId))groups.set(c.projectId,[]);
    groups.get(c.projectId)!.push(c);
  }
  const books:Book[]=[];
  for(const p of merged.projects){
    const chapters=groups.get(p.id);
    if(!chapters)continue;
    const b=book(p,chapters);Object.assign(b.project,{readAt:p.readAt,notesAt:p.notesAt});
    b.notes=notes.get(p.id);
    books.push(b);groups.delete(p.id);
  }
  if(groups.size)throw Error('Missing project. Retry.');
  await send({action:'end',id});
  return {books,merged};
}
async function localData(){
  const local:Book[]=[],entries=await list();
  for(const e of entries)local.push(await snapshot(e));
  const profiles:Profile[]=JSON.parse(localStorage.aiProfiles||'[]');
  const meta={format:'lingua-sync-1',projects:local.map((b,i)=>({...b.project,readAt:entries[i].readAt||0,notesAt:entries[i].notesAt||0})),
    glossaries:Object.fromEntries(local.map(b=>[b.project.id,b.notes?.glossary||[]])),characterDBs:Object.fromEntries(local.map(b=>[b.project.id,b.notes?.characters||[]])),
    trash:(await trash()).map(({project,id,time})=>({project,id,time})),settings:{...JSON.parse(localStorage.sharedSettings||'{}'),syncTime:Number(localStorage.syncTime||0)},
    presets:profiles.filter(p=>p.provider!=='OpenAI-compatible').map(p=>({name:p.name,settings:{provider:p.provider.toLowerCase(),model:p.model,targetLanguage:p.target,sourceLanguage:p.options.source}}))};
  return {local,meta,profiles};
}
export async function syncLibrary(pair:string,progress:(text:string)=>void){
  let stage='Reading phone library';
  const update=(message:string)=>{stage=message;progress(message);};
  update(stage);
  const {local,meta,profiles}=await localData();
  const {books,merged}=await exchangeBooks(local,meta,async data=>{
    try{return await (reader.exchange({pair,data}) as unknown as ReturnType<Exchange>);}
    catch(e){throw Error(`${stage}: ${e instanceof Error?e.message:String(e)}`);}
  },update);
  update('Saving library on phone');
  await importLibrary(books,true,merged.trash);
  applySettings(merged,profiles);
  return books.length;
}

type Drive=Omit<Meta,'id'>&{chapters:Chapter[]};
function shared(s:Settings){
  const keys=['provider','model','sourceLanguage','targetLanguage','systemInstruction','temperature','autoGlossary','glossaryProvider','glossaryModel','isGlossaryModelEnabled','isStreamingEnabled','isTranslationMemoryEnabled','isAutoCharacterDetectionEnabled','openRouterModelProviders','reasoningEffort','syncTime'];
  return Object.fromEntries(keys.filter(k=>['string','number','boolean'].includes(typeof s[k])).map(k=>[k,s[k]]));
}
export function mergeFile(local:Drive,remote:Drive):Drive{
  const projects=new Map<string,Meta['projects'][number]>(),rows=new Map<string,Chapter>(),removed=new Map<string,Deletion>();
  const glossaries:Meta['glossaries']=Object.create(null),characterDBs:Meta['characterDBs']=Object.create(null);
  const presets=new Map<string,Meta['presets'][number]>();
  const valid=(v:string)=>typeof v==='string'&&/^[a-zA-Z0-9-]{1,80}$/.test(v);
  for(const data of [local,remote]){
    if(data.format!=='lingua-sync-1'||!Array.isArray(data.chapters)||data.chapters.length!==Object.keys(data.versions).length)throw Error('Incomplete library sync file.');
    const seen=new Set<string>(),ids=new Set<string>();
    for(const {project,id,time} of data.trash){
      if(!valid(project)||(id!==''&&!valid(id))||!Number.isSafeInteger(time)||time<1)throw Error('Invalid deletion.');
      const k=project+'/'+id;if((removed.get(k)?.time||0)<time)removed.set(k,{project,id,time});
    }
    for(const {id,name,createdAt,updatedAt,readAt=0,notesAt=0,lastChapterId,lastChapterTitle} of data.projects){
      if(!valid(id)||ids.has(id)||!name.trim()||![createdAt,updatedAt,readAt,notesAt].every(Number.isSafeInteger))throw Error('Invalid project.');
      ids.add(id);
      const old=projects.get(id),p=old||{id,name,createdAt,updatedAt};
      if(!old||updatedAt>old.updatedAt)Object.assign(p,{name,updatedAt});
      if(!old||readAt>(old.readAt||0))Object.assign(p,{readAt,lastChapterId,lastChapterTitle});
      const notes=cleanNotes({glossary:data.glossaries[id]||[],characters:data.characterDBs[id]||[]});
      if(!old||notesAt>(old.notesAt||0)){
        glossaries[id]=notes.glossary;characterDBs[id]=notes.characters;p.notesAt=notesAt;
      }else if(!notesAt&&!old.notesAt){
        glossaries[id]=[...new Map([...notes.glossary,...glossaries[id]].map(n=>[n.original,n])).values()];
        characterDBs[id]=[...new Map([...notes.characters,...characterDBs[id]].map(n=>[n.id,n])).values()];
      }
      projects.set(id,p);
    }
    for(const c of data.chapters){
      const k=key(c);
      if(!ids.has(c.projectId)||seen.has(k)||data.versions[k]!==c.updatedAt)throw Error('Chapter mismatch.');
      seen.add(k);
      const clean=book(projects.get(c.projectId)!,[c]).chapters[0];
      if((rows.get(k)?.updatedAt??-1)<c.updatedAt)rows.set(k,clean);
    }
    for(const {name,settings} of data.presets)if(typeof name==='string'&&!presets.has(name))presets.set(name,{name,settings:shared(settings)});
  }
  const latest=new Map<string,number>();
  for(const [k,c] of rows){
    if((removed.get(k)?.time||0)>=c.updatedAt)rows.delete(k);
    else latest.set(c.projectId,Math.max(latest.get(c.projectId)||0,c.updatedAt));
  }
  for(const [id,p] of projects){
    if((removed.get(id+'/')?.time||0)>=Math.max(p.updatedAt,p.notesAt||0,latest.get(id)||0)){
      projects.delete(id);delete glossaries[id];delete characterDBs[id];
    }
  }
  const chapters=[...rows.values()].filter(c=>projects.has(c.projectId));
  const settings=shared(Number(remote.settings.syncTime||0)>=Number(local.settings.syncTime||0)?remote.settings:local.settings);
  return {format:'lingua-sync-1',projects:[...projects.values()],chapters,versions:Object.fromEntries(chapters.map(c=>[key(c),c.updatedAt])),settings,presets:[...presets.values()],trash:[...removed.values()],glossaries,characterDBs};
}
export async function driveSync(file?:File){
  const {local,meta,profiles}=await localData();
  const chapters=local.flatMap(b=>b.chapters);
  const data={...meta,chapters,versions:Object.fromEntries(chapters.map(c=>[key(c),c.updatedAt]))};
  const result=file?mergeFile(data,JSON.parse(await file.text())):data;
  if(file){
    const books:Book[]=[];
    for(const p of result.projects){
      const rows=result.chapters.filter(c=>c.projectId===p.id);if(!rows.length)continue;
      const b=book(p,rows);Object.assign(b.project,{readAt:p.readAt,notesAt:p.notesAt});
      b.notes={glossary:result.glossaries[p.id],characters:result.characterDBs[p.id]};books.push(b);
    }
    await importLibrary(books,true,result.trash);applySettings({...result,id:'file'},profiles);
  }
  await send(`Lingua-sync-${Date.now()}.json`,new Blob([JSON.stringify(result)],{type:'application/json'}));
}
