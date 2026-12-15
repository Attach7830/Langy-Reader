import { existsSync, statSync, statfsSync } from 'node:fs';
import { mkdir, mkdtemp, rename, rm, cp } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { openThesaurus, thesaurusDir } from './thesaurus.js';
import { openMandarin } from './mandarin.js';
import { RequestError } from './books.js';

const resources = Object.freeze({
  wiktionary: { name: 'Wiktionary dictionary', description: 'Spanish-language definitions, synonyms and inflected forms', script: 'build-wiktionary.js', table: 'entries', minBytes: 100000 },
  mandarin: { name: 'Mandarin dictionary', description: 'CC-CEDICT word meanings and Unicode Unihan character readings', script: 'build-mandarin.js', table: 'words', minBytes: 100000 },
  wordnet: { name: 'Multilingual thesaurus', description: 'WordNet + Open Multilingual Wordnet synonyms and meanings', script: 'build-thesaurus.js', table: 'lexemes', minBytes: 100000 },
});
const build = promisify(execFile);
async function download(resource, output) {
  const script = fileURLToPath(new URL('../scripts/' + resource.script, import.meta.url));
  await build(process.execPath, [script], { timeout: 15 * 60000, maxBuffer: 1024 * 1024,
    env: { ...Object.fromEntries(['PATH','HOME','HTTPS_PROXY','HTTP_PROXY','NO_PROXY','https_proxy','http_proxy','no_proxy','NODE_EXTRA_CA_CERTS','NODE_USE_ENV_PROXY'].filter(key=>process.env[key]).map(key=>[key,process.env[key]])),
      LANGY_DICTIONARY_OUTPUT: output } });
}
function fileInfo(path) {
  try { const s = statSync(path); return s.isFile() && s.size ? {bytes:s.size,updatedAt:s.mtimeMs} : null; }
  catch { return null; }
}
export function openDictionaryManager(dir, { demo = false, run = download, bundled = thesaurusDir } = {}) {
  const installed = join(dir,'dictionaries'), file = (root,id) => join(root,id+'.sqlite');
  const chosen = id => fileInfo(file(installed,id)) ? file(installed,id) : file(bundled,id);
  let thesaurus = openThesaurus({ wordnet: chosen('wordnet'), wiktionary: chosen('wiktionary') });
  let chinese = openMandarin(chosen('mandarin'));
  let pending = null; const queue=[]; const failures = new Map();
  function reload(id) {
    if(id === 'mandarin') { const next=openMandarin(chosen(id)); chinese.close(); chinese=next; }
    else { const next=openThesaurus({ wordnet: chosen('wordnet'), wiktionary: chosen('wiktionary') }); thesaurus.close(); thesaurus=next; }
  }
  function status(canManage = false) {
    return { canManage: canManage && !demo, demo, resources: Object.entries(resources).map(([id,{name,description}]) => {
      const info=fileInfo(chosen(id)); return {id,name,description,installed:!!info,...info,
        source: info ? chosen(id)===file(installed,id) ? 'downloaded' : 'bundled' : null,
        state:pending?.id===id?'downloading':queue.includes(id)?'queued':failures.has(id)?'failed':info?'ready':'missing',error:failures.get(id)||null };
    }) };
  }
  async function install(id, canManage) {
    if (demo || !canManage) throw new RequestError(403,'Only a self-hosted administrator can download global dictionaries.');
    if (pending) throw new RequestError(409,'A dictionary download is already running.');
    if(id==='missing'){
      const ids=status(true).resources.filter(r=>!r.installed).map(r=>r.id);
      if(!ids.length) return status(true);
      id=ids.shift();queue.push(...ids);
    }
    if (typeof id !== 'string' || !Object.hasOwn(resources,id)) throw new RequestError(422,'Choose a supported dictionary.');
    const resource=resources[id]; failures.delete(id);
    pending={id};
    pending.task=(async()=>{
      let stage;
      try {
        await mkdir(installed,{recursive:true});
        const fs=statfsSync(installed);
        if (fs.bavail * fs.bsize < 256*1024**2) throw Error('Insufficient disk space.');
        stage=await mkdtemp(join(installed,'.download-'));
        await run(resource,stage,id);
        const path=file(stage,id), info=fileInfo(path);
        if (!info || info.bytes<resource.minBytes) throw Error('Incomplete dictionary download.');
        const db=new DatabaseSync(path,{readOnly:true});
        try { if(!db.prepare('SELECT 1 FROM '+resource.table+' LIMIT 1').get()) throw Error('Empty dictionary.'); }
        finally {db.close();}
        if(id==='mandarin') { const probe=openMandarin(path);probe.close(); }
        else { const probe=openThesaurus({wordnet:id==='wordnet'?path:chosen('wordnet'),wiktionary:id==='wiktionary'?path:chosen('wiktionary')});probe.close(); }
        if(existsSync(join(stage,'licenses'))) await cp(join(stage,'licenses'),join(installed,'licenses',id),{recursive:true,force:true});
        await rename(path,file(installed,id)); reload(id);
      } catch (error) {
        console.error('Dictionary download failed:',id,error.message);
        failures.set(id,'Download failed. Check connectivity and available disk space, then retry.');
      } finally { if(stage) await rm(stage,{recursive:true,force:true}).catch(()=>{}); pending=null; if(queue.length) await install(queue.shift(),true); }
    })();
    return status(canManage);
  }
  // Stable public interfaces keep existing readers and offline packs working immediately after installation.
  return { status, install, lookup: body=>thesaurus(body),
    mandarin: { lookup: body=>chinese.lookup(body), readings: body=>chinese.readings(body), annotation: body=>chinese.annotation(body), get revision(){return chinese.revision;} },
    close(){thesaurus.close();chinese.close();}
  };
}
