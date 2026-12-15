import './demo-player.css';
import { dismissOnBackdrop } from './dialog-backdrop.js';

const trigger = document.getElementById('watch-demo');
const dialog = document.getElementById('demo-player');
const video = dialog.querySelector('video');
const error = dialog.querySelector('[role="status"]');

dismissOnBackdrop(dialog);
trigger.addEventListener('click', () => {
  error.hidden = true;
  dialog.showModal();
  video.src = video.dataset.src;
  // Native controls remain usable if the browser requires a second tap.
  video.play().catch(() => {});
});
video.addEventListener('error', () => {
  if (dialog.open && video.error) error.hidden = false;
});
dialog.querySelector('button').addEventListener('click', () => dialog.close());
dialog.addEventListener('close', () => {
  video.pause();
  video.removeAttribute('src');
  video.load();
});
