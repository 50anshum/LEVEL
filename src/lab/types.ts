// The plugin contract for Particle Playground experiments.
//
// An experiment is registered with a small, synchronous *definition* (metadata, parameter
// schema, presets) and a lazy `load()` that returns the heavy simulation module. The lab
// app builds the UI from the definition alone, so adding an experiment never touches app code:
// write a module that satisfies `ExperimentModule` and add one entry to registry.ts.

export type ParamValue = number | string | boolean;
export type Params = Record<string, ParamValue>;

interface ParamBase {
  key: string;
  label: string;
  help?: string;
  /** If true, changing the value restarts the simulation from the current preset. */
  restart?: boolean;
}

export interface NumberParam extends ParamBase {
  kind: 'number';
  min: number;
  max: number;
  step?: number;
  /** Slider maps logarithmically between min and max (min must be > 0). */
  scale?: 'linear' | 'log';
  unit?: string;
  default: number;
}

export interface SelectParam extends ParamBase {
  kind: 'select';
  options: { value: string; label: string }[];
  default: string;
}

export interface BooleanParam extends ParamBase {
  kind: 'boolean';
  default: boolean;
}

export type ParamSpec = NumberParam | SelectParam | BooleanParam;

export interface PresetSpec {
  id: string;
  label: string;
  description: string;
}

export type Tone = 'ok' | 'warn' | 'bad' | 'neutral';

export interface Stat {
  key: string;
  label: string;
  value: string;
  tone?: Tone;
  help?: string;
}

/** Something the user must know about: always shown, never silent. */
export interface LabStatus {
  level: 'info' | 'warning' | 'error';
  title: string;
  detail: string;
  suggestions?: string[];
}

export interface Theme {
  paper: string;
  gridMinor: string;
  gridMajor: string;
  axis: string;
  ink: string;
  pencil: string;
  lime: string;
  limeDim: string;
  margin: string;
  amber: string;
  fontMono: string;
}

export interface ExperimentContext {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  /** CSS pixel size of the canvas. Drawing uses CSS pixels; the context is pre-scaled by dpr. */
  width: number;
  height: number;
  dpr: number;
  theme: Theme;
  reducedMotion: boolean;
  /** Report a problem or notice; errors pause the simulation. */
  report(status: LabStatus): void;
  /** Ask the app to refresh parameter controls (e.g. after a preset changes them). */
  paramsChanged(params: Params): void;
}

export interface LabPointer {
  /** CSS pixels relative to the canvas. */
  x: number;
  y: number;
  pointerType: string;
}

/** A time series the app plots under the stats, e.g. relative energy error. */
export interface Series {
  label: string;
  /** Short explanation of what a good curve looks like. */
  hint: string;
  t: ArrayLike<number>;
  v: ArrayLike<number>;
  length: number;
}

/** One choice in an experiment's particle palette, shown above the canvas. */
export interface PaletteItem {
  id: string;
  label: string;
  /** Fill colour of the swatch ('transparent' for tools). */
  swatch: string;
  /** Optional rim colour. */
  ring?: string;
  /** Optional sign drawn on the swatch, e.g. '+'. */
  glyph?: string;
  /** Drawn as a ring instead of a disc (antimatter). */
  hollow?: boolean;
  hint: string;
}

export interface ExperimentInstance {
  /** Advance by `realDt` seconds of wall-clock time. The instance decides the sim-time mapping. */
  step(realDt: number): void;
  render(): void;
  /** Restart from a preset (or the current one). */
  reset(presetId?: string): void;
  setParams(patch: Params): void;
  getParams(): Params;
  resize(width: number, height: number, dpr: number): void;
  stats(): Stat[];
  series?(): Series | null;
  /**
   * Draws a custom diagnostic plot (e.g. an effective potential) in the panel's plot area.
   * Takes precedence over series(). Returns a text description for screen readers.
   */
  inset?(c: CanvasRenderingContext2D, width: number, height: number): string;
  /** Title and hint shown under the inset plot. */
  insetCaption?(): { label: string; hint: string };
  /** Applies a scenario built by the prompt parser (beyond what presets and params express). */
  applyScenario?(scenario: Record<string, unknown>): void;
  /** Plain-language description of the current scene for screen readers. */
  describe(): string;
  // Optional view controls. Implementing them enables pan / zoom / fit in the toolbar.
  panBy?(dx: number, dy: number): void;
  zoomAt?(factor: number, x: number, y: number): void;
  fitView?(): void;
  // Optional "add" tool interaction.
  pointerDown?(p: LabPointer): void;
  pointerMove?(p: LabPointer): void;
  pointerUp?(p: LabPointer): void;
  pointerCancel?(): void;
  /** Keyboard-accessible equivalent of the add tool. */
  addRandom?(): void;
  /** Selects the palette item the add tool places. */
  setPalette?(id: string): void;
  /** Removes everything from the scene. */
  clear?(): void;
  dispose(): void;
}

export interface ExperimentModule {
  create(ctx: ExperimentContext, params: Params, presetId: string): ExperimentInstance;
}

export interface ExperimentDefinition {
  id: string;
  title: string;
  /** One line shown in the picker. */
  tagline: string;
  /** Established physics, or a named speculative hypothesis (must be labelled in the UI). */
  status: 'established' | 'speculative';
  /** Optional qualifier shown next to the status, e.g. "unobserved in nature". */
  statusNote?: string;
  /** Anchor on the Physics notes page. */
  notes: string;
  params: ParamSpec[];
  presets: PresetSpec[];
  defaultPreset: string;
  /** Words the prompt parser (phase 3) uses to route plain-language requests. */
  keywords: string[];
  /** Name of the add-tool action, if the experiment supports one, e.g. "Add body". */
  addLabel?: string;
  /** One line under the canvas explaining what tapping and dragging do. */
  hint?: string;
  /** Particle palette shown above the canvas; the instance receives the choice via setPalette. */
  palette?: PaletteItem[];
  load(): Promise<ExperimentModule>;
}

export function defaultParams(def: ExperimentDefinition): Params {
  const p: Params = {};
  for (const s of def.params) p[s.key] = s.default;
  return p;
}
