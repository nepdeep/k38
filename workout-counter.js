// One tracked person. MediaPipe landmarks use pixels on all three axes,
// with positive Y down and negative Z toward the camera. No images are kept.
function createWorkoutCounter(id) {
  const {abs, min, max, hypot, sign} = Math;
  const needsFeet = !['roll','circle','reach','punch','bend','twist','sway','squeeze','breatheOut'].includes(id);
  const needsHands = ['jumpJack','circle','reach','rise','clap','balance','stepJack','hop','punch','mill','bend','sway','squeeze','breatheOut'].includes(id);
  const needsKnees = ['march','knees','curl','kick','clap','mill'].includes(id);
  const needsShoes = id === 'tiptoe' || id === 'heel';
  const required = [11,12,23,24];
  if (needsFeet) required.push(27,28);
  if (needsHands) required.push(15,16);
  if (needsKnees) required.push(25,26);
  if (needsShoes) required.push(29,30,31,32);
  if (id === 'roll') required.push(0,13,14);
  if (id === 'jumpJack') required.push(0);

  let base, phase, last, peakAt, candidateAt, lastRep, missed;
  function reset() {
    base = null;
    phase = missed = 0;
    last = peakAt = candidateAt = lastRep = -Infinity;
  }
  reset();

  const result = (hint, rep = false, visible = true) => ({rep, hint, visible});
  function update(points, now = performance.now()) {
    // Drop an unfinished rep after tracking loss, never infer what happened
    // off camera or during a pause from the next pose.
    // At low frame rates one obscured wrist can span most of a second.
    // Allow one such frame, but still require a seen peak and landing.
    if (now < last || now - last > (missed === 1 ? 1100 : 720)) reset();
    const lost = () => {
      missed++;
      candidateAt = -Infinity;
      return result(needsFeet ? 'Show your whole body' : 'Show your head, hands and hips', false, false);
    };
    if (required.some(i => {
      const p = points?.[i];
      return !p || (p.visibility ?? 1) < (i >= 29 ? .35 : .48) ||
        !Number.isFinite(p.x) || !Number.isFinite(p.y);
    })) return lost();

    const [sl,sr,el,er,wl,wr] = points.slice(11,17);
    const [hl,hr,kl,kr,al,ar,heelL,heelR,toeL,toeR] = points.slice(23,33);
    const sx = (sl.x + sr.x)/2, sy = (sl.y + sr.y)/2;
    const hx = (hl.x + hr.x)/2, hy = (hl.y + hr.y)/2;
    const size = hypot(sx-hx, sy-hy);
    if (size < 1 || hy <= sy) return lost();
    if (base && (size > 1.65*base.size || size < .5*base.size || abs(hx-base.hx) > 2.2*base.size)) reset();
    missed = 0;
    const dt = now - last;
    last = now;

    // Keep the original neutral dimensions. Using the first almost-upright
    // frame after each squat as a new baseline would accumulate drift.
    const u = base?.size ?? size;
    const z = p => p.z || 0;
    const gap = needsFeet ? abs(al.x-ar.x)/u : 0;
    const ax = needsFeet ? (al.x+ar.x)/2 : hx;
    const ay = needsFeet ? (al.y+ar.y)/2 : hy;
    const body = {size, hx, sx, sy, hy, ax, ay, gap:gap*u};
    const ref = base || body;
    const spread = gap-ref.gap/u, travel = (ax-ref.ax)/u;
    const drop = ((hy-ay)-(ref.hy-ref.ay))/u;
    const lift = needsFeet ? (al.y-ar.y)/u : 0;
    const knee = needsKnees ? (kl.y-kr.y)/u : 0;
    const feetDown = abs(lift) < .11;
    const together = gap < (base ? min(.99,ref.gap/u+.19) : .90) && feetDown;
    const wide = gap > 1.06 && spread > .44;
    const armsDown = needsHands && min(wl.y,wr.y) > sy+.42*u;
    const armsHigh = needsHands && max(wl.y,wr.y) < sy-.24*u;
    const reach = needsHands ? abs(wl.x-wr.x)/u : 0;
    const lean = ((sx-hx)-(ref.sx-ref.hx))/u;
    const shoulders = (z(sl)-z(sr))-(z(hl)-z(hr));
    body.turn = shoulders;
    if (needsHands) body.handX = (wl.x+wr.x)/2-hx;

    let home, peak, action, back, start = 'Stand tall to start';
    let alternating = false, side = 0;
    switch (id) {
      case 'jumpJack':
      case 'stepJack':
      case 'hop': {
        start = back = 'Feet together, arms down';
        // A narrow landing between shots may already be opening again in
        // the next video frame. Require both arms down and feet back within
        // shoulder width, even if the initial stance was heel-to-heel.
        home = (together || (feetDown && gap < .70)) && armsDown;
        // For jumping jacks both feet move outward. A single step, a wave,
        // or turning the whole body sideways must not register as a jack.
        const bothOut = spread/2 - abs(travel) > .10;
        const open = id === 'stepJack' ? gap > .95 && spread > .31 : wide && bothOut;
        const raised = id === 'hop' ? reach > 1.80 && max(wl.y,wr.y) < sy+.22*u : armsHigh;
        peak = open && raised;
        action = !open ? (id === 'stepJack' ? 'Step out, arms up' : 'Jump wide, arms up') :
          id === 'hop' ? 'Stretch both arms out' : 'Raise both hands high';
        break;
      }
      case 'march':
      case 'knees':
      case 'quick':
      case 'clap': {
        const quick = id === 'quick', high = id === 'knees' || id === 'clap';
        side = sign(lift);
        alternating = true;
        home = abs(lift) < (quick ? .055 : .10) && (quick || abs(knee) < .12);
        peak = quick ? abs(lift) > .115 : abs(lift) > .16 && knee*side > (high ? .37 : .17);
        if (id === 'clap') {
          const raised = side > 0 ? kr : kl;
          peak = peak && reach < .47 && hypot((wl.x+wr.x)/2-raised.x,(wl.y+wr.y)/2-raised.y) < .72*u;
        }
        action = quick ? 'Run on the spot' : id === 'clap' ? 'Clap over a lifted knee' :
          high ? 'Lift one knee high' : 'Lift one knee';
        back = 'Lower your foot';
        break;
      }
      case 'roll': {
        // Measure the up/down part of a roll from the nose and elbows.
        body.neck = sy-points[0].y;
        body.elbowY = (el.y+er.y)/2-sy;
        const shrug = (ref.neck-body.neck)/u, elbows = (ref.elbowY-body.elbowY)/u;
        home = shrug < .045 && elbows < .09;
        peak = shrug > .115 || elbows > .20;
        action = 'Roll shoulders up'; back = 'Roll them down';
        break;
      }
      case 'circle': {
        const height = (sy-(wl.y+wr.y)/2)/u;
        home = reach > 1.8 && height < -.065 && height > -.6;
        peak = reach > 1.8 && height > .105;
        start = 'Arms out, hands slightly low';
        action = 'Circle hands up'; back = 'Circle hands down';
        break;
      }
      case 'step':
      case 'toe':
        home = together;
        peak = spread > .33 && gap > .89;
        action = id === 'step' ? 'Step to one side' : 'Tap to one side';
        start = back = 'Bring feet together';
        break;
      case 'reach':
      case 'breatheOut':
        home = armsDown;
        peak = id === 'reach' ? min(wl.y,wr.y) < sy-.45*u : armsHigh;
        start = back = 'Lower both hands';
        action = id === 'reach' ? 'Reach one hand high' : 'Lift both arms slowly';
        break;
      case 'heel':
      case 'tiptoe': {
        // Vertical heel-to-toe separation changes even in a front view.
        body.l = toeL.y-heelL.y;
        body.r = toeR.y-heelR.y;
        body.ankleZ = z(al)-z(ar);
        const l = (body.l-ref.l)/u, r = (body.r-ref.r)/u;
        if (id === 'heel') {
          const forward = (body.ankleZ-ref.ankleZ)/u;
          home = feetDown && min(l,r) > -.045 && abs(forward) < .27;
          peak = (l < -.085 && forward < -.22) || (r < -.085 && forward > .22);
          action = 'One heel forward, toes up'; back = 'Bring your foot back';
        } else {
          home = max(l,r) < .035 && (ref.ay-ay)/u < .055;
          peak = min(l,r) > .066 && (ref.ay-ay)/u > .055;
          action = 'Rise on both toes'; back = 'Lower both heels';
        }
        break;
      }
      case 'curl':
      case 'kick':
      case 'lift':
      case 'balance': {
        home = feetDown;
        const raised = abs(lift);
        if (id === 'curl') {
          peak = raised > .32 && abs(knee) < .31;
          action = 'Curl one heel back';
        } else if (id === 'kick') {
          peak = raised > .32 && (z(al)-z(ar))*sign(lift) > .29*u;
          action = 'Kick one foot forward';
        } else if (id === 'lift') {
          peak = raised > .21 && spread > .28;
          action = 'Lift one leg sideways';
        } else {
          peak = raised > .24 && reach > 1.8;
          action = 'One foot up, arms out';
        }
        back = 'Lower your foot';
        break;
      }
      case 'squat':
      case 'rise':
        home = feetDown && drop < .08 && (ay-hy) > 1.1*u && (id !== 'rise' || armsDown);
        peak = feetDown && drop > .21;
        action = 'Bend your knees';
        back = id === 'rise' ? 'Stand and reach high' : 'Stand tall';
        break;
      case 'lunge': {
        const shift = abs((hx-ax)-(ref.hx-ref.ax))/u;
        home = gap > .95 && shift < .105 && drop < .09;
        peak = gap > 1.03 && shift > .20 && drop > .105;
        start = 'Stand with feet wide'; action = 'Bend one knee'; back = 'Return to the middle';
        break;
      }
      case 'skate': {
        const shift = abs(hx-ref.hx)/u;
        home = feetDown || shift < .10;
        peak = shift > .28 && abs(lift) > .105;
        action = 'Glide and lift one foot'; back = 'Set your foot down';
        break;
      }
      case 'ski':
        home = together && abs(travel) < .16;
        peak = gap < .96 && abs(travel) > .35 && abs(hx-ref.hx) > .21*u;
        start = 'Keep feet together'; action = 'Hop sideways'; back = 'Hop back to the middle';
        break;
      case 'punch': {
        body.l = z(sl)-z(wl);
        body.r = z(sr)-z(wr);
        const l = (body.l-ref.l)/u, r = (body.r-ref.r)/u;
        home = max(l,r) < .18 && max(wl.y,wr.y) < sy+.58*u;
        peak = (l > .4 && wl.y < sy+.33*u) || (r > .4 && wr.y < sy+.33*u);
        start = 'Hands by your chest'; action = 'Punch straight ahead'; back = 'Bring your fist back';
        break;
      }
      case 'mill': {
        const across = min(hypot(wl.x-kr.x,wl.y-kr.y),hypot(wr.x-kl.x,wr.y-kl.y))/u;
        home = across > .89 && reach > 1.45;
        peak = across < .55;
        start = back = 'Open both arms wide'; action = 'Reach to the opposite knee';
        break;
      }
      case 'bend':
      case 'twist':
      case 'sway': {
        if (id === 'bend') {
          home = abs(lean) < .10 && armsDown;
          peak = abs(lean) > .23 && min(wl.y,wr.y) < sy-.16*u;
          action = 'Lean with one hand high';
        } else if (id === 'twist') {
          const turn = abs(shoulders-ref.turn)/u;
          home = turn < .15;
          peak = turn > .34;
          action = 'Turn your shoulders';
        } else {
          const swing = abs(body.handX-ref.handX)/u;
          home = swing < .16;
          peak = swing > .32 && abs(sx-ref.sx) > .17*u;
          action = 'Sway and float your arms';
        }
        back = 'Return to the middle';
        break;
      }
      case 'squeeze':
        home = reach > 1.4;
        peak = (wl.x-wr.x)*sign(sl.x-sr.x) < -.08*u && max(wl.y,wr.y) < sy+.59*u;
        start = back = 'Open both arms'; action = 'Cross arms for a hug';
        break;
      default:
        return result('Follow along', false, false);
    }

    // A rep is a completed excursion, not a held pose. Use separate entry
    // and exit thresholds, and reject isolated peaks at higher frame rates.
    if (!base) {
      if (!home) return result(start);
      base = body;
      return result(action);
    }
    if (!phase) {
      if (!peak) {
        candidateAt = -Infinity;
        return result(action);
      }
      if (candidateAt === -Infinity) candidateAt = now;
      if (id === 'balance' && now-candidateAt < 500) return result('Hold it steady');
      if (dt < 85 && now === candidateAt) return result(action);
      phase = 1;
      peakAt = now;
      base.side = side;
    }
    if (id === 'rise' && phase === 1) {
      if (drop >= .10 || !armsHigh) return result(back);
      phase = 2;
    }
    const switched = alternating && peak && base.side !== side;
    if (!home && !switched) return result(phase === 2 ? 'Lower both hands' : back);
    if (now-peakAt < 48 || now-lastRep < (id === 'quick' ? 135 : 245)) return result(back);
    lastRep = now;
    candidateAt = -Infinity;
    // Follow the landing point between jacks to allow a little drift
    // across the floor without mistaking a single side step for a jump.
    if (id === 'jumpJack' || id === 'hop') base.ax = ax;
    base.side = side;
    phase = switched ? 1 : 0;
    if (switched) peakAt = now;
    return result(switched ? back : action, true);
  }
  return {update, reset};
}
