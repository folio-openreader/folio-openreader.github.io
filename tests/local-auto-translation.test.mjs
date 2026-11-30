import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createAutoTranslationPreferences,supportsTranslation,translationPack} from '../dist/local-translation.js';

const app=readFileSync(process.env.FOLIO_AUTO_TEST_APP||new URL('../dist/app.js',import.meta.url),'utf8');
function part(left,right){
  const i=app.indexOf(left),j=app.indexOf(right,i+left.length);
  assert.ok(i>=0&&j>i,left);return app.slice(i,j);
}
const noop=()=>{};
const makeBook=(id,createdAt=12)=>({id,createdAt,title:'Test book',language:'en',chapters:[
  {paragraphs:[{text:'A river crossed the city.'},{text:'The boats waited in the harbour.'},{text:'The letter finally came.'}]}
]});
function session(disk=new Map(),models=new Set(),books=[makeBook('book-one'),makeBook('book-two')],cache=null){
  let dialogs=0,stops=0,pending=null;
  const downloads=[];
  const nodes=new Map(),events={},winEvents={},docEvents={},calls=[],scheduled=new Map(),transient=new Map();
  const makeNode=(text='',className='')=>({
    textContent:text,className,children:[],classList:{add:noop,remove:noop,toggle:noop},
    hidden:false,open:false,dataset:{},style:{},setAttribute:noop,toggleAttribute:noop,removeAttribute:noop,hasAttribute:()=>false,
    replaceChildren(...children){this.children=children[0]?.fragment?children[0].children:children;},
    append(...children){this.children.push(...children);for(const child of children)child.remove=()=>{this.children=this.children.filter(el=>el!==child)};},
    querySelector(selector){return this.children.find(child=>child.className===selector.slice(1))||null;},
    get lastElementChild(){return this.children.at(-1);},addEventListener:(event,fn)=>{events[event]=fn;},
    showModal(){this.open=true;dialogs++;},close(){this.open=false;events.close?.();}
  });
  const $=sel=>{if(!nodes.has(sel))nodes.set(sel,makeNode());return nodes.get(sel);};
  $('#reader').hidden=true;
  const localStorage={getItem:key=>disk.get(key)??null,setItem:(key,value)=>disk.set(key,value)};
  const c={
    $,localStorage,createAutoTranslationPreferences,supportsTranslation,translationPack,current:null,books:[...books],
    chapter:0,paragraph:0,readerReturn:'home',readerBackPending:false,homeView:'home',routeScroll:{},history:{state:{},pushState:noop},location:{hash:'#home'},
    state:{prefs:{readingLanguage:'en',dictionaryTarget:'ru'},positions:{},bookmarks:{}},
    node:(_tag,text,className)=>makeNode(text,className),
    document:{hidden:false,getElementById:()=>null,body:makeNode(),createDocumentFragment:()=>({...makeNode(),fragment:true}),
      addEventListener:(event,fn)=>{docEvents[event]=fn;}},
    navigator:{onLine:true,connection:{}} ,
    window:{scrollY:0,addEventListener:(event,fn)=>{winEvents[event]=fn;}},
    queueMicrotask,
    createLocalTranslator:()=>({
      capabilities:()=>true, installed:async({source,target})=>models.has(source+'-'+target),
      modelStorage:async()=>({state:'missing'}), stop(){
        stops++;
        if(pending&&!c.keepStoppedResult){pending.reject(new DOMException('Aborted','AbortError'));pending=null;}
      },
      peek:(text,{target})=>transient.get(text+'-'+target),prime:(text,value,{target})=>transient.set(text+'-'+target,value),
      translate:async(text,{source,target,allowNetwork})=>{
        const pair=source+'-'+target;calls.push({text,pair,allowNetwork});
        if(c.deferNext){c.deferNext=false;await new Promise((resolve,reject)=>{pending={resolve,reject};});}
        if(c.fail===text)throw Error('length');
        if(allowNetwork&&!models.has(pair)){models.add(pair);downloads.push(pair);}
        if(!models.has(pair))throw Error('not-installed');
        const result='Translation ('+target+'): '+text;transient.set(text+'-'+target,result);return result;
      }
    }),
    formatBytes:()=> '15 МБ',modelDownloadLabel:()=> 'Скачать модель',
    sourceLanguage:(_text,language)=>language,readingSourceLanguage:book=>book.language,knownLanguage:x=>x,
    pairCode:(a,b)=>a+'-'+b, isComic:()=>false, returnRoute:()=>'home',resetWordView:noop,
    cancelMotion:noop, setChromeColor:noop, renderStarterEdition:noop, saveState:noop,
    readingHome:{enterReader:noop}, revealMotion:noop, dismissWord:noop,capturePosition:noop,closeComicView:noop,
    renderChapter(pos){c.chapter=pos.chapter;c.paragraph=pos.paragraph;c.syncTranslation()},
    safePosition:pos=>pos, clearTimeout:cb=>scheduled.delete(cb),
    setTimeout:(cb,ms)=>{const task=()=>cb();scheduled.set(task,ms);return task;},
    dictUI:{selectPair:noop},touchRibbon:null,programmaticRibbonLeft:0,toast:noop,
    DEMO_ID:'demo',db:cache,clearTextBookTranslations:noop,
    translationRevision:(_source,target)=>target,
    prepareParagraphCache:async(_db,loc,revision)=>({id:loc.book.id+'|'+loc.ci+'|'+loc.pi+'|'+revision,text:loc.p.text}),
    readParagraphCache:async(db,entry)=>db.get(entry.id),writeParagraphCache:async(db,entry,value)=>db.set(entry.id,value),
    dbAction:async(_mode,job)=>job({delete:noop}),renderPersonalShelf:noop
  };
  runInNewContext([
    part('async function deleteBook(book)', 'function renderPersonalShelf()'),
    part('function openBook(id,explicit', 'let comicView='),
    part('let ribbonBook=null', 'function markExploring()'),
    part('let languageUI=null;', 'const dictUI=dictionaryControls'),
    'function openCurrentLocalDialog(){openLocalDialog(currentLocalTarget())}'
  ].join('\n'),c);
  return {c,$,disk,models,calls,downloads,
    online(){c.navigator.onLine=true;winEvents.online?.({});},
    automatic(on){c.setAutoParagraphEnabled(on);},
    detail(){c.openCurrentLocalDialog();},get dialogs(){return dialogs;},get stops(){return stops;},
    rejectLate(e){pending?.reject(e);pending=null;},
    resolveLate(){pending?.resolve();pending=null;},
    hide(){c.document.hidden=true;docEvents.visibilitychange?.({});},
    show(){c.document.hidden=false;docEvents.visibilitychange?.({});},
    pagehide(){winEvents.pagehide?.({persisted:true});},
    pageshow(){winEvents.pageshow?.({persisted:true});},
    open(id='book-one',paragraph=0){c.openBook(id,{chapter:0,paragraph,fraction:0});},
    select(paragraph){c.paragraph=paragraph;c.syncTranslation();},
    async drain(){for(let task;scheduled.size;){task=[...scheduled.keys()][0];scheduled.delete(task);await task();}}
  };
}

const turn=()=>new Promise(setImmediate);
const text=h=>h.$('#translation-track').querySelector('.translation-empty').textContent;

test('fresh book starts automatically, without opening a sheet, and only downloads a missing model once',async()=>{
  const h=session();
  h.open();await h.drain();
  assert.equal(h.dialogs,0);
  assert.deepEqual(h.downloads,['en-ru']);
  assert.match(text(h),/A river crossed the city/);
  h.select(1);await h.drain();
  h.open('book-two');await h.drain();
  assert.equal(h.calls.length,2); // Same first paragraph is already in the in-memory cache.
  assert.deepEqual(h.downloads,['en-ru']);
  assert.equal(h.dialogs,0);
});

test('opening at saved position reuses persisted translation without invoking the translator or fetching a model',async()=>{
  const books=[makeBook('book-one')],cache=new Map();
  const first=session(new Map(),new Set(),books,cache);
  first.open('book-one',1);await first.drain();
  assert.equal(cache.size,1);
  const fresh=session(first.disk,new Set(),books,cache);
  fresh.c.state.positions['book-one']={chapter:0,paragraph:1,fraction:0.2};
  fresh.c.openBook('book-one');await fresh.drain();
  assert.equal(fresh.c.paragraph,1);
  assert.deepEqual(fresh.calls,[]);
  assert.deepEqual(fresh.downloads,[]);
  assert.equal(fresh.dialogs,0);
  assert.match(text(fresh),/The boats waited/);
});

test('paired text takes precedence; unsupported pairs never invoke the translator',async()=>{
  const paired=makeBook('book-one'),unpaired=makeBook('book-two');
  paired.chapters[0].paragraphs[0].translation='Печатное издание';
  const h=session(new Map(),new Set(),[paired,unpaired]);
  h.open();await h.drain();
  assert.deepEqual(h.calls,[]);
  h.c.saveLanguagePrefs({dictionaryTarget:'es'});h.open('book-two');await h.drain();
  assert.deepEqual(h.calls,[]);
  h.c.saveLanguagePrefs({dictionaryTarget:'hi'});h.select(1);await h.drain();
  assert.deepEqual(h.downloads,['en-hi']);
});

test('offline open uses installed model; missing assets are not downloaded until connection returns',async()=>{
  const ready=session(new Map(),new Set(['en-ru']));
  ready.c.navigator.onLine=false;ready.open();await ready.drain();
  assert.equal(ready.calls[0].allowNetwork,false);
  assert.match(text(ready),/Translation/);
  const h=session();h.c.navigator.onLine=false;h.open();await h.drain();
  assert.deepEqual(h.downloads,[]);
  assert.match(text(h),/офлайн/);
  assert.equal(h.dialogs,0);
  h.online();await turn();await h.drain();
  assert.deepEqual(h.downloads,['en-ru']);
  assert.match(text(h),/Translation/);
});

test('Data Saver stops automatic downloads, without disabling installed models',async()=>{
  const h=session();h.c.navigator.connection.saveData=true;h.open();await h.drain();
  assert.equal(h.calls[0].allowNetwork,false);
  assert.deepEqual(h.downloads,[]);
  const installed=session(new Map(),new Set(['en-ru']));
  installed.c.navigator.connection.saveData=true;installed.open();await installed.drain();
  assert.deepEqual(installed.downloads,[]);
  assert.match(text(installed),/Translation/);
});

test('switching paragraphs during cache IO does not translate an obsolete paragraph',async()=>{
  const h=session(new Map(),new Set(),[makeBook('book-one')],new Map());let done;
  h.c.readParagraphCache=async (_db,entry)=>entry.id==='book-one|0|0|ru'?new Promise(r=>{done=r}):null;
  h.open();const old=h.drain();await turn();assert.equal(typeof done,'function');
  h.select(1);done('old cached value');await old;await turn();await h.drain();
  assert.deepEqual(h.calls.map(x=>x.text),['The boats waited in the harbour.']);
  assert.match(text(h),/The boats/);
});

test('hidden book does no automatic work; return translates only latest paragraph',async()=>{
  const h=session();h.open();h.hide();h.select(1);await h.drain();
  assert.deepEqual(h.calls,[]);
  h.show();await turn();await h.drain();
  assert.deepEqual(h.calls.map(x=>x.text),['The boats waited in the harbour.']);
});

test('pagehide aborts a running paragraph and pageshow restarts only the visible text',async()=>{
  const h=session();h.c.deferNext=true;h.open();const started=h.drain();await turn();
  assert.equal(h.calls.length,1);
  h.pagehide();await started;h.select(2);await h.drain();
  assert.equal(h.stops,1);assert.equal(h.calls.length,1);
  h.pageshow();await turn();await h.drain();
  assert.deepEqual(h.calls.map(x=>x.text),['A river crossed the city.','The letter finally came.']);
});

test('settings opt-out stops automatic work and persists across reload, while saved translation stays visible',async()=>{
  const books=[makeBook('book-one')],cache=new Map();
  const h=session(new Map(),new Set(),books,cache);h.open();await h.drain();
  h.c.deferNext=true;h.select(1);const old=h.drain();await turn();
  h.automatic(false);await old;assert.equal(h.stops,1);
  const fresh=session(h.disk,new Set(),books,cache);fresh.open();await fresh.drain();
  assert.equal(fresh.$('#reading-auto-translate').checked,false);
  assert.match(text(fresh),/A river crossed the city/);assert.deepEqual(fresh.calls,[]);
  fresh.select(1);await fresh.drain();assert.deepEqual(fresh.calls,[]);
  fresh.automatic(true);await fresh.drain();
  assert.match(text(fresh),/The boats/);
});

test('an overlong paragraph does not disable new paragraphs or retry in a loop',async()=>{
  const h=session();h.c.fail='The boats waited in the harbour.';h.open('book-one',1);await h.drain();
  assert.equal(h.calls.length,1);assert.match(text(h),/недоступен/);
  h.select(2);await h.drain();assert.equal(h.calls.length,2);
  assert.match(text(h),/The letter/);
});

test('the original reader keeps the ribbon but drops both removed actions and the progress footer',()=>{
  const markup=readFileSync(new URL('../dist/app.html',import.meta.url),'utf8');
  const reader=markup.slice(markup.indexOf('<section id="reader"'),markup.indexOf('</section>',markup.indexOf('<section id="reader"')));
  assert.match(reader,/id="translation-ribbon"/);
  assert.doesNotMatch(reader,/id="(?:local-translation-open|translation-full|progress-fill)"|class="reading-footer"/);
  assert.match(reader,/id="reading-progress" class="sr-only"/);
  assert.match(markup,/type="checkbox" id="reading-auto-translate" checked/);
});
