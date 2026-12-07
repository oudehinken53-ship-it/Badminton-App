// Federball-Maskottchen, hybride Variante nach docs/avatar/DESIGNVORGABE-2026-12-04.md: das Masterbild des
// Auftraggebers als Basis (je Farbe nur die Federn eingefärbt, scripts/avatar_base.py), darüber SVG-Zubehör auf
// derselben 256er Fläche. ENTWURF zur Designfreigabe, noch kein freigegebenes Produktionsasset.
// Alles kommt aus diesem Katalog, nichts von außen: keine Skripte, keine externen Verweise, keine IDs im SVG
// (kein clipPath, keine Verläufe), damit viele Avatare auf einer Seite sich nicht stören.
(function (root) {
  'use strict';

  const STYLE_VERSION = 1;

  // Stabile IDs werden gespeichert, nie die Farbwerte. Rot ist Union-Rot (docs/CORPORATE_DESIGN.md),
  // nicht das #D72638 aus dem Auftrag.
  const COLORS = [
    { id: 'red', label: 'Rot', hex: '#E1031F' },
    { id: 'blue', label: 'Blau', hex: '#2563EB' },
    { id: 'green', label: 'Grün', hex: '#25803C' },
    { id: 'yellow', label: 'Gelb', hex: '#EAB308' },
    { id: 'orange', label: 'Orange', hex: '#EA580C' },
    { id: 'purple', label: 'Violett', hex: '#9333EA' },
    { id: 'teal', label: 'Türkis', hex: '#0D9488' },
    { id: 'pink', label: 'Pink', hex: '#DB2777' },
    { id: 'navy', label: 'Dunkelblau', hex: '#23395D' },
    { id: 'mint', label: 'Mint', hex: '#6EE7B7' },
    { id: 'brown', label: 'Braun', hex: '#925B32' },
    { id: 'gray', label: 'Grau', hex: '#64748B' }
  ];

  // Ankerpunkte auf 256 x 256, am Masterbild gemessen (Designvorgabe 04.12.2026, Abschnitt 2 und 3).
  // Platzierung des Masters: x = 37.75 + 0.145 * sourceX, y = 50 + 0.145 * sourceY.
  const ANCHORS = Object.freeze({
    headTop: [127, 60.4], headBounds: { x: [93.9, 158.7], y: [60.4, 113.7] }, headCircle: [126.5, 91, 31],
    forehead: [127, 72], eyeLeft: [117.6, 88.2], eyeRight: [140.4, 87.8], bridge: [129, 88], mouth: [127, 106],
    neck: [127, 117], collar: { y: [108, 125] }, bodyColorRegion: { x: [80, 176], y: [135, 206] },
    handLeft: [70.5, 160], handRight: [185, 157], feet: 223
  });

  // --- Zubehör: je Teil Ebenen mit z-Wert (Abschnitt 4). Die Basis ist das eingefärbte Masterbild (z 20). ---

  const INK = '#1C1917';
  const WHITE = '#FFFFFF';
  const DARK = '#292524';     // Anthrazit
  const BEIGE = '#D6C7A1';
  const STROKE = `stroke="${INK}" stroke-width="2.6" stroke-linejoin="round"`;
  const lens = `stroke="${DARK}" stroke-width="3"`;

  // Bogenband um den Kopfkreis: Außenradius r1, Innenradius r2, Winkel in Grad (0 = rechts, -90 = oben)
  function arcBand(r1, r2, a0, a1) {
    const [cx, cy] = ANCHORS.headCircle;
    const pt = (r, a) => `${(cx + r * Math.cos(a * Math.PI / 180)).toFixed(1)},${(cy + r * Math.sin(a * Math.PI / 180)).toFixed(1)}`;
    return `M${pt(r1, a0)} A${r1},${r1} 0 0 1 ${pt(r1, a1)} L${pt(r2, a1)} A${r2},${r2} 0 0 0 ${pt(r2, a0)} Z`;
  }

  // Haare für die Mädchen- und Jungen-Figur der Jugend (Nutzerentscheidungen 07.12.2026, DECISIONS 35).
  // Die Haarfarbe ist eine eigene Wahl, die Haargummis und Schleifen tragen die Federfarbe.
  const HAIR = Object.freeze([
    { id: 'blond', label: 'Blond', hex: '#D9A441', light: '#F0CC7A' },
    { id: 'brown', label: 'Braun', hex: '#6B4226', light: '#8A5A36' },
    { id: 'black', label: 'Schwarz', hex: '#2B2420', light: '#4D433C' },
    { id: 'red', label: 'Rot', hex: '#B5471B', light: '#D86F3E' }
  ]);
  const hairOf = id => HAIR.find(h => h.id === id) || HAIR[1];
  // Haaransatz um den Kopf, für alle Frisuren gleich
  const hairCap = h => `<path d="${arcBand(33.5, 24.5, -172, -8)}" fill="${h.hex}" ${STROKE}/>` +
    `<path d="M108,63 Q126.5,55 146,63" stroke="${h.light}" stroke-width="2.2" fill="none" stroke-linecap="round"/>`;
  const bow = c => `<path d="M126.5,57 L110,48 L111,66 Z M126.5,57 L143,48 L142,66 Z" fill="${c}" ${STROKE}/>` +
    `<circle cx="126.5" cy="57" r="4.2" fill="${c}" ${STROKE}/>`;
  const HEAD = {
    none: { label: 'Ohne', layers: [] },
    // Mädchen: zwei Zöpfe mit Haargummis und eine Schleife. Die Zöpfe liegen hinter dem Kopf (z 10).
    pigtails: { label: 'Zwei Zöpfe', figure: 'girl', layers: [
      { z: 10, draw: (c, h) =>
        `<path d="M93,82 Q78,88 76,104 Q75,118 84,124 Q86,110 92,100 Z" fill="${h.hex}" ${STROKE}/>` +
        `<path d="M160,82 Q175,88 177,104 Q178,118 169,124 Q167,110 161,100 Z" fill="${h.hex}" ${STROKE}/>` +
        `<path d="M83,100 Q81,108 84,116 M170,100 Q172,108 169,116" stroke="${h.light}" stroke-width="2" fill="none" stroke-linecap="round"/>` +
        `<ellipse cx="90" cy="88" rx="5" ry="6.5" transform="rotate(-30 90 88)" fill="${c}" ${STROKE}/>` +
        `<ellipse cx="163" cy="88" rx="5" ry="6.5" transform="rotate(30 163 88)" fill="${c}" ${STROKE}/>` },
      { z: 40, draw: (c, h) => hairCap(h) + bow(c) }] },
    // Mädchen: ein Zopf hinten rechts, mit Haargummi
    ponytail: { label: 'Ein Zopf', figure: 'girl', layers: [
      { z: 10, draw: (c, h) =>
        `<path d="M150,64 Q172,62 180,80 Q186,98 176,118 Q172,100 166,90 Q160,80 152,78 Z" fill="${h.hex}" ${STROKE}/>` +
        `<path d="M171,80 Q177,92 175,106" stroke="${h.light}" stroke-width="2" fill="none" stroke-linecap="round"/>` +
        `<ellipse cx="158" cy="69" rx="5" ry="6.5" transform="rotate(50 158 69)" fill="${c}" ${STROKE}/>` },
      { z: 40, draw: (c, h) => hairCap(h) }] },
    // Mädchen: offene lange Haare bis auf die Schultern, mit Haarreif in der Federfarbe
    long_hair: { label: 'Offene Haare', figure: 'girl', layers: [
      { z: 10, draw: (c, h) =>
        `<path d="M96,74 Q80,96 82,128 Q92,134 102,128 Q97,108 99,92 Z" fill="${h.hex}" ${STROKE}/>` +
        `<path d="M157,74 Q173,96 171,128 Q161,134 151,128 Q156,108 154,92 Z" fill="${h.hex}" ${STROKE}/>` +
        `<path d="M88,100 Q86,112 89,124 M165,100 Q167,112 164,124" stroke="${h.light}" stroke-width="2" fill="none" stroke-linecap="round"/>` },
      { z: 40, draw: (c, h) => hairCap(h) + `<path d="${arcBand(31, 27.5, -160, -20)}" fill="${c}" ${STROKE}/>` }] },
    // Junge: kurze, stachelige Haare
    spiky: { label: 'Stachelhaare', figure: 'boy', layers: [{ z: 40, draw: (c, h) =>
      `<path d="M95,82 Q93,70 99,63 L101,55 L107,60 L111,48 L118,55 L124,43 L130,53 L137,44 L142,55 L149,50 L151,61 L157,60 Q160,70 158,82 Q154,72 147,69 Q126.5,62 106,69 Q99,72 95,82 Z" fill="${h.hex}" ${STROKE}/>` +
      `<path d="M112,58 L117,62 M125,52 L128,58 M139,55 L140,61" stroke="${h.light}" stroke-width="2.2" fill="none" stroke-linecap="round"/>` }] },
    // Junge: Seitenscheitel, glatt zur Seite gekämmt
    side_part: { label: 'Seitenscheitel', figure: 'boy', layers: [{ z: 40, draw: (c, h) =>
      `<path d="M95,84 Q90,62 110,54 Q130,47 150,56 Q161,64 158,84 Q154,72 146,68 Q132,63 118,68 Q112,62 108,66 Q99,72 95,84 Z" fill="${h.hex}" ${STROKE}/>` +
      `<path d="M112,56 Q110,61 109,66 M120,55 Q132,54 146,60 M118,61 Q132,58 150,66" stroke="${h.light}" stroke-width="2.2" fill="none" stroke-linecap="round"/>` }] },
    // Junge: Locken
    curls: { label: 'Locken', figure: 'boy', layers: [{ z: 40, draw: (c, h) => {
      const [cx, cy] = ANCHORS.headCircle;
      let out = `<path d="${arcBand(32, 23, -172, -8)}" fill="${h.hex}"/>`;
      for (let a = -172; a <= -8; a += 20.5) {
        const x = (cx + 29 * Math.cos(a * Math.PI / 180)).toFixed(1);
        const y = (cy + 29 * Math.sin(a * Math.PI / 180)).toFixed(1);
        out += `<circle cx="${x}" cy="${y}" r="8.5" fill="${h.hex}" ${STROKE}/>`;
      }
      return out + `<path d="M112,60 Q116,56 120,60 M131,56 Q135,52 139,56" stroke="${h.light}" stroke-width="2" fill="none" stroke-linecap="round"/>`;
    } }] },
    cap: { label: 'Baseballkappe', layers: [{ z: 40, draw: c =>
      `<path d="M98,75 A31.5,31.5 0 0 1 155,75 Z" fill="${c}" ${STROKE}/>` +
      `<path d="M126.5,58 L126.5,74 M111,64 Q106,69 105,75 M142,64 Q147,69 148,75" stroke="${INK}" stroke-opacity="0.3" stroke-width="2" fill="none"/>` +
      `<path d="M96,74 Q126.5,81 157,74 L159,77.5 Q126.5,86 94,77.5 Z" fill="${c}" ${STROKE}/>` +
      `<circle cx="126.5" cy="56.5" r="3.2" fill="${c}" ${STROKE}/>` }] },
    headband: { label: 'Stirnband', layers: [{ z: 40, draw: c =>
      `<path d="${arcBand(34, 24.5, -156, -24)}" fill="${c}" ${STROKE}/>` +
      `<path d="${arcBand(30.5, 28, -153, -27)}" fill="${WHITE}" fill-opacity="0.85"/>` }] },
    beanie: { label: 'Mütze', layers: [{ z: 40, draw: c =>
      `<path d="M95,74 A32,32 0 0 1 158,74 Z" fill="${c}" ${STROKE}/>` +
      `<circle cx="126.5" cy="45" r="6" fill="${WHITE}" ${STROKE}/>` +
      `<path d="M113,64 L112,73 M126.5,60 L126.5,73 M140,64 L141,73" stroke="${INK}" stroke-opacity="0.25" stroke-width="2"/>` +
      `<rect x="93" y="69" width="67" height="10" rx="5" fill="${c}" ${STROKE}/>` +
      `<path d="M101,74 L152,74" stroke="${WHITE}" stroke-opacity="0.35" stroke-width="2" stroke-linecap="round"/>` }] },
    bucket_hat: { label: 'Fischerhut', layers: [
      { z: 10, draw: () => `<path d="M84,73 Q126.5,60 169,73 Q126.5,66 84,73 Z" fill="${BEIGE}" ${STROKE}/>` },
      { z: 40, draw: c =>
        `<path d="M104,70 Q105,50 126.5,50 Q148,50 149,70 Z" fill="${BEIGE}" ${STROKE}/>` +
        `<rect x="104.5" y="63" width="44" height="6" fill="${c}"/>` +
        `<path d="M84,74 Q90,66 104,68 L149,68 Q163,66 169,74 Q126.5,82 84,74 Z" fill="${BEIGE}" ${STROKE}/>` }] },
    top_hat: { label: 'Zylinder', layers: [{ z: 40, draw: c =>
      `<path d="M108,34 L145,34 L143,66 L110,66 Z" fill="${DARK}" ${STROKE}/>` +
      `<rect x="110" y="56" width="33" height="7" fill="${c}"/>` +
      `<ellipse cx="126.5" cy="67" rx="31" ry="5.5" fill="${DARK}" ${STROKE}/>` +
      `<path d="M113,39 L113,52" stroke="${WHITE}" stroke-opacity="0.25" stroke-width="2.5" stroke-linecap="round"/>` }] }
  };

  const [elx, ely] = ANCHORS.eyeLeft;
  const [erx, ery] = ANCHORS.eyeRight;
  const FACE = {
    none: { label: 'Ohne', layers: [] },
    round_glasses: { label: 'Runde Brille', layers: [{ z: 50, draw: () =>
      `<circle cx="${elx}" cy="${ely}" r="10.6" fill="${WHITE}" fill-opacity="0.12" ${lens}/><circle cx="${erx}" cy="${ery}" r="10.6" fill="${WHITE}" fill-opacity="0.12" ${lens}/>` +
      `<path d="M128,86 Q129,84 130,86 M107,86 L97,83 M151,85.5 L157,83" stroke="${DARK}" stroke-width="2.6" fill="none" stroke-linecap="round"/>` }] },
    square_glasses: { label: 'Eckige Brille', layers: [{ z: 50, draw: () =>
      `<rect x="107.3" y="78.5" width="20.6" height="19" rx="3.5" fill="${WHITE}" fill-opacity="0.12" ${lens}/><rect x="130.1" y="78.2" width="20.6" height="19" rx="3.5" fill="${WHITE}" fill-opacity="0.12" ${lens}/>` +
      `<path d="M127.9,84 L130.1,84 M107.3,84 L97,81 M150.7,84 L157,81" stroke="${DARK}" stroke-width="2.6" stroke-linecap="round"/>` }] },
    sport_glasses: { label: 'Sportbrille', layers: [{ z: 50, draw: c =>
      `<path d="M104,81 Q129,73 154,81 Q155,96 143,97.5 Q135,98 131,92 Q129,89.5 127,92 Q123,98 115,97.5 Q103,96 104,81 Z" fill="#7DD3FC" fill-opacity="0.5" stroke="${DARK}" stroke-width="3" stroke-linejoin="round"/>` +
      `<path d="M104,81 L96,79 M154,81 L157.5,79" stroke="${c}" stroke-width="3.4" stroke-linecap="round"/>` +
      `<path d="M109,84 L115,82" stroke="${WHITE}" stroke-opacity="0.8" stroke-width="2" stroke-linecap="round"/>` }] },
    sunglasses: { label: 'Sonnenbrille', layers: [{ z: 50, draw: () =>
      `<path d="M106,79 L128.2,79 Q128.2,98.5 117.1,98.5 Q106,98.5 106,79 Z M130,79 L152.2,79 Q152.2,98.5 141.1,98.5 Q130,98.5 130,79 Z" fill="${DARK}" stroke="${INK}" stroke-width="2.6" stroke-linejoin="round"/>` +
      `<path d="M106,79.5 L152.2,79.5 M106,81 L97,78 M152.2,81 L157,78" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>` +
      `<path d="M110,84 L115,84" stroke="${WHITE}" stroke-opacity="0.6" stroke-width="2.2" stroke-linecap="round"/>` }] },
    mustache: { label: 'Schnurrbart', layers: [{ z: 50, draw: () =>
      `<path d="M127,100 Q120,95 113,99 Q109,102 105,99 Q108,106.5 117,104 Q123,102.5 127,102 Q131,102.5 137,104 Q146,106.5 149,99 Q145,102 141,99 Q134,95 127,100 Z" fill="#5B3A24" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/>` }] }
  };

  const EXTRA = {
    none: { label: 'Ohne', layers: [] },
    // Griff hinter der rechten Hand (z 10), der Handschuh liegt davor
    racket: { label: 'Schläger', layers: [{ z: 10, draw: () =>
      `<path d="M185,168 L199,107" stroke="${DARK}" stroke-width="5" stroke-linecap="round"/>` +
      `<ellipse cx="203" cy="88" rx="12" ry="18" transform="rotate(12 203 88)" fill="${WHITE}" fill-opacity="0.65" stroke="${DARK}" stroke-width="4"/>` +
      `<path d="M195,77 L207,101 M193,87 L202,104 M200,72 L211,95 M193,97 L214,88 M195,85 L213,77" stroke="#A8A29E" stroke-width="1.4"/>` }] },
    bow_tie: { label: 'Fliege', layers: [{ z: 60, draw: () =>
      `<path d="M127,117 L111,109 L111,125 Z M127,117 L143,109 L143,125 Z" fill="#E1031F" ${STROKE}/>` +
      `<rect x="122.5" y="112.5" width="9" height="9" rx="3" fill="#9B0215" stroke="${INK}" stroke-width="2"/>` }] },
    medal: { label: 'Medaille', layers: [{ z: 60, draw: () =>
      `<path d="M115,123 L124,147 M139,123 L130,147" stroke="#E1031F" stroke-width="5.5" stroke-linecap="round"/>` +
      `<circle cx="127" cy="154" r="10.5" fill="#F5B700" ${STROKE}/>` +
      `<path d="M127,147 L129.2,151.8 L134,152.2 L130.5,155.6 L131.4,160.5 L127,158 L122.6,160.5 L123.5,155.6 L120,152.2 L124.8,151.8 Z" fill="#FFF3B0"/>` }] },
    // Steckt hinter dem linken Handschuh (z 10), die Feder schaut oben heraus
    small_shuttle: { label: 'Kleiner Federball', layers: [{ z: 10, draw: () =>
      `<path d="M60,118 L80,118 L75,141 L65,141 Z" fill="${WHITE}" ${STROKE}/>` +
      `<path d="M66,119 L68,140 M74,119 L72,140" stroke="${INK}" stroke-opacity="0.3" stroke-width="1.4"/>` +
      `<rect x="63.5" y="139" width="13" height="4" fill="#7C4A2D" stroke="${INK}" stroke-width="1.6"/>` +
      `<path d="M64,143 L76,143 L76,146 A6,6 0 0 1 64,146 Z" fill="#E9B27E" stroke="${INK}" stroke-width="2"/>` }] }
  };

  // Pilot in der App (Entscheidung des Nutzers 04.12.2026): Farbe und Brillen. Hüte, Schnurrbart und Extras
  // bleiben aus, bis ihre Zeichnung freigegeben ist; ihre IDs bleiben stabil im Katalog.
  const PILOT = Object.freeze({
    head: Object.freeze(['none']),
    face: Object.freeze(['none', 'round_glasses', 'square_glasses', 'sport_glasses', 'sunglasses']),
    extra: Object.freeze(['none'])
  });

  const CATALOG = Object.freeze({ styleVersion: STYLE_VERSION, colors: COLORS, hair: HAIR, head: HEAD, face: FACE, extra: EXTRA, anchors: ANCHORS, pilot: PILOT });

  function colorHex(colorId) {
    const color = COLORS.find(c => c.id === colorId);
    return color ? color.hex : null;
  }

  // Nur Katalogwerte, sonst null (dann zeigt die App das neutrale Fallback)
  function normalize(config) {
    if (!config || typeof config !== 'object') return null;
    const out = {
      colorId: String(config.colorId || ''),
      headId: String(config.headId || 'none'),
      faceId: String(config.faceId || 'none'),
      extraId: String(config.extraId || 'none'),
      hairId: String(config.hairId || 'brown')
    };
    if (!colorHex(out.colorId) || !HAIR.some(h => h.id === out.hairId) || !HEAD[out.headId] || !FACE[out.faceId] || !EXTRA[out.extraId]) return null;
    return out;
  }

  // Kanonischer Eindeutigkeitsschlüssel, z. B. v1|blue|cap|round_glasses|racket
  function signature(config) {
    const c = normalize(config);
    return c ? ['v' + STYLE_VERSION, c.colorId, c.headId, c.faceId, c.extraId].join('|') : null;
  }

  function esc(text) {
    return String(text).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
  }

  // Basisbilder liegen als Dateien neben dem Renderer; der Pfad ist fest, nur die Farb-ID wählt die Datei.
  const BASE_DIR = 'base/v1/';
  const FALLBACK_BASE = 'shuttle.png';

  function baseSrc(config, dir) {
    const c = normalize(config);
    const safeDir = typeof dir === 'string' && /^[a-z0-9_./-]*$/i.test(dir) && !dir.includes('..') ? dir : BASE_DIR;
    return safeDir + (c ? c.colorId + '.png' : FALLBACK_BASE);
  }

  // Kopfansicht für kleine Kreise (Karten, Kopfzeile): Ausschnitt x, y, Größe auf der 256er Fläche.
  // Muss HEAD_VIEW in scripts/avatar_base.py entsprechen, das die passenden Basisbilder schneidet.
  const HEAD_VIEW = Object.freeze({ x: 75, y: 45, size: 106 });

  // Ebenen in z-Reihenfolge: { z, kind: 'base' } oder { z, kind: 'svg', markup }.
  // view 'head' schneidet das Zubehör auf denselben Ausschnitt wie die Kopfbilder.
  function layers(config, view) {
    const box = view === 'head' ? `${HEAD_VIEW.x} ${HEAD_VIEW.y} ${HEAD_VIEW.size} ${HEAD_VIEW.size}` : '0 0 256 256';
    const c = normalize(config);
    const hex = c ? colorHex(c.colorId) : '#A8A29E';
    const out = [{ z: 20, kind: 'base' }];
    const hair = c ? hairOf(c.hairId) : HAIR[1];
    if (c) [HEAD[c.headId], FACE[c.faceId], EXTRA[c.extraId]].forEach(part => part.layers.forEach(l =>
      out.push({ z: l.z, kind: 'svg', markup: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" aria-hidden="true">${l.draw(hex, hair)}</svg>` })));
    return out.sort((a, b) => a.z - b.z);
  }

  // Ein HTML-Baustein aus übereinanderliegenden Ebenen (Basisbild + SVG-Zubehör, alle auf derselben Fläche).
  // Ohne gültige Konfiguration: das unveränderte Masterbild als neutrales Fallback, ohne Zubehör.
  function html(config, options = {}) {
    const size = Number(options.size) > 0 ? Number(options.size) : 160;
    const fill = 'position:absolute;inset:0;width:100%;height:100%';
    const bg = options.background === false ? 'transparent' : (/^#[0-9A-F]{6}$/i.test(options.background || '') ? options.background : '#F1F5F9');
    const a11y = options.title ? ` role="img" aria-label="${esc(options.title)}"` : ' aria-hidden="true"';
    const inner = layers(config).map(l => l.kind === 'base'
      ? `<img src="${esc(baseSrc(config, options.baseDir))}" alt="" draggable="false" style="${fill}">`
      : l.markup.replace('<svg ', `<svg style="${fill}" `)).join('');
    return `<span class="bms-avatar"${a11y} style="position:relative;display:inline-block;overflow:hidden;width:${size}px;height:${size}px;background:${bg}">${inner}</span>`;
  }

  root.BmsAvatar = Object.freeze({ STYLE_VERSION, CATALOG, HEAD_VIEW, normalize, signature, layers, html, baseSrc, colorHex });
})(typeof window !== 'undefined' ? window : globalThis);
