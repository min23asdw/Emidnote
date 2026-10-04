import { useSyncExternalStore } from 'react';

/** Colours ECharts needs, read from the app's CSS tokens so charts follow light/dark mode (spec §10.4). */
export interface ChartTheme {
  dark: boolean;
  fg: string;
  muted: string;
  border: string;
  card: string;
  primary: string;
  accent: string;
  positive: string;
  negative: string;
  info: string;
  /** 10 colour-blind-safe series colours: Okabe-Ito, extended (spec §10.4). */
  palette: string[];
}

const OKABE_ITO = ['#0072B2', '#E69F00', '#009E73', '#CC79A7', '#56B4E9', '#D55E00', '#F0E442'];
const EXTRA_LIGHT = ['#332288', '#882255', '#44AA99'];
const EXTRA_DARK = ['#AA99EE', '#EE88BB', '#77DDCC'];

let probe: CanvasRenderingContext2D | null | undefined;

/**
 * Tokens are OKLCH; ECharts' colour maths (gradients, visualMap) only understands sRGB, so each token is painted
 * on a 1×1 canvas and read back as rgb().
 */
function rgb(cssColor: string, fallback: string): string {
  probe ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!probe || !cssColor) return fallback;
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = fallback;
  probe.fillStyle = cssColor;
  probe.fillRect(0, 0, 1, 1);
  const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

function read(): ChartTheme {
  const style = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => rgb(style.getPropertyValue(name).trim(), fallback);
  const dark = document.documentElement.classList.contains('dark');
  return {
    dark,
    fg: v('--foreground', dark ? '#eeeeee' : '#222222'),
    muted: v('--muted-foreground', '#777777'),
    border: v('--border', dark ? '#333333' : '#dddddd'),
    card: v('--card', dark ? '#1b1f22' : '#ffffff'),
    primary: v('--primary', '#0f766e'),
    accent: v('--accent', '#e69f00'),
    positive: v('--positive', '#009e73'),
    negative: v('--negative', '#d55e00'),
    info: v('--info', '#56b4e9'),
    palette: [...OKABE_ITO.map((c) => (dark && c === '#0072B2' ? '#3D9BE0' : c)), ...(dark ? EXTRA_DARK : EXTRA_LIGHT)],
  };
}

let cached: ChartTheme | null = null;
let key = '';
function snapshot(): ChartTheme {
  const k = document.documentElement.className;
  if (!cached || k !== key) {
    key = k;
    cached = read();
  }
  return cached;
}

function subscribe(onChange: () => void): () => void {
  const obs = new MutationObserver(onChange);
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return () => obs.disconnect();
}

/** The chart theme, re-read whenever the html element's class (light/dark) changes. */
export function useChartTheme(): ChartTheme {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
