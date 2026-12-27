// Optional integration test. Pass the path to the packaged Windows runtime.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {resolve} from 'node:path';
import {once} from 'node:events';
import {exchangeBooks,mergeFile} from '../mobile/librarySync';
import {blank} from '../mobile/tools';

const cwd=resolve(process.argv[2]);
const data=mkdtempSync(resolve('node_modules/sync-test-'));
const worker=spawn(resolve(cwd,'node.exe'),['worker.cjs'],{cwd,env:{...process.env,LINGUA_DESKTOP_DATA:data},stdio:['pipe','pipe','inherit']});
const exit=once(worker,'exit');
const lines=createInterface({input:worker.stdout})[Symbol.asyncIterator]();
async function api(path:string,body:object){
  worker.stdin.write(JSON.stringify({id:1,url:'/api/'+path,method:'POST',body:JSON.stringify(body)})+'\n');
  const chunks:Buffer[]=[];
  for(;;){
    const line=JSON.parse((await lines.next()).value!);
    assert.ok(!line.error&&(!line.status||line.status<400),`${path}: ${line.status||'worker error'}`);
    if(line.chunk)chunks.push(Buffer.from(line.chunk,'base64'));
    if(line.end)return JSON.parse(Buffer.concat(chunks).toString());
  }
}
try{
  assert.equal((await lines.next()).value,'LINGUA_READY');
  const pc=blank('Windows'),phone=blank('Android');
  for(const b of [pc,phone])b.chapters=Array.from({length:43},(_,i)=>({...b.chapters[0],id:`row-${b.project.id}-${i}`,chapterNumber:i+1,originalText:'世界 '+i}));
  await api('projects',pc.project);await api('chapters/batch',{chapters:pc.chapters});
  await api('settings',{apiKey:'test-only',model:'model',provider:'gemini'});
  let pages=0;
  const send=async(request:object)=>{
    if('action' in request&&['upload','read'].includes(String(request.action)))pages++;
    const response=await api('library/exchange',request);
    assert.ok(!JSON.stringify(response).includes('test-only'));return response;
  };
  const meta={format:'lingua-sync-1',projects:[phone.project],glossaries:{},characterDBs:{},presets:[],settings:{},trash:[]};
  const first=await exchangeBooks([phone],meta,send);
  assert.equal(first.books.length,2);assert.equal(pages,6);
  assert.equal((await api('library/export',{})).chapters.length,86);
  pages=0;
  const second=await exchangeBooks(first.books,first.merged,send);
  assert.equal(pages,0);assert.equal(second.books.length,2);
  const row=second.books[0].chapters[0];row.translatedText='Newer translation';row.updatedAt+=100;
  await exchangeBooks(second.books,second.merged,send);
  const saved=(await api('library/export',{})).chapters.find((c:typeof row)=>c.id===row.id&&c.projectId===row.projectId);
  assert.deepEqual(saved,row);
  const cloud=await api('library/drive',{});
  const edited=structuredClone(cloud);edited.chapters[0].translatedText='Drive edit';
  const c=edited.chapters[0];edited.versions[c.projectId+'/'+c.id]=++c.updatedAt;
  edited.settings.apiKey='private';edited.settings.syncTime+=1;
  const merged=mergeFile(cloud,edited);assert.equal(merged.settings.apiKey,undefined);
  const roundtrip=await api('library/drive',{incoming:merged});
  assert.equal(roundtrip.chapters.find((v:typeof row)=>v.id===c.id).translatedText,'Drive edit');
  edited.chapters.pop();assert.throws(()=>mergeFile(cloud,edited));
  console.log('Two libraries, paged transfers, unchanged retry, credential exclusion and newer translation passed.');
}finally{worker.stdin.end();await exit;rmSync(data,{recursive:true,force:true});}
