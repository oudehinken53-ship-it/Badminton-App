// Performance tools shared by the tabs. Only aggregate values leave this closure.
globalThis.appPerf = (() => {
  const views = [];
  let active;
  const now = () => performance.now();
  function begin(view) {
    active = { view, start: now(), requests: 0, joined: 0, cacheHits: 0, bytes: 0, pending: 0, failed: 0 };
  }
  // Stop attributing later clicks to opening the route. One extra frame lets a
  // follow-up read (e.g. legacy ranking) start after the previous response.
  function settled(current) {
    if (current !== active || current.pending || current.firstFrameMs === undefined) return;
    requestAnimationFrame(() => {
      if (current !== active || current.pending || document.hidden) return;
      current.settledFrameMs = Math.round(now() - current.start);
      active = undefined;
    });
  }
  function frame(view) {
    const current = active;
    if (!current || current.view !== view || current.queued || document.hidden) return;
    current.queued = true;
    requestAnimationFrame(() => {
      if (current !== active || document.hidden) return;
      current.firstFrameMs = Math.round(now() - current.start);
      views.push(current);
      if (views.length > 100) views.shift();
      settled(current);
    });
  }
  function request() {
    const current = active;
    if (!current) return () => {};
    current.requests++;
    current.pending++;
    return (bytes, failed) => {
      current.pending--;
      current.bytes += bytes;
      if (failed) current.failed++;
      if (!current.pending) {
        current.lastResponseMs = Math.round(now() - current.start);
        settled(current);
      }
    };
  }
  function snapshot() {
    return views.map(({start,queued,...values}) => values);
  }
  // Pin the owner, not the current tab alone. Returning to the same route can create a newer ticket.
  const tickets = new Map();
  function guard(slot, checkWrites = false) {
    const ticket = {};
    tickets.set(slot, ticket);
    const token = state.deviceToken, persona = state.persona;
    const { playerId, role } = state.currentUser || {};
    const generation = writeGeneration;
    return () => tickets.get(slot) === ticket && token === state.deviceToken &&
      persona === state.persona && playerId === state.currentUser?.playerId && role === state.currentUser?.role &&
      (!checkWrites || generation === writeGeneration);
  }

  // Background work is optional. A direct click is never queued behind this scheduler.
  const jobs = new Map();
  let preparing;
  let saves = 0;
  function allowed() {
    return state.persona === 'live' && state.currentUser && !document.hidden &&
      navigator.onLine !== false && !navigator.connection?.saveData &&
      !saves && !state.regPending?.size && !unsavedWork();
  }
  function refresh(slot, eligible, load) {
    if (!allowed() || !eligible()) return;
    if (jobs.has(slot)) return jobs.get(slot);
    const pending = Promise.resolve(load()).finally(() => {
      if (jobs.get(slot) === pending) jobs.delete(slot);
    });
    jobs.set(slot, pending);
    return pending;
  }
  function preload(slot, eligible, load, delay = 300) {
    if (!allowed() || !eligible() || preparing) return;
    const current = guard('preload', true);
    return setTimeout(() => {
      if (!current() || preparing || !allowed() || !eligible()) return;
      preparing = current;
      const release = () => { if (preparing === current) preparing = undefined; };
      try {
        Promise.resolve(refresh(slot, eligible, load)).then(release, release);
      } catch {
        release();
      }
    }, delay);
  }
  return { begin, frame, request, snapshot, guard, refresh, preload,
    reset() { preparing = undefined; tickets.clear(); jobs.clear(); active = undefined; views.length = 0; },
    startSave() { saves++; },
    endSave() { saves--; },
    hit() { if (active) active.cacheHits++; },
    join() {
      const current = active;
      if (!current) return;
      current.joined++;
      current.pending++;
      return () => {
        current.pending--;
        if (!current.pending) settled(current);
      };
    } };
})();
globalThis.bmsViews = appPerf.snapshot;
