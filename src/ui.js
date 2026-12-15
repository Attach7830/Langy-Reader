import {
  createIcons,
  Archive, ArchiveRestore, Image, StarOff, ArrowLeft, Book, BookCheck, BookOpen, Bookmark, ChartNoAxesCombined, Check, ChevronDown, Heading, Unlink, ChevronLeft, ChevronRight,
  CircleQuestionMark, Coffee, Download, FileScan, Focus, Folder, FolderPlus, HardDriveDownload, Headphones, History,
  Info, Languages, LibraryBig, List, LogOut, Maximize, Minus, PanelLeftClose, PanelLeftOpen, Pencil, Plus, RefreshCw,
  Flag, Hand, KeyRound, MonitorSmartphone, Moon, Sun, Play, Pause, RotateCw, Trash2, Type, FileText,
  RotateCcw, Search, Settings2, SkipBack, SkipForward, Sparkles, Star, Upload, UserRound, UsersRound, X,
} from 'lucide';
import { accountHeaders } from './auth.js';
import { offlineRequest } from './offline.js';
import { processTasks, requestProcessLabel } from './process-tasks.js';

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
export const bookFormatLabel = (book) => book.format === 'pdf' && book.ocrComplete ? 'PDF · OCR' : book.format.toUpperCase();

export function element(tag, className = '', text = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

export function icon(name) {
  const node = document.createElement('i');
  node.dataset.lucide = name;
  node.setAttribute('aria-hidden', 'true');
  return node;
}

const icons = {
  Archive, ArchiveRestore, Image, StarOff, ArrowLeft, Book, BookCheck, BookOpen, Bookmark, ChartNoAxesCombined, Check, ChevronDown, Heading, Unlink, ChevronLeft, ChevronRight,
  CircleQuestionMark, Coffee, Download, FileScan, Focus, Folder, FolderPlus, HardDriveDownload, Headphones, History,
  Info, Languages, LibraryBig, List, LogOut, Maximize, Minus, PanelLeftClose, PanelLeftOpen, Pencil, Plus, RefreshCw,
  Flag, Hand, KeyRound, MonitorSmartphone, Moon, Sun, Play, Pause, RotateCw, Trash2, Type, FileText,
  RotateCcw, Search, Settings2, SkipBack, SkipForward, Sparkles, Star, Upload, UserRound, UsersRound, X,
};

export function drawIcons(root = document) {
  createIcons({ icons, root });
}

export async function api(path, options = {}) {
  const controller = new AbortController();
  options = {...options,signal:AbortSignal.any([controller.signal,...[options.signal].filter(Boolean)])};
  const label = requestProcessLabel(path, options.method || 'GET'), finish = label && options.process !== false ? processTasks.begin(label,{cancel:() => controller.abort()}) : null;
  try {
    const result = await requestAPI(path, options); finish?.();
    if (options.method && options.method !== 'GET' && /\/(?:learning|translation|narration|reading-estimate|recordings|ivoox|ocr|pdf-review|audiobookshelf|imports|discovery)(?:\/|$)/u.test(path)) {
      if (globalThis.window?.CustomEvent) window.dispatchEvent(new window.CustomEvent('langy-processes-changed'));
    }
    return result;
  } catch (error) { finish?.(error.offline && (!options.method || options.method === 'GET') ? undefined : error); throw error; }
}
async function requestAPI(path, { body, method, signal, keepalive, onProgress } = {}) {
  const form = body instanceof FormData;
  let response;
  try { response = await fetch(path, {
    method, signal, keepalive,
    headers: { ...accountHeaders(), ...(body && !form ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? form ? body : JSON.stringify(body) : undefined,
  }); if (response.headers.get('X-Langy-Offline') === '1') throw new TypeError('Offline'); }
  catch (error) {
    if (error.name === 'AbortError' || signal?.aborted) throw error;
    try { return await offlineRequest(path, { body, method, onProgress }); }
    catch (offlineError) { offlineError.offline = true; throw offlineError; }
  }
  if (response.headers.get('X-Langy-Cached') === '1' && (path === '/api/library' || /\/bookmarks$/u.test(path))) return offlineRequest(path, { body, method, onProgress });
  if (response.status === 204) return;
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    const error = new Error(result?.error || 'Langy Reader could not complete the request.');
    if (result?.authenticationRequired && globalThis.window?.CustomEvent) window.dispatchEvent(new window.CustomEvent('langy-auth-expired'));
    error.status = response.status;
    error.details = result;
    throw error;
  }
  return result;
}

let toastTimer;
export function toast(text) {
  const target = $('#toast');
  clearTimeout(toastTimer);
  target.textContent = text;
  target.hidden = false;
  toastTimer = setTimeout(() => { target.hidden = true; }, 3300);
}

export function message(selector, text = '') {
  const node = $(selector);
  node.textContent = text;
  node.hidden = !text;
}
