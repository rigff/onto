// Слова и события tinyasr в том виде, в каком движок отдает их в JSON,
// склейка слов в текст и состояние транскрипта: финал, открытые слова, хвост.

export interface RecognizedWord {
  text: string;
  start?: number;
  end?: number;
  /** join=true: слово крепится к предыдущему без пробела (слоги, знаки). */
  join?: boolean;
}

export interface RecognizerEvent {
  type: string;
  words?: RecognizedWord[];
  open?: RecognizedWord[];
  tail?: RecognizedWord[];
}

export interface TranscriptSnapshot {
  committed: string;
  partial: string;
  full: string;
}

/**
 * Склейка слов в текст по правилам официального демо tinyasr: пробел перед
 * каждым словом, кроме первого в строке и слов с join (текст в word.text
 * пробелов не содержит). Токены "\n" и "\n\n" вставляются как переносы.
 */
export function renderWords(words: RecognizedWord[]): string {
  let text = "";
  let atLineStart = true;
  for (const word of words) {
    if (word.text === "\n" || word.text === "\n\n") {
      text += word.text;
      atLineStart = true;
      continue;
    }
    if (!atLineStart && !word.join) {
      text += " ";
    }
    text += word.text;
    atLineStart = false;
  }
  return text;
}

export class TranscriptState {
  private committed: RecognizedWord[] = [];
  private open: RecognizedWord[] = [];
  private tail: RecognizedWord[] = [];

  reset(): void {
    this.committed = [];
    this.open = [];
    this.tail = [];
  }

  /** После finish незакрытые слова больше не отдельный хвост: commit уже пришел. */
  clearOpenWords(): void {
    this.open = [];
    this.tail = [];
  }

  /** Применяет JSON-массив событий push/finish; битый JSON не должен ронять воркер. */
  drain(json: string): void {
    if (!json.trim()) return;
    try {
      for (const event of JSON.parse(json) as RecognizerEvent[]) {
        this.applyEvent(event);
      }
    } catch {
      // Битый JSON от движка игнорируем: следующее событие придет целиком.
    }
  }

  snapshot(): TranscriptSnapshot {
    return {
      committed: renderWords(this.committed),
      partial: renderWords([...this.open, ...this.tail]),
      full: renderWords([...this.committed, ...this.open, ...this.tail]),
    };
  }

  private applyEvent(event: RecognizerEvent): void {
    if (event.type === "commit" && event.words) {
      this.committed.push(...event.words);
      this.open = [];
      this.tail = [];
    }
    if (event.type === "partial") {
      this.open = event.open ?? [];
      this.tail = event.tail ?? [];
    }
    if (event.type === "replace" && event.words) {
      this.committed = [...event.words];
      this.open = [];
      this.tail = [];
    }
  }
}
