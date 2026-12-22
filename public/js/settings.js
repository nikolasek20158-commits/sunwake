// The SETTINGS panel (main menu and pause menu), and switching the HYPER REALISTIC graphics on and off.
// Those graphics are a big extra part of the game (js/hyper/), so they are only downloaded when someone turns them on.
import { GFX_MODES } from './perf.js';
import { setHidden, toast, seg } from './ui.js';
import { el } from './util.js';

const $ = (id) => document.getElementById(id);
const KEY_TRY = 'sw_hyper_try';   // starts that never finished (the browser crashed or ran out of memory)
const KEY_LOST = 'sw_hyper_lost'; // when the graphics card last gave up

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private browsing */ } },
};

const INFO = {
  low: { name: 'LOW', text: 'Simpler boats and water. Smoothest on slow devices.' },
  auto: { name: 'AUTO', text: 'Detailed boats. Adjusts the sharpness by itself.' },
  high: { name: 'HIGH', text: 'Detailed boats at full sharpness.' },
  hyper: { name: 'HYPER REALISTIC', text: 'Real sunlight and shadows, a living ocean, lifelike islands, boats and effects. For strong computers and phones.' },
};

export function setupSettings({ renderer, scene, camera, world, game, gfx, sound, app, onChange }) {
  let hyper = null, busy = false, open = false, lost = false;

  /* ---------------------------------------------------------- hyper realistic on / off */

  /** Load and switch on. step(0..1, text) shows how far it is. Returns true when it runs. */
  async function hyperOn(step) {
    const tries = (parseInt(store.get(KEY_TRY), 10) || 0) + 1;
    store.set(KEY_TRY, String(tries));
    try {
      step(0.02, 'Loading…');
      const { Hyper } = await import('./hyper/index.js');
      if (!hyper) {
        hyper = new Hyper({ renderer, scene, camera, world, game });
        await hyper.prepare((p, t) => step(0.04 + p * 0.66, t));
      }
      step(0.72, 'Building the islands…');
      await pause();
      game.setQuality(true);
      gfx.onScale = (s) => hyper.setScale(s);
      gfx.onStruggle = () => toast('HYPER REALISTIC is very heavy for this device. For a smoother game, choose HIGH or AUTO in SETTINGS.', 'info', 9000);
      gfx.phone = hyper.q.name === 'phone';
      gfx.setMode('hyper');
      hyper.enable();
      await hyper.ready((p, t) => step(0.76 + p * 0.24, t));
      setTimeout(() => { if (!lost) store.set(KEY_TRY, null); }, 4000); // it runs: forget about failed starts
      return true;
    } catch (e) {
      console.error('Hyper realistic graphics could not start:', e);
      store.set(KEY_TRY, null);
      try { if (hyper) hyper.dispose(); } catch { /* half built */ }
      hyper = null;
      return false;
    }
  }

  function hyperOff() {
    if (!hyper) return;
    hyper.disable();
    if (hyper.q.name === 'phone') { hyper.dispose(); hyper = null; } // phones need the memory back
  }

  async function pick(mode) {
    if (busy || mode === gfx.mode || !GFX_MODES.includes(mode)) return;
    const from = gfx.mode;
    if (mode === 'hyper') {
      busy = true;
      setHidden('hyload', false);
      const ok = await hyperOn(showStep);
      busy = false;
      if (!ok) {
        gfx.setMode(from === 'hyper' ? 'auto' : from);
        game.setQuality(gfx.hi);
        toast('HYPER REALISTIC could not start on this device, so the graphics stay as they were', 'err', 6000);
      } else toast('HYPER REALISTIC is on. Enjoy the view!', 'ok');
      setTimeout(() => setHidden('hyload', true), 60);
    } else {
      hyperOff();
      gfx.setMode(mode);
      game.setQuality(gfx.hi);
      toast(`Graphics: ${INFO[mode].name}. ${INFO[mode].text}`);
    }
    render();
  }

  function showStep(p, text) {
    $('hyload-bar').style.width = `${Math.round(p * 100)}%`;
    if (text) $('hyload-msg').textContent = text;
  }

  /** While the game loads: get HYPER REALISTIC ready if it was chosen last time. */
  async function boot() {
    if (gfx.mode !== 'hyper') return;
    if ((parseInt(store.get(KEY_TRY), 10) || 0) >= 2) {
      store.set(KEY_TRY, null);
      gfx.setMode('auto');
      toast('HYPER REALISTIC was too heavy for this device, so the graphics are back on AUTO', 'err', 7000);
      return render();
    }
    busy = true;
    const ok = await hyperOn((p, t) => { if (t) $('boot-msg').textContent = t; });
    busy = false;
    if (!ok) {
      gfx.setMode('auto');
      game.setQuality(gfx.hi);
      toast('HYPER REALISTIC could not start, so the graphics are back on AUTO', 'err', 6000);
    }
    render();
  }
  window.addEventListener('pagehide', () => { if (!busy && !lost) store.set(KEY_TRY, null); });

  // the graphics card gave up (usually: out of memory). Start again; if it keeps happening, without hyper.
  renderer.domElement.addEventListener('webglcontextlost', () => {
    if (!hyper || !hyper.on) return;
    lost = true; // (leaving the page now must not wipe the note for the next start)
    const last = parseInt(store.get(KEY_LOST), 10) || 0;
    store.set(KEY_LOST, String(Date.now()));
    if (Date.now() - last < 10 * 60000) store.set(KEY_TRY, '2');
    setTimeout(() => location.reload(), 300);
  });

  /* ---------------------------------------------------------- the panel */

  function render() {
    document.body.classList.toggle('hyper', gfx.hyper); // (texts over the bright picture get stronger shadows)
    const box = $('set-gfx');
    box.textContent = '';
    for (const m of ['low', 'auto', 'high', 'hyper']) {
      const b = el('button', { type: 'button', class: `gcard g-${m}${gfx.mode === m ? ' on' : ''}`, 'aria-pressed': gfx.mode === m ? 'true' : 'false' }, [
        el('b', { text: INFO[m].name }), el('small', { text: INFO[m].text }),
      ]);
      b.addEventListener('click', () => pick(m));
      box.append(b);
    }
    seg($('set-sound'), [{ value: true, label: 'ON' }, { value: false, label: 'OFF' }], sound.enabled, (v) => {
      sound.init();
      sound.setEnabled(v);
      render();
      onChange();
    });
  }

  function show(on) {
    if (on === open) return;
    open = on;
    if (on) render();
    setHidden('settings', !on);
    document.body.classList.toggle('set-open', on);
  }
  for (const id of ['btn-settings', 'pz-settings']) $(id).addEventListener('click', () => show(true));
  $('set-done').addEventListener('click', () => show(false));
  render();

  return {
    boot, pick, close: () => show(false),
    get open() { return open; },
    get busy() { return busy; },
    get hyper() { return hyper; },
  };
}

const pause = () => new Promise((ok) => setTimeout(ok, 30));
