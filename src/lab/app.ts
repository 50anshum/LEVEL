// Particle Playground app shell: builds the UI from experiment definitions, runs the frame
// loop, routes input, and surfaces every problem the experiment reports.
import { EXPERIMENTS, findExperiment } from './registry';
import { SeriesPlot, formatValue } from './plot';
import { EXAMPLES, FAILURE_TITLES, parsePrompt, type PromptResult } from './prompt';
import { AiError, DEFAULT_MODEL, aiParse, defaultBaseUrl, listModels, loadKey, loadSettings, saveKey, saveSettings, type AiSettings } from './ai';
import {
  defaultParams,
  type ExperimentContext,
  type ExperimentDefinition,
  type ExperimentInstance,
  type LabStatus,
  type NumberParam,
  type ParamSpec,
  type Params,
} from './types';
import { fitCanvas, readTheme } from './view';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const BASE = import.meta.env.BASE_URL;

export function startLab(): void {
  const canvas = $<HTMLCanvasElement>('lab-canvas');
  const ctx2d = canvas.getContext('2d', { alpha: false });
  const expSelect = $<HTMLSelectElement>('exp-select');
  const presetSelect = $<HTMLSelectElement>('preset-select');
  const presetDesc = $('preset-desc');
  const statusTag = $('exp-status');
  const form = $<HTMLFormElement>('param-form');
  const statsEl = $('stats');
  const statusEl = $('lab-status');
  const playBtn = $<HTMLButtonElement>('btn-play');
  const stepBtn = $<HTMLButtonElement>('btn-step');
  const resetBtn = $<HTMLButtonElement>('btn-reset');
  const fitBtn = $<HTMLButtonElement>('btn-fit');
  const addBtn = $<HTMLButtonElement>('btn-add');
  const toolAdd = $<HTMLButtonElement>('tool-add');
  const toolPan = $<HTMLButtonElement>('tool-pan');
  const fpsEl = $('fps');
  const seriesCanvas = $<HTMLCanvasElement>('series-canvas');
  const seriesCaption = $('series-caption');
  const seriesHint = $('series-hint');
  const live = $('lab-live');
  const statusNote = $('exp-status-note');
  const stageHint = $('stage-hint');
  const promptForm = $<HTMLFormElement>('prompt-form');
  const promptInput = $<HTMLTextAreaElement>('prompt-input');
  const promptSubmit = document.querySelector<HTMLButtonElement>('#prompt-form button[type="submit"]')!;
  const promptResult = $('prompt-result');
  const promptExamples = $('prompt-examples');
  const notesBtn = $<HTMLButtonElement>('btn-notes');
  const tabSimulate = $<HTMLButtonElement>('tab-simulate');
  const tabNotes = $<HTMLButtonElement>('tab-notes');
  const paneSimulate = $('pane-simulate');
  const paneNotes = $('pane-notes');
  const notesTopic = $<HTMLSelectElement>('notes-topic');
  const notesBody = $('notes-body');
  const panel = document.querySelector<HTMLElement>('.lab-panel')!;
  const paletteEl = $('palette');
  const saveBtn = $<HTMLButtonElement>('btn-save');
  const shareBtn = $<HTMLButtonElement>('btn-share');
  const fullBtn = $<HTMLButtonElement>('btn-full');
  const stageSection = document.querySelector<HTMLElement>('.lab-stage')!;
  /** Palette choice per experiment, kept when switching back and forth. */
  const paletteChoice = new Map<string, string>();

  if (!ctx2d) {
    showStatus({
      level: 'error',
      title: 'This browser cannot draw the simulation',
      detail: 'Canvas 2D is unavailable, which usually means hardware acceleration is disabled or the browser is very old.',
      suggestions: ['Update the browser', 'Enable hardware acceleration in browser settings'],
    });
    return;
  }
  const ctx: CanvasRenderingContext2D = ctx2d;

  const theme = readTheme();
  const plot = new SeriesPlot(seriesCanvas, theme);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let def: ExperimentDefinition = EXPERIMENTS[0];
  let inst: ExperimentInstance | null = null;
  let running = false;
  let errored = false;
  let tool: 'add' | 'pan' = 'add';
  let size = fitCanvas(canvas, ctx);
  let dirty = true;
  let loadToken = 0;
  let reducedMotionNoted = false;
  // Development only: lets automated checks fast-forward a simulation. Stripped from builds.
  if (import.meta.env.DEV) {
    (window as unknown as Record<string, unknown>).__lab = {
      advance(seconds: number) {
        for (let k = 0; k < Math.round(seconds * 60); k++) inst?.step(1 / 60);
        dirty = true;
        renderStats();
      },
    };
  }
  let lastPrompt = '';

  // ---- status banner ------------------------------------------------------------------

  let statusTimer = 0;
  function showStatus(s: LabStatus): void {
    window.clearTimeout(statusTimer);
    statusEl.hidden = false;
    statusEl.dataset.level = s.level;
    statusEl.replaceChildren();
    const title = document.createElement('p');
    title.className = 'status-title';
    title.textContent = s.title;
    const detail = document.createElement('p');
    detail.textContent = s.detail;
    statusEl.append(title, detail);
    if (s.suggestions?.length) {
      const p = document.createElement('p');
      p.className = 'status-try';
      p.textContent = 'Try:';
      const ul = document.createElement('ul');
      for (const t of s.suggestions) {
        const li = document.createElement('li');
        li.textContent = t;
        ul.append(li);
      }
      statusEl.append(p, ul);
    }
    const actions = document.createElement('div');
    actions.className = 'status-actions';
    if (s.level === 'error') {
      const r = document.createElement('button');
      r.type = 'button';
      r.textContent = 'Reset preset';
      r.addEventListener('click', () => doReset());
      actions.append(r);
    }
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'Dismiss';
    close.addEventListener('click', hideStatus);
    actions.append(close);
    statusEl.append(actions);
    if (s.level === 'info') statusTimer = window.setTimeout(hideStatus, 7000);
  }
  function hideStatus(): void {
    statusEl.hidden = true;
  }

  function announce(msg: string): void {
    live.textContent = '';
    window.setTimeout(() => (live.textContent = msg), 30);
  }

  // ---- experiment lifecycle -------------------------------------------------------------

  const context: ExperimentContext = {
    canvas,
    ctx,
    get width() {
      return size.w;
    },
    get height() {
      return size.h;
    },
    get dpr() {
      return size.dpr;
    },
    theme,
    reducedMotion,
    report(s) {
      showStatus(s);
      if (s.level === 'error') {
        errored = true;
        setRunning(false);
      }
      announce(`${s.title}. ${s.detail}`);
    },
    paramsChanged(params) {
      syncControls(params);
    },
  };

  for (const e of EXPERIMENTS) {
    const o = document.createElement('option');
    o.value = e.id;
    o.textContent = e.status === 'speculative' ? `${e.title} (speculative)` : e.title;
    expSelect.append(o);
  }

  async function loadExperiment(next: ExperimentDefinition, presetId?: string): Promise<void> {
    const token = ++loadToken;
    def = next;
    expSelect.value = def.id;
    statusTag.textContent = def.status === 'speculative' ? 'Speculative hypothesis' : 'Established physics';
    statusTag.dataset.status = def.status;
    statusNote.textContent = def.statusNote ? `(${def.statusNote})` : '';
    notesBtn.textContent = `How this works: ${def.title}`;
    if (!paneNotes.hidden) void showNotes(def.notes);
    stageHint.textContent = def.hint ?? 'Scroll or pinch to zoom; drag to pan.';
    presetSelect.replaceChildren(
      ...def.presets.map((p) => {
        const o = document.createElement('option');
        o.value = p.id;
        o.textContent = p.label;
        return o;
      }),
    );
    const preset = def.presets.find((p) => p.id === presetId) ? presetId! : def.defaultPreset;
    presetSelect.value = preset;
    buildForm(def.params);
    addBtn.hidden = !def.addLabel;
    toolAdd.hidden = !def.addLabel;
    buildPalette();
    if (def.addLabel) toolAdd.textContent = def.addLabel;
    try {
      const mod = await def.load();
      if (token !== loadToken) return;
      inst?.dispose();
      inst = mod.create(context, defaultParams(def), preset);
      // Fixed diagrams have no camera: hide the tools that would do nothing.
      toolPan.hidden = !inst.panBy;
      fitBtn.hidden = !inst.fitView;
      if (!inst.panBy && tool === 'pan') setTool('add');
      if (def.palette) inst.setPalette?.(currentPaletteId());
      errored = false;
      hideStatus();
      describePreset();
      updateUrl();
      dirty = true;
      // Always start running: the simulation is what the visitor came for. With reduced motion
      // requested, say once how to pause instead of silently showing a frozen canvas.
      setRunning(true);
      if (reducedMotion && !reducedMotionNoted) {
        reducedMotionNoted = true;
        showStatus({
          level: 'info',
          title: 'Your system asks for reduced motion',
          detail: 'The simulation is running because you opened it. Press Pause or the space bar to stop it at any time.',
        });
      }
    } catch (err) {
      showStatus({
        level: 'error',
        title: `Could not load ${def.title}`,
        detail: `The experiment's code failed to download or start (${err instanceof Error ? err.message : String(err)}).`,
        suggestions: ['Check your connection and reload the page'],
      });
    }
  }

  // ---- particle palette ----------------------------------------------------------------------

  function currentPaletteId(): string {
    const items = def.palette ?? [];
    return paletteChoice.get(def.id) ?? items[0]?.id ?? '';
  }

  function selectPalette(id: string): void {
    paletteChoice.set(def.id, id);
    for (const b of paletteEl.querySelectorAll<HTMLButtonElement>('button[role="radio"]')) {
      const on = b.dataset.id === id;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    }
    const item = def.palette?.find((i) => i.id === id);
    if (item) stageHint.textContent = `${item.label}: ${item.hint} Tap to place, drag to throw.`;
    inst?.setPalette?.(id);
    setTool('add');
  }

  function buildPalette(): void {
    paletteEl.replaceChildren();
    const items = def.palette;
    paletteEl.hidden = !items;
    if (!items) return;
    if (!paletteChoice.has(def.id)) paletteChoice.set(def.id, items.find((i) => i.id === 'blackhole')?.id ?? items[0].id);
    items.forEach((item, k) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.dataset.id = item.id;
      b.title = item.hint;
      const sw = document.createElement('span');
      sw.className = 'swatch';
      sw.setAttribute('aria-hidden', 'true');
      if (item.hollow) {
        sw.style.border = `2px solid ${item.swatch}`;
        sw.style.color = item.swatch;
      } else {
        sw.style.background = item.swatch;
        if (item.ring) sw.style.boxShadow = `0 0 0 2px ${item.ring}`;
      }
      if (item.glyph) sw.textContent = item.glyph;
      const key = k < 10 ? ` (${(k + 1) % 10})` : '';
      b.setAttribute('aria-label', `${item.label}${key}`);
      b.append(sw, document.createTextNode(item.label));
      b.addEventListener('click', () => selectPalette(item.id));
      b.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const next = items[(k + (e.key === 'ArrowRight' ? 1 : items.length - 1)) % items.length];
        selectPalette(next.id);
        paletteEl.querySelector<HTMLButtonElement>(`button[data-id="${next.id}"]`)?.focus();
      });
      paletteEl.append(b);
    });
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'palette-clear';
    clear.textContent = 'Clear all';
    clear.addEventListener('click', () => {
      inst?.clear?.();
      dirty = true;
      announce('Everything removed.');
    });
    paletteEl.append(clear);
    selectPalette(currentPaletteId());
  }

  // ---- save, share, full screen ----------------------------------------------------------------

  saveBtn.addEventListener('click', () => {
    canvas.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `particle-playground-${def.id}-${presetSelect.value}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      announce('Image saved.');
    }, 'image/png');
  });

  /** A link that reopens this experiment, preset, prompt and every changed setting. */
  function shareUrl(): string {
    const u = new URL(window.location.href);
    u.search = '';
    u.searchParams.set('exp', def.id);
    u.searchParams.set('preset', presetSelect.value);
    if (lastPrompt) u.searchParams.set('q', lastPrompt);
    const now = inst?.getParams() ?? {};
    const changed: string[] = [];
    for (const spec of def.params) {
      const v = now[spec.key];
      if (v !== undefined && v !== spec.default) changed.push(`${spec.key}~${String(v)}`);
    }
    if (changed.length) u.searchParams.set('set', changed.join(';'));
    return u.toString();
  }

  shareBtn.addEventListener('click', async () => {
    const url = shareUrl();
    try {
      await navigator.clipboard.writeText(url);
      shareBtn.textContent = 'Link copied';
      announce('Link copied to the clipboard.');
    } catch {
      window.prompt('Copy this link:', url);
    }
    setTimeout(() => (shareBtn.textContent = 'Copy link'), 1800);
  });

  /** Applies settings from a shared link's set= parameter, ignoring anything unknown or out of range. */
  function applySharedSettings(raw: string): void {
    const patch: Params = {};
    for (const pair of raw.split(';')) {
      const [key, value] = pair.split('~');
      const spec = def.params.find((s) => s.key === key);
      if (!spec || value === undefined) continue;
      if (spec.kind === 'number') {
        const n = Number(value);
        if (Number.isFinite(n)) patch[key] = Math.min(spec.max, Math.max(spec.min, n));
      } else if (spec.kind === 'boolean') patch[key] = value === 'true';
      else if (spec.options.some((o) => o.value === value)) patch[key] = value;
    }
    if (Object.keys(patch).length && inst) {
      inst.setParams(patch);
      syncControls(inst.getParams());
    }
  }

  fullBtn.hidden = !document.fullscreenEnabled;
  fullBtn.addEventListener('click', () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void stageSection.requestFullscreen();
  });
  document.addEventListener('fullscreenchange', () => {
    fullBtn.textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen';
  });

  function describePreset(): void {
    const p = def.presets.find((x) => x.id === presetSelect.value);
    presetDesc.textContent = p?.description ?? '';
  }

  function doReset(): void {
    if (!inst) return;
    inst.reset(presetSelect.value);
    errored = false;
    hideStatus();
    dirty = true;
    announce('Simulation reset.');
  }

  function updateUrl(): void {
    const u = new URL(window.location.href);
    u.searchParams.set('exp', def.id);
    u.searchParams.set('preset', presetSelect.value);
    if (lastPrompt) u.searchParams.set('q', lastPrompt);
    else u.searchParams.delete('q');
    history.replaceState(null, '', u);
  }

  // ---- parameter form ---------------------------------------------------------------------

  const LOG_STEPS = 1000;
  const toSlider = (s: NumberParam, v: number) =>
    s.scale === 'log' ? Math.round((Math.log(v / s.min) / Math.log(s.max / s.min)) * LOG_STEPS) : v;
  const fromSlider = (s: NumberParam, raw: number) => {
    if (s.scale !== 'log') return raw;
    const v = s.min * Math.pow(s.max / s.min, raw / LOG_STEPS);
    return Number(v.toPrecision(3));
  };

  function buildForm(specs: ParamSpec[]): void {
    form.replaceChildren();
    for (const s of specs) {
      const id = `param-${s.key}`;
      const field = document.createElement('div');
      field.className = `field field-${s.kind}`;
      const label = document.createElement('label');
      label.htmlFor = id;
      label.textContent = s.label;
      let input: HTMLInputElement | HTMLSelectElement;
      if (s.kind === 'number') {
        const out = document.createElement('output');
        out.id = `${id}-out`;
        out.htmlFor.add(id);
        label.append(' ', out);
        const r = document.createElement('input');
        r.type = 'range';
        if (s.scale === 'log') {
          r.min = '0';
          r.max = String(LOG_STEPS);
          r.step = '1';
        } else {
          r.min = String(s.min);
          r.max = String(s.max);
          r.step = String(s.step ?? (s.max - s.min) / 100);
        }
        r.addEventListener('input', () => {
          const v = fromSlider(s, Number(r.value));
          setOutput(s, out, r, v);
          inst?.setParams({ [s.key]: v });
          if (s.restart) doReset();
          dirty = true;
        });
        input = r;
        field.append(label, r);
      } else if (s.kind === 'select') {
        const sel = document.createElement('select');
        for (const o of s.options) {
          const opt = document.createElement('option');
          opt.value = o.value;
          opt.textContent = o.label;
          sel.append(opt);
        }
        sel.addEventListener('change', () => {
          inst?.setParams({ [s.key]: sel.value });
          if (s.restart) doReset();
          dirty = true;
        });
        input = sel;
        field.append(label, sel);
      } else {
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.addEventListener('change', () => {
          inst?.setParams({ [s.key]: cb.checked });
          if (s.restart) doReset();
          dirty = true;
        });
        input = cb;
        field.append(cb, label);
      }
      input.id = id;
      input.name = s.key;
      if (s.help) {
        const help = document.createElement('p');
        help.className = 'help';
        help.id = `${id}-help`;
        help.textContent = s.help;
        input.setAttribute('aria-describedby', help.id);
        field.append(help);
      }
      form.append(field);
    }
    syncControls(defaultParams(def));
  }

  function setOutput(s: NumberParam, out: HTMLOutputElement, r: HTMLInputElement, v: number): void {
    const text = `${formatValue(v)}${s.unit ? ` ${s.unit}` : ''}`;
    out.value = text;
    r.setAttribute('aria-valuetext', text);
  }

  function syncControls(params: Params): void {
    for (const s of def.params) {
      const el = document.getElementById(`param-${s.key}`) as HTMLInputElement | HTMLSelectElement | null;
      const v = params[s.key];
      if (!el || v === undefined) continue;
      if (s.kind === 'number' && el instanceof HTMLInputElement) {
        el.value = String(toSlider(s, Number(v)));
        setOutput(s, document.getElementById(`param-${s.key}-out`) as HTMLOutputElement, el, Number(v));
      } else if (s.kind === 'boolean' && el instanceof HTMLInputElement) {
        el.checked = Boolean(v);
      } else {
        el.value = String(v);
      }
    }
  }

  form.addEventListener('submit', (e) => e.preventDefault());

  // ---- stats readout ----------------------------------------------------------------------

  const statNodes = new Map<string, { dd: HTMLElement; dt: HTMLElement }>();
  function renderStats(): void {
    if (!inst) return;
    const stats = inst.stats();
    const seen = new Set<string>();
    for (const s of stats) {
      seen.add(s.key);
      let node = statNodes.get(s.key);
      if (!node) {
        const dt = document.createElement('dt');
        const dd = document.createElement('dd');
        statsEl.append(dt, dd);
        node = { dt, dd };
        statNodes.set(s.key, node);
      }
      node.dt.textContent = s.label;
      node.dd.textContent = s.value;
      node.dd.dataset.tone = s.tone ?? 'neutral';
      node.dd.title = s.help ?? '';
    }
    for (const [k, node] of statNodes) {
      if (!seen.has(k)) {
        node.dt.remove();
        node.dd.remove();
        statNodes.delete(k);
      }
    }
    if (inst.inset) {
      const cap = inst.insetCaption?.();
      seriesCaption.textContent = cap?.label ?? '';
      seriesHint.textContent = cap?.hint ?? '';
      const ic = seriesCanvas.getContext('2d')!;
      const { w, h } = fitCanvas(seriesCanvas, ic);
      seriesCanvas.setAttribute('aria-label', inst.inset(ic, w, h));
    } else {
      const series = inst.series?.() ?? null;
      seriesCaption.textContent = series?.label ?? '';
      seriesHint.textContent = series?.hint ?? '';
      const summary = plot.draw(series);
      seriesCanvas.setAttribute('aria-label', summary);
    }
    canvas.setAttribute('aria-label', `${inst.describe()} ${running ? 'Running.' : 'Paused.'}`);
  }

  // ---- transport ----------------------------------------------------------------------------

  function setRunning(on: boolean): void {
    running = on;
    playBtn.textContent = on ? 'Pause' : 'Play';
    playBtn.setAttribute('aria-pressed', String(on));
    stepBtn.disabled = on;
  }

  playBtn.addEventListener('click', togglePlay);
  function togglePlay(): void {
    if (!running && errored) doReset();
    setRunning(!running);
    announce(running ? 'Running.' : 'Paused.');
  }
  stepBtn.addEventListener('click', () => {
    if (errored) return;
    inst?.step(1 / 60);
    dirty = true;
  });
  resetBtn.addEventListener('click', doReset);
  fitBtn.addEventListener('click', () => {
    inst?.fitView?.();
    dirty = true;
  });
  addBtn.addEventListener('click', () => {
    inst?.addRandom?.();
    dirty = true;
  });
  function setTool(t: 'add' | 'pan'): void {
    tool = t;
    toolAdd.setAttribute('aria-pressed', String(t === 'add'));
    toolPan.setAttribute('aria-pressed', String(t === 'pan'));
    canvas.dataset.tool = t;
  }
  toolAdd.addEventListener('click', () => setTool('add'));
  toolPan.addEventListener('click', () => setTool('pan'));
  setTool('add');

  expSelect.addEventListener('change', () => {
    const next = findExperiment(expSelect.value);
    lastPrompt = '';
    if (next) void loadExperiment(next);
  });
  presetSelect.addEventListener('change', () => {
    lastPrompt = '';
    describePreset();
    doReset();
    updateUrl();
  });

  // ---- prompt box ---------------------------------------------------------------------------

  function list(title: string, items: string[], cls = ''): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = `prompt-section ${cls}`;
    const h = document.createElement('p');
    h.className = 'prompt-section-title';
    h.textContent = title;
    const ul = document.createElement('ul');
    for (const t of items) {
      const li = document.createElement('li');
      li.textContent = t;
      ul.append(li);
    }
    wrap.append(h, ul);
    return wrap;
  }

  function exampleButtons(items: string[]): HTMLElement {
    const ul = document.createElement('ul');
    ul.className = 'prompt-chips';
    for (const t of items) {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = t;
      b.addEventListener('click', () => {
        promptInput.value = t;
        void runPrompt(t);
      });
      li.append(b);
      ul.append(li);
    }
    return ul;
  }

  function renderPromptResult(r: PromptResult): void {
    promptResult.hidden = false;
    promptResult.replaceChildren();
    promptResult.dataset.ok = String(r.ok);
    if (r.ok) {
      const h = document.createElement('p');
      h.className = 'prompt-head';
      h.textContent = 'Running it.';
      promptResult.append(h, list('What I understood', r.understood));
      if (r.notes.length) promptResult.append(list('Noted', r.notes, 'notes'));
      return;
    }
    const h = document.createElement('p');
    h.className = 'prompt-head';
    h.textContent = `Can’t run this: ${FAILURE_TITLES[r.kind].toLowerCase()}`;
    const failed = document.createElement('div');
    failed.className = 'prompt-section failed';
    const ft = document.createElement('p');
    ft.className = 'prompt-section-title';
    ft.textContent = 'What failed';
    const fd = document.createElement('p');
    fd.textContent = r.failed;
    failed.append(ft, fd);
    const tryTitle = document.createElement('p');
    tryTitle.className = 'prompt-section-title';
    tryTitle.textContent = 'Try one of these';
    const canDo = document.createElement('details');
    const sum = document.createElement('summary');
    sum.textContent = 'What the lab can do';
    const ul = document.createElement('ul');
    for (const t of r.canDo) {
      const li = document.createElement('li');
      li.textContent = t;
      ul.append(li);
    }
    canDo.append(sum, ul);
    promptResult.append(h, list('What I understood', r.understood), failed, canDo, tryTitle, exampleButtons(r.examples));
  }

  function rulesParse(text: string): PromptResult {
    try {
      return parsePrompt(text, EXPERIMENTS);
    } catch (err) {
      return {
        ok: false,
        kind: 'missing',
        understood: ['nothing'],
        failed: `The parser hit an internal error (${err instanceof Error ? err.message : String(err)}). This is a bug; please try rephrasing.`,
        canDo: EXPERIMENTS.map((e) => `${e.title}: ${e.tagline}`),
        examples: EXAMPLES.slice(0, 3),
      };
    }
  }

  let promptBusy = false;
  /** useAi is false for prompts from a shared link: those never spend the visitor's API credits unasked. */
  async function runPrompt(text: string, useAi = true): Promise<void> {
    if (promptBusy) return;
    let r: PromptResult;
    if (useAi && aiSettings.enabled) {
      promptBusy = true;
      promptSubmit.disabled = true;
      promptResult.hidden = false;
      promptResult.dataset.ok = 'true';
      promptResult.replaceChildren(Object.assign(document.createElement('p'), { className: 'prompt-head', textContent: `Asking ${aiSettings.model || 'the model'}…` }));
      promptResult.setAttribute('aria-busy', 'true');
      try {
        r = await aiParse(text, EXPERIMENTS, aiSettings, aiKey());
        if (!r.ok) {
          // The model declined; the rules may still know what to do. Say so either way.
          const rules = rulesParse(text);
          if (rules.ok) {
            rules.notes.unshift(`The AI model could not run this (${r.failed}) The built-in rules found a match, so that is what runs.`);
            r = rules;
          }
        }
      } catch (err) {
        const why = err instanceof AiError ? err.message : `Unexpected error: ${err instanceof Error ? err.message : String(err)}`;
        r = rulesParse(text);
        const msg = `AI reading failed: ${why} Used the built-in rules instead.`;
        if (r.ok) r.notes.unshift(msg);
        else r.understood.unshift(msg);
        setAiStatus(why, 'bad');
      } finally {
        promptBusy = false;
        promptSubmit.disabled = false;
        promptResult.removeAttribute('aria-busy');
      }
    } else {
      r = rulesParse(text);
    }
    renderPromptResult(r);
    if (!r.ok) {
      announce(`Can’t run this. ${r.failed}`);
      return;
    }
    const next = findExperiment(r.experiment)!;
    lastPrompt = text.trim();
    if (next !== def || !inst) await loadExperiment(next, r.preset);
    else {
      presetSelect.value = r.preset;
      inst.reset(r.preset);
    }
    if (!inst) return;
    presetSelect.value = r.preset;
    describePreset();
    if (r.scenario) inst.applyScenario?.(r.scenario);
    const current = inst.getParams();
    const patch: Params = { ...r.params };
    for (const [k, f] of Object.entries(r.relative)) {
      const spec = def.params.find((s) => s.key === k);
      if (spec?.kind === 'number' && typeof current[k] === 'number') patch[k] = Math.min(spec.max, Math.max(spec.min, Number(current[k]) * f));
    }
    inst.setParams(patch);
    syncControls(inst.getParams());
    errored = false;
    hideStatus();
    setRunning(true);
    updateUrl();
    dirty = true;
    announce(`Running ${def.title}.`);
  }

  promptForm.addEventListener('submit', (e) => {
    e.preventDefault();
    void runPrompt(promptInput.value);
  });
  promptInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      promptForm.requestSubmit();
    }
  });
  // ---- AI reading of prompts (optional, the visitor's own key) ------------------------------
  const aiEnabled = $<HTMLInputElement>('ai-enabled');
  const aiProvider = $<HTMLSelectElement>('ai-provider');
  const aiBase = $<HTMLInputElement>('ai-base');
  const aiModel = $<HTMLInputElement>('ai-model');
  const aiModels = $<HTMLDataListElement>('ai-models');
  const aiKeyInput = $<HTMLInputElement>('ai-key');
  const aiRemember = $<HTMLInputElement>('ai-remember');
  const aiStatus = $('ai-status');
  const aiState = $('ai-state');
  const aiSettings: AiSettings = loadSettings();
  aiEnabled.checked = aiSettings.enabled;
  aiProvider.value = aiSettings.provider;
  aiBase.value = aiSettings.baseUrl;
  aiBase.placeholder = aiSettings.provider === 'nvidia' ? 'https://your-relay.example.workers.dev/v1' : 'https://api.example.com/v1';
  aiModel.value = aiSettings.model;
  aiRemember.checked = aiSettings.remember;
  aiKeyInput.value = loadKey();

  function aiKey(): string {
    return aiKeyInput.value.trim();
  }
  function setAiStatus(text: string, tone: 'ok' | 'bad' | 'neutral' = 'neutral'): void {
    aiStatus.textContent = text;
    aiStatus.dataset.tone = tone;
  }
  function updateAiState(): void {
    const on = aiSettings.enabled;
    aiState.dataset.on = String(on);
    aiState.textContent = !on ? 'off' : !aiKey() ? 'on, needs a key' : !aiSettings.baseUrl ? 'on, needs an address' : `on, ${aiSettings.model}`;
  }
  function readAiForm(): void {
    aiSettings.enabled = aiEnabled.checked;
    aiSettings.provider = aiProvider.value === 'openai' ? 'openai' : 'nvidia';
    aiSettings.baseUrl = aiBase.value.trim();
    aiSettings.model = aiModel.value.trim();
    aiSettings.remember = aiRemember.checked;
    saveSettings(aiSettings);
    saveKey(aiKey(), aiSettings.remember);
    updateAiState();
  }
  for (const el of [aiEnabled, aiBase, aiModel, aiKeyInput, aiRemember]) el.addEventListener('change', readAiForm);
  aiKeyInput.addEventListener('input', updateAiState);
  aiProvider.addEventListener('change', () => {
    const p = aiProvider.value === 'openai' ? 'openai' : 'nvidia';
    aiBase.value = defaultBaseUrl(p);
    aiModel.value = DEFAULT_MODEL[p];
    aiBase.placeholder = p === 'nvidia' ? 'https://your-relay.example.workers.dev/v1' : 'https://api.example.com/v1';
    readAiForm();
  });
  async function checkModels(test: boolean): Promise<void> {
    readAiForm();
    setAiStatus(test ? 'Testing…' : 'Fetching the model list…');
    try {
      const ids = await listModels(aiSettings, aiKey());
      aiModels.replaceChildren(...ids.map((id) => Object.assign(document.createElement('option'), { value: id })));
      const listed = ids.includes(aiSettings.model);
      setAiStatus(
        `Connected: ${ids.length} models available.${aiSettings.model ? (listed ? ` “${aiSettings.model}” is one of them.` : ` “${aiSettings.model}” is not in the list; pick one from the Model box.`) : ''}`,
        listed || !aiSettings.model ? 'ok' : 'bad',
      );
    } catch (err) {
      setAiStatus(err instanceof Error ? err.message : String(err), 'bad');
    }
  }
  $('ai-list').addEventListener('click', () => void checkModels(false));
  $('ai-test').addEventListener('click', () => void checkModels(true));
  $('ai-forget').addEventListener('click', () => {
    aiKeyInput.value = '';
    saveKey('', false);
    updateAiState();
    setAiStatus('Key forgotten on this device.');
  });
  updateAiState();

  promptExamples.replaceChildren(exampleButtons(['two heavy particles orbiting with a light one', 'light bending around a black hole', 'melt a crystal']));

  // ---- physics notes, shown in the sidebar ---------------------------------------------------
  // The notes live on lab/notes/ (one page, good for search engines and printing). The lab fetches
  // that page once and shows one section at a time in its own sidebar tab.

  let notesDoc: Document | null = null;
  async function loadNotesDoc(): Promise<Document> {
    if (!notesDoc) {
      const res = await fetch(`${BASE}lab/notes/`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      notesDoc = new DOMParser().parseFromString(await res.text(), 'text/html');
      notesTopic.replaceChildren();
      for (const sec of notesDoc.querySelectorAll<HTMLElement>('main section[id]')) {
        const h = sec.querySelector('h2');
        const opt = document.createElement('option');
        opt.value = sec.id;
        opt.textContent = h?.textContent?.trim() || sec.id;
        notesTopic.append(opt);
      }
      const intro = document.createElement('option');
      intro.value = '__intro';
      intro.textContent = 'How the lab labels its physics';
      notesTopic.prepend(intro);
    }
    return notesDoc;
  }
  async function showNotes(id: string): Promise<void> {
    const loading = document.createElement('p');
    loading.textContent = 'Loading the notes…';
    notesBody.replaceChildren(loading);
    try {
      const doc = await loadNotesDoc();
      let copy: HTMLElement;
      if (id === '__intro') {
        copy = document.createElement('div');
        const first = doc.querySelector('main');
        for (const el of first ? [...first.children] : []) {
          if (el.matches('section[id]')) break;
          if (el.matches('.lab-tabs')) continue;
          copy.append(document.importNode(el, true));
        }
      } else {
        const section = doc.getElementById(id);
        if (!section) throw new Error(`no section “${id}”`);
        copy = document.importNode(section, true) as HTMLElement;
      }
      copy.removeAttribute('id');
      for (const el of copy.querySelectorAll('[id]')) el.removeAttribute('id');
      // "Open in the lab" links point back here: turn them into a switch to the Simulate tab.
      for (const a of copy.querySelectorAll<HTMLAnchorElement>('a[href*="lab/?"], a[href$="lab/"]')) {
        const exp = new URL(a.href, location.href).searchParams.get('exp');
        a.textContent = !exp || exp === def.id ? 'Back to the simulation' : 'Open this experiment';
        a.addEventListener('click', (e) => {
          e.preventDefault();
          selectTab('simulate');
          if (exp && exp !== def.id) {
            expSelect.value = exp;
            expSelect.dispatchEvent(new Event('change'));
          }
        });
      }
      notesTopic.value = id;
      notesBody.replaceChildren(copy);
      notesBody.scrollTop = 0;
    } catch (err) {
      const p = document.createElement('p');
      p.textContent = `Could not load the notes (${err instanceof Error ? err.message : String(err)}). Check your connection and try the tab again.`;
      notesBody.replaceChildren(p);
    }
  }
  function selectTab(which: 'simulate' | 'notes'): void {
    const notes = which === 'notes';
    tabSimulate.setAttribute('aria-selected', String(!notes));
    tabNotes.setAttribute('aria-selected', String(notes));
    tabSimulate.tabIndex = notes ? -1 : 0;
    tabNotes.tabIndex = notes ? 0 : -1;
    paneSimulate.hidden = notes;
    paneNotes.hidden = !notes;
    if (notes) void showNotes(def.notes);
    panel.scrollTop = 0;
  }
  tabSimulate.addEventListener('click', () => selectTab('simulate'));
  tabNotes.addEventListener('click', () => selectTab('notes'));
  for (const t of [tabSimulate, tabNotes]) {
    t.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const next = t === tabSimulate ? tabNotes : tabSimulate;
      next.focus();
      next.click();
    });
  }
  notesTopic.addEventListener('change', () => void showNotes(notesTopic.value));
  notesBtn.addEventListener('click', () => selectTab('notes'));

  // ---- pointer input ------------------------------------------------------------------------

  const pointers = new Map<number, { x: number; y: number }>();
  let panning = false;
  let pinchDist = 0;
  const local = (e: PointerEvent | WheelEvent) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    const p = local(e);
    pointers.set(e.pointerId, p);
    if (pointers.size === 2) {
      inst?.pointerCancel?.();
      const [a, b] = [...pointers.values()];
      pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
      panning = true;
      return;
    }
    panning = tool === 'pan' || e.button === 1 || e.shiftKey || !def.addLabel;
    if (!panning) inst?.pointerDown?.({ ...p, pointerType: e.pointerType });
    dirty = true;
  });
  canvas.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const p = local(e);
    pointers.set(e.pointerId, p);
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinchDist > 0) inst?.zoomAt?.(d / pinchDist, (a.x + b.x) / 2, (a.y + b.y) / 2);
      pinchDist = d;
      inst?.panBy?.((p.x - prev.x) / 2, (p.y - prev.y) / 2);
    } else if (panning) {
      inst?.panBy?.(p.x - prev.x, p.y - prev.y);
    } else {
      inst?.pointerMove?.({ ...p, pointerType: e.pointerType });
    }
    dirty = true;
  });
  const endPointer = (e: PointerEvent, cancel: boolean) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pointers.size === 0) {
      if (!panning) {
        if (cancel) inst?.pointerCancel?.();
        else inst?.pointerUp?.({ ...local(e), pointerType: e.pointerType });
      }
      panning = false;
      pinchDist = 0;
    }
    dirty = true;
  };
  canvas.addEventListener('pointerup', (e) => endPointer(e, false));
  canvas.addEventListener('pointercancel', (e) => endPointer(e, true));
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const p = local(e);
      inst?.zoomAt?.(Math.exp(-e.deltaY * 0.0015), p.x, p.y);
      dirty = true;
    },
    { passive: false },
  );

  // ---- keyboard -----------------------------------------------------------------------------

  window.addEventListener('keydown', (e) => {
    const target = e.target as HTMLElement;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (target.closest('input, select, textarea, button, a, summary')) {
      if (!(target === canvas)) return;
    }
    const cx = size.w / 2;
    const cy = size.h / 2;
    let handled = true;
    switch (e.key) {
      case ' ':
        togglePlay();
        break;
      case '.':
        stepBtn.click();
        break;
      case 'r':
      case 'R':
        doReset();
        break;
      case 'f':
      case 'F':
        fitBtn.click();
        break;
      case 'a':
      case 'A':
        if (def.addLabel) addBtn.click();
        break;
      case '+':
      case '=':
        inst?.zoomAt?.(1.25, cx, cy);
        break;
      case '-':
      case '_':
        inst?.zoomAt?.(0.8, cx, cy);
        break;
      case 'ArrowLeft':
        inst?.panBy?.(40, 0);
        break;
      case 'ArrowRight':
        inst?.panBy?.(-40, 0);
        break;
      case 'ArrowUp':
        inst?.panBy?.(0, 40);
        break;
      case 'ArrowDown':
        inst?.panBy?.(0, -40);
        break;
      default:
        if (def.palette && /^[0-9]$/.test(e.key)) {
          const item = def.palette[(Number(e.key) + 9) % 10];
          if (item) selectPalette(item.id);
          else handled = false;
        } else handled = false;
    }
    if (handled) {
      e.preventDefault();
      dirty = true;
    }
  });

  // ---- sizing & loop --------------------------------------------------------------------------

  new ResizeObserver(() => {
    size = fitCanvas(canvas, ctx);
    inst?.resize(size.w, size.h, size.dpr);
    dirty = true;
  }).observe(canvas);

  let last = performance.now();
  let fps = 60;
  let lastStats = 0;
  function frame(now: number): void {
    // Clamp long frames so a slow frame never triggers a catch-up spiral.
    const dt = Math.min((now - last) / 1000, 1 / 30);
    last = now;
    if (dt > 0) fps += (1 / dt - fps) * 0.05;
    if (inst) {
      if (running) {
        try {
          inst.step(dt);
        } catch (err) {
          context.report({
            level: 'error',
            title: 'Simulation stopped by an internal error',
            detail: err instanceof Error ? err.message : String(err),
            suggestions: ['Reset the preset', 'Reload the page if it happens again'],
          });
        }
      }
      if (running || dirty) {
        ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
        inst.render();
        dirty = false;
      }
      if (now - lastStats > 250) {
        lastStats = now;
        renderStats();
        fpsEl.textContent = running ? `${Math.round(fps)} fps` : 'paused';
      }
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // ---- initial experiment from URL ------------------------------------------------------------

  const q = new URLSearchParams(window.location.search);
  const requested = q.get('exp');
  const sharedPrompt = q.get('q');
  const initial = findExperiment(requested) ?? EXPERIMENTS[0];
  void loadExperiment(initial, q.get('preset') ?? undefined).then(() => {
    const shared = q.get('set');
    if (shared) applySharedSettings(shared);
    if (sharedPrompt) {
      promptInput.value = sharedPrompt;
      void runPrompt(sharedPrompt, false);
      return;
    }
    if (requested && !findExperiment(requested)) {
      showStatus({
        level: 'warning',
        title: `No experiment called “${requested}”`,
        detail: `Loaded ${initial.title} instead.`,
        suggestions: EXPERIMENTS.map((e) => e.title),
      });
    }
  });
}
