import type {Chapter} from '../types';
import {book,decode,type Book} from '../utils/bookSync';
import {reader,native} from './native';
import {Directory,Filesystem} from '@capacitor/filesystem';
import {Share} from '@capacitor/share';

export function selectRows<T>(rows:T[],spec:string){
  if(!spec.trim()) return rows;
  const ids=new Set<number>();
  for(const part of spec.split(',')){
    const match=/^\s*(\d+)\s*(?:[-–]\s*(\d+))?\s*$/.exec(part);
    if(!match) throw Error('Use chapter numbers, for example 1, 3-7, 10.');
    const a=Number(match[1]),b=Number(match[2]??match[1]);
    if(a<1||b<a||b>rows.length) throw Error(`Choose chapters between 1 and ${rows.length}.`);
    for(let i=a;i<=b;i++) ids.add(i-1);
  }
  return rows.filter((_,i)=>ids.has(i));
}
export function blank(name:string){
  const id=crypto.randomUUID(),createdAt=Date.now(),dates={createdAt,updatedAt:createdAt};
  return book({id,name:name.trim(),...dates},[{id:crypto.randomUUID(),projectId:id,title:'Chapter 1',chapterNumber:1,originalText:'',translatedText:'',...dates}]);
}
export function restoreBooks(raw:string){
  let data=JSON.parse(raw);
  if(data.version==='1.0' && Array.isArray(data.chapters)){
    const projects=data.project?[data.project]:data.projects;
    if(!Array.isArray(projects)||data.chapters.some((c:Chapter)=>!projects.some((p:{id:string})=>p.id===c.projectId)))throw Error('Invalid backup.');
    data={format:'lingua-library-1',books:projects.map((project:Book['project'])=>{
      const chapters=data.chapters.filter((c:Chapter)=>c.projectId===project.id);
      if(!chapters.length)chapters.push({...blank(project.name).chapters[0],projectId:project.id});
      return {format:'lingua-1',project,chapters,notes:{glossary:data.project?data.glossary:data.glossaries[project.id]||[],characters:data.project?data.characters:data.characterDBs[project.id]||[]}};
    })};
  }
  if(data.format!=='lingua-library-1'||!Array.isArray(data.books)||!data.books.length)throw Error('Invalid library backup.');
  const books:Book[]=data.books.map((b:unknown)=>decode(JSON.stringify(b)));
  if(new Set(books.map(b=>b.project.id)).size!==books.length)throw Error('Duplicate book in backup.');
  return books;
}
export function stats(rows:Chapter[],ratio=4){
  const count=(text:string)=>({words:(text.replace(/([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])/gu,' $1 ').match(/[\p{L}\p{N}]+/gu)??[]).length,chars:Array.from(text).length});
  const side=(key:'originalText'|'translatedText')=>{
    let words=0,chars=0;
    for(const c of rows){const n=count(c[key]);words+=n.words;chars+=n.chars;}
    return `${words.toLocaleString()} words · ${chars.toLocaleString()} characters · ~${Math.ceil(chars/ratio).toLocaleString()} tokens`;
  };
  return `${rows.filter(c=>c.translatedText.trim()).length}/${rows.length} translated\nOriginal: ${side('originalText')}\nTranslation: ${side('translatedText')}`;
}
export async function send(path:string,blob:Blob){
  if(!native){const a=document.createElement('a');a.download=path;a.href=URL.createObjectURL(blob);a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);return;}
  const file=new FileReader();
  const data=await new Promise<string>((resolve,reject)=>{file.onload=()=>resolve(String(file.result).split(',')[1]);file.onerror=()=>reject(Error('Cannot prepare file.'));file.readAsDataURL(blob);});
  const {uri}=await Filesystem.writeFile({directory:Directory.Cache,path,data});
  await Share.share({files:[uri],title:path});
}
const esc=(s:string)=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
export async function exportBook(data:Book,spec:string,pdf:boolean,language:string){
  const rows=selectRows(data.chapters,spec);
  if(rows.some(c=>!c.translatedText.trim())&&!confirm('Use original text for untranslated chapters?'))return;
  const title=esc(data.project.name);
  const parts=rows.map(c=>`<h1>${esc(c.title)}</h1><p>${esc(c.translatedText||c.originalText).replace(/\r?\n/g,'<br/>')}</p>`);
  if(pdf){
    if(!native)throw Error('Print to PDF is available on Android.');
    return reader.print({title:data.project.name,html:`<!doctype html><meta charset="utf-8"><style>h1{page-break-before:always}p{line-height:1.6}</style><h2>${title}</h2>${parts.join('')}`});
  }
  const {default:Zip}=await import('jszip');const zip=new Zip();
  zip.file('mimetype','application/epub+zip',{compression:'STORE'});
  zip.file('META-INF/container.xml','<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  const page=(body:string)=>`<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>${title}</title></head><body>${body}</body></html>`;
  parts.forEach((body,i)=>zip.file(`${i}.xhtml`,page(body)));
  zip.file('nav.xhtml',page(`<nav epub:type="toc"><ol>${rows.map((c,i)=>`<li><a href="${i}.xhtml">${esc(c.title)}</a></li>`).join('')}</ol></nav>`));
  const lang=Object.entries({en:'English',zh:'Chinese',ja:'Japanese',ko:'Korean',fr:'French',es:'Spanish',de:'German'}).find(([,v])=>v.toLowerCase()===language.toLowerCase())?.[0]??'und';
  zip.file('book.opf',`<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">${data.project.id}</dc:identifier><dc:title>${title}</dc:title><dc:language>${lang}</dc:language><meta property="dcterms:modified">${new Date().toISOString().slice(0,19)}Z</meta></metadata><manifest><item id="nav" properties="nav" href="nav.xhtml" media-type="application/xhtml+xml"/>${rows.map((_,i)=>`<item id="c${i}" href="${i}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${rows.map((_,i)=>`<itemref idref="c${i}"/>`).join('')}</spine></package>`);
  await send(data.project.id+'.epub',await zip.generateAsync({type:'blob',compression:'DEFLATE',mimeType:'application/epub+zip'}));
}
