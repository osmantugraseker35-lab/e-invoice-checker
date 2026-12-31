import { t } from '../src/dil.ts';
/** Faturanın kendi HTML'i ve betikleri ayrı bir kökende, ağa çıkamadan çalışır. */
const POLICY = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; script-src 'unsafe-inline'; form-action 'none'";

/** A4 eni. Şablonlar kâğıda göre yazılıyor, daha dar çerçevede tabloları dağılıyor. */
const PAPER = 794;
const WIDEST = 1000;

const INSIDE = `<script>(() => {
  const root = document.documentElement;
  const say = () => parent.postMessage({ en: root.scrollWidth, boy: Math.max(root.scrollHeight, root.getBoundingClientRect().height) }, '*');
  new ResizeObserver(say).observe(root);
  addEventListener('load', say);
  const ours = document.currentScript;
  // Betiğin çizdiği karekod da kayda girsin diye çizim yüzeyleri resme çevrilir.
  const snapshot = () => {
    const copy = root.cloneNode(true);
    const drawn = root.querySelectorAll('canvas');
    copy.querySelectorAll('canvas').forEach((blank, at) => {
      try {
        const image = document.createElement('img');
        for (const { name, value } of blank.attributes) image.setAttribute(name, value);
        image.width = drawn[at].width;
        image.height = drawn[at].height;
        image.src = drawn[at].toDataURL();
        blank.replaceWith(image);
      } catch {}
    });
    for (const script of copy.querySelectorAll('script')) script.remove();
    return copy.outerHTML;
  };
  addEventListener('message', ({ source, data }) => {
    if (source !== parent) return;
    if (data === 'yazdir') print();
    if (data === 'kaydet') parent.postMessage({ kayit: snapshot() }, '*');
  });
  ours.remove();
})()</script>`;

export class Frame {
  #place: HTMLElement;
  #frame: HTMLIFrameElement | undefined;
  #width = PAPER;
  #height = 0;
  #saved: ((html: string) => void) | undefined;

  constructor(place: HTMLElement) {
    this.#place = place;
    addEventListener('message', ({ source, data }) => {
      if (!this.#frame || source !== this.#frame.contentWindow) return;
      const { en, boy, kayit } = data as { en?: unknown; boy?: unknown; kayit?: unknown };
      if (typeof kayit === 'string') this.#saved?.(kayit);
      if (typeof en !== 'number' || typeof boy !== 'number') return;
      this.#width = Math.max(this.#width, Math.min(en, 4000));
      this.#height = Math.max(this.#height, Math.min(boy, 200_000));
      this.#fit();
    });
    new ResizeObserver(() => this.#fit()).observe(place);
  }

  show(html: string): void {
    const doctype = /^\s*<!doctype[^>]*>/i.exec(html)?.[0] ?? '';
    const frame = document.createElement('iframe');
    frame.sandbox.add('allow-scripts', 'allow-modals');
    frame.title = t`Faturanın görünümü`;
    this.#width = Math.min(Math.max(PAPER, this.#place.clientWidth), WIDEST);
    this.#height = 0;
    frame.style.width = `${this.#width}px`;
    frame.srcdoc = `${doctype}<meta http-equiv="Content-Security-Policy" content="${POLICY}">${html.slice(doctype.length)}${INSIDE}`;
    this.clear();
    this.#place.append(frame);
    this.#frame = frame;
  }

  #fit(): void {
    if (!this.#frame || !this.#height) return;
    const scale = Math.min(1, this.#place.clientWidth / this.#width);
    this.#frame.style.width = `${this.#width}px`;
    this.#frame.style.height = `${this.#height}px`;
    this.#frame.style.scale = String(scale);
    this.#place.style.height = `${this.#height * scale}px`;
  }

  clear(): void {
    this.#frame?.remove();
    this.#frame = undefined;
  }

  /** Çerçevede çizilmiş hâl. Faturanın betiği yanıtı engellerse boş döner. */
  snapshot(): Promise<string | undefined> {
    return new Promise((resolve) => {
      if (!this.#frame?.contentWindow) return resolve(undefined);
      const finish = (html?: string) => {
        clearTimeout(timer);
        this.#saved = undefined;
        resolve(html);
      };
      const timer = setTimeout(finish, 2000);
      this.#saved = finish;
      this.#frame.contentWindow.postMessage('kaydet', '*');
    });
  }

  print(): void {
    this.#frame?.contentWindow?.postMessage('yazdir', '*');
  }
}
