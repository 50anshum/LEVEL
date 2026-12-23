import '@fontsource-variable/martian-mono/wdth.css';
// Weight-only axis: about half the size of the optical-size files.
import '@fontsource-variable/newsreader/wght.css';
import '@fontsource-variable/newsreader/wght-italic.css';
import '../styles/base.css';

// Page-specific code is loaded only where it is needed.
if (document.getElementById('hero-plot')) {
  void import('./hero-orbit').then((m) => m.startHeroOrbit(document.getElementById('hero-plot') as HTMLCanvasElement));
}
if (document.getElementById('lab-canvas')) {
  void import('../lab/app').then((m) => m.startLab());
}
