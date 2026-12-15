import { readFile } from 'node:fs/promises';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import JSZip from 'jszip';

const tracks = new Map([['demo-story-en', 'note-in-the-book'], ['demo-story-zh', 'blue-umbrella']]);

// Keep the original text nodes intact for Langy's word alignment. Other EPUB
// readers can follow each paragraph using the standard SMIL media overlay.
export async function narratedSample(id, bytes) {
  const track = tracks.get(id);
  if (!track) throw new Error('Unknown demo story');
  const media = ext => new URL('./demo-media/' + track + ext, import.meta.url);
  const [section] = JSON.parse(await readFile(media('.json'), 'utf8')).sections;
  const zip = await JSZip.loadAsync(bytes);
  const chapter = new DOMParser().parseFromString(await zip.file('book/c0.xhtml').async('string'), 'application/xhtml+xml');
  const blocks = Array.from(chapter.getElementsByTagName('body')[0].childNodes).filter(n => n.nodeType === 1);
  if (blocks.map(n => n.textContent).join(' ') !== section.text) throw new Error('Demo text and audio differ for ' + id);
  let offset = 0;
  const starts = blocks.map((node, i) => {
    node.setAttribute('id', 'passage-' + i);
    const cue = section.timings.find(c => c.from >= offset);
    offset += node.textContent.length + 1;
    if (!cue || cue.from >= offset - 1) throw new Error('Missing demo cue for ' + id);
    return i ? cue.start : 0;
  });
  starts.push(section.duration);
  const duration = new Date(Math.round(section.duration * 1000)).toISOString().slice(11, 23);
  const opf = await zip.file('book/package.opf').async('string');
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file('book/c0.xhtml', new XMLSerializer().serializeToString(chapter));
  zip.file('book/package.opf', opf
    .replace(/(<meta property="dcterms:modified">)[^<]+/u, (_, tag) => tag + new Date().toISOString().split('.')[0] + 'Z')
    .replace('</metadata>', `<meta property="media:duration">${duration}</meta>
    <meta property="media:duration" refines="#sync">${duration}</meta></metadata>`)
    .replace('<item id="c0"', '<item id="c0" media-overlay="sync"')
    .replace('</manifest>', `<item id="audio" href="voice.mp3" media-type="audio/mpeg"/>
    <item id="sync" href="sync.smil" media-type="application/smil+xml"/></manifest>`));
  zip.file('book/voice.mp3', await readFile(media('.mp3')), { compression: 'STORE' });
  zip.file('book/sync.smil', `<?xml version="1.0" encoding="UTF-8"?>
<smil xmlns="http://www.w3.org/ns/SMIL" version="3.0"><body>
${blocks.map((_, i) => `<par><text src="c0.xhtml#passage-${i}"/><audio src="voice.mp3" clipBegin="${starts[i]}s" clipEnd="${starts[i+1]}s"/></par>`).join('\n')}
</body></smil>`);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
