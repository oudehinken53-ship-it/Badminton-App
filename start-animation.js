// The logo builds itself up before the welcome page: racket, shuttlecock, crest, lettering. After a video of the user
// (30.12.2026). start.js loads this file only for somebody who is not signed in, at most once a day and never with
// reduced motion. Every part is cut out of the real logo, so the last picture is the logo itself.
(() => {
  const root = document.documentElement;
  const done = () => root.classList.remove('intro');
  const SIZE = 1080; // the coordinates below are those of brand/logo-badminton-1080.png
  const X = 533, Y = 470; // centre of the racket
  const END = 2700, LEAVE = 480; // ms
  const HANDLE = [[40, 1020], [40, 900], [205, 785], [298, 712], [322, 740], [256, 800], [256, 840], [243, 850], [243, 1020]];
  const SHUTTLE = [[700, 100], [850, 100], [960, 370], [960, 420], [850, 460], [760, 455], [738, 425], [746, 360], [772, 318], [738, 250], [715, 215]];
  const CREST = [[525, 222], [610, 248], [700, 232], [771, 321], [742, 362], [728, 400], [722, 440], [745, 515], [790, 557], [735, 655], [620, 708], [525, 760],
    [430, 708], [310, 645], [253, 557], [312, 490], [325, 430], [310, 380], [270, 320], [345, 232], [440, 250]];

  const part = (t, from, to) => Math.min(1, Math.max(0, (t - from) / (to - from)));
  const out = x => 1 - (1 - x) ** 3;
  const both = x => (x < 0.5 ? 4 * x ** 3 : 1 - (2 - 2 * x) ** 3 / 2);
  const back = x => 1 + 2.4 * (x - 1) ** 3 + 1.4 * (x - 1) ** 2;
  const mix = (a, b, x) => a + (b - a) * x;
  const rad = deg => deg * Math.PI / 180;

  const image = new Image();
  image.src = new URL('start-animation.webp', document.baseURI).href;
  // On a slow connection nobody waits for a picture
  const late = new Promise((ok, fail) => setTimeout(() => fail(new Error('late')), 1200));
  // app.js keeps the phone busy when it starts (a second on a slow one, measured 30.12.2026), so let it go first
  const ready = new Promise(ok => {
    if (document.readyState === 'complete') ok();
    else addEventListener('load', () => ok(), { once: true });
    setTimeout(ok, 1200);
  });
  Promise.all([Promise.race([image.decode(), late]), ready]).then(play).catch(done);

  function play() {
    const canvas = document.createElement('canvas');
    canvas.className = 'intro-stage';
    canvas.setAttribute('aria-hidden', 'true');
    root.append(canvas);
    const ctx = canvas.getContext('2d');
    const css = getComputedStyle(root);
    const [white, red, black, grey] = ['--union-white', '--union-red', '--gray-900', '--gray-300'].map(name => css.getPropertyValue(name).trim());
    // A clock of its own: when the phone stalls, the picture waits instead of leaving something out
    let t = 0, before = null, begun = null;
    const skip = () => { t = Math.max(t, END); };
    addEventListener('pointerdown', skip);
    addEventListener('keydown', skip);

    const shape = points => { ctx.beginPath(); points.forEach(p => ctx.lineTo(...p)); ctx.closePath(); };
    const logo = () => ctx.drawImage(image, 0, 0, SIZE, SIZE);
    const cut = points => { ctx.save(); shape(points); ctx.clip(); logo(); ctx.restore(); };
    // A piece of the frame, from one angle to the other, clockwise
    const frame = (from, to) => {
      ctx.save();
      ctx.beginPath();
      ctx.arc(X, Y, 355, rad(from), rad(to));
      ctx.arc(X, Y, 310, rad(to), rad(from), true);
      ctx.clip();
      logo();
      ctx.restore();
    };
    const dot = (x, y, r, color, alpha) => {
      if (alpha <= 0) return;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 7);
      ctx.fill();
      ctx.globalAlpha = 1;
    };
    // Sparks fly off the tip while the frame is drawn
    const sparks = (t, begin, from, to, color) => {
      for (let i = 0; i < 12; i++) {
        const age = part(t, begin + i * 50, begin + i * 50 + 520);
        if (age <= 0 || age >= 1) continue;
        const angle = rad(mix(from, to, out(i / 12)));
        const r = 333 + (i % 2 ? 1 : -0.6) * (20 + i * 37 % 60) * out(age);
        dot(X + r * Math.cos(angle), Y + r * Math.sin(angle) + 30 * age * age, 4 + i % 3 * 2, color, 0.8 * (1 - age));
      }
    };

    function pieces(t) {
      const hit = part(t, 1330, 1700);
      ctx.save();
      // The racket gives way a little when the shuttlecock arrives
      ctx.translate(180, 880);
      ctx.rotate(rad(-2.2 * Math.sin(hit * Math.PI * 3) * (1 - hit) ** 2));
      ctx.translate(-180, -880);
      const slide = 1 - out(part(t, 0, 420));
      ctx.save();
      ctx.translate(-620 * slide, 700 * slide);
      cut(HANDLE);
      ctx.restore();
      const dark = both(part(t, 280, 980));
      const light = both(part(t, 380, 1050));
      if (dark > 0) frame(mix(130, 100, dark), mix(130, 297, dark)); // both ways from the handle
      if (light > 0) frame(-4, mix(-4, 104, light));
      ctx.restore();
      sparks(t, 330, 130, 297, black);
      sparks(t, 420, -4, 104, red);

      const fly = part(t, 850, 1340);
      if (fly > 0) {
        const far = 1 - out(fly);
        for (let i = 0; i < 4; i++) {
          ctx.globalAlpha = 0.5 * Math.sin(Math.PI * part(t, 900, 1650));
          ctx.strokeStyle = i % 2 ? red : grey;
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.moveTo(850 + i * 28 + 330 * far, 470 - i * 22 + 620 * far);
          ctx.lineTo(850 + i * 28 + 330 * Math.min(1, far * 1.5 + 0.12), 470 - i * 22 + 620 * Math.min(1, far * 1.5 + 0.12));
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
        ctx.save();
        ctx.translate(830 + 360 * far, 280 + 700 * far - 60 * Math.sin(Math.PI * far));
        ctx.rotate(rad(38 * far));
        ctx.scale(1 + 0.35 * far, 1 + 0.35 * far);
        ctx.translate(-830, -280);
        cut(SHUTTLE);
        ctx.restore();
      }

      for (let i = 0; i < 3; i++) {
        const wave = part(t, 1380 + i * 130, 2000 + i * 130);
        if (wave <= 0 || wave >= 1) continue;
        ctx.globalAlpha = 0.7 * (1 - wave);
        ctx.strokeStyle = grey;
        ctx.lineWidth = 10 * (1 - wave) + 1;
        ctx.beginPath();
        ctx.arc(X - 10, Y + 20, 300 * out(wave), 0, 7);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      const grow = part(t, 1400, 1880);
      if (grow > 0) {
        const s = Math.max(0.01, back(grow));
        ctx.save();
        ctx.translate(525, 490);
        ctx.scale(s, s);
        ctx.translate(-525, -490);
        cut(CREST);
        ctx.restore();
      }

      const write = both(part(t, 1800, 2200));
      if (write > 0) {
        const edge = mix(240, 850, write);
        cut([[240, 848], [edge, 848], [edge, 958], [240, 958]]);
        ctx.globalAlpha = 0.6 * (1 - write);
        ctx.strokeStyle = black;
        ctx.lineWidth = 3;
        [868, 902, 936].forEach((y, i) => { ctx.beginPath(); ctx.moveTo(edge, y); ctx.lineTo(edge + 170 - i * 35, y); ctx.stroke(); });
        ctx.globalAlpha = 1;
      }
    }

    function draw(now) {
      begun ??= now;
      t += Math.min(50, now - (before ?? now));
      before = now;
      if (now - begun > 6000) skip(); // but never for long
      const scale = Math.min(devicePixelRatio || 1, 2);
      const w = innerWidth, h = innerHeight;
      if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) {
        canvas.width = Math.round(w * scale);
        canvas.height = Math.round(h * scale);
      }
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const leave = both(part(t, END, END + LEAVE));
      // At the end the white shrinks to the circle around the logo of the welcome page, the logo lands in it
      const size = Math.min(w * 0.82, h * 0.62, 440);
      let x = (w - size) / 2, y = (h - size) / 2 - h * 0.03, side = size;
      ctx.fillStyle = white;
      if (leave > 0) {
        const goal = document.querySelector('.welcome-logo')?.getBoundingClientRect();
        if (!goal?.width) return finish();
        const inner = goal.width - 2 * parseFloat(getComputedStyle(document.querySelector('.welcome-logo')).paddingLeft);
        const gx = goal.left + goal.width / 2, gy = goal.top + goal.height / 2;
        ctx.beginPath();
        ctx.arc(mix(w / 2, gx, leave), mix(h / 2, gy, leave), mix(Math.hypot(w, h) / 2, goal.width / 2, leave), 0, 7);
        ctx.fill();
        x = mix(x, gx - inner / 2, leave);
        y = mix(y, gy - inner / 2, leave);
        side = mix(side, inner, leave);
      } else ctx.fillRect(0, 0, w, h);
      ctx.translate(x, y);
      ctx.scale(side / SIZE, side / SIZE);
      if (t < 2210) pieces(t);
      else logo();
      const shine = part(t, 2230, 2650);
      if (shine > 0 && shine < 1) {
        const at = mix(120, 950, shine);
        ctx.save();
        shape(CREST);
        ctx.clip();
        ctx.globalAlpha = 0.45;
        ctx.fillStyle = white;
        shape([[at, 200], [at + 90, 200], [at - 160, 780], [at - 250, 780]]);
        ctx.fill();
        ctx.restore();
      }
      if (t >= END + LEAVE) finish();
      else requestAnimationFrame(draw);
    }

    function finish() {
      canvas.remove();
      done();
      removeEventListener('pointerdown', skip);
      removeEventListener('keydown', skip);
    }
    requestAnimationFrame(draw);
  }
})();
