import '../site/site.css';
import { mountDuckSim } from '../embed/ducksim.js';

const host = document.getElementById('sim');
const fit = () => host.clientHeight;
const params = new URLSearchParams(location.search);
const app = await mountDuckSim(host, {
  height: fit(),
  panels: 'all',
  tab: params.get('tab') || 'control',
  scenario: params.get('scene') || undefined,
  variant: params.get('robot') || undefined,
});
app.keepRunning = true;
// ?tab=docs&doc=control&sec=6.7 — links from the lessons' technical-doc references
if (params.get('doc') || params.get('sec')) app.showDoc?.(params.get('doc'), params.get('sec'));
addEventListener('resize', () => { app.root.style.height = fit() + 'px'; });
app.root.focus({ preventScroll: true });
