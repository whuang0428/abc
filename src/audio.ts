import type { Word } from './content.ts';

export class AudioBus {
  private context: AudioContext | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private current: AudioBufferSourceNode | null = null;
  private pendingResolve: ((completed: boolean) => void) | null = null;
  private gain: GainNode | null = null;
  private generation = 0;
  sfx = true;

  async unlock(): Promise<void> {
    this.context ??= new AudioContext();
    if (this.context.state !== 'running') await this.context.resume();
    if (this.context.state !== 'running') throw new Error('请点击按钮开启声音');
  }

  async prepare(words: Word[]): Promise<void> {
    await this.unlock();
    await Promise.all(words.map(async word => {
      if (this.buffers.has(word.id)) return;
      const response = await fetch(`${import.meta.env?.BASE_URL ?? './'}${word.audio}`);
      if (!response.ok) throw new Error(`单词 ${word.english} 的声音没有加载成功`);
      const decoded = await this.context!.decodeAudioData(await response.arrayBuffer());
      this.buffers.set(word.id, decoded);
    }));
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
    this.pendingResolve?.(false);
    this.pendingResolve = null;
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
    const source = context.createBufferSource();
    source.buffer = this.buffers.get(word.id)!;
    const gain = context.createGain();
    gain.gain.value = 0.85;
    this.gain = gain;
    source.connect(gain).connect(context.destination);
    this.current = source;
    return new Promise<boolean>(resolve => {
      this.pendingResolve = resolve;
      source.onended = () => {
        source.disconnect(); gain.disconnect();
        if (this.current === source) { this.current = null; this.pendingResolve = null; this.gain = null; }
        resolve(generation === this.generation);
      };
      source.start();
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
      oscillator.start(start); oscillator.stop(start + 0.15);
    });
  }
}
