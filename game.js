"use strict";

const $ = name => document.getElementById(name);
const hint = (name,text) => { const label = $(name); if (label.textContent !== text) label.textContent = text; };
const show = (name,on) => { $(name).hidden = !on; };
const toggle = (name,on) => {
  const label = $(name), value = String(on);
  if (label.getAttribute("aria-pressed") !== value) label.setAttribute("aria-pressed",value);
};
const clamp = (value,low,high) => Math.max(low,Math.min(high,value));
const clock = seconds => {
  const ticks = Math.floor(seconds*10);
  return Math.floor(ticks/600)+":"+String(Math.floor(ticks/10)%60).padStart(2,"0")+"."+ticks%10;
};
const storage = {
  get(key,fallback) {
    if (window.savedNeonDomeSettings) return window.savedNeonDomeSettings[key] ?? fallback;
    try { return localStorage.getItem("neon-dome-"+key) ?? fallback; }
    catch { return fallback; }
  },
  set(key,value) {
    if (window.savedNeonDomeSettings) {
      window.savedNeonDomeSettings[key] = String(value);
      window.webkit?.messageHandlers?.flightSettings?.postMessage({key,value:String(value)});
      return;
    }
    try { localStorage.setItem("neon-dome-"+key,value); } catch {}
  }
};
const input = { bank:0, climb:0, power:.72, drag:false, gun:false, motion:false };
const held = new Set();
const canvas = $("flight");
let ready = false, renderer, course, race, simulationStep = 0;
let assist = storage.get("assist","yes") === "yes";
let muted = storage.get("muted","no") === "yes";
let night = storage.get("night","no") === "yes";
let era = 0, repairs = Number(storage.get("repairs",0)) & 7;
let phase = "yard", statsOpen = false, fps = 0, drag, gunPointer, audio;
let lastTime, fpsTime = 0, frames = 0, lastRadar = 0, lastHud = 0;
let sensorBridge, redrawRadar;
let raceFinishedAt;
const feedback = createRaceFeedback();

function overheadMap(layout,destination) {
  const ctx = destination.getContext("2d");
  const [w,h] = [destination.width,destination.height], pad = 10;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const route of layout.routes) for (let i = 0; i < route.length; i += 2) {
    minX = Math.min(minX,route[i]); maxX = Math.max(maxX,route[i]);
    minZ = Math.min(minZ,route[i+1]); maxZ = Math.max(maxZ,route[i+1]);
  }
  const scale = Math.min((w-2*pad)/(maxX-minX),(h-2*pad)/(maxZ-minZ));
  const point = (x,z) => [w/2+((minX+maxX)/2-x)*scale,h/2+((minZ+maxZ)/2-z)*scale];
  const background = document.createElement("canvas");
  background.width = w; background.height = h;
  const grid = background.getContext("2d");
  for (const [index,route] of layout.routes.entries()) {
    grid.beginPath();
    for (let i = 0; i < route.length; i += 2) {
      const p = point(route[i],route[i+1]);
      if (i === 0) grid.moveTo(...p); else grid.lineTo(...p);
    }
    if (index === 0) grid.closePath();
    grid.lineJoin = grid.lineCap = "round";
    grid.strokeStyle = index === 0 ? "#284c5d" : "#614c36";
    grid.lineWidth = index === 0 ? 7 : 5;
    grid.stroke();
    grid.strokeStyle = index === 0 ? "#8cd7dc" : "#f9bc65";
    grid.lineWidth = 1.4;
    grid.stroke();
  }
  for (const {x,z} of layout.gatePoints) {
    grid.fillStyle = "#ffcc81";
    grid.beginPath(); grid.arc(...point(x,z),1.8,0,2*Math.PI); grid.fill();
  }
  return aircraft => {
    ctx.clearRect(0,0,w,h);
    ctx.drawImage(background,0,0);
    for (let i = aircraft.length-1; i >= 0; i--) {
      const p = point(aircraft[i].x,aircraft[i].z);
      ctx.beginPath(); ctx.arc(...p,i === 0 ? 4 : 3.3,0,2*Math.PI);
      ctx.lineWidth = 1.5; ctx.strokeStyle = "#081d2b"; ctx.stroke();
      ctx.fillStyle = COLORS[i]; ctx.fill();
    }
  };
}

function updateRepairs() {
  const repaired = repairs === 7;
  hint("ready",repaired ? "Ready for the grid" : "Rebuild your Sunlark");
  for (const id of [0,1,2]) {
    const button = $("part-"+id), fitted = !!(repairs & (1<<id));
    button.hidden = fitted && repaired;
    button.disabled = fitted;
    button.querySelector("strong").textContent = fitted ? "Fitted" : "Fit";
  }
  $("start").disabled = !repaired;
  hint("start",repaired ? "Start Race" : "Fit all three parts");
  show("era-row",repaired);
}

function updateAssist() {
  const label = "Assist "+(assist ? "On" : "Off");
  for (const name of ["assist","pause-assist","setup-assist"]) {
    hint(name,label);
    toggle(name,assist);
  }
}

function changeAssist() {
  assist = !assist;
  setAssist(assist);
  storage.set("assist",assist ? "yes" : "no");
  updateAssist();
}

function neutral() {
  held.clear();
  drag = undefined; gunPointer = undefined;
  input.bank = input.climb = 0;
  input.drag = input.gun = false;
  show("stick",false);
  toggle("gun",false);
  applyControls();
}

function applyControls() {
  const left = held.has("a") || held.has("arrowleft"), right = held.has("d") || held.has("arrowright");
  const up = held.has("w") || held.has("arrowup"), down = held.has("s") || held.has("arrowdown");
  const keyboard = left || right || up || down;
  controls(input.drag ? input.bank : Number(right)-Number(left),
           input.drag ? input.climb : Number(up)-Number(down),
           input.power,input.drag || keyboard,input.gun,input.motion);
}

function setPower(value) {
  input.power = clamp(value,0,1);
  $("throttle").value = Math.round(input.power*100);
  hint("power-percent",Math.round(input.power*100)+"%");
  applyControls();
}

function display(which) {
  sensorBridge?.postMessage(which === "race" && input.motion);
  phase = which;
  show("yard",phase === "yard");
  show("hud",phase === "race" || phase === "paused" || phase === "results" || phase === "scores");
  show("pause-panel",phase === "paused");
  show("results",phase === "results");
  show("feedback",phase === "feedback");
  show("exit-panel",phase === "deck");
  show("scoreboard", phase === "scores" || (phase === "race" && statsOpen));
  show("sight",false);
  const racing = phase === "race";
  for (const name of ["throttle","gun","view","assist","fork","return-view","target"])
    $(name).disabled = !racing;
  hint("pause",phase === "scores" ? "Results" : "Ⅱ");
  $("pause").setAttribute("aria-label",phase === "scores" ? "Results" : "Pause");
  $("pause").disabled = !(racing || phase === "scores");
  $("scores-switch").disabled = !(racing || phase === "scores");
}

function beginRace() {
  if (!ready || !launchRace(era,Number($("laps").value),assist)) return;
  raceFinishedAt = undefined;
  statsOpen = false;
  simulationStep = 0;
  setPower(.72);
  neutral();
  recenter();
  display("race");
  acquireAudio();
}

function yard() {
  neutral();
  showYard(era);
  display("yard");
}

function pauseRace() {
  if (phase !== "race") return;
  neutral();
  setPaused(true);
  display("paused");
}

function resumeRace() {
  if (phase !== "paused") return;
  recenter();
  setPaused(false);
  display("race");
  acquireAudio();
}

function acquireAudio() {
  if (muted) return;
  if (!audio) {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try { audio = {context:new Audio(), at:0}; }
    catch { return; }
  }
  audio.context.resume().catch(() => {});
}

function playAudio() {
  if (muted || !audio || audio.context.state !== "running") return;
  const { context } = audio;
  const duration = 1024/24000;
  audio.at = Math.max(audio.at,context.currentTime+.01);
  while (audio.at < context.currentTime+.09) {
    const buffer = context.createBuffer(1,1024,24000);
    buffer.getChannelData(0).set(audioBlock());
    const voice = context.createBufferSource();
    voice.buffer = buffer;
    voice.connect(context.destination);
    voice.start(audio.at);
    audio.at += duration;
  }
}

function updateMotion() {
  hint("motion","Tilt "+(input.motion ? "On" : "Off"));
  toggle("motion",input.motion);
}

function motionRotation() {
  const angle = screen.orientation?.angle ?? Number(window.orientation);
  return angle === 90 ? 1 : angle === -90 || angle === 270 ? 3 : angle === 180 ? 2 : 0;
}

function mobileSensor(event) {
  if (!ready || !input.motion || sensorBridge || phase !== "race") return;
  const g = event.accelerationIncludingGravity, a = event.rotationRate;
  if (!g || g.x == null || g.y == null || g.z == null) return;
  const radian = Math.PI/180;
  sensor(motionRotation(),-g.x,-g.y,-g.z,
         (a?.beta || 0)*radian,(a?.gamma || 0)*radian,(a?.alpha || 0)*radian,performance.now());
}

window.deliverFlightMotion = (orientation,x,y,z,gx,gy,gz,time) => {
  if (ready && input.motion && phase === "race") sensor(orientation,x,y,z,gx,gy,gz,time);
};
window.flightMotionAvailable = available => {
  if (!ready || available) return;
  input.motion = false;
  applyControls();
  updateMotion();
  hint("motion-status","Tilt unavailable. Drag to steer.");
};
window.addEventListener("devicemotion",mobileSensor,{passive:true});
window.pauseFlightFromNative = () => {
  if (!ready) return;
  pauseRace();
  audio?.context.suspend().catch(() => {});
};

async function changeMotion() {
  if (input.motion) {
    input.motion = false;
    sensorBridge?.postMessage(false);
  } else if (sensorBridge) {
    input.motion = true;
    sensorBridge.postMessage(phase === "race");
  } else if (window.DeviceMotionEvent) {
    try {
      const permission = typeof DeviceMotionEvent.requestPermission === "function"
        ? await DeviceMotionEvent.requestPermission() : "granted";
      input.motion = permission === "granted";
    } catch {
      input.motion = false;
    }
  }
  recenter();
  applyControls();
  hint("motion-status",input.motion ? "Hold level to center the controls." : "Drag on the flying view to steer.");
  updateMotion();
}

function frameHud(f) {
  const me = f.pilots[0];
  const end = f.state === 3;
  hint("fps",fps ? fps+" FPS" : "— FPS");
  hint("lap","LAP "+Math.min(f.laps,me.lap+1)+" / "+f.laps);
  hint("place","P"+f.rank+" / 4  "+clock(f.time));
  const gate = Math.min(8,me.next);
  const marker = gate === 8 ? (me.lap+1 === f.laps ? "Finish" : "Lap line") : "Gate "+(gate+1)+" / 8";
  hint("gate",end ? "Finish" : marker+" · "+Math.max(0,Math.round(course.gates[gate]-me.station))+" m");
  $("race-progress").value = clamp((me.lap*course.length+me.station)/(f.laps*course.length),0,1);
  const cue = f.countdown > 0 ? "Grid locked · "+Math.ceil(f.countdown) :
    me.impact ? me.impact+" IMPACT −"+me.damage+"%"+(me.reset ? " · RESET" : "") :
    me.retry ? "MISSED GATE · RETRY" : f.rolling ? (f.quickRoll ? "Quick Roll" : "Defensive Roll") :
    f.hit ? "Gun Hit" : me.boost ? "Clean Pass · Boost" : f.time < 1 ? "GO" : "";
  show("notice",!!cue && !end);
  if (cue) hint("notice",cue);
  hint("hull","HULL "+me.hull+"%");
  $("hull").toggleAttribute("data-damaged",me.hull<60);
  hint("attitude",Math.round(me.speed*3.6)+" KM/H · "+Math.round(me.y)+" M · "+Math.round(me.roll*180/Math.PI)+"°");
  hint("seat",f.view ? f.pilots[f.view].name+" · TARGET VIEW" : f.firstPerson ? "PILOT" : "CHASE");
  hint("view",f.firstPerson ? "Chase" : "Pilot");
  show("fork",f.fork >= 0 && !end);
  if (f.fork >= 0) hint("fork","Fork "+(f.fork+1)+" / "+(f.alternates & (1<<f.fork) ? "Alt" : "Main"));
  hint("target",f.view ? f.pilots[f.view].name+" · Next" : "Target View");
  show("return-view",f.view > 0);
  show("gun",f.view === 0 && !end);
  hint("scores-switch",statsOpen ? "Hide Scores" : "Scores");

  const aim = f.firstPerson && !end && phase === "race";
  show("sight",aim);
  if (aim) {
    const {x,y} = renderer.aim;
    $("sight").style.left = x+"%";
    $("sight").style.top = y+"%";
    $("sight").toggleAttribute("data-hit",f.hit);
  }

  if (statsOpen || end) {
    f.pilots.forEach((pilot,i) => {
      const row = $("scores").rows[i];
      const values = [pilot.name,pilot.lap+"/"+f.laps,pilot.contact,pilot.miss,pilot.finish ? clock(pilot.finish) : "—"];
      values.forEach((value,col) => {
        if (row.cells[col].textContent !== String(value)) row.cells[col].textContent = value;
      });
    });
  }
  if (end) {
    hint("result-title",f.rank === 1 ? "First Place" : "Race Complete");
    const finished = f.pilots.filter(pilot => pilot.finish > 0).length;
    hint("result-time","P"+f.rank+" / 4 · "+clock(me.finish)+" · "+finished+"/4 finished");
  }
}

function animate(now) {
  requestAnimationFrame(animate);
  const elapsed = lastTime == null ? 0 : Math.min(.12,(now-lastTime)/1000);
  lastTime = now;
  frames++;
  if (now-fpsTime >= 500) {
    fps = fpsTime ? Math.round(1000*frames/(now-fpsTime)) : 0;
    fpsTime = now;
    frames = 0;
  }
  if (phase === "race" || phase === "results" || phase === "scores" || phase === "feedback") {
    simulationStep += elapsed;
    while (simulationStep >= .01) {
      tick(.01);
      simulationStep -= .01;
    }
    if (phase === "race") playAudio();
  }
  if (phase === "terrain") { drawTerrainDemo(now,elapsed); return; }
  if (phase === "feedback") return;
  race = frame(canvas.clientWidth/Math.max(1,canvas.clientHeight));
  if (phase === "race" && race.state === 3) {
    raceFinishedAt = new Date().toISOString();
    neutral();
    display("results");
  }
  if (phase !== "deck") renderer.render(race,course);
  if (phase !== "yard" && phase !== "deck") {
    if (now-lastRadar >= 65) {
      redrawRadar(race.pilots);
      lastRadar = now;
    }
    if (now-lastHud >= 55) {
      frameHud(race);
      lastHud = now;
    }
  }
}

function enableInteraction() {
  for (const id of [0,1,2]) $("part-"+id).addEventListener("click",() => {
    repairs = fitPart(id);
    storage.set("repairs",repairs);
    updateRepairs();
  });
  $("era").addEventListener("change",event => {
    era = Number(event.target.value);
    showYard(era);
  });
  $("light").onclick = () => {
    night = !night;
    hint("light",night ? "Day" : "Night");
    storage.set("night",night ? "yes" : "no");
    setNight(night);
  };
  $("start").onclick = beginRace;
  for (const name of ["assist","pause-assist","setup-assist"]) $(name).onclick = changeAssist;
  $("pause").onclick = () => phase === "scores" ? display("results") : pauseRace();
  $("resume").onclick = resumeRace;
  $("view").onclick = () => setCamera(race.firstPerson ? 1 : 0);
  $("target").onclick = () => setCamera(2);
  $("return-view").onclick = () => setCamera(3);
  $("fork").onclick = takeFork;
  $("back").onclick = $("result-back").onclick = $("return-to-yard").onclick = yard;
  $("exit-game").onclick = () => { neutral(); display("deck"); };
  $("again").onclick = () => { showYard(era); beginRace(); };
  $("result-scores").onclick = () => { statsOpen = true; display("scores"); };
  $("result-feedback").onclick = () => {
    const pilot = race.pilots[0];
    display("feedback");
    feedback.open({
      raceFinishedAt,
      aircraft: $("era").options[race.era].textContent,
      laps: race.laps,
      assist: race.assist,
      finish: clock(pilot.finish),
      contacts: pilot.contact,
      misses: pilot.miss,
      alternateGates: pilot.branchGates
    });
  };
  feedback.onBack = () => {
    display("results");
    $("result-feedback").focus();
  };
  $("scores-switch").onclick = () => {
    if (phase === "scores") { statsOpen = false; display("results"); return; }
    statsOpen = !statsOpen;
    setScores(statsOpen);
    show("scoreboard",statsOpen);
  };
  $("motion").onclick = changeMotion;
  $("zero").onclick = () => { recenter(); hint("motion-status","Tilt centered."); };
  $("sound").onclick = () => {
    muted = !muted;
    hint("sound",muted ? "Sound Off" : "Sound On");
    storage.set("muted",muted ? "yes" : "no");
    if (muted) audio?.context.suspend().catch(() => {});
    else acquireAudio();
  };
  $("throttle").oninput = event => setPower(Number(event.target.value)/100);
  $("gun").onpointerdown = event => {
    if (gunPointer != null || phase !== "race") return;
    gunPointer = event.pointerId;
    $("gun").setPointerCapture(gunPointer);
    input.gun = true;
    toggle("gun",true);
    applyControls();
  };
  const gunUp = event => {
    if (gunPointer !== event.pointerId) return;
    gunPointer = undefined;
    input.gun = false;
    toggle("gun",false);
    applyControls();
  };
  for (const name of ["pointerup","pointercancel","lostpointercapture"])
    $("gun").addEventListener(name,gunUp);
  canvas.onpointerdown = event => {
    if (drag || phase !== "race" || event.button !== 0) return;
    drag = {id:event.pointerId,x:event.clientX,y:event.clientY};
    canvas.setPointerCapture(event.pointerId);
    input.drag = true;
    $("stick").style.left = drag.x+"px";
    $("stick").style.top = drag.y+"px";
    $("stick").firstElementChild.style.transform = "none";
    show("stick",true);
    applyControls();
  };
  canvas.onpointermove = event => {
    if (event.pointerId !== drag?.id) return;
    const x = clamp((event.clientX-drag.x)/72,-1,1);
    const y = clamp((event.clientY-drag.y)/72,-1,1);
    input.bank = x; input.climb = -y;
    $("stick").firstElementChild.style.transform = "translate("+x*42+"px,"+y*42+"px)";
    applyControls();
  };
  const dragUp = event => {
    if (event.pointerId !== drag?.id) return;
    drag = undefined;
    input.drag = false;
    input.bank = input.climb = 0;
    show("stick",false);
    applyControls();
  };
  for (const name of ["pointerup","pointercancel","lostpointercapture"])
    canvas.addEventListener(name,dragUp);
  window.addEventListener("keydown",event => {
    if (event.metaKey || event.ctrlKey || event.altKey || /^(INPUT|SELECT)$/.test(event.target.tagName)) return;
    const key = event.key.toLowerCase();
    if (phase === "paused" && (key === "escape" || key === "p")) { resumeRace(); return; }
    if (phase !== "race") return;
    if (["a","d","w","s","arrowleft","arrowright","arrowup","arrowdown"].includes(key)) {
      event.preventDefault(); held.add(key); applyControls(); return;
    }
    if (event.repeat) return;
    switch (key) {
      case "q": setPower(input.power-.05); break;
      case "e": setPower(input.power+.05); break;
      case "c": setCamera(race.firstPerson ? 1 : 0); break;
      case "h": changeAssist(); break;
      case "z": setRoll(event.shiftKey ? -2 : -1); break;
      case "x": setRoll(event.shiftKey ? 2 : 1); break;
      case "p": case "escape": pauseRace(); break;
      case "f3": event.preventDefault(); $("scores-switch").click(); break;
    }
  });
  window.addEventListener("keyup",event => {
    if (held.delete(event.key.toLowerCase())) applyControls();
  });
  window.addEventListener("blur",neutral);
  document.addEventListener("visibilitychange",() => {
    if (document.hidden && phase === "race") pauseRace();
    if (document.hidden) audio?.context.suspend().catch(() => {});
    lastTime = undefined;
  });
}

async function main() {
  try {
    await loadFlightAssets();
    renderer = new DomeRenderer(canvas);
    const names = ["mounted.bin","fleet.bin","mounted-branches.bin"];
    const params = await Promise.all(names.map(async name => new Uint8Array(await gameAsset(name))));
    initTerrainDemo(params);
    boot(...params,repairs);
    course = layout();
    overheadMap(course,$("yard-map"))([]);
    redrawRadar = overheadMap(course,$("radar"));
    hint("distance",(course.length/1000).toFixed(2)+" km");
    await renderer.load();
    releaseFlightAssets();
    sensorBridge = window.webkit?.messageHandlers?.flightMotion;
    hint("light",night ? "Day" : "Night");
    hint("sound",muted ? "Sound Off" : "Sound On");
    for (const color of COLORS) {
      const row = $("scores").insertRow();
      for (let i = 0; i < 5; i++) row.insertCell();
      row.cells[0].style.color = color;
    }
    setNight(night);
    updateMotion();
    updateRepairs();
    updateAssist();
    enableInteraction();
    ready = true;
    display("yard");
    show("loader",false);
    if (new URLSearchParams(location.search).get("demo") === "terrain") startTerrainDemo();
    requestAnimationFrame(animate);
  } catch (error) {
    showLoadError(error);
    console.error(error);
  }
}
main();



