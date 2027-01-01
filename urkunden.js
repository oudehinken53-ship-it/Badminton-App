// Urkunden der Saison (docs/URKUNDEN.md). Jedes Mitglied sieht unter Ich → Meine Urkunden nur die eigenen und kann
// sie als Bild teilen, speichern oder drucken. Admins pflegen unter Orga → Urkunden & Gesamtbild das Ehrenamt,
// erstellen das Gesamtbild für Social Media und übernehmen eine alte Saison einmal aus einer Liste.
// Gezeichnet wird auf einer Leinwand im Gerät, nichts davon geht an einen fremden Dienst. Fotos für das
// Gesamtbild bleiben auf dem Gerät. Die Gestaltung folgt urkunden/vorlage.mjs (PDF) und docs/CORPORATE_DESIGN.md.
// Läuft nach app.js und ring.js und nutzt deren Helfer: callApi, esc, showToast, featureOn, state, BmsRing.

const CERT_ACTIONS = new Set(['getMyCertificates', 'getSeasonCertificates', 'setSeasonVolunteers', 'importSeasonResults']);
['getMyCertificates', 'getSeasonCertificates'].forEach(action => READ_ACTIONS.add(action));

const CERT_ERRORS = {
  SEASON_NOT_ARCHIVED: 'Diese Saison ist noch nicht abgeschlossen.',
  INVALID_SEASON: 'Bitte das Jahr mit vier Ziffern eintragen.',
  INVALID_VOLUNTEERS: 'Die Auswahl passt nicht zu dieser Saison. Bitte neu laden.',
  CERT_SETUP_MISSING: 'Für das Ehrenamt fehlt noch die Tabelle im Sheet. Ein Admin muss einmal setupAllTables ausführen.',
  IMPORT_TOO_LONG: 'Die Liste ist zu lang. Höchstens 300 Zeilen.',
  INVALID_IMPORT_LINES: 'Einige Zeilen passen nicht. Bitte prüfen.',
  NOTHING_TO_IMPORT: 'Kein Name aus der Liste passt zu einem Profil in der App.',
  SEASON_HAS_SOURCE: 'Diese Saison kommt aus der App selbst und wird über „Saison archivieren“ abgeschlossen.'
};
Object.keys(CERT_ERRORS).forEach(code => { if (!(code in ERROR_MESSAGES)) ERROR_MESSAGES[code] = CERT_ERRORS[code]; });

// --- Zeichnen ---

const CERT_COLORS = { red: '#E1031F', redDark: '#9B0215', redLight: '#FDE8EA', ink: '#0F172A', text: '#334155', grey: '#CBD5E1' };
// Anton und Montserrat stehen der App nicht zur Verfügung (eigene Quellen only). Dann nimmt das Gerät eine
// schmale, kräftige Schrift für Überschriften und die Systemschrift für den Text.
const CERT_FONT_HEAD = 'Anton, Impact, "Avenir Next Condensed", "Roboto Condensed", "Arial Narrow", sans-serif-condensed, sans-serif';
const CERT_FONT_TEXT = 'Montserrat, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
const CERT_MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];

const certImages = new Map();
function certImage(src) {
  if (!certImages.has(src)) {
    certImages.set(src, new Promise(resolve => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    }));
  }
  return certImages.get(src);
}

// A chosen file as picture, only on this device
function certFileImage(file) {
  return new Promise(resolve => {
    if (!file || !/^image\//.test(file.type)) return resolve(null);
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = reader.result;
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

const certPlural = (n, one, many) => (n === 1 ? one : many);

function certFont(ctx, weight, px, family) {
  ctx.font = `${weight} ${Math.round(px)}px ${family}`;
}

// Writes text into a width; returns the lines. Words longer than the line stay whole.
function certLines(ctx, text, width) {
  const lines = [];
  String(text).split('\n').forEach(paragraph => {
    let line = '';
    paragraph.split(' ').forEach(word => {
      const next = line ? line + ' ' + word : word;
      if (line && ctx.measureText(next).width > width) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
    });
    lines.push(line);
  });
  return lines;
}

// The largest size up to px at which text fits into width
function certFit(ctx, text, weight, px, family, width, min = px * 0.5) {
  let size = px;
  certFont(ctx, weight, size, family);
  while (size > min && ctx.measureText(text).width > width) {
    size -= 1;
    certFont(ctx, weight, size, family);
  }
  return size;
}

function certEllipsis(ctx, text, width) {
  if (ctx.measureText(text).width <= width) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(cut + '…').width > width) cut = cut.slice(0, -1);
  return cut.trimEnd() + '…';
}

// A path of an SVG drawing, moved and scaled (scaleX, scaleY), stroked or filled without a skewed line
function certPath(d, x, y, sx, sy = sx) {
  const path = new Path2D();
  path.addPath(new Path2D(d), new DOMMatrix([sx, 0, 0, sy, x, y]));
  return path;
}

// Every <path d="…"> of an icon from ring.js
function certIconPaths(markup) {
  return Array.from(String(markup).matchAll(/d="([^"]+)"/g)).map(m => m[1]);
}

// The metal of a ring: the conic gradient of ring.js where the device can draw it, otherwise its colours in a line
function certRingFill(ctx, bg, cx, cy, r) {
  const colors = String(bg).match(/#[0-9A-Fa-f]{6}/g) || ['#FFFFFF'];
  if (colors.length === 1) return colors[0];
  const from = Number((String(bg).match(/from (\d+)deg/) || [0, 0])[1]);
  let gradient;
  if (typeof ctx.createConicGradient === 'function') gradient = ctx.createConicGradient((from - 90) * Math.PI / 180, cx, cy);
  else gradient = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  colors.forEach((c, i) => gradient.addColorStop(i / (colors.length - 1), c));
  return gradient;
}

function certCircle(ctx, cx, cy, r, fill, stroke, lineWidth) {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke(); }
}

function certRoundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// A star in its metal, as on the ring and in the list of goals. r: outer radius.
function certStar(ctx, cx, cy, r, tier, open) {
  const g = BmsRing.STAR_GRADIENTS[tier];
  const path = new Path2D(BmsRing.starPath(cx, cy, r));
  if (!g) {
    ctx.fillStyle = open || '#E2E8F0';
    ctx.fill(path);
    return;
  }
  const gradient = ctx.createLinearGradient(0, cy - r, 0, cy + r);
  gradient.addColorStop(0, g[0]);
  gradient.addColorStop(0.45, g[1]);
  gradient.addColorStop(1, g[2]);
  ctx.fillStyle = gradient;
  ctx.fill(path);
  ctx.strokeStyle = BmsRing.STAR_CONTOUR;
  ctx.lineWidth = r * 0.085;
  ctx.lineJoin = 'round';
  ctx.stroke(path);
}

// The flame of the longest streak with the number in it. h: height.
function certFlame(ctx, x, y, h, number, step) {
  const colors = BmsRing.FLAMES[Math.max(0, Math.min(BmsRing.FLAMES.length - 1, step))];
  const s = h / 28;
  const path = certPath(BmsRing.FLAME_PATH, x, y, s);
  ctx.save();
  const gradient = ctx.createLinearGradient(0, y, 0, y + h);
  gradient.addColorStop(0, colors[0]);
  gradient.addColorStop(0.6, colors[1]);
  ctx.fillStyle = gradient;
  ctx.fill(path);
  ctx.fillStyle = colors[2];
  certFont(ctx, 900, (String(number).length > 1 ? 11 : 12) * s, CERT_FONT_TEXT);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(String(number), x + 12 * s, y + 22 * s);
  ctx.restore();
}

// A cup as a coloured circle with its white sign. d: diameter.
function certCup(ctx, x, y, d, code) {
  const cup = BmsRing.CUPS[code];
  if (!cup) return;
  certCircle(ctx, x + d / 2, y + d / 2, d / 2, cup.dark);
  ctx.save();
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 2 * d / 34;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  certIconPaths(cup.icon).forEach(p => ctx.stroke(certPath(p, x + 5 * d / 34, y + 5 * d / 34, d / 34)));
  ctx.restore();
}

/**
 * The ring of ring.js on the canvas: level as metal, cup in the socket at the top, four stars. No flame:
 * on the certificate the streak stands as its own number. inner(ctx, cx, cy, r) draws the picture inside.
 */
function certRing(ctx, cx, cy, size, achv, inner) {
  const ring = BmsRing.RINGS[BmsRing.levelOf(achv) - 1];
  const r = size / 2;
  const innerR = (size - 2 * size * 12 / 64) / 2;
  certCircle(ctx, cx, cy, r, certRingFill(ctx, ring.bg, cx, cy, r));
  if (ring.outline) certCircle(ctx, cx, cy, r, null, CERT_COLORS.ink, size * 1.5 / 64 * 0.6);
  certCircle(ctx, cx, cy, innerR, '#FFFFFF');
  if (ring.outline) certCircle(ctx, cx, cy, innerR, null, CERT_COLORS.ink, size * 1.5 / 64 * 0.6);
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
  ctx.clip();
  inner(ctx, cx, cy, innerR);
  ctx.restore();

  // The marks in the 64 units of ring.js
  const u = size / 64;
  const ox = cx - r;
  const oy = cy - r;
  const at = (x, y) => [ox + x * u, oy + y * u];
  [330, 30, 150, 210].forEach((deg, i) => {
    const a = deg * Math.PI / 180;
    const [sx, sy] = at(32 + 26 * Math.cos(a), 32 + 26 * Math.sin(a));
    const tier = (achv.stars || [])[i];
    if (BmsRing.STAR_GRADIENTS[tier]) {
      const path = new Path2D(BmsRing.starPath(sx, sy, 7.4 * u));
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 3.2 * u;
      ctx.lineJoin = 'round';
      ctx.stroke(path);
      certStar(ctx, sx, sy, 7.4 * u, tier);
    } else {
      ctx.fillStyle = ring.openStar || '#FFFFFF';
      ctx.fill(new Path2D(BmsRing.starPath(sx, sy, 6.6 * u)));
    }
  });
  const [kx, ky] = at(32, 5);
  const rim = ctx.createLinearGradient(kx - 8.6 * u, ky - 8.6 * u, kx + 8.6 * u, ky + 8.6 * u);
  rim.addColorStop(0, ring.rim[0]);
  rim.addColorStop(0.5, ring.rim[1]);
  rim.addColorStop(1, ring.rim[0]);
  const cup = BmsRing.CUPS[achv.cup];
  if (cup) {
    const fill = ctx.createLinearGradient(kx - 8.6 * u, ky - 8.6 * u, kx + 8.6 * u, ky + 8.6 * u);
    fill.addColorStop(0, cup.light);
    fill.addColorStop(1, cup.dark);
    certCircle(ctx, kx, ky, 8.6 * u, fill, rim, 2.4 * u);
    ctx.save();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 2.8 * 0.46 * u;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const [ix, iy] = at(26.5, -0.5);
    certIconPaths(cup.icon).forEach(p => ctx.stroke(certPath(p, ix, iy, 0.46 * u)));
    ctx.restore();
  } else {
    const empty = ctx.createLinearGradient(kx - 8.6 * u, ky + 8.6 * u, kx + 8.6 * u, ky - 8.6 * u);
    empty.addColorStop(0, ring.rim[0]);
    empty.addColorStop(1, ring.rim[1]);
    certCircle(ctx, kx, ky, 8.6 * u, empty, rim, 2.4 * u);
    certCircle(ctx, kx, ky, 6.6 * u, null, 'rgba(15,23,42,0.18)', 1.2 * u);
  }
}

// Initials on light grey, as in the PDF
function certInitials(text) {
  return (ctx, cx, cy, r) => {
    certCircle(ctx, cx, cy, r, '#F1F5F9');
    ctx.fillStyle = CERT_COLORS.ink;
    certFont(ctx, 800, r * 0.62, CERT_FONT_TEXT);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, cx, cy + r * 0.04);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  };
}

const CERT_W = 1240;
const CERT_H = 1754;
const MM = CERT_W / 210;
const PT = 150 / 72;

function certHeader(ctx, seasonYear, full, logo) {
  const hh = (full ? 74 : 92) * MM;
  const gradient = ctx.createLinearGradient(0, 0, CERT_W * 0.75, hh * 1.6);
  gradient.addColorStop(0.45, CERT_COLORS.red);
  gradient.addColorStop(1, CERT_COLORS.redDark);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, CERT_W, hh);
  // Half a court with its net and the path of a shuttle, as on the PDF
  const sx = CERT_W / 210;
  const sy = hh / 92;
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.2)';
  ctx.lineWidth = 0.7 * MM;
  ['M-12 92L42 14H168L222 92', 'M4 92L52 14M206 92L158 14', 'M105 14V71M7.700 71H202.300'].forEach(d => ctx.stroke(certPath(d, 0, 0, sx, sy)));
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.lineWidth = 0.8 * MM;
  ctx.lineCap = 'round';
  ctx.setLineDash([0.1 * MM, 2.6 * MM]);
  ctx.stroke(certPath('M124 60C134 30 160 12 187 27', 0, 0, sx, sy));
  ctx.setLineDash([]);
  // The shuttle at the end of the path
  const size = 17 * MM;
  ctx.translate(CERT_W - 9 * MM - size / 2, (full ? 15.5 : 21) * MM + size / 2);
  ctx.rotate(-62 * Math.PI / 180);
  const s = size / 60;
  ctx.fillStyle = '#FFFFFF';
  ctx.fill(certPath('M23 36L13 7l8 3 4-5 5 4 5-4 4 5 8-3-10 29z', -30 * s, -30 * s, s));
  ctx.strokeStyle = 'rgba(155,2,21,0.45)';
  ctx.lineWidth = 1.2 * s;
  ctx.stroke(certPath('M25 35L21 10M30 35V9M35 35l4-25M18 21h24', -30 * s, -30 * s, s));
  ctx.fillStyle = CERT_COLORS.ink;
  ctx.fill(certPath('M22 37h16v5a8 8 0 0 1-16 0z', -30 * s, -30 * s, s));
  ctx.restore();

  const x = 18 * MM;
  let y = (full ? 11 : 17) * MM;
  ctx.fillStyle = '#FFFFFF';
  ctx.textBaseline = 'top';
  certFont(ctx, 700, 12.5 * PT, CERT_FONT_TEXT);
  ctx.fillText('SV Union Lohne 1920 e.V. – Badmintonabteilung', x, y);
  y += 12.5 * PT * 1.35 + (full ? 1 : 2) * MM;
  const title = (full ? 70 : 84) * PT;
  certFit(ctx, 'URKUNDE', 400, title, CERT_FONT_HEAD, CERT_W - x - 80 * MM);
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${Math.round(1.5 * PT)}px`;
  ctx.fillText('URKUNDE', x, y);
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  y += title * 1.06;
  certFont(ctx, 800, (full ? 17 : 20) * PT, CERT_FONT_TEXT);
  ctx.fillText('SAISON ' + seasonYear, x, y);

  // The logo in a white circle over the edge
  const d = 54 * MM;
  const cx = CERT_W - 18 * MM - d / 2;
  const cy = hh + 22 * MM - d / 2;
  certCircle(ctx, cx, cy, d / 2, '#FFFFFF');
  if (logo) ctx.drawImage(logo, cx - 20.5 * MM, cy - 20.5 * MM, 41 * MM, 41 * MM);
  return hh;
}

function certThanks(cert, firstName) {
  const name = firstName ? ', ' + firstName : '';
  if (cert.support) return {
    title: 'Danke für deine Unterstützung' + name + '!',
    text: 'Ob mit einem selbst gebackenen Kuchen, einer helfenden Hand oder einem kleinen Beitrag im Hintergrund – genau solche Gesten machen unser Vereinsleben besonders.\nDanke, dass du dich ' + cert.seasonYear + ' für unsere Badmintongemeinschaft eingebracht hast!'
  };
  if (cert.thankYou) return { title: 'Danke' + name + '!', text: cert.thankYou };
  return {
    title: 'Danke für dein Ehrenamt!',
    text: 'Du warst ' + cert.seasonYear + ' auch ehrenamtlich für unsere Abteilung da. Ohne Menschen wie dich gäbe es unser Badminton in Lohne nicht. Danke für deine Zeit!'
  };
}

function certVolunteerBox(ctx, x, y, w, thanks, compact, standalone = false) {
  const pad = (compact ? 4 : 6) * MM;
  const padX = (compact ? 6 : 8) * MM;
  const heart = (compact ? 11 : 15) * MM;
  const gap = (compact ? 5 : 7) * MM;
  const textX = x + padX + heart + gap;
  const textW = w - padX * 2 - heart - gap;
  const titlePx = (standalone ? 19 : compact ? 13 : 16) * PT;
  let bodyPx = (standalone ? 16 : compact ? 10 : 11.5) * PT;
  let lines;
  while (true) {
    certFont(ctx, 500, bodyPx, CERT_FONT_TEXT);
    lines = certLines(ctx, thanks.text, textW);
    if (y + 2 * pad + titlePx * 1.3 + MM + lines.length * bodyPx * 1.5 <= CERT_H - 10 * MM) break;
    if (bodyPx <= 9 * PT) break;
    bodyPx -= 0.25 * PT;
  }
  const textH = titlePx * 1.3 + (compact ? 0 : 1 * MM) + lines.length * bodyPx * 1.5;
  const h = Math.max(heart, textH) + pad * 2;
  ctx.fillStyle = CERT_COLORS.redLight;
  certRoundRect(ctx, x, y, w, h, 4 * MM);
  ctx.fill();
  ctx.fillStyle = CERT_COLORS.red;
  ctx.fill(certPath('M24 43C10 32 4 25 4 16.500A10.500 10.500 0 0 1 24 11.500 10.500 10.500 0 0 1 44 16.500C44 25 38 32 24 43z', x + padX, y + h / 2 - heart / 2, heart / 48));
  let ty = y + h / 2 - textH / 2;
  ctx.textBaseline = 'top';
  ctx.fillStyle = CERT_COLORS.redDark;
  certFit(ctx, thanks.title, 800, titlePx, CERT_FONT_TEXT, textW, 11 * PT);
  ctx.fillText(thanks.title, textX, ty, textW);
  ty += titlePx * 1.3 + (compact ? 0 : 1 * MM);
  ctx.fillStyle = CERT_COLORS.text;
  certFont(ctx, 500, bodyPx, CERT_FONT_TEXT);
  lines.forEach(line => { ctx.fillText(line, textX, ty); ty += bodyPx * 1.5; });
  return y + h;
}

function certName(ctx, name, x, y, w, full) {
  certFont(ctx, 500, (full ? 12 : 14) * PT, CERT_FONT_TEXT);
  ctx.fillStyle = CERT_COLORS.text;
  ctx.textBaseline = 'top';
  ctx.fillText('für', x, y);
  y += (full ? 12 : 14) * PT * 1.4 + (full ? 0 : 2 * MM);
  const size = certFit(ctx, name, 800, (full ? 29 : 35) * PT, CERT_FONT_TEXT, w, 18 * PT);
  ctx.fillStyle = CERT_COLORS.ink;
  ctx.fillText(name, x, y);
  y += size * 1.15 + (full ? 3 : 5) * MM;
  ctx.fillStyle = CERT_COLORS.red;
  ctx.fillRect(x, y, w, 1.2 * MM);
  return y + 1.2 * MM;
}

function certVisitsBody(ctx, cert, x, y, w) {
  ctx.textBaseline = 'top';
  y += 6 * MM;
  ctx.fillStyle = CERT_COLORS.red;
  certFont(ctx, 400, 125 * PT, CERT_FONT_HEAD);
  ctx.fillText(String(cert.visits), x, y);
  y += 125 * PT * 1.1;
  ctx.fillStyle = CERT_COLORS.ink;
  certFont(ctx, 800, 24 * PT, CERT_FONT_TEXT);
  ctx.fillText(`${certPlural(cert.visits, 'Teilnahme', 'Teilnahmen')} am Training`, x, y);
  if (cert.volunteer && (cert.thankYou || cert.support)) {
    certVolunteerBox(ctx, x, y + 24 * PT * 1.3 + 10 * MM, w, cert.thanks, false);
    return;
  }
  y += 24 * PT * 1.3 + 8 * MM;
  ctx.fillStyle = CERT_COLORS.text;
  certFont(ctx, 500, 14 * PT, CERT_FONT_TEXT);
  [`Danke für deinen Einsatz in der Saison ${cert.seasonYear}.`, 'Schön, dass du dabei warst!'].forEach(line => {
    ctx.fillText(line, x, y);
    y += 14 * PT * 1.55;
  });
  if (cert.volunteer) certVolunteerBox(ctx, x, y + 9 * MM, w, cert.thanks, false);
}

const CERT_STAR_WORDS = {
  DOUBLE_WEEKS: n => certPlural(n, 'Woche', 'Wochen'),
  GUESTS: n => certPlural(n, 'Gast', 'Gäste'),
  TOURNAMENTS: n => certPlural(n, 'Turnier', 'Turniere'),
  HONOR: n => certPlural(n, 'Einsatz', 'Einsätze')
};

function certAchievementsBody(ctx, cert, initials, x, y, w) {
  const stars = cert.stars || {};
  const cups = cert.cups || [];
  const achv = { level: cert.level, cup: (cups[0] || {}).cup || null, stars: BmsRing.STAR_ORDER.map(s => (stars[s] || {}).tier || null) };
  ctx.textBaseline = 'top';

  // Ring with level, steps and cups
  y += 7 * MM;
  const ringSize = 45.5 * MM;
  certRing(ctx, x + ringSize / 2, y + ringSize / 2, ringSize, achv, certInitials(initials));
  const lx = x + ringSize + 11 * MM;
  const lw = x + w - lx;
  const levels = cert.levels || 7;
  const cupLine = 11.5 * PT * 1.3 + 1.2 * MM;
  const blockH = 12 * PT * 1.3 + 23 * PT * 1.2 + 2.5 * MM + 8.5 * MM + (cups.length ? 3.5 * MM + cups.length * cupLine : 0);
  let ly = y + Math.max(0, (ringSize - blockH) / 2);
  ctx.fillStyle = CERT_COLORS.text;
  certFont(ctx, 500, 12 * PT, CERT_FONT_TEXT);
  ctx.fillText(`Level ${cert.level} von ${levels}`, lx, ly);
  ly += 12 * PT * 1.3;
  ctx.fillStyle = CERT_COLORS.ink;
  certFit(ctx, cert.levelName || '', 800, 23 * PT, CERT_FONT_TEXT, lw, 14 * PT);
  ctx.fillText(cert.levelName || '', lx, ly);
  ly += 23 * PT * 1.2 + 2.5 * MM;
  let dx = lx;
  for (let level = 1; level <= levels; level++) {
    const now = level === cert.level;
    const d = (now ? 8.5 : 6) * MM;
    const cy = ly + 4.25 * MM;
    if (now) dx += 1 * MM;
    const ring = BmsRing.RINGS[Math.min(level, BmsRing.RINGS.length) - 1];
    ctx.globalAlpha = level <= cert.level ? 1 : 0.22;
    if (now) {
      certCircle(ctx, dx + d / 2, cy, d / 2 + 1.3 * MM, CERT_COLORS.ink);
      certCircle(ctx, dx + d / 2, cy, d / 2 + 0.8 * MM, '#FFFFFF');
    } else {
      certCircle(ctx, dx + d / 2, cy, d / 2 + 0.25 * MM, '#64748B');
    }
    certCircle(ctx, dx + d / 2, cy, d / 2, certRingFill(ctx, ring.bg, dx + d / 2, cy, d / 2));
    ctx.globalAlpha = 1;
    dx += d + 2 * MM + (now ? 1 * MM : 0);
  }
  ly += 8.5 * MM;
  if (cups.length) {
    ly += 3.5 * MM;
    cups.forEach(c => {
      certCup(ctx, lx, ly, 6 * MM, c.cup);
      ctx.fillStyle = CERT_COLORS.ink;
      certFont(ctx, 700, 11.5 * PT, CERT_FONT_TEXT);
      ctx.textBaseline = 'middle';
      ctx.fillText(certEllipsis(ctx, c.text, lw - 8.5 * MM), lx + 8.5 * MM, ly + 3 * MM);
      ctx.textBaseline = 'top';
      ly += cupLine;
    });
  }
  y = Math.max(y + ringSize, ly);

  // Four numbers
  y += 6 * MM;
  const col = (w - 3 * 5 * MM) / 4;
  const numberH = 34 * PT * 1.15;
  const step = typeof scoringFlameStep_ === 'function' ? scoringFlameStep_(cert.longestStreak, cert.flameSteps || []) : -1;
  const facts = [
    [cert.points, certPlural(cert.points, 'Punkt', 'Punkte')],
    [cert.visits, certPlural(cert.visits, 'Training', 'Trainings')],
    [cert.weeks, certPlural(cert.weeks, 'Trainingswoche', 'Trainingswochen')],
    [cert.longestStreak, 'Längste Serie', step >= 0]
  ];
  facts.forEach(([value, label, flame], i) => {
    const fx = x + i * (col + 5 * MM);
    if (flame) certFlame(ctx, fx, y + numberH - 12.7 * MM - 1 * MM, 12.7 * MM, Math.min(99, value), step);
    else {
      ctx.fillStyle = CERT_COLORS.red;
      certFont(ctx, 400, 34 * PT, CERT_FONT_HEAD);
      ctx.fillText(String(value), fx, y);
    }
    ctx.fillStyle = CERT_COLORS.ink;
    certFont(ctx, 700, 10 * PT, CERT_FONT_TEXT);
    ctx.fillText(certEllipsis(ctx, label, col), fx, y + numberH);
  });
  y += numberH + 10 * PT * 1.4;

  // The stars reached, with their count
  const reached = BmsRing.STAR_ORDER.filter(s => (stars[s] || {}).tier);
  if (reached.length) {
    y += 6 * MM;
    const colS = (w - 3 * 4 * MM) / 4;
    const icon = 11.1 * MM;
    reached.forEach((code, i) => {
      const sx = x + i * (colS + 4 * MM);
      const { tier, count } = stars[code];
      certStar(ctx, sx + icon / 2, y + icon / 2, icon * 19 / 48, tier);
      const tx = sx + icon + 2 * MM;
      const tw = colS - icon - 2 * MM;
      ctx.fillStyle = CERT_COLORS.ink;
      certFont(ctx, 800, 10.5 * PT, CERT_FONT_TEXT);
      ctx.fillText(certEllipsis(ctx, BmsRing.STAR_NAMES[code], tw), tx, y);
      ctx.fillStyle = CERT_COLORS.text;
      certFont(ctx, 500, 9.5 * PT, CERT_FONT_TEXT);
      ctx.fillText(BmsRing.TIER_NAMES[tier], tx, y + 10.5 * PT * 1.35);
      ctx.fillText(certEllipsis(ctx, `${count} ${CERT_STAR_WORDS[code](count)}`, tw), tx, y + 10.5 * PT * 1.35 + 9.5 * PT * 1.35);
    });
    y += Math.max(icon, 10.5 * PT * 1.35 + 2 * 9.5 * PT * 1.35);
  }

  // Points per month, the best month in Union-Rot
  const months = Array.isArray(cert.months) ? cert.months : [];
  const best = Math.max(0, ...months);
  if (best > 0) {
    y += 5 * MM;
    ctx.fillStyle = CERT_COLORS.ink;
    certFont(ctx, 800, 11 * PT, CERT_FONT_TEXT);
    ctx.fillText('Deine Punkte im Jahr', x, y);
    y += 11 * PT * 1.4;
    const gap = 2.5 * MM;
    const bw = (w - 11 * gap) / 12;
    const area = 23 * MM;
    const label = 8.5 * PT * 1.3;
    const barMax = area - 2 * label;
    months.forEach((points, i) => {
      const bx = x + i * (bw + gap);
      const h = points / best * barMax;
      const isBest = points === best;
      const top = y + label + (barMax - h);
      ctx.textAlign = 'center';
      ctx.fillStyle = isBest ? CERT_COLORS.redDark : CERT_COLORS.text;
      certFont(ctx, 700, 8.5 * PT, CERT_FONT_TEXT);
      if (points) ctx.fillText(String(points), bx + bw / 2, top - label);
      ctx.fillStyle = isBest ? CERT_COLORS.red : CERT_COLORS.grey;
      if (h > 0) {
        certRoundRect(ctx, bx, top, bw, h, Math.min(1 * MM, h / 2));
        ctx.fill();
      }
      ctx.fillStyle = CERT_COLORS.text;
      certFont(ctx, 500, 8.5 * PT, CERT_FONT_TEXT);
      ctx.fillText(CERT_MONTHS[i], bx + bw / 2, y + label + barMax + 0.5 * MM);
      ctx.textAlign = 'left';
    });
    y += area;
  }

  if (cert.volunteer) certVolunteerBox(ctx, x, y + 6 * MM, w, cert.thanks, true);
  else {
    y += 7 * MM;
    ctx.fillStyle = CERT_COLORS.text;
    certFont(ctx, 500, 11.5 * PT, CERT_FONT_TEXT);
    certLines(ctx, `Danke für deinen Einsatz in der Saison ${cert.seasonYear}. Schön, dass du dabei warst!`, w).forEach(line => {
      ctx.fillText(line, x, y);
      y += 11.5 * PT * 1.55;
    });
  }
}

/**
 * One certificate, A4 upright at 150 dpi. cert: one entry of getMyCertificates, who: { firstName, lastName,
 * initials }. Under the old rules only the number of participations, from 2027 the achievements.
 */
async function drawCertificate(cert, who) {
  const logo = await certImage('logo-urkunde.png');
  const canvas = document.createElement('canvas');
  canvas.width = CERT_W;
  canvas.height = CERT_H;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, CERT_W, CERT_H);
  const full = !cert.oldRules && !cert.thanksOnly;
  cert = { ...cert, thanks: certThanks(cert, who.firstName) };
  const hh = certHeader(ctx, cert.seasonYear, full, logo);
  const x = 18 * MM;
  const w = CERT_W - 36 * MM;
  const name = `${who.firstName || ''} ${who.lastName || ''}`.trim();
  const y = certName(ctx, name, x, hh + (full ? 9 : 22) * MM, w, full);
  if (cert.thanksOnly) certVolunteerBox(ctx, x, y + 24 * MM, w, cert.thanks, false, true);
  else if (full) certAchievementsBody(ctx, cert, who.initials || '', x, y, w);
  else certVisitsBody(ctx, cert, x, y, w);
  ctx.fillStyle = CERT_COLORS.red;
  ctx.fillRect(0, CERT_H - 5 * MM, CERT_W, 5 * MM);
  return canvas;
}

// --- Gesamtbild für Social Media (Vorbild: das Bild der Saison 2025) ---

const CERT_OVERVIEW_FORMATS = { square: [1080, 1080], portrait: [1080, 1350] };

function certCover(ctx, img, x, y, w, h) {
  const scale = Math.max(w / img.width, h / img.height);
  const sw = w / scale;
  const sh = h / scale;
  ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, x, y, w, h);
}

/**
 * options: { seasonYear, oldRules, entries (sorted, adults only), count, title, format, photos: [img|null] x3,
 * background: img|null }. Margin 64 px to every edge (docs/CORPORATE_DESIGN.md, part 5).
 */
async function drawOverview(options) {
  const [W, H] = CERT_OVERVIEW_FORMATS[options.format] || CERT_OVERVIEW_FORMATS.square;
  const logo = await certImage('logo-dunkel.png');
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const M = 64;

  // Dark background, a hall photo if chosen, otherwise a court in faint lines
  ctx.fillStyle = '#161616';
  ctx.fillRect(0, 0, W, H);
  if (options.background) {
    certCover(ctx, options.background, 0, 0, W, H);
    ctx.fillStyle = 'rgba(17,17,17,0.62)';
    ctx.fillRect(0, 0, W, H);
  } else {
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.lineWidth = 3;
    const sx = W / 210;
    const sy = H / 92 * 0.62;
    ['M-12 92L42 14H168L222 92', 'M4 92L52 14M206 92L158 14', 'M105 14V71M7.700 71H202.300'].forEach(d => ctx.stroke(certPath(d, 0, H * 0.3, sx, sy)));
    ctx.restore();
  }

  const entries = options.entries.slice(0, options.count);
  // Ten per column, a short list in two columns side by side
  const perColumn = entries.length <= 10 ? Math.max(1, Math.ceil(entries.length / 2)) : 10;
  const columns = Math.max(1, Math.ceil(entries.length / perColumn));
  const rowsPerColumn = Math.min(perColumn, entries.length);
  const portrait = H > W;
  const rowH = portrait ? 31 : 27;
  const headH = portrait ? 36 : 31;
  const tableH = headH + rowsPerColumn * rowH;
  const tableTop = H - M - tableH;
  const titlePx = portrait ? 50 : 44;
  const titleY = tableTop - 14;

  // Logo and year
  const logoSize = portrait ? 270 : 230;
  const logoY = portrait ? 40 : 28;
  if (logo) ctx.drawImage(logo, (W - logoSize) / 2, logoY, logoSize, logoSize);
  ctx.save();
  ctx.translate(W / 2 + logoSize / 2 + 70, logoY + logoSize * 0.72);
  ctx.rotate(-0.33);
  ctx.fillStyle = CERT_COLORS.red;
  certFont(ctx, 400, portrait ? 120 : 104, CERT_FONT_HEAD);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(options.seasonYear), 0, 0);
  ctx.restore();

  // Podium: 2 – 1 – 3, each with a photo card or the initials
  const baseY = titleY - titlePx - 26;
  const podiumTop = logoY + logoSize + 6;
  const room = baseY - podiumTop;
  const blockW = Math.min(230, (W - 2 * M) / 3.4);
  const heights = [room * 0.24, room * 0.34, room * 0.17];
  const order = [1, 0, 2];
  const cardW = blockW * 0.78;
  const cardPhotoH = Math.min(cardW * (portrait ? 1.4 : 1.12), room - heights[1] - 48);
  order.forEach((index, slot) => {
    const entry = entries[index];
    if (!entry) return;
    const bx = W / 2 + (slot - 1) * blockW - blockW / 2;
    const bh = heights[slot === 1 ? 1 : slot === 0 ? 0 : 2];
    const by = baseY - bh;
    // The block
    const wood = ctx.createLinearGradient(0, by, 0, baseY);
    wood.addColorStop(0, '#F8FAFC');
    wood.addColorStop(1, '#CBD5E1');
    ctx.fillStyle = wood;
    ctx.fillRect(bx, by, blockW, bh);
    ctx.fillStyle = '#E2E8F0';
    ctx.fillRect(bx, by, blockW, 10);
    ctx.fillStyle = CERT_COLORS.ink;
    certFont(ctx, 400, Math.min(bh * 0.62, 80), CERT_FONT_HEAD);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(entry.rank), bx + blockW / 2, by + bh / 2 + 4);
    // The card on top
    const cx = bx + (blockW - cardW) / 2;
    const labelH = 34;
    const cardH = cardPhotoH + labelH + 12;
    const cy = by - cardH - 4;
    ctx.fillStyle = '#FFFFFF';
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 14;
    ctx.fillRect(cx, cy, cardW, cardH);
    ctx.shadowBlur = 0;
    ctx.shadowColor = 'transparent';
    const photo = (options.photos || [])[index];
    const px = cx + 6;
    const py = cy + 6;
    const pw = cardW - 12;
    if (photo) certCover(ctx, photo, px, py, pw, cardPhotoH);
    else {
      ctx.fillStyle = '#F1F5F9';
      ctx.fillRect(px, py, pw, cardPhotoH);
      certCircle(ctx, px + pw / 2, py + cardPhotoH / 2, Math.min(pw, cardPhotoH) * 0.34, CERT_COLORS.red);
      ctx.fillStyle = '#FFFFFF';
      certFont(ctx, 800, Math.min(pw, cardPhotoH) * 0.24, CERT_FONT_TEXT);
      ctx.fillText(((entry.firstName || '').charAt(0) + (entry.lastName || '').charAt(0)).toUpperCase(), px + pw / 2, py + cardPhotoH / 2 + 2);
    }
    const name = `${entry.firstName} ${entry.lastName}`.trim();
    ctx.fillStyle = CERT_COLORS.ink;
    certFit(ctx, name, 800, 21, CERT_FONT_TEXT, pw, 12);
    ctx.fillText(name, cx + cardW / 2, py + cardPhotoH + labelH / 2 + 3);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  });

  // Title and table
  ctx.fillStyle = '#FFFFFF';
  certFont(ctx, 400, titlePx, CERT_FONT_HEAD);
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(certEllipsis(ctx, options.title, W - 2 * M), M, titleY);
  const tableW = W - 2 * M;
  const colGap = 6;
  const colW = (tableW - (columns - 1) * colGap) / columns;
  const unit = options.oldRules ? 'Teilnahmen' : 'Punkte';
  const textPx = portrait ? 17 : 15;
  for (let c = 0; c < columns; c++) {
    const x = M + c * (colW + colGap);
    const rankW = 46;
    const valueW = 92;
    ctx.fillStyle = CERT_COLORS.red;
    ctx.fillRect(x, tableTop, colW, headH);
    ctx.fillStyle = '#FFFFFF';
    certFont(ctx, 700, textPx, CERT_FONT_TEXT);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    ctx.fillText('Rang', x + rankW, tableTop + headH / 2);
    ctx.textAlign = 'left';
    ctx.fillText('Name', x + rankW + 16, tableTop + headH / 2);
    ctx.textAlign = 'right';
    ctx.fillText(unit, x + colW - 12, tableTop + headH / 2);
    entries.slice(c * perColumn, (c + 1) * perColumn).forEach((entry, r) => {
      const y = tableTop + headH + r * rowH;
      ctx.fillStyle = r % 2 ? '#F1F5F9' : '#FFFFFF';
      ctx.fillRect(x, y, colW, rowH);
      ctx.fillStyle = CERT_COLORS.ink;
      certFont(ctx, 500, textPx, CERT_FONT_TEXT);
      ctx.textAlign = 'right';
      ctx.fillText(String(entry.rank), x + rankW, y + rowH / 2);
      ctx.fillText(String(options.oldRules ? entry.visits : entry.points), x + colW - 12, y + rowH / 2);
      ctx.textAlign = 'left';
      const name = `${entry.firstName} ${entry.lastName}`.trim();
      ctx.fillText(certEllipsis(ctx, name, colW - rankW - 16 - valueW), x + rankW + 16, y + rowH / 2);
    });
  }
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  return canvas;
}

// --- Teilen, Speichern, Drucken ---

function certBlob(canvas) {
  return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
}

async function certShare(canvas, fileName, title) {
  const blob = await certBlob(canvas);
  if (!blob) return showToast('Das Bild ließ sich nicht erstellen.');
  const file = typeof File === 'function' ? new File([blob], fileName, { type: 'image/png' }) : null;
  if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') return;
    }
  }
  certDownload(blob, fileName);
}

function certDownload(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  showToast('Bild gespeichert. Du findest es bei deinen Downloads.', 5000);
}

async function certSave(canvas, fileName) {
  const blob = await certBlob(canvas);
  if (blob) certDownload(blob, fileName);
}

// Prints only the picture, on its own A4 page
function certPrint(canvas) {
  const box = document.createElement('div');
  box.id = 'certPrint';
  const img = document.createElement('img');
  img.alt = 'Urkunde';
  img.src = canvas.toDataURL('image/png');
  box.appendChild(img);
  document.body.appendChild(box);
  document.body.classList.add('cert-printing');
  const done = () => {
    document.body.classList.remove('cert-printing');
    box.remove();
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  setTimeout(() => {
    window.print();
    // Some phones never send afterprint
    setTimeout(done, 60000);
  }, 50);
}

function certFileName(prefix, seasonYear, name) {
  const slug = String(name || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `${prefix}-${seasonYear}${slug ? '-' + slug : ''}.png`;
}

// --- Ich → Meine Urkunden ---

const certMine = { data: null, open: '', canvas: null };

function certSummaryText(cert) {
  if (cert.thanksOnly) return 'Dank für deine Unterstützung';
  if (cert.oldRules) return `${cert.visits} ${certPlural(cert.visits, 'Teilnahme', 'Teilnahmen')}`;
  return `${cert.levelName ? cert.levelName + ' · ' : ''}${cert.points} ${certPlural(cert.points, 'Punkt', 'Punkte')}`;
}

async function loadCertificatesBox() {
  const box = document.getElementById('certBox');
  if (!box) return;
  const on = typeof featureOn === 'function' && featureOn('urkunden');
  box.hidden = !on;
  if (!on) return;
  const body = document.getElementById('certBody');
  if (!certMine.data) body.innerHTML = '<p class="settings-note">Lade …</p>';
  try {
    certMine.data = await callApi('getMyCertificates', { thanksOnlySupported: true }, { quiet: true });
    renderCertificatesBox();
  } catch (err) {
    if (err.code === 'FEATURE_OFF') { box.hidden = true; return; }
    body.innerHTML = `<p class="settings-note">${esc(err.message)}</p><button class="btn btn-secondary" type="button" data-cert-retry>Erneut laden</button>`;
    body.querySelector('[data-cert-retry]').onclick = loadCertificatesBox;
  }
}

function renderCertificatesBox() {
  const data = certMine.data;
  const body = document.getElementById('certBody');
  const list = data.certificates || [];
  document.getElementById('certValue').textContent = list.length ? String(list.length) : '';
  if (!list.length) {
    body.innerHTML = '<p class="settings-note">Noch keine Urkunde. Sie kommt, sobald eine Saison abgeschlossen ist, in der du beim Training warst.</p>';
    return;
  }
  body.innerHTML = `<p class="settings-note">Nur du siehst deine Urkunden. Teilen oder speichern kannst du sie als Bild.</p>
    ${list.map(cert => `<button type="button" class="orga-menu-item" data-cert-season="${esc(cert.seasonYear)}" aria-expanded="${certMine.open === cert.seasonYear}">${cert.thanksOnly ? 'Dankesurkunde' : 'Urkunde Saison'} ${esc(cert.seasonYear)}<span>${esc(certSummaryText(cert))}${cert.volunteer ? (cert.support ? ' · mit Dank für deine Unterstützung' : ' · mit Dank fürs Ehrenamt') : ''}</span></button>`).join('')}
    <div id="certViewer" class="cert-viewer" hidden></div>`;
  body.querySelectorAll('[data-cert-season]').forEach(btn => btn.addEventListener('click', () => openCertificate(btn.dataset.certSeason)));
  if (certMine.open) openCertificate(certMine.open, true);
}

async function openCertificate(seasonYear, keep) {
  const viewer = document.getElementById('certViewer');
  if (!viewer) return;
  if (certMine.open === seasonYear && !keep && !viewer.hidden) {
    certMine.open = '';
    viewer.hidden = true;
    document.querySelectorAll('[data-cert-season]').forEach(b => b.setAttribute('aria-expanded', 'false'));
    return;
  }
  const cert = (certMine.data.certificates || []).find(c => c.seasonYear === seasonYear);
  if (!cert) return;
  certMine.open = seasonYear;
  // In the row that was tapped, like everything that opens in place (Runde F)
  document.querySelectorAll('[data-cert-season]').forEach(b => {
    b.setAttribute('aria-expanded', String(b.dataset.certSeason === seasonYear));
    if (b.dataset.certSeason === seasonYear) b.after(viewer);
  });
  viewer.hidden = false;
  viewer.innerHTML = '<p class="settings-note">Urkunde wird gezeichnet …</p>';
  const who = certMine.data;
  const canvas = await drawCertificate(cert, who);
  if (certMine.open !== seasonYear) return;
  certMine.canvas = canvas;
  canvas.className = 'cert-canvas';
  canvas.setAttribute('role', 'img');
  const thanks = cert.volunteer || cert.thanksOnly ? certThanks(cert, who.firstName) : null;
  canvas.setAttribute('aria-label', `Urkunde der Saison ${seasonYear} für ${who.firstName} ${who.lastName}: ${certSummaryText(cert)}` +
    (thanks ? ' · ' + thanks.title + ' ' + thanks.text : ''));
  viewer.replaceChildren(canvas);
  const actions = document.createElement('div');
  actions.className = 'player-actions cert-actions';
  const name = `${who.firstName} ${who.lastName}`;
  const file = certFileName('urkunde', seasonYear, name);
  actions.innerHTML = `<button class="btn btn-primary" type="button" data-cert-share>Teilen</button>
    <button class="btn btn-secondary" type="button" data-cert-save>Bild speichern</button>
    ${typeof window.print === 'function' ? '<button class="btn btn-secondary" type="button" data-cert-print>Drucken</button>' : ''}`;
  actions.querySelector('[data-cert-share]').onclick = () => certShare(canvas, file, `Urkunde Saison ${seasonYear}`);
  actions.querySelector('[data-cert-save]').onclick = () => certSave(canvas, file);
  const print = actions.querySelector('[data-cert-print]');
  if (print) print.onclick = () => certPrint(canvas);
  viewer.appendChild(actions);
}

// --- Orga → Urkunden & Gesamtbild (nur Admins) ---

const certAdmin = { data: null, seasonYear: '', volunteers: null, saving: false, photos: [null, null, null], background: null, canvas: null };

async function openCertAdmin(seasonYear) {
  const box = document.getElementById('certAdmin');
  if (!box) return;
  if (!certAdmin.data) box.innerHTML = '<p class="settings-note">Lade …</p>';
  try {
    const data = await callApi('getSeasonCertificates', seasonYear ? { seasonYear } : {}, { quiet: true });
    certAdmin.data = data;
    certAdmin.seasonYear = data.seasonYear;
    certAdmin.volunteers = new Set(data.entries.filter(e => e.volunteer).map(e => e.playerId));
    certAdmin.canvas = null;
    renderCertAdmin();
  } catch (err) {
    box.innerHTML = `<p class="settings-note">${esc(err.message)}</p><button class="btn btn-secondary" type="button" data-cert-retry>Erneut laden</button>`;
    box.querySelector('[data-cert-retry]').onclick = () => openCertAdmin(seasonYear);
  }
}

function certVolunteersDirty() {
  if (!certAdmin.data || !certAdmin.volunteers) return false;
  const stored = certAdmin.data.entries.filter(e => e.volunteer).map(e => e.playerId).sort().join('|');
  return stored !== Array.from(certAdmin.volunteers).sort().join('|');
}

// Trainer and board from the server; OTHER is somebody added by hand
function certRoleGroup(entry) {
  return Boolean(entry.volunteerKind) && entry.volunteerKind !== 'OTHER';
}

function certRoleText(kind) {
  return String(kind || '').split(',').map(k => ({ TRAINER: 'Trainer', BOARD: 'Vorstand' })[k]).filter(Boolean).join(', ');
}

// A list from today's roles is saved once even without a change, so that it stays for the season
function certVolunteersCanSave() {
  return !certAdmin.saving && (certVolunteersDirty() || certAdmin.data?.volunteersSaved === false);
}

// Adults only: no names of children and young people on public pictures (docs/CORPORATE_DESIGN.md)
function certOverviewEntries() {
  return (certAdmin.data?.entries || []).filter(e => e.rankingGroup !== 'YOUTH' && !e.youth);
}

function renderCertAdmin() {
  const box = document.getElementById('certAdmin');
  const data = certAdmin.data;
  const seasons = data.seasons || [];
  const adults = certOverviewEntries();
  const count = Math.min(30, adults.length);
  const seasonSelect = seasons.length
    ? `<label class="field-label" for="certSeason">Saison</label>
       <select id="certSeason" class="field">${seasons.map(s => `<option value="${esc(s.seasonYear)}"${s.seasonYear === data.seasonYear ? ' selected' : ''}>${esc(s.seasonYear)}${s.oldRules ? ' · Teilnahmen' : ' · Punkte'}</option>`).join('')}</select>
       <p class="detail-note">${data.entries.length} ${certPlural(data.entries.length, 'Person hat', 'Personen haben')} eine Urkunde. Jeder sieht seine eigene unter Ich → Meine Urkunden.</p>`
    : '<p class="detail-note">Noch keine Saison abgeschlossen. Erst nach dem Archivieren gibt es Urkunden.</p>';
  const check = e => `<label class="cert-check"><input type="checkbox" value="${esc(e.playerId)}"${certAdmin.volunteers.has(e.playerId) ? ' checked' : ''}> <span>${esc(e.firstName)} ${esc(e.lastName)}${certRoleGroup(e) ? ` <small>${esc(certRoleText(e.volunteerKind))}</small>` : ''}</span></label>`;
  const roleEntries = data.entries.filter(certRoleGroup);
  const otherEntries = data.entries.filter(e => !certRoleGroup(e));
  const volunteers = !data.entries.length ? '' : `<details class="fold" id="certVolunteerBox">
      <summary><span class="fold-text"><span>Ehrenamt</span><span class="fold-value">${certAdmin.volunteers.size}</span></span></summary>
      <p class="detail-note">Wer angehakt ist, bekommt auf der Urkunde einen eigenen Dank fürs Ehrenamt.</p>
      ${data.volunteersReady === false ? '<p class="detail-note"><strong>Für das Speichern fehlt noch die Tabelle im Sheet</strong> (setupAllTables).</p>' : ''}
      <h4 class="detail-label">Trainer und Vorstand</h4>
      <p class="detail-note">${data.volunteersSaved
        ? 'So für diese Saison gespeichert. Spätere Wechsel in den Rollen ändern daran nichts.'
        : 'Kommt von selbst aus der Trainerrolle, den Trainereinsätzen der Saison und „Vorstand“ in der Teilnehmerliste, nach dem heutigen Stand. War jemand in dieser Saison noch nicht dabei, nimm den Haken weg. Mit dem Speichern gilt die Liste fest für diese Saison, beim Saisonabschluss passiert das von selbst.'}</p>
      ${roleEntries.length ? `<div class="cert-checks">${roleEntries.map(check).join('')}</div>` : '<p class="detail-note">Niemand mit Trainerrolle oder im Vorstand hat in dieser Saison teilgenommen.</p>'}
      ${otherEntries.length ? `<h4 class="detail-label">Sonstige Freiwillige</h4>
      <p class="detail-note">Wer sonst geholfen hat, etwa beim Turnier, beim Fest oder mit Fahrdiensten.</p>
      <div class="cert-checks">${otherEntries.map(check).join('')}</div>` : ''}
      <p id="certVolunteerDirty" class="pref-dirty" role="status"${certVolunteersDirty() ? '' : ' hidden'}>Noch nicht gespeichert.</p>
      <button id="certVolunteerSave" class="btn btn-primary btn-wide" type="button"${certVolunteersCanSave() ? '' : ' disabled'}>Ehrenamt speichern</button>
    </details>`;
  const overview = !adults.length ? '' : `<details class="fold" id="certOverviewBox">
      <summary>Gesamtbild für Social Media</summary>
      <p class="detail-note">Siegertreppchen und Rangliste als Bild, wie 2025. Nur Erwachsene. Fotos bleiben auf diesem Gerät. Nimm nur Fotos, mit denen die Person einverstanden ist.</p>
      <label class="field-label" for="certCount">Anzahl</label>
      <select id="certCount" class="field">${[10, 20, 30].filter(n => n <= Math.max(10, adults.length)).map(n => `<option value="${n}"${n === Math.min(30, Math.max(10, Math.ceil(count / 10) * 10)) ? ' selected' : ''}>Top ${n}</option>`).join('')}</select>
      <label class="field-label" for="certTitle">Überschrift</label>
      <input id="certTitle" class="field" type="text" maxlength="40" value="TOP ${Math.min(30, Math.max(10, Math.ceil(count / 10) * 10))} Hobbys">
      <label class="field-label" for="certFormat">Format</label>
      <select id="certFormat" class="field"><option value="square">Quadratisch, 1080 × 1080</option><option value="portrait">Hoch für Instagram, 1080 × 1350</option></select>
      ${adults.slice(0, 3).map((e, i) => `<label class="field-label" for="certPhoto${i}">Foto Platz ${esc(e.rank)}: ${esc(e.firstName)} ${esc(e.lastName)}</label>
        <input id="certPhoto${i}" class="cert-file" type="file" accept="image/*" data-cert-photo="${i}">`).join('')}
      <label class="field-label" for="certBackground">Hintergrund (optional, z. B. ein Hallenfoto)</label>
      <input id="certBackground" class="cert-file" type="file" accept="image/*">
      <button id="certOverviewBtn" class="btn btn-primary btn-wide" type="button">Bild erstellen</button>
      <div id="certOverviewOut" class="cert-viewer"></div>
    </details>`;
  const importBox = `<details class="fold" id="certImportBox">
      <summary>Alte Saison übernehmen</summary>
      <p class="detail-note">Nur für eine Saison, die es in der App nicht gibt, etwa 2025. Eine Zeile je Person: „Platz;Name;Teilnahmen“ oder „Name;Teilnahmen“. Namen ohne Profil in der App werden ausgelassen, ihr Platz bleibt frei. Danach steht die Saison auch unter Historische Ranglisten.</p>
      <label class="field-label" for="certImportYear">Saison</label>
      <input id="certImportYear" class="field" type="text" inputmode="numeric" maxlength="4" placeholder="2025">
      <label class="field-label" for="certImportText">Liste</label>
      <textarea id="certImportText" class="field cert-import-text" rows="8" spellcheck="false" placeholder="1;Vorname Nachname;72"></textarea>
      <div id="certImportInfo" role="status" class="detail-note"></div>
      <div class="player-actions">
        <button id="certImportPreview" class="btn btn-secondary" type="button">Prüfen</button>
        <button id="certImportApply" class="btn btn-decline" type="button" disabled>Endgültig übernehmen</button>
      </div>
    </details>`;
  box.innerHTML = `${seasonSelect}<div class="orga-rows">${volunteers}${overview}${importBox}</div>`;
  bindCertAdmin();
}

function bindCertAdmin() {
  document.getElementById('certSeason')?.addEventListener('change', async event => {
    const wanted = event.target.value;
    if (certVolunteersDirty() && !(await askInPage('Das Ehrenamt ist noch nicht gespeichert. Verwerfen?', 'Verwerfen'))) {
      event.target.value = certAdmin.seasonYear;
      return;
    }
    event.target.value = wanted;
    certAdmin.photos = [null, null, null];
    openCertAdmin(wanted);
  });
  document.querySelectorAll('#certVolunteerBox input[type=checkbox]').forEach(input => input.addEventListener('change', () => {
    if (input.checked) certAdmin.volunteers.add(input.value);
    else certAdmin.volunteers.delete(input.value);
    const dirty = certVolunteersDirty();
    document.getElementById('certVolunteerDirty').hidden = !dirty;
    document.getElementById('certVolunteerSave').disabled = !certVolunteersCanSave();
    document.querySelector('#certVolunteerBox .fold-value').textContent = String(certAdmin.volunteers.size);
  }));
  document.getElementById('certVolunteerSave')?.addEventListener('click', saveCertVolunteers);
  document.querySelectorAll('[data-cert-photo]').forEach(input => input.addEventListener('change', async () => {
    certAdmin.photos[Number(input.dataset.certPhoto)] = await certFileImage(input.files[0]);
  }));
  document.getElementById('certBackground')?.addEventListener('change', async event => {
    certAdmin.background = await certFileImage(event.target.files[0]);
  });
  document.getElementById('certCount')?.addEventListener('change', event => {
    const title = document.getElementById('certTitle');
    title.value = title.value.replace(/\b(10|20|30)\b/, event.target.value);
  });
  document.getElementById('certOverviewBtn')?.addEventListener('click', makeCertOverview);
  document.getElementById('certImportPreview')?.addEventListener('click', () => runCertImport(false));
  document.getElementById('certImportApply')?.addEventListener('click', () => runCertImport(true));
  ['certImportYear', 'certImportText'].forEach(id => document.getElementById(id)?.addEventListener('input', () => {
    document.getElementById('certImportApply').disabled = true;
  }));
}

async function saveCertVolunteers() {
  if (certAdmin.saving) return;
  const btn = document.getElementById('certVolunteerSave');
  certAdmin.saving = true;
  btn.disabled = true;
  try {
    const saved = await callApi('setSeasonVolunteers', { seasonYear: certAdmin.seasonYear, playerIds: Array.from(certAdmin.volunteers) });
    // Shows what the server stored, never the guess
    const stored = new Set(saved.playerIds);
    // Like the server: a ticked person without a role is a volunteer by hand, the list is now fixed
    certAdmin.data.entries.forEach(e => {
      e.volunteer = stored.has(e.playerId);
      if (e.volunteer && !e.volunteerKind) e.volunteerKind = 'OTHER';
    });
    certAdmin.data.volunteersSaved = true;
    certAdmin.volunteers = new Set(stored);
    showToast('Ehrenamt gespeichert.');
    renderCertAdmin();
    document.getElementById('certVolunteerBox').open = true;
  } catch (err) {
    showToast(err.message, 6000);
    btn.disabled = false;
    if (err.unclear) openCertAdmin(certAdmin.seasonYear);
  } finally {
    certAdmin.saving = false;
  }
}

async function makeCertOverview() {
  const out = document.getElementById('certOverviewOut');
  const data = certAdmin.data;
  const count = Number(document.getElementById('certCount').value) || 30;
  out.innerHTML = '<p class="settings-note">Bild wird gezeichnet …</p>';
  const canvas = await drawOverview({
    seasonYear: data.seasonYear,
    oldRules: data.oldRules,
    entries: certOverviewEntries(),
    count,
    title: document.getElementById('certTitle').value.trim() || `TOP ${count}`,
    format: document.getElementById('certFormat').value,
    photos: certAdmin.photos,
    background: certAdmin.background
  });
  certAdmin.canvas = canvas;
  canvas.className = 'cert-canvas';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', `Gesamtbild der Saison ${data.seasonYear}`);
  out.replaceChildren(canvas);
  const actions = document.createElement('div');
  actions.className = 'player-actions cert-actions';
  const file = `gesamtbild-${data.seasonYear}.png`;
  actions.innerHTML = '<button class="btn btn-primary" type="button" data-cert-share>Teilen</button><button class="btn btn-secondary" type="button" data-cert-save>Bild speichern</button>';
  actions.querySelector('[data-cert-share]').onclick = () => certShare(canvas, file, `Saison ${data.seasonYear}`);
  actions.querySelector('[data-cert-save]').onclick = () => certSave(canvas, file);
  out.appendChild(actions);
}

const CERT_BLOCKERS = {
  ALREADY_ARCHIVED: 'Diese Saison ist schon abgeschlossen.',
  SEASON_NOT_OVER: 'Die Saison läuft noch.',
  SEASON_HAS_SOURCE: CERT_ERRORS.SEASON_HAS_SOURCE,
  INVALID_IMPORT_LINES: CERT_ERRORS.INVALID_IMPORT_LINES,
  NOTHING_TO_IMPORT: CERT_ERRORS.NOTHING_TO_IMPORT
};

async function runCertImport(apply) {
  // A second tap while the question or the request is open does nothing
  if (certAdmin.importing) return;
  certAdmin.importing = true;
  try {
    await certImport(apply);
  } finally {
    certAdmin.importing = false;
  }
}

async function certImport(apply) {
  const info = document.getElementById('certImportInfo');
  const applyBtn = document.getElementById('certImportApply');
  const seasonYear = document.getElementById('certImportYear').value.trim();
  const text = document.getElementById('certImportText').value;
  if (!/^\d{4}$/.test(seasonYear)) {
    info.textContent = 'Bitte das Jahr mit vier Ziffern eintragen.';
    return;
  }
  if (apply && !(await askInPage(`Saison ${seasonYear} endgültig übernehmen? Das lässt sich in der App nicht rückgängig machen.`, 'Endgültig übernehmen'))) return;
  applyBtn.disabled = true;
  try {
    const res = await callApi('importSeasonResults', { seasonYear, text, apply }, apply ? {} : { quiet: true });
    const parts = [`${res.matched} von ${res.entries} ${certPlural(res.entries, 'Person', 'Personen')} mit Profil, zusammen ${res.totalPoints} Teilnahmen.`];
    if (res.unmatched.length) parts.push(`Ohne Profil, bekommen keine Urkunde in der App: ${res.unmatched.join(', ')}.`);
    if (res.invalidLines.length) parts.push(`Zeilen, die nicht passen: ${res.invalidLines.join(', ')}.`);
    res.blockers.forEach(code => parts.push(CERT_BLOCKERS[code] || code));
    if (res.imported) {
      showToast(`Saison ${seasonYear} übernommen.`);
      certAdmin.data = null;
      await openCertAdmin(seasonYear);
      return;
    }
    info.textContent = parts.join(' ');
    applyBtn.disabled = !res.canApply;
  } catch (err) {
    info.textContent = err.message;
  }
}

// --- Demo ---

const CERT_DEMO_NAMES = ['Clara Klein', 'David Dorn', 'Erik Ems', 'Frieda Feld', 'Gustav Garten', 'Hanna Hof', 'Ida Insel', 'Jonas Jäger',
  'Karla Kamp', 'Lena Lindner', 'Moritz Moor', 'Nora Nest', 'Oskar Ort', 'Paula Pohl', 'Quentin Quast', 'Rita Rose', 'Sven Sand', 'Tina Tal',
  'Udo Ufer', 'Vera Vogt', 'Willi Weide', 'Xenia Xylo', 'Yara Yuma', 'Zoe Zaun', 'Maximiliane Musterfrau-Beispiel', 'Bernd Bach', 'Carla Ceder'];
const certDemo = { saved: {}, imported: new Set() };
// In the demo Olaf is trainer and Ada on the board
const CERT_DEMO_ROLES = { 'p-orga': 'TRAINER', 'p-admin': 'TRAINER,BOARD' };

function certDemoSeasons() {
  const year = Number(berlinToday().substring(0, 4));
  return [String(year - 1), String(year - 2)];
}

function certDemoEntries(seasonYear) {
  const users = Object.values(mockDb.users);
  const visits = [72, 58, 53, 52, 48, 46, 43, 41, 39, 35, 31, 29, 25, 22, 20, 18, 17, 14, 12, 11, 11, 11, 10, 9, 7, 6, 6, 6, 5, 4, 3, 2];
  const people = users.map(u => ({ playerId: u.playerId, firstName: u.firstName, lastName: u.lastName }))
    .concat(CERT_DEMO_NAMES.map((name, i) => ({ playerId: 'demo-' + i, firstName: name.split(' ')[0], lastName: name.split(' ').slice(1).join(' ') })));
  const saved = certDemo.saved[seasonYear];
  let rank = 0;
  return people.slice(0, visits.length).map((p, i) => {
    if (i === 0 || visits[i] !== visits[i - 1]) rank = i + 1;
    const row = saved && saved.get(p.playerId);
    const volunteer = saved ? Boolean(row && row.active) : Boolean(CERT_DEMO_ROLES[p.playerId]);
    const volunteerKind = saved ? (row ? row.kind : '') : (CERT_DEMO_ROLES[p.playerId] || '');
    return { ...p, points: visits[i] * 5, visits: visits[i], rank, rankingGroup: 'ADULT', volunteer, volunteerKind };
  });
}

function certMockApi(action, data, user) {
  const [last, before] = certDemoSeasons();
  if (action === 'getMyCertificates') {
    const entryLast = certDemoEntries(last).find(e => e.playerId === user.playerId);
    const entryBefore = certDemoEntries(before).find(e => e.playerId === user.playerId);
    const certificates = [];
    // Erfundene Zahlen: so sieht eine Urkunde ab 2027 aus
    if (entryLast) certificates.push({ seasonYear: last, oldRules: false, volunteer: entryLast.volunteer, visits: entryLast.visits, points: 260, level: 5, levelName: 'Smash-Master', levels: 7,
      weeks: 23, longestStreak: 9, flameSteps: [3, 5, 8, 12, 16, 24, 32], months: [20, 30, 25, 25, 30, 10, 0, 20, 30, 25, 25, 20],
      cups: [{ cup: 'MONTH', text: 'Monatscup im Februar und Mai' }], stars: { DOUBLE_WEEKS: { tier: 'BRONZE', count: 6 }, GUESTS: { tier: 'BRONZE', count: 1 } } });
    if (entryBefore) certificates.push({ seasonYear: before, oldRules: true, volunteer: entryBefore.volunteer, visits: entryBefore.visits });
    return { firstName: user.firstName, lastName: user.lastName, initials: (user.firstName.charAt(0) + user.lastName.charAt(0)).toUpperCase(), certificates };
  }
  if (user.role !== 'ADMIN') throw apiError('FORBIDDEN');
  if (action === 'getSeasonCertificates') {
    const seasonYear = [last, before].includes(String(data.seasonYear)) ? String(data.seasonYear) : last;
    return { seasons: [{ seasonYear: last, oldRules: false, source: 'Beispieldaten' }, { seasonYear: before, oldRules: true, source: 'Beispieldaten' }],
      seasonYear, oldRules: seasonYear === before, entries: certDemoEntries(seasonYear), volunteersSaved: Boolean(certDemo.saved[seasonYear]), volunteersReady: true };
  }
  if (action === 'setSeasonVolunteers') {
    const wanted = new Set(data.playerIds);
    const before = certDemo.saved[data.seasonYear] || new Map();
    const saved = new Map();
    certDemoEntries(data.seasonYear).forEach(e => {
      const kind = before.get(e.playerId)?.kind || CERT_DEMO_ROLES[e.playerId] || 'OTHER';
      if (wanted.has(e.playerId) || before.has(e.playerId) || CERT_DEMO_ROLES[e.playerId]) saved.set(e.playerId, { active: wanted.has(e.playerId), kind });
    });
    certDemo.saved[data.seasonYear] = saved;
    return { seasonYear: data.seasonYear, playerIds: Array.from(wanted).sort() };
  }
  if (action === 'importSeasonResults') {
    const lines = String(data.text || '').split(/\r?\n/).filter(l => l.trim());
    const known = new Map(Object.values(mockDb.users).map(u => [`${u.firstName} ${u.lastName}`.toLowerCase(), u.playerId]));
    const rows = lines.map(l => l.split(/\t|;|,/).map(p => p.trim())).filter(p => /^\d+$/.test(p[p.length - 1] || ''));
    const names = rows.map(p => (p.length >= 3 ? p.slice(1, -1) : p.slice(0, -1)).join(' '));
    const matched = names.filter(n => known.has(n.toLowerCase()));
    const blockers = [last, before].includes(data.seasonYear) || certDemo.imported.has(data.seasonYear) ? ['ALREADY_ARCHIVED'] : matched.length ? [] : ['NOTHING_TO_IMPORT'];
    const summary = { seasonYear: data.seasonYear, entries: rows.length, matched: matched.length, unmatched: names.filter(n => !known.has(n.toLowerCase())),
      invalidLines: [], totalPoints: rows.filter((p, i) => known.has(names[i].toLowerCase())).reduce((s, p) => s + Number(p[p.length - 1]), 0), blockers, canApply: blockers.length === 0 };
    if (data.apply !== true) return summary;
    if (blockers.length) throw apiError(blockers[0]);
    certDemo.imported.add(data.seasonYear);
    return { ...summary, canApply: false, imported: true };
  }
  throw apiError('INVALID_ACTION');
}
