// Shared by the preloader and the release-size check. Theme ornaments are optional.
export const BATTLE_ART = ['shooter', 'sunflower', 'wall', 'zombie', 'sun', 'mower', 'shovel', 'seed', 'garden',
  'zombie-poses', 'shooter-poses'];
export const gardenFile = (name: string) => `garden/${name}.webp`;

const images = new Map<string, Promise<void>>();

function loadImage(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      image.onload = image.onerror = null;
      if (error) { image.removeAttribute('src'); reject(error); }
      else resolve();
    };
    const timer = setTimeout(() => finish(new Error('图片加载超时，请检查网络后重试')), 15_000);
    image.onload = () => finish(image.naturalWidth ? undefined : new Error('图片无法显示，请重试'));
    image.onerror = () => finish(new Error('图片加载失败，请检查网络后重试'));
    try { image.src = url; } catch { finish(new Error('图片地址无法加载，请重试')); }
  });
}

/** Failed loads can be retried; successful and concurrent loads are reused. */
export async function preloadImages(urls: string[]): Promise<void> {
  await Promise.all(urls.map(url => {
    if (!images.has(url)) {
      images.set(url, loadImage(url).catch(error => { images.delete(url); throw error; }));
    }
    return images.get(url);
  }));
}
