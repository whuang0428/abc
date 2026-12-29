import { BACKUP_LIMIT, exportBackup, previewBackup } from './family.ts';
import type { profileStorage } from './family.ts';
import type { Progress } from './progress.ts';

// Only fixed labels, internally rendered markup and validated counts go here.
// File names and file contents never enter the HTML.
export function template(id: string, fields: Record<string, string | number | boolean>) {
  return document.querySelector('#' + id)!.innerHTML.replace(/{{(\w+)}}/g, (_, key) => String(fields[key]));
}

export function download(progress: Progress, slot: 1 | 2) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([exportBackup(progress, slot)], { type: 'application/json' }));
  link.download = `word-garden-${slot}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

export function chooseBackup(ids: Set<string>, storage: ReturnType<typeof profileStorage>, slot: number,
  ready: (commit: () => boolean) => void) {
  const input = document.querySelector<HTMLInputElement>('#backup')!;
  const box = document.querySelector('#preview')!;
  box.innerHTML = '';
  input.value = '';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    const text = file.size <= BACKUP_LIMIT ? await file.text().catch(() => '') : '';
    if (!box.isConnected || file !== input.files?.[0]) return;
    const preview = previewBackup(text, ids, storage);
    if (!preview) { box.textContent = '备份损坏或格式不符，原档已保留。'; return; }
    const p = preview.progress;
    box.innerHTML = template('confirm-backup', { from: preview.slot, slot, done: p.completed.length,
      seen: p.seen.length, leaves: p.leaves?.length ?? 0 });
    ready(preview.commit);
  };
  input.click();
}

// Do not take over a running game with a new release. If already current,
// re-check all resources atomically to repair an evicted or partial pack.
export async function prepareOffline(button: HTMLButtonElement) {
  const status = document.querySelector('#pack')!;
  button.disabled = true;
  status.textContent = '正在校验离线资源…';
  try {
    const sw = navigator.serviceWorker;
    const previous = await sw.getRegistration('./');
    const reg = previous?.scope === new URL('./', location.href).href
      ? await previous.update() : await sw.register('./sw.js', { updateViaCache: 'none' });
    const worker = reg.installing;
    if (worker) {
      await new Promise<void>((resolve, reject) => {
        worker.onstatechange = () => {
          if (worker.state === 'redundant') reject();
          else if (worker.state === 'activated' || worker.state === 'installed' && reg.active) resolve();
        };
      });
    } else if (reg.active && !reg.waiting) {
      const channel = new MessageChannel();
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(reject, 65_000);
        channel.port1.onmessage = e => { clearTimeout(timer); e.data ? resolve() : reject(); };
        reg.active!.postMessage('repair', [channel.port2]);
      }).finally(() => channel.port1.close());
    }
    if (!reg.active && !reg.waiting) throw Error();
    status.textContent = reg.waiting ? '更新就绪，关闭所有游戏标签页再打开即可使用。' : '前两关已准备好，可以断网游玩。';
  } catch {
    status.textContent = '准备失败，请联网重试。原有离线包和存档保留。';
  } finally { button.disabled = false; }
}
