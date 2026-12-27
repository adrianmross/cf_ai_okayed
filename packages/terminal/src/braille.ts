/** Two by four dots in a character: the bit each lights in Unicode's braille block. */
const DOTS = [[0x01, 0x08], [0x02, 0x10], [0x04, 0x20], [0x40, 0x80]] as const;

/** A grid of dots, two across and four down in each character. */
export class Dots {
  readonly cols: number;
  readonly rows: number;
  readonly width: number;
  readonly height: number;
  private readonly cells: Uint8Array;

  constructor(cols: number, rows: number) {
    this.cols = cols;
    this.rows = rows;
    this.width = cols * 2;
    this.height = rows * 4;
    this.cells = new Uint8Array(cols * rows);
  }

  /** Lights the dot nearest to this point. Outside the grid, nothing happens. */
  set(x: number, y: number): void {
    const [px, py] = [Math.round(x), Math.round(y)];
    if (px < 0 || py < 0 || px >= this.width || py >= this.height) return;
    this.cells[(py >> 2) * this.cols + (px >> 1)]! |= DOTS[py & 3]![(px & 1) as 0 | 1]!;
  }

  toLines(): string[] {
    return Array.from({ length: this.rows }, (_, y) => String.fromCodePoint(...Array.from(this.cells.subarray(y * this.cols, (y + 1) * this.cols), (c) => 0x2800 + c)));
  }
}
