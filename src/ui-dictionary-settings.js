import { $, api, element, message } from './ui.js';

export function dictionarySettings() {
  const host=$('#dictionary-resources'), refresh=$('#refresh-dictionaries'), status=$('#dictionary-status');
  let timer, generation=0;
  function render(snapshot) {
    const busy=snapshot.resources.some(r=>r.state==='downloading');
    host.replaceChildren(...snapshot.resources.map(resource=>{
      const card=element('div','dictionary-resource');
      const info=element('div','dictionary-resource-info');
      info.append(element('strong','',resource.name),element('span','muted',resource.description));
      const state=resource.state==='downloading'?'Downloading and indexing…':resource.installed?'Installed · '+Math.round(resource.bytes/1048576)+' MB · '+(resource.source==='bundled'?'bundled':'downloaded'):'Not installed';
      const notes=element('span','dictionary-resource-state',state);
      info.append(notes);
      if(resource.error) info.append(element('span','form-error',resource.error));
      const button=element('button','button secondary small',resource.installed?'Download update':'Download');
      button.type='button';button.disabled=busy||!snapshot.canManage;
      button.addEventListener('click',async()=>{
        for(const node of host.querySelectorAll('button'))node.disabled=true;
        message('#dictionary-status','Starting dictionary download…');
        try {const data=await api('/api/settings/dictionaries/'+resource.id+'/download',{method:'POST'});message('#dictionary-status');render(data);}
        catch(error){message('#dictionary-status',error.message,true);await load(false);}
      });
      card.append(info,button);return card;
    }));
    message('#dictionary-status',snapshot.demo?'The public demo uses its installed dictionaries. Global downloads are managed on self-hosted instances.':snapshot.canManage?'Downloads apply to all users.':'Only the administrator can install or update shared dictionaries.');
    clearTimeout(timer);
    if(busy)timer=setTimeout(()=>void load(),2000);
  }
  async function load(clear=true){
    if(!host)return;
    const token=++generation;refresh.disabled=true;
    try {const data=await api('/api/settings/dictionaries');if(token===generation)render(data);}
    catch(error){if(token===generation && clear)message('#dictionary-status',error.message,true);}
    finally{if(token===generation)refresh.disabled=false;}
  }
  refresh?.addEventListener('click',()=>void load());
  return {load};
}
