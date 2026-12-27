import {useState} from 'react';
import {ArrowUpRight, BookOpen, GalleryHorizontal, LayoutGrid, List, MoreHorizontal, Plus, Search, Share2, Trash2, X} from 'lucide-react';
import type {ShelfEntry} from './library';

const layouts=[['grid',LayoutGrid],['list',List],['carousel',GalleryHorizontal]] as const;
function position(b:ShelfEntry){return Math.max(1,b.contents.findIndex(c=>c.id===b.lastChapterId)+1);}
function Cover({book}:{book:ShelfEntry}){
  const seed=Array.from(book.name).reduce((n,c)=>(n*31+c.codePointAt(0)!)>>>0,0);
  const photo=book.profilePic?.startsWith('data:image/')&&book.profilePic;
  return <span aria-hidden="true" className={`cover tone${seed%6}`}>
    {photo?<img src={photo} alt=""/>:<><svg viewBox="0 0 100 145" preserveAspectRatio="xMidYMid slice">
      <circle cx={seed%2?69:32} cy="85" r="18" fill="#ffe2a5"/>
      <path fill="currentColor" opacity=".42" d="M0 99L19 78 31 91 49 72 78 102 100 87V145H0Z"/>
      <path fill="currentColor" opacity=".72" d="M0 93Q44 122 100 88V145H0Z"/>
      <path fill="currentColor" d="M0 111Q52 91 100 125V145H0Z"/>
      <path fill="none" stroke="#fff5d9" opacity=".6" d="M13 12H89M13 133H89M50 129l4 4-4 4-4-4z"/>
    </svg><span>{book.name}</span></>}
  </span>;
}

export function Shelf({books,read,add,share,remove,search,filter}:{books:ShelfEntry[];read:(b:ShelfEntry)=>void;add:()=>void;share:(b:ShelfEntry)=>void;remove:(b:ShelfEntry)=>void;search:string;filter:(s:string)=>void}){
  const [layout,view]=useState(localStorage.layout||'grid');
  const [sort,order]=useState(localStorage.shelfSort||'Recent');
  const [menu,choose]=useState<ShelfEntry>();
  const recent=books[0];
  const matches=books.filter(b=>b.name.toLowerCase().includes(search.trim().toLowerCase()));
  if(sort==='Title')matches.sort((a,b)=>a.name.localeCompare(b.name));
  if(sort==='Chapters')matches.sort((a,b)=>b.contents.length-a.contents.length);
  if(!recent)return <div className="welcome"><div className="volumes" aria-hidden="true"><span/><span/><span><BookOpen/></span></div>
    <h2>Your bookshelf awaits</h2><p>Bring in an EPUB, a text file or a book from Lingua Scripter.</p><button className="primary" onClick={add}><Plus size={19}/>Import a book</button></div>;
  return <>
    {!search&&<button className="resume" onClick={()=>read(recent)}>
      <Cover book={recent}/><span className="resumeText"><small>Continue reading</small><b>{recent.name}</b>
      <span className="lastTitle">{recent.lastChapterTitle||recent.contents[0]?.title}</span>
      <span className="meter"><span style={{width:`${100*position(recent)/recent.contents.length}%`}}/></span>
      <span>Chapter {position(recent)} of {recent.contents.length}</span></span><ArrowUpRight size={18}/>
    </button>}
    <label className="search"><Search size={19}/><input value={search} placeholder="Search your library" onChange={e=>filter(e.target.value)}/>{search&&<button aria-label="Clear search" onClick={()=>filter('')}><X size={18}/></button>}</label>
    <div className="shelfBar"><strong>{matches.length} {matches.length===1?'book':'books'}</strong>
      <select aria-label="Sort books" value={sort} onChange={e=>order(localStorage.shelfSort=e.target.value)}>{['Recent','Title','Chapters'].map(s=><option key={s}>{s}</option>)}</select>
      {layouts.map(([key,Icon])=><button key={key} aria-label={`${key} layout`} aria-pressed={layout===key} onClick={()=>view(localStorage.layout=key)}><Icon size={19}/></button>)}
    </div>
    {!matches.length&&<p>No matching books. Try another title.</p>}
    <div className={`shelf ${layout}`}>{matches.map(b=><div className="tile" key={b.id}>
      <button className="book" onClick={()=>read(b)}><Cover book={b}/><span className="caption"><strong>{b.name}</strong><span>{b.contents.length} {b.contents.length===1?'chapter':'chapters'}</span></span></button>
      <button className="more" aria-label={`Options for ${b.name}`} onClick={()=>choose(b)}><MoreHorizontal size={18}/></button>
    </div>)}</div>
    {menu&&<dialog className="actions" ref={el=>{if(el&&!el.open)el.showModal();}} onCancel={()=>choose(undefined)} onClick={e=>{if(e.target===e.currentTarget)choose(undefined);}}>
      <div><header><strong>{menu.name}</strong><button aria-label="Close" onClick={()=>choose(undefined)}><X/></button></header>
      <button onClick={()=>{choose(undefined);share(menu);}}><Share2 size={18}/>Share book file</button>
      <button className="danger" onClick={()=>{choose(undefined);remove(menu);}}><Trash2 size={18}/>Move to recycle bin</button></div>
    </dialog>}
  </>;
}
