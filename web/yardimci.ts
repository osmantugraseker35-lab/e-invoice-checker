import type { Answer, Question } from './isci.ts';

/** Şablon ve imzadaki XPath başkasının kodudur, hiç bitmeyebilir. İşçiden bu sürede ses çıkmazsa durdurulur. */
const PATIENCE = 15_000;

/** İşçiyle konuşur. Yeni soru sorulunca bitmemiş eski sorunun yanıtı gelmez. */
export class Helper {
  #worker: Worker | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #busy = false;

  /** `heard`, yanıt gelmeden süre dolarsa ya da işçi çökerse boş çağrılır. */
  ask(question: Question, heard: (answer: Answer | undefined) => void): void {
    if (this.#busy) this.#stop();
    this.#worker ??= new Worker('isci.js', { type: 'module' });
    this.#busy = true;
    const wait = () => {
      clearTimeout(this.#timer);
      this.#timer = setTimeout(give, PATIENCE);
    };
    const give = () => {
      this.#stop();
      heard(undefined);
    };
    this.#worker.onerror = give;
    this.#worker.onmessage = ({ data }: MessageEvent<Answer>) => {
      if ('done' in data && !data.done) wait();
      else {
        clearTimeout(this.#timer);
        this.#busy = false;
      }
      heard(data);
    };
    wait();
    this.#worker.postMessage(question);
  }

  #stop(): void {
    clearTimeout(this.#timer);
    this.#worker?.terminate();
    this.#worker = undefined;
    this.#busy = false;
  }
}

/** Yükleme ve çizim ayrı işçilerde: listede satıra tıklamak süren yüklemeyi durdurmamalı. */
export class Helpers {
  #load = new Helper();
  #draw = new Helper();

  ask(question: Question, heard: (answer: Answer | undefined) => void): void {
    ('files' in question ? this.#load : this.#draw).ask(question, heard);
  }
}
