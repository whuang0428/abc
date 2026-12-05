import type { Word } from './content.ts';

// Bump when replacing recordings at the same public paths so cached audio expires.
const RECORDING_VERSION = 'commons-20261205';

export class AudioBus {
  private context: AudioContext | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private loading = new Map<string, Promise<void>>();
  private current: AudioBufferSourceNode | null = null;
  private pending: { resolve: (completed: boolean) => void; reject: (error: unknown) => void } | null = null;
  private gain: GainNode | null = null;
  private generation = 0;
  sfx = true;

  async unlock(): Promise<void> {
    if (!this.context || this.context.state === 'closed') {
      const context = this.context = new AudioContext();
      context.onstatechange = () => {
        if (this.context === context && this.current && context.state !== 'running') {
          this.fail(new Error('声音被系统暂停，请点击重试'));
        }
      };
    }
    if (this.context.state !== 'running') await this.bounded(this.context.resume());
    if (this.context.state !== 'running') throw new Error('请点击按钮开启声音');
  }

  async prepare(words: Word[]): Promise<void> {
    await this.unlock();
    await Promise.all(words.map(word => {
      if (this.buffers.has(word.id)) return;
      if (!this.loading.has(word.id)) {
        this.loading.set(word.id, this.load(word).finally(() => this.loading.delete(word.id)));
      }
      return this.loading.get(word.id);
    }));
  }

  private async bounded<T>(operation: Promise<T>, abort?: () => void): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([operation, new Promise<never>((_, reject) => {
        timer = setTimeout(() => { abort?.(); reject(new Error('声音准备超时，请检查网络后重试')); }, 15_000);
      })]);
    } finally { clearTimeout(timer); }
  }

  private async load(word: Word): Promise<void> {
    const controller = new AbortController();
    const decoded = await this.bounded((async () => {
      const response = await fetch(`${import.meta.env?.BASE_URL ?? './'}${word.audio}?v=${RECORDING_VERSION}`, { signal: controller.signal });
      if (!response.ok) throw new Error(`单词 ${word.english} 的声音没有加载成功`);
      return this.context!.decodeAudioData(await response.arrayBuffer());
    })(), () => controller.abort());
    this.buffers.set(word.id, decoded);
  }

  stop(): void {
    this.generation++;
    this.cancelCurrent();
  }

  private cancelCurrent(): void {
    if (this.current) {
      this.current.onended = null;
      try { this.current.stop(); } catch { /* Already ended. */ }
      this.current.disconnect();
      this.current = null;
    }
    this.gain?.disconnect();
    this.gain = null;
    this.pending?.resolve(false);
    this.pending = null;
  }

  private fail(error: unknown): void {
    const pending = this.pending;
    this.pending = null;
    this.cancelCurrent();
    pending?.reject(error);
  }

  async say(word: Word): Promise<boolean> {
    const generation = ++this.generation;
    this.cancelCurrent();
    try { await this.prepare([word]); }
    catch (error) {
      if (generation !== this.generation) return false;
      throw error;
    }
    if (generation !== this.generation) return false;
    const context = this.context!;
    if (context.state !== 'running') throw new Error('声音被系统暂停，请点击重试');
    const source = context.createBufferSource();
    source.buffer = this.buffers.get(word.id)!;
    const gain = context.createGain();
    gain.gain.value = 0.85;
    this.gain = gain;
    source.connect(gain).connect(context.destination);
    this.current = source;
    return new Promise<boolean>((resolve, reject) => {
      this.pending = { resolve, reject };
      source.onended = () => {
        source.disconnect(); gain.disconnect();
        if (this.current === source) { this.current = null; this.pending = null; this.gain = null; }
        resolve(generation === this.generation);
      };
      try { source.start(); } catch (error) { this.fail(error); }
    });
  }

  effect(kind: 'correct' | 'wrong' | 'plant' | 'win'): void {
    if (!this.context || !this.sfx || this.context.state !== 'running') return;
    const context = this.context;
    const notes = kind === 'win' ? [523, 659, 784, 1047] : kind === 'correct' ? [659, 880] : kind === 'plant' ? [330, 440] : [220];
    notes.forEach((frequency, i) => {
      const oscillator = context.createOscillator(); const gain = context.createGain();
      const start = context.currentTime + i * 0.09;
      oscillator.type = 'triangle'; oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.055, start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.14);
      oscillator.connect(gain).connect(context.destination);
      oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
      oscillator.start(start); oscillator.stop(start + 0.15);
    });
  }
}
