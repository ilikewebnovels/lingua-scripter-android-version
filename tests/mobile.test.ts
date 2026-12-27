import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { book, decode, merge, cleanNotes, type Notes } from '../utils/bookSync';
import { store, openChapter, list, saveTranslation, snapshot, remove } from '../mobile/library';
import { applyBatch, batchRows, saveNotes } from '../mobile/library';
import { combine } from '../mobile/sync';
import { compatibleEndpoint, promptFor, translate } from '../mobile/translation';
import { defaults, payload, memoryId } from '../mobile/translation';
import { blank, selectRows, restoreBooks, stats } from '../mobile/tools';
import { revise } from '../mobile/library';
import {exchangeBooks} from '../mobile/librarySync';

test('legacy Windows characters preserve pronouns and tolerate unknown fields',()=>{
  const character={id:'a',name:'A',translatedName:'B',gender:null,pronouns:null};
  const parse=(pronouns:unknown)=>cleanNotes({glossary:[],characters:[{...character,pronouns}]} as unknown as Notes).characters[0];
  assert.deepEqual(parse(null),{...character,gender:'',pronouns:''});
  assert.equal(parse(['she','her']).pronouns,'she/her');
  assert.equal(parse('they/them').pronouns,'they/them');
  assert.throws(()=>parse(['she',{}]),/Invalid book notes/);
});

test('incomplete transfer never returns a partial library for import',async()=>{
  const b=blank('Missing chapter'),row=b.chapters[0];
  const meta={format:'lingua-sync-1',id:'session',versions:{[row.projectId+'/'+row.id]:row.updatedAt},projects:[b.project],glossaries:{},characterDBs:{},trash:[],settings:{},presets:[]};
  await assert.rejects(exchangeBooks([],{},async()=>({...meta,rows:[]})),/Incomplete chapter/);
  await assert.rejects(exchangeBooks([],{},async()=>({...meta,rows:[{...row,id:'wrong'}]})),/Chapter changed/);
});
test('Windows project and full library JSON preserve translations and notes',()=>{
  const b=blank('Windows');b.chapters[0].translatedText='Translated';
  const glossary=[{original:'原',translation:'Origin'}];
  const base={version:'1.0',chapters:b.chapters};
  for(const data of [{...base,project:b.project,glossary,characters:[]},{...base,projects:[b.project],glossaries:{[b.project.id]:glossary},characterDBs:{}}]){
    const [copy]=restoreBooks(JSON.stringify(data));
    assert.deepEqual(copy.chapters,b.chapters);assert.deepEqual(copy.notes?.glossary,glossary);
  }
});

test('local cover survives PC transfer and remains private',async()=>{
  const b=blank('Cover');const entry=await store(b);
  await revise({...entry,profilePic:'local-cover'},[]);
  const merged=await store(b);
  assert.equal(merged.profilePic,'local-cover');
  assert.equal((await snapshot(merged)).project.profilePic,undefined);
  await remove(entry.id);
});
test('ranges preserve order, remove duplicates and reject invalid bounds',()=>{
  const rows=Array.from({length:101},(_,i)=>i+1);
  assert.deepEqual(selectRows(rows,'5, 1, 3–5'),[1,3,4,5]);
  assert.equal(selectRows(rows,'1-101').length,101);
  for(const bad of ['0','101-102','5-2','1,','a'])assert.throws(()=>selectRows(rows,bad));
});
test('restore validates every book and rejects duplicate identities',()=>{
  const b=blank('Backup');const encode=(books:unknown[])=>JSON.stringify({format:'lingua-library-1',books});
  assert.deepEqual(restoreBooks(encode([b])),[b]);
  assert.throws(()=>restoreBooks(encode([b,b])));
  assert.throws(()=>restoreBooks(encode([b,{}])));
});
test('edits survive stale results and intentional retranslation needs a matching version',async()=>{
  const b=blank('Draft');const first=b.chapters[0];
  const entry=await store(b);
  const next=await revise(entry,[{...first,title:'Edited',originalText:'王城',translatedText:'Royal City'}]);
  assert.equal(next.contents[0].title,'Edited');
  assert.equal(await applyBatch({...first,replace:true,text:'Late'}),undefined);
  await assert.rejects(revise(next,[first]),/changed/);
  const row=(await snapshot(next)).chapters[0];
  assert.match(stats([row]),/1\/1 translated/);
  assert.equal((await applyBatch({...row,replace:true,text:'Capital'}))?.translatedText,'Capital');
  await assert.rejects(revise(next,[],first.id),/at least one/);
  await remove(entry.id);
});
test('translation options and cache keys respect the model and prompt',async()=>{
  const opts={...defaults,source:'Chinese',instruction:'Keep titles',temperature:'0',effort:'high',order:'a, b'};
  const p=promptFor('English','Text',undefined,opts);assert.match(p,/from Chinese/);
  const body=JSON.parse(JSON.stringify(payload('OpenRouter','test',p,opts,true)));
  assert.deepEqual(body.provider.order,['a','b']);assert.equal(body.temperature,0);assert.equal(body.messages[0].role,'system');assert.equal(body.stream,true);
  assert.notEqual(await memoryId('b','p','a',p,opts),await memoryId('b','p','b',p,opts));
});

test('compatible endpoints accept HTTPS bases and full chat URLs', () => {
  for (const path of ['', '/', '/v1/', '/v1/chat/completions/']) {
    assert.equal(compatibleEndpoint('https://example.org' + path), 'https://example.org/v1/chat/completions');
  }
  for (const url of ['http://example.org','https://user:key@example.org','https://example.org?q=x','https://example.org/#x','bad']) {
    assert.equal(compatibleEndpoint(url), '');
  }
});

test('custom translation sends model and bearer key only to the selected endpoint', async t => {
  const calls: Request[] = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(new Request(input, init));
    return Response.json({choices:[{finish_reason:'stop',message:{content:'Hello'}}]});
  });
  for (const provider of ['OpenAI-compatible','OpenAI'] as const) {
    assert.equal(await translate(provider,'sample','model-id','English','Text',undefined,'https://example.org/api/v2'),'Hello');
  }
  assert.equal(calls[0].url,'https://example.org/api/v2/chat/completions');
  assert.equal(calls[0].headers.get('authorization'),'Bearer sample');
  assert.equal((await calls[0].json()).model,'model-id');
  assert.equal(calls[1].url,'https://api.openai.com/v1/chat/completions');
});

const project = { id: 'novel', name: 'Sample', createdAt: 1, updatedAt: 2, profilePic: 'private' };
const chapter = { ...project, id: 'first', projectId: project.id, chapterNumber: 1, title: 'First', originalText: 'Text', translatedText: '' };
const second = { ...chapter, id: 'second', chapterNumber: 2, title: 'Second' };
const original = book(project, [second, chapter]);

test('transfer contains only book data and enforces chapter identity', () => {
  assert.equal(JSON.stringify(original).includes('private'), false);
  assert.deepEqual(decode(JSON.stringify(original)), original);
  assert.throws(() => book(project, [chapter, chapter]));
  assert.throws(() => book(project, [{ ...chapter, projectId: 'other' }]));
  assert.throws(() => merge([{ ...chapter, title: 'Conflict' }], original));
});
test('offline book round trip preserves progress, newer translations and local chapters', async () => {
  const entry = await store(original);
  const { chapter: read } = await openChapter(entry, 1);
  await saveTranslation(read, 'Bonjour');
  const exported = await snapshot((await list())[0]);
  assert.equal(exported.project.lastChapterId, second.id);
  assert.equal(exported.chapters[1].translatedText, 'Bonjour');
  const synced = await snapshot(await store(book(project, [second])));
  assert.deepEqual(synced.chapters, exported.chapters);
  await remove(entry.id);
  assert.deepEqual(await list(), []);
  assert.equal((await store(book(project, [chapter]))).contents.length, 1);
});
test('batch results skip stale, already translated and removed chapters', async () => {
  const entry = await store(original);
  const result = { ...chapter, text: 'Traduit' };
  assert.equal(await applyBatch({ ...result, updatedAt: 1 }), undefined);
  assert.equal((await applyBatch(result))?.translatedText, result.text);
  assert.equal(await applyBatch(result), undefined);
  assert.deepEqual(await batchRows(entry, 0, 5), [original.chapters[1]]);
  await remove(entry.id);
  assert.equal(await applyBatch(result), undefined);
});
test('book notes survive transfer, filter prompts and detect concurrent edits', async () => {
  const notes = { glossary: [{ original:'Text', translation:'Texte' }, { original:'Other', translation:'Autre' }], characters: [] };
  const local = await snapshot(await saveNotes(await store(original), notes));
  assert.deepEqual(decode(JSON.stringify(local)).notes, notes);
  const prompt = promptFor('French','Text', notes);
  assert.match(prompt, /Texte/); assert.doesNotMatch(prompt, /Autre/);
  const remote = { ...original, notes: { glossary: [], characters: [] } };
  assert.throws(() => combine(local, remote), /conflict/);
  assert.deepEqual(combine(local, remote, { notes: JSON.stringify(remote.notes) }).notes, notes);
});
