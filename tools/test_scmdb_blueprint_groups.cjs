/* Public DOM fixtures for adaptive grouping, not SCMDB app state. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const script = fs.readFileSync(`${__dirname}/scmdb_public_capture.js`, 'utf8');

function harness({layout='section',limit=1000,stopAfter=0,changeAfter=0,collapsedSections=[],splitManufacturer=false}={}) {
  let opened=null, selections={}, clicks=0, exported;
  const collapsed=new Set(collapsedSections);
  const catalog=[];
  function add(type,count,fields={}) {
    for(let i=0;i<count;i++) catalog.push({type,...fields,id:`BP_${catalog.length}`});
  }
  add('armour',30,{armorClass:'Light',armorSlot:'Arms',subtype:'Combat'});
  add('armour',30,{armorClass:'Light',armorSlot:'Arms',subtype:'Hunter'});
  add('armour',20,{armorClass:'Light',armorSlot:'Legs',subtype:'Combat'});
  add('armour',40,{armorClass:'Heavy',armorSlot:'Arms',subtype:'Combat'});
  add('armour',5,{armorSlot:'Backpack',subtype:'Explorer'});
  add('quantumdrive',15,{componentClass:'Military',grade:'A'});
  if(splitManufacturer) {
    for(let i=0;i<115;i++) catalog.push({type:'shipweapon',subtype:'Shotgun',ammo:'Ballistic',manufacturer:i<55?'Acme':'Zeta',id:`BP_${catalog.length}`});
  } else add('shipweapon',115);
  const labels={type:'Type',armorClass:'Armor Class',armorSlot:'Armor Slot',subtype:'Subtype',ammo:'Ammo Type',componentClass:'Component Class',grade:'Grade',manufacturer:'Manufacturer'};
  const options={type:['armour','quantumdrive','shipweapon'],armorClass:['Light','Medium','Heavy'],armorSlot:['Arms','Legs','Backpack','Undersuit'],subtype:['Combat','Hunter','Explorer','Shotgun'],ammo:['Ballistic','Laser'],componentClass:['Military','Civilian'],grade:['A','B'],manufacturer:['Acme','Zeta']};
  const propertyKeys=['armorClass','armorSlot','subtype','ammo','componentClass','grade'];
  const el=(value='',extra={})=>({innerText:value,textContent:value,style:{},isConnected:true,getAttribute(){return null;},classList:{contains(){return false;}},querySelector(){return null;},querySelectorAll(){return [];},setAttribute(){},removeAttribute(){},contains(){return false;},addEventListener(event,fn){this[event]=fn;},remove(){},click(){},...extra});
  const filtered=()=>catalog.filter(item=>Object.entries(selections).every(([key,value])=>item[key]===value));
  const heading=(className,label)=>el(label,{querySelector:s=>s==='span'?el(label):null,classList:{contains:name=>name===className}});
  const chip=(key,value,label=value,{title=null,classes=[]}={})=>el(label,{
    getAttribute:name=>name==='title'?title:null,
    classList:{contains:name=>name==='active'?selections[key]===value:classes.includes(name)},
    click(){selections[key]=value;},
  });

  function legacyGroup(key) {
    const label=heading('fab-filter-label',labels[key]);
    const chips=options[key].map(value=>key==='type'?chip(key,value,value,{title:value}):chip(key,value));
    return el('',{
      querySelector:s=>s==='.fab-filter-label'?label:s==='.fab-clear-inline'&&selections[key]?el('✕',{click(){delete selections[key];}}):null,
      querySelectorAll:s=>s==='.fab-chip'?chips:[],
    });
  }
  const legacyGroups=()=>['type',...(selections.type==='armour'?['armorClass','armorSlot','subtype']:selections.type==='quantumdrive'?['componentClass','grade']:[])].map(legacyGroup);

  const toggle=(name,label)=>el(label,{
    getAttribute:attribute=>attribute==='aria-expanded'?String(!collapsed.has(name)):null,
    click(){collapsed.delete(name);},
  });
  function section(name,label,chips=[],clear=null) {
    const title=heading('filter-section-label',label);
    const button=toggle(name,label);
    return el(label,{
      classList:{contains:className=>className==='filter-section'},
      querySelector:s=>({'.filter-section-label':title,'.filter-section-toggle':button,'.filter-section-clear':clear}[s]||null),
      querySelectorAll:s=>s==='.fab-chip'&&!collapsed.has(name)?chips:[],
    });
  }
  function propertyGroup(key) {
    const label=heading('fab-filter-subrow-label',labels[key]);
    const chips=options[key].map(value=>chip(key,value));
    return el(labels[key],{
      classList:{contains:className=>className==='fab-filter-subrow'},
      querySelector:s=>s==='.fab-filter-subrow-label'?label:s==='.fab-clear-inline'&&selections[key]?el('✕',{click(){delete selections[key];}}):null,
      querySelectorAll:s=>s==='.fab-chip'?chips:[],
    });
  }
  function sections() {
    const typeChips=options.type.map(value=>chip('type',value,value,{title:value}));
    if(layout==='section') {
      typeChips.push(
        chip('type','mission-bp','Mission BPs',{title:'Show only blueprints obtainable through missions',classes:['fab-chip-mission-bp']}),
        chip('type','default-bp','Default BPs',{title:'Show only default blueprints',classes:['fab-chip-default-bp']}),
      );
    }
    const clearSection=key=>el('✕',{click(){delete selections[key];}});
    return [
      section('type','Type',typeChips,clearSection('type')),
      section('properties','Properties'),
      section('manufacturer','Manufacturer',options.manufacturer.map(value=>chip('manufacturer',value)),clearSection('manufacturer')),
      section('materials','Materials'),
    ];
  }
  const propertyRows=()=>collapsed.has('properties')?[]:propertyKeys.map(propertyGroup);

  const mode=el('',{classList:{contains:()=>true}});
  const slot=el('Frame\nIron\n0.01 SCU',{querySelector:s=>({'.fab-slot-name':el('Frame'),'.fab-mat-name':el('Iron'),'.fab-mat-qty':el('0.01 SCU')}[s]||null)});
  const detail=()=>el(`Detail ${opened.id}`,{
    querySelector:s=>({'.fab-detail-title':el(opened.id),'.fab-quality-info':el('Min. quality required: 0 — higher quality has no effect')}[s]||null),
    querySelectorAll:s=>s==='.fab-slot'?[slot]:s==='.fab-mode-btn'?[mode,el()]:[],
  });
  const buttons=Object.fromEntries(['pause','export','close','detail','presets','export-details','import','batch','stop','save','restore'].map(key=>[key,el()]));
  const fields={'[data-group-mode]':{value:'auto'},'[data-batch-limit]':{value:String(limit)},'[data-auto-export]':{checked:false},'[data-import-file]':el(),'[data-import-same]':{checked:false},'[data-detail-status]':el(),'[data-batch-status]':el(),'#scmdb-capture-count':el()};
  const panel=el('',{querySelector:s=>fields[s]||buttons[s.match(/data-action="([^"]+)"/)?.[1]],querySelectorAll:()=>Object.values(buttons)});
  const source={href:'https://scmdb.net/?page=fab',search:'?page=fab',hostname:'scmdb.net'};
  const shown=()=>opened?[]:filtered().map(item=>el(`${item.id}\nIron (0.01 SCU)\n⏱ 10s`,{
    querySelector:s=>s==='.fab-card-name'?el(item.id,{click(){opened=item;source.href=`https://scmdb.net/?page=fab&fab=${item.id}`;clicks++;if(stopAfter&&clicks===stopAfter) buttons.stop.click();}}):null,
  }));
  const clear=el('Clear all',{click(){selections={};}});
  const dbData=new Map();
  const indexedDB={open(){
    const request={};
    queueMicrotask(()=>{
      request.result={close(){},transaction(){
        const tx={};
        tx.objectStore=()=>({put(value,key){
          const operation={result:key};
          dbData.set(key,structuredClone(value));
          queueMicrotask(()=>tx.oncomplete());
          return operation;
        }});
        return tx;
      }};
      request.onsuccess();
    });
    return request;
  }};
  const context={URLSearchParams,URL:class extends URL{static createObjectURL(blob){exported=blob;return 'blob:test';}static revokeObjectURL(){}},Blob,indexedDB,location:source,window:{clearTimeout(){},setTimeout,addEventListener(){},removeEventListener(){}},setTimeout:fn=>{queueMicrotask(fn);return 1;},document:{body:{append(){}},documentElement:{lang:'en'},createElement:tag=>tag==='section'?panel:el(),querySelector:s=>s==='select:disabled'?el('4.10.2-test'):s==='.fab-detail'?(opened?detail():null):s==='.fab-detail .fabricator-back'?el('',{click(){opened=null;source.href='https://scmdb.net/?page=fab';if(changeAfter&&clicks===changeAfter) selections={type:'quantumdrive'};}}):null,querySelectorAll:s=>s==='.fab-card'?shown():s==='.fab-filter-group'?legacyGroups():s==='.filter-section'?sections():s==='.fab-filter-subrow'?propertyRows():s==='button'?[clear]:[]},MutationObserver:class{observe(){}disconnect(){}},alert:message=>{throw Error(message);}};
  vm.runInNewContext(script,context);
  return {run:()=>context.window.__SCMDB_PUBLIC_CAPTURE__.runGrouped(),async payload(){buttons['export-details'].click();return JSON.parse(await exported.text());},get clicks(){return clicks;},get selections(){return selections;},collapsed,catalog,dbData,buttons};
}

async function coreChecks(layout) {
  const all=harness({layout});
  await all.run();
  let data=await all.payload();
  assert.equal(data.helper_version,9);
  assert.equal(data.details.length,255,'all recipes covered including classless backpacks');
  const run=data.grouped_runs[0];
  assert.equal(run.completed,255);
  assert.equal(run.failures,0);
  assert(run.groups.some(group=>group.path.includes('Backpack')),'no-weight-class fallback');
  assert(run.groups.filter(group=>!group.oversized).every(group=>group.visible<=100));
  assert.equal(run.groups.filter(group=>group.oversized).length,1,'only truly unsplittable type exceeds target');
  assert.equal(run.groups.find(group=>group.oversized).visible,115);
  assert(!Object.values(all.selections).some(value=>['mission-bp','default-bp'].includes(value)),'non-category chips are ignored');
  const firstClicks=all.clicks;
  await all.run();
  data=await all.payload();
  assert.equal(all.clicks,firstClicks,'deterministic group mappings skip completed recipes on restart');
  const limited=harness({layout,limit:5});
  await limited.run();
  data=await limited.payload();
  assert.equal(data.details.length,5);
  assert.equal(data.grouped_runs[0].limit_reached,true);
  const stopped=harness({layout,stopAfter:1});
  await stopped.run();
  data=await stopped.payload();
  assert.equal(stopped.clicks,1);
  assert.equal(data.grouped_runs[0].stopped,true,'stop does not keep changing filters');
  const changed=harness({layout,changeAfter:1});
  await assert.rejects(changed.run(),/列表顺序或内容改变/);
  data=await changed.payload();
  assert.match(data.grouped_runs[0].error,/列表顺序或内容改变/);
  assert.equal(changed.clicks,1,'unexpected filter changes abort before another card opens');
}

(async()=>{
  await coreChecks('legacy');
  await coreChecks('section');
  const split=harness({layout:'section',splitManufacturer:true,collapsedSections:['type','properties','manufacturer']});
  await split.run();
  const data=await split.payload();
  const run=data.grouped_runs[0];
  assert.equal(data.helper_version,9);
  assert.equal(run.completed,255,'collapsed sections expand and manufacturer header clear works');
  assert.equal(run.failures,0);
  assert.equal(run.groups.filter(group=>group.oversized).length,0,'manufacturer splits the remaining oversized group');
  assert(run.groups.some(group=>group.path.includes('Acme')),'manufacturer option was selected');
  assert(run.groups.some(group=>group.path.includes('Zeta')),'manufacturer clear allowed the next option');
  assert(!split.collapsed.has('properties'),'properties section expanded on demand');
  assert(!Object.values(split.selections).some(value=>['mission-bp','default-bp'].includes(value)),'mission/default toggles stay out of classification');
  console.log('Blueprint grouping fixtures passed for legacy and section layouts (100-item target, dynamic groups, classless leftovers, manufacturer clearing, collapsed sections, oversized fallback, resume, batch cap, stop and changed-filter abort)');
})().catch(error=>{console.error(error);process.exitCode=1;});
