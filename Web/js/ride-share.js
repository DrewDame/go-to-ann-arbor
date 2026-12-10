// A2 Rides: drive for a ride-hailing app. In any car (a police cruiser and the ambulance too), U, the pad's d-pad down
// or the touch Rides button goes online. A request is offered from someone waiting at the curb a few hundred metres
// away, on a real street (GEO.roadGraph, not the freeways), with the trip and its fare: the same press accepts it,
// letting it run out declines it. Accepted, a maize beacon stands over them and the map's GPS route (city-map.js
// `waypoint`) leads there. The same press with nothing offered goes offline (pressed twice with a passenger aboard);
// Shift-U always does. Stop beside them and they get in,
// then it's a blue beacon and the route to one of the town's landmarks (city-config.js LANDMARKS) with a clock on it.
// Each passenger has a mood (0-100) that the drive moves, by their kind (`KINDS`): a crash, a person knocked down, a
// jump, the police after the car, speeding, running late. Stop at the drop-off and they pay: a fare by the distance,
// a tip by their mood and the clock, and a rating of one to five stars. The driver's totals are kept (`rideStats`).
import * as THREE from 'three/webgpu';
import { save, load, log, random, sound, input, label, BUTTON } from '../lamp-game.js';
import { GEO } from './city-geodata.js';
import { groundHeight } from './terrain.js';
import { LANDMARKS } from './city-config.js';
import { findRoute } from './city-map.js';
import { speedLimitAt } from './speed-limits.js';

const PICKUP_NEAR = 160, PICKUP_FAR = 520;     // m from the car a request comes from
const TRIP_NEAR = 700, TRIP_FAR = 3200;        // m from the pickup to the drop-off
const ARRIVE = 16;                              // m: close enough to the curb spot
const STOPPED = 3;                              // m/s: slow enough to count as stopped
const BOARD_SECS = 1.2;                         // stopped beside them this long and they're in
const LEFT_CAR_SECS = 10;                       // out of the car this long with a passenger and they leave
const OFFER_SECS = 12;                          // an offer not taken in this long is declined
const CONFIRM_SECS = 3;                         // a second press within this long goes offline mid-ride
const fareFor = (m) => 2.5 + (m / 1609) * 1.9;
// the length of the GPS route between two points, along the streets (city-map.js findRoute)
function routeLength(ax, az, bx, bz) {
  const pts = findRoute(ax, az, bx, bz);
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  return L || Math.hypot(bx - ax, bz - az);
}const MPH = 2.237;

const NAMES = ['Maya', 'Jordan', 'Priya', 'Tyler', 'Sam', 'Aisha', 'Ben', 'Lena', 'Marcus', 'Chloe', 'Dev', 'Nora',
  'Ethan', 'Sofia', 'Kenji', 'Grace', 'Omar', 'Riley', 'Hannah', 'Luis', 'Zoe', 'Isaac', 'Mei', 'Caleb'];

// Who gets in: how they take each thing the drive does (mood points), what they say, how long they'll give the trip
// (`pace`: the average speed in m/s the clock assumes) and how much they tip
const KINDS = {
  chill: {
    hit: -12, ped: -40, jump: -6, police: -10, speeding: 0, late: -1.5, siren: -0.5, tip: 1,
    pace: 8, hello: ['Hey! Thanks for grabbing me.', 'Oh nice, perfect timing.', 'Hi! No rush, honestly.'],
    onJump: ['Whoa. Okay then.', 'Was that... necessary?'], onHit: ['Yikes.', 'Uh, you good?'],
    onPolice: ['Is that... for us?'], bye: ['Thanks, have a good one!', 'Appreciate it!']
  },
  late: {
    hit: -8, ped: -35, jump: 12, police: -5, speeding: 1.5, late: -6, siren: 2, tip: 1.6,
    pace: 11, hello: ["I'm SO late, please step on it!", 'My lecture already started, go go go!', 'Can you hurry? Like, really hurry?'],
    onJump: ["YES. Shortcut. Love it.", 'Faster than walking!'], onHit: ["Don't stop, just go!", 'Keep going keep going!'],
    onPolice: ['We do NOT have time for this!'], bye: ['Made it! You legend.', 'Thank you thank you thank you!']
  },
  nervous: {
    hit: -25, ped: -60, jump: -40, police: -25, speeding: -4, late: -0.5, siren: -2, tip: 1.3,
    pace: 6.5, hello: ['Hi... please drive carefully, okay?', "I get carsick, so... gently, please.", 'Hello. Seatbelt on. Okay.'],
    onJump: ['WHY ARE WE IN THE AIR?!', "I'm going to be sick."], onHit: ['Oh my god. Oh my god.', "Please, please be careful!"],
    onPolice: ["I can't get arrested, my mom will kill me!"], bye: ["I'm... alive. Thanks.", 'Never again. But thanks.']
  },
  thrill: {
    hit: 4, ped: -30, jump: 30, police: 15, speeding: 2.5, late: -1, siren: 2, tip: 2,
    pace: 9, hello: ['Do a jump. I dare you.', "Let's make this interesting.", 'Bet you can\'t catch air on the way.'],
    onJump: ['LET\'S GOOOO!', 'AGAIN! DO IT AGAIN!', 'Five stars. Five stars!'], onHit: ['Ha! Bumper cars!', 'That one felt good.'],
    onPolice: ['Lose them! LOSE THEM!', 'Ooh, a chase!'], bye: ['Best ride of my life.', 'Same time tomorrow?']
  }
};
// what a passenger says getting into a police cruiser or the ambulance (controllers.js `sirenKind`), and with its
// siren going
const SPECIAL_CAR = {
  police: ['Wait, am I under arrest?', 'Is this a police car? Is this allowed?', 'Cool, a cop car. Can we do the siren?'],
  ambulance: ['Is this an ambulance? I\'m fine, I promise.', 'Huh. Do I get a discount for the ambulance?'],
  beacon: ['Nice work truck.']
};
const SIREN_LINES = { chill: ['Is the siren really necessary?'], late: ['YES. Siren. Perfect.'],
  nervous: ['The siren is making this so much worse.'], thrill: ['WEE-OO WEE-OO!'] };
const KIND_ODDS = [['chill', 0.4], ['late', 0.25], ['nervous', 0.2], ['thrill', 0.15]];
// what to press, on the input in use: U, the pad's d-pad down, the touch Rides button
const pressName = () => { const on = input(); return on.kind === 'keyboard' ? 'U' : on.kind === 'touch' ? 'Rides' : label(BUTTON.DOWN, on) || 'Down'; };
const pick = (a) => a[Math.floor(random() * a.length)];
const pickKind = () => { let r = random(); for (const [k, p] of KIND_ODDS) if ((r -= p) <= 0) return k; return 'chill'; };
const money = (n) => `$${n.toFixed(2)}`;
const starsText = (n) => '★'.repeat(n) + '☆'.repeat(5 - n);
const clock = (s) => { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const distText = (m) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1609).toFixed(1)} mi`);

// The curb spots a passenger can wait at: points along the town's named streets (not freeways or ramps), a little
// off the middle toward the curb, every 60 m or so
let CURBS = null;
function curbs() {
  if (CURBS) return CURBS;
  const RG = GEO.roadGraph, N = RG?.nodes || [], out = [];
  for (const [a, b, name, w, , , inner = [], cls] of RG?.links || []) {
    if (cls === 0 || cls === 5 || !RG.names?.[name]) continue;
    const pts = [N[a * 2], N[a * 2 + 1], ...inner, N[b * 2], N[b * 2 + 1]];
    for (let k = 0; k + 3 < pts.length; k += 2) {
      const ax = pts[k], az = pts[k + 1], dx = pts[k + 2] - ax, dz = pts[k + 3] - az, L = Math.hypot(dx, dz);
      if (L < 1) continue;
      const off = Math.max(2, (w || 8) / 2 - 1);
      for (let t = 30; t < L; t += 60) {
        const x = ax + dx * t / L, z = az + dz * t / L;
        out.push({ x: x + (dz / L) * off, z: z - (dx / L) * off, cx: x, cz: z, street: RG.names[name] });
      }
    }
  }
  return (CURBS = out);
}
function nearestCurb(x, z) {
  let best = null, bd = Infinity;
  for (const c of curbs()) { const d = (c.cx - x) ** 2 + (c.cz - z) ** 2; if (d < bd) { bd = d; best = c; } }
  return best;
}

// A tall soft column of light over a spot, seen from far off, and a ring on the ground at its foot
function makeBeacon(color) {
  const group = new THREE.Group();
  const mat = new THREE.MeshBasicNodeMaterial({ color, transparent: true, opacity: 0.35, depthWrite: false,
    blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const column = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 90, 20, 1, true).translate(0, 45, 0), mat);
  const ringMat = new THREE.MeshBasicNodeMaterial({ color, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide });
  const ring = new THREE.Mesh(new THREE.RingGeometry(ARRIVE * 0.55, ARRIVE * 0.62, 48).rotateX(-Math.PI / 2).translate(0, 0.15, 0), ringMat);
  group.add(column, ring);
  group.visible = false;
  group.userData.mats = [mat, ringMat];
  return group;
}

class RideShare {
  constructor({ scene, cm, cameraSystem, mapSystem, trafficSystem, notice, soundOn }) {
    Object.assign(this, { scene, cm, cameraSystem, mapSystem, trafficSystem, notice, soundOn });
    this.online = false;
    this.state = 'off';            // off · waiting (for a request) · pickup · riding
    this.ride = null;
    this.wait = 0;
    this.stats = Object.assign({ rides: 0, earned: 0, starsSum: 0, best: 0 }, load('rideStats') || {});
    this.pickupBeacon = makeBeacon(0xffcb05);
    this.dropBeacon = makeBeacon(0x2f8cff);
    scene.add(this.pickupBeacon, this.dropBeacon);
    this.sounds = {
      ping: sound.tone({ wave: 'sine', from: 880, to: 1320, attack: 0.005, hold: 0.06, release: 0.18, volume: 0.5, name: 'ride-ping' }),
      door: sound.tone({ wave: 'noise', from: 200, attack: 0.002, hold: 0.03, release: 0.09, volume: 0.35, name: 'ride-door' }),
      cash: sound.tone({ wave: 'square', from: 1046, to: 1568, attack: 0.002, hold: 0.05, release: 0.25, volume: 0.3, name: 'ride-cash' })
    };
    this.el = document.createElement('div');
    this.el.className = 'ride-panel';
    this.el.innerHTML = '<div class="ride-head"><span class="ride-app">A2 Rides</span><span class="ride-earned"></span></div>'
      + '<div class="ride-body"><div class="ride-arrow">▲</div><div class="ride-text"><div class="ride-line1"></div>'
      + '<div class="ride-line2"></div></div></div>';
    document.body.appendChild(this.el);
    this.$ = (s) => this.el.querySelector(s);
    this._fwd = new THREE.Vector3();
  }

  get inCar() { return this.cm.activeMode === 'car' && !this.cm.entities.car?.train; }
  get car() { return this.cm.entities.car; }
  play(s, opts) { if (this.soundOn()) sound.play(this.sounds[s], opts); }

  // U, the pad's d-pad down in a car, the touch Rides button: online; an offer taken; offline (with a passenger
  // aboard, only pressed again within CONFIRM_SECS: they get out unpaid). `force` (Shift-U): offline at once
  press(force = false) {
    if (this.online && force) { this.goOffline('You went offline.'); return; }
    if (this.online && this.state === 'offer') { this.accept(); return; }
    if (this.online && (this.state === 'pickup' || this.state === 'riding')) {
      const now = performance.now();
      if (now - (this.confirmAt || 0) < CONFIRM_SECS * 1000) { this.confirmAt = 0; this.goOffline('You went offline.'); return; }
      this.confirmAt = now;
      this.notice(this.state === 'riding' ? `Press again to go offline (${this.ride.name} gets out, unpaid)` : 'Press again to go offline', CONFIRM_SECS);
      return;
    }
    if (this.online) { this.goOffline('You went offline.'); return; }
    if (!this.inCar) { this.notice('Get in a car to drive for A2 Rides', 2.2); return; }
    this.online = true;
    this.state = 'waiting';
    this.wait = 2 + random() * 3;
    this.el.classList.add('show');
    this.notice('A2 Rides: you\'re online. Waiting for a request…', 2.5);
    log('[rides] online');
  }
  goOffline(why) {
    if (this.ride && this.state === 'riding') this.notice(`${this.ride.name} got out. ${why}`, 2.5);
    else if (why) this.notice(why, 2);
    this.online = false;
    this.state = 'off';
    this.endRide();
    this.el.classList.remove('show');
    log('[rides] offline');
  }
  endRide() {
    if (this.ride && this.mapSystem.waypoint === this.ride.wp) this.mapSystem.waypoint = null;
    this.ride = null;
    this.pickupBeacon.visible = this.dropBeacon.visible = false;
  }
  routeTo(x, z, name) {
    const wp = { x, z, name };
    this.ride.wp = wp;
    this.mapSystem.waypoint = wp;
  }

  // a new request: someone at a curb near the car, going to a landmark across town
  request() {
    const p = this.car.position;
    const near = curbs().filter((c) => { const d = Math.hypot(c.x - p.x, c.z - p.z); return d > PICKUP_NEAR && d < PICKUP_FAR; });
    if (!near.length) { this.wait = 3; return; }
    const from = pick(near);
    const places = LANDMARKS.filter((l) => (!l.art || l.art === 'golf') && !/^(fishing|champion)-/.test(l.id))
      .filter((l) => { const d = Math.hypot(l.x - from.x, l.z - from.z); return d > TRIP_NEAR && d < TRIP_FAR; });
    if (!places.length) { this.wait = 3; return; }
    const place = pick(places), to = nearestCurb(place.x, place.z);
    if (!to) { this.wait = 3; return; }
    // the trip and the way to the pickup along the streets, as the GPS will draw them
    const kind = pickKind(), trip = routeLength(from.x, from.z, to.x, to.z), toPickup = routeLength(p.x, p.z, from.x, from.z);
    this.ride = { name: pick(NAMES), kind, k: KINDS[kind], from, to, place: place.short || place.name, trip, toPickup,
      fare: fareFor(trip), offerLeft: OFFER_SECS, mood: 75, waitLeft: toPickup / 6 + 60, boarding: 0, outOfCar: 0, said: 0,
      lastHitAt: this.cm._hitAt || 0, stars: 0, speedingFor: 0, sirenFor: 0 };
    this.state = 'offer';
    this.play('ping');
    this.notice(`Ride request: ${this.ride.name} → ${this.ride.place} · ${distText(trip)} · ${money(this.ride.fare)}`, 3);
    log(`[rides] offer: ${this.ride.name} (${kind}) ${from.street} → ${this.ride.place}, ${Math.round(trip)} m by road, ${Math.round(toPickup)} m to pick up`);
  }
  accept() {
    const r = this.ride;
    this.state = 'pickup';
    this.placeBeacon(this.pickupBeacon, r.from);
    this.routeTo(r.from.x, r.from.z, `Pick up ${r.name}`);
    this.play('door', { pitch: 1.6, volume: 0.6 });
    this.notice(`Accepted: pick up ${r.name} on ${r.from.street}`, 2.5);
    log(`[rides] accepted ${r.name}`);
  }
  placeBeacon(b, at) {
    b.position.set(at.x, groundHeight(at.x, at.z), at.z);
    b.visible = true;
  }

  // something the passenger reacts to: their mood moves by their kind, and now and then they say so
  react(what, scale = 1, line) {
    const r = this.ride;
    if (!r || this.state !== 'riding') return;
    r.mood = Math.max(0, Math.min(100, r.mood + r.k[what] * scale));
    if (line && performance.now() - r.said > 2500) { r.said = performance.now(); this.notice(`${r.name}: “${pick(line)}”`, 2.4); }
  }
  // from main.js: a car jump landed (cameras.js onJumpStats), a person knocked down by the car
  onJump(air) { if (this.ride) this.react('jump', Math.min(2, 0.6 + air / 2), this.ride.k.onJump); }
  onPedestrian() { if (this.ride) this.react('ped', 1, ['WHAT WAS THAT?!', 'Did you just hit someone?!']); }

  update(dt) {
    if (!this.online) return;
    const r = this.ride;
    // an offer runs out whether the driver is in the car or not
    if (this.state === 'offer' && (r.offerLeft -= dt) <= 0) {
      log(`[rides] declined ${r.name}`);
      this.ride = null; this.state = 'waiting'; this.wait = 4 + random() * 4;
      this.render();
      return;
    }
    // a passenger aboard leaves if the driver has gone off on foot for long; without one, going offline is quiet
    if (!this.inCar) {
      if (this.state === 'riding') {
        r.outOfCar += dt;
        if (r.outOfCar > LEFT_CAR_SECS) { this.rate(1, 0, 0, 'left'); return; }
      } else if (this.state === 'pickup') { /* they wait */ }
      this.render();
      return;
    }
    if (r) r.outOfCar = 0;
    const car = this.car, p = car.position, speed = Math.abs(car.speed || 0);

    if (this.state === 'waiting') {
      if ((this.wait -= dt) <= 0) this.request();
    } else if (this.state === 'pickup') {
      r.waitLeft -= dt;
      if (r.waitLeft <= 0) {
        this.notice(`${r.name} cancelled the ride.`, 2.5);
        this.endRide(); this.state = 'waiting'; this.wait = 4 + random() * 4;
      } else if (Math.hypot(p.x - r.from.x, p.z - r.from.z) < ARRIVE && speed < STOPPED) {
        if ((r.boarding += dt) >= BOARD_SECS) this.board();
      } else r.boarding = 0;
    } else if (this.state === 'riding') {
      r.timeLeft -= dt;
      // a crash: controllers.js feelHit notes each one it feels (`_hitAt`, its strength `_hitS` 0-1)
      if ((this.cm._hitAt || 0) !== r.lastHitAt) {
        r.lastHitAt = this.cm._hitAt;
        const s = this.cm._hitS || 0;
        if (s > 0.08) this.react('hit', 0.5 + s * 1.5, s > 0.25 ? r.k.onHit : null);
      }
      // the police after the car
      const stars = this.trafficSystem.wanted?.stars || 0;
      if (stars > r.stars) this.react('police', stars - r.stars, r.k.onPolice);
      r.stars = stars;
      if (stars && r.kind === 'nervous') r.mood = Math.max(0, r.mood - 2 * dt);
      // well over the limit
      const limit = speedLimitAt(p.x, p.z, car.heading);
      if (limit && speed * MPH > limit + 12) {
        r.speedingFor += dt;
        r.mood = Math.max(0, Math.min(100, r.mood + r.k.speeding * dt));
        if (r.speedingFor > 4 && r.k.speeding < 0) { r.speedingFor = -6; this.react('speeding', 0, ['Could you slow down a bit?', 'This feels really fast…']); }
        if (r.speedingFor > 6 && r.k.speeding > 1) { r.speedingFor = -8; this.react('speeding', 0, ['Yes! Faster!', 'Now we\'re moving!']); }
      } else r.speedingFor = Math.min(r.speedingFor, 0);
      // the siren on (a cruiser's or the ambulance's, main.js toggleSiren): loved by some, hated by others
      if (car.siren) {
        r.mood = Math.max(0, Math.min(100, r.mood + r.k.siren * dt));
        if ((r.sirenFor += dt) > 1.5 && !r.saidSiren) { r.saidSiren = true; this.react('siren', 0, SIREN_LINES[r.kind]); }
      }
      // running late
      if (r.timeLeft < 0) r.mood = Math.max(0, r.mood + r.k.late * dt);
      if (r.timeLeft < 0 && !r.saidLate) { r.saidLate = true; this.react('late', 0, ['Are we there yet?', 'This is taking forever…']); }
      if (Math.hypot(p.x - r.to.x, p.z - r.to.z) < ARRIVE && speed < STOPPED) this.dropOff();
    }
    // the GPS route back if the map cleared it (it does within 25 m) while the spot is still farther than that
    if (this.ride && this.ride.wp && !this.mapSystem.waypoint) {
      const t = this.state === 'riding' ? r.to : r.from;
      if (Math.hypot(p.x - t.x, p.z - t.z) > 30) this.mapSystem.waypoint = this.ride.wp;
    }
    this.render();
  }

  board() {
    const r = this.ride;
    this.state = 'riding';
    this.pickupBeacon.visible = false;
    this.placeBeacon(this.dropBeacon, r.to);
    this.routeTo(r.to.x, r.to.z, r.place);
    r.timeLimit = r.timeLeft = r.trip / r.k.pace + 20;
    // crashes on the way to the pickup aren't theirs to mind
    r.lastHitAt = this.cm._hitAt || 0;
    this.play('door');
    const special = SPECIAL_CAR[this.car.sirenKind];
    this.notice(`${r.name}: “${special ? pick(special) : pick(r.k.hello)}”`, 3);
    if (special) setTimeout(() => { if (this.ride === r) this.notice(`${r.name}: “${pick(r.k.hello)}”`, 3); }, 3200);
    log(`[rides] picked up ${r.name}, ${Math.round(r.timeLimit)} s to ${r.place}`);
  }

  dropOff() {
    const r = this.ride;
    const fare = r.fare;
    // on time (or early) adds to the mood; late takes some
    const early = r.timeLeft / r.timeLimit;
    const mood = Math.max(0, Math.min(100, r.mood + (early > 0 ? early * 25 : -10)));
    const stars = Math.max(1, Math.min(5, Math.round(mood / 20)));
    const tip = stars >= 4 ? fare * (stars === 5 ? 0.3 : 0.12) * r.k.tip + (early > 0.3 ? 2 : 0) : 0;
    this.rate(stars, fare, tip, 'done');
  }

  rate(stars, fare, tip, how) {
    const r = this.ride, st = this.stats;
    st.rides += 1; st.starsSum += stars; st.earned += fare + tip; st.best = Math.max(st.best, fare + tip);
    try { save('rideStats', st); } catch { /* storage full or off */ }
    if (how === 'left') this.notice(`${r.name} gave up and walked. ${starsText(stars)}`, 3.5);
    else {
      this.play('cash');
      this.notice(`${r.name}: “${pick(r.k.bye)}”  ${starsText(stars)}  ${money(fare)}${tip ? ` + ${money(tip)} tip` : ''}`, 4.5);
    }
    log(`[rides] ${how}: ${r.name} ${stars}★ ${money(fare)} + ${money(tip)}; ${st.rides} rides, ${money(st.earned)}`);
    this.endRide();
    this.state = 'waiting';
    this.wait = 5 + random() * 4;
  }

  // the panel at the top: what's next, how far, the clock and the passenger's mood, and an arrow toward the spot
  render() {
    const st = this.stats, r = this.ride;
    const avg = st.rides ? (st.starsSum / st.rides).toFixed(2) : '–';
    this.$('.ride-earned').textContent = `${money(st.earned)} · ${avg}★`;
    const arrow = this.$('.ride-arrow'), l1 = this.$('.ride-line1'), l2 = this.$('.ride-line2');
    this.pickupBeacon.userData.mats[0].opacity = 0.25 + 0.15 * Math.sin(performance.now() / 250);
    if (!r) {
      this.el.classList.remove('offer');
      l2.classList.remove('late');
      arrow.style.visibility = 'hidden';
      l1.textContent = this.inCar ? 'Online · waiting for a request…' : 'Online · get back in a car';
      l2.textContent = `${st.rides} ride${st.rides === 1 ? '' : 's'} · best fare ${money(st.best)}`;
      return;
    }
    const p = (this.inCar ? this.car : this.cm.getActiveEntity()).position;
    const t = this.state === 'riding' ? r.to : r.from, d = Math.hypot(t.x - p.x, t.z - p.z);
    // the arrow: the way to the spot, turned from where the camera looks
    const f = this.cameraSystem.camera.getWorldDirection(this._fwd);
    const fl = Math.hypot(f.x, f.z) || 1, fx = f.x / fl, fz = f.z / fl, dx = (t.x - p.x) / (d || 1), dz = (t.z - p.z) / (d || 1);
    arrow.style.visibility = 'visible';
    arrow.style.transform = `rotate(${Math.atan2(dx * -fz + dz * fx, dx * fx + dz * fz)}rad)`;
    arrow.classList.toggle('drop', this.state === 'riding');
    l2.classList.toggle('late', this.state === 'riding' && r.timeLeft < 0);
    this.el.classList.toggle('offer', this.state === 'offer');
    if (this.state === 'offer') {
      l1.textContent = `${r.name} → ${r.place} · ${money(r.fare)}`;
      l2.textContent = `${distText(r.toPickup)} to pick up · ${distText(r.trip)} trip · ${pressName()} to accept (${Math.ceil(r.offerLeft)})`;
    } else if (this.state === 'pickup') {
      l1.textContent = `Pick up ${r.name} · ${distText(d)}`;
      l2.textContent = `${r.from.street} · waits ${clock(r.waitLeft)}`;
    } else {
      const mood = Math.max(1, Math.min(5, Math.round(r.mood / 20)));
      l1.textContent = `${r.place} · ${distText(d)}`;
      l2.textContent = `${r.name} ${starsText(mood)} · ${r.timeLeft >= 0 ? clock(r.timeLeft) : `late ${clock(-r.timeLeft)}`}`;
    }
  }

  dispose() {
    this.endRide();
    this.pickupBeacon.removeFromParent(); this.dropBeacon.removeFromParent();
    for (const b of [this.pickupBeacon, this.dropBeacon]) b.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
    this.el.remove();
  }
}

export { RideShare };
