"use strict";

// Reuse the mounted race model. The demo gets its own temporary, repaired
// airframe and never writes to the player's hangar or race statistics.
const terrainDemo = { pilot:1, view:0, frozen:false, inputs:null };
const demoViews = ["Terrain", "Chase", "Cockpit"];

function initTerrainDemo(params) {
  terrainDemo.inputs = params;
  $("demo-launch").onclick = $("demo-deck").onclick = startTerrainDemo;
  $("demo-back").onclick = leaveTerrainDemo;
  $("demo-pause").onclick = () => pauseTerrainDemo(!terrainDemo.frozen);
  $("demo-camera").onclick = () => {
    terrainDemo.view = (terrainDemo.view + 1) % demoViews.length;
    selectDemoPilot(terrainDemo.pilot);
  };
  Array.from($("demo-pilots").children).forEach((button,i) => {
    button.onclick = () => selectDemoPilot(i + 1);
  });
  document.addEventListener("visibilitychange", () => {
    if (phase === "terrain" && document.hidden) pauseTerrainDemo(true);
  });
  window.addEventListener("keydown", event => {
    if (phase !== "terrain" || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "Escape") leaveTerrainDemo();
    if (/^[123]$/.test(event.key)) selectDemoPilot(Number(event.key));
    if (event.key.toLowerCase() === "c") $("demo-camera").click();
    if (event.key.toLowerCase() === "p") pauseTerrainDemo(!terrainDemo.frozen);
  });
}

function selectDemoPilot(id) {
  terrainDemo.pilot = id;
  // The engine's target camera stays inside the selected pilot's own fork.
  setCamera(0);
  for (let n = 0; n < id; ++n) setCamera(2);
  Array.from($("demo-pilots").children).forEach((button,i) => {
    button.setAttribute("aria-pressed",String(i + 1 === id));
    button.style.setProperty("--pilot",COLORS[i+1]);
  });
  const title = demoViews[terrainDemo.view];
  hint("demo-camera",title);
  $("demo-camera").setAttribute("aria-label","Camera, "+title+". Switch to "+demoViews[(terrainDemo.view+1)%3]);
  $("demo").style.setProperty("--pilot",COLORS[id]);
}

function pauseTerrainDemo(on) {
  terrainDemo.frozen = on;
  hint("demo-pause",on ? "Resume" : "Pause");
}

function resetDemoFlight() {
  boot(...terrainDemo.inputs,7);
  setNight(night);
  if (!launchRace(0,1,true)) throw Error("Could not start the terrain demo");
  controls(0,0,.72,false,false,false);
  terrainDemo.trail = [];
  // Start airborne, past the initial three-second grid hold.
  for (let i=0; i<420; ++i) {
    tick(.02);
    if (i >= 400) terrainDemo.trail.push(frame(2).pilots);
  }
  simulationStep = 0;
  selectDemoPilot(terrainDemo.pilot);
}

function startTerrainDemo() {
  if (!ready || (phase !== "yard" && phase !== "deck")) return;
  terrainDemo.pilot = 1;
  terrainDemo.view = 0;
  terrainDemo.map = overheadMap(course,$("demo-radar"));
  pauseTerrainDemo(false);
  neutral();
  resetDemoFlight();
  display("terrain");
  show("demo",true);
  lastTime = undefined;
}

function leaveTerrainDemo() {
  if (phase !== "terrain") return;
  show("demo",false);
  boot(...terrainDemo.inputs,repairs);
  setNight(night);
  setAssist(assist);
  simulationStep = 0;
  yard();
  updateRepairs();
  if (new URLSearchParams(location.search).get("demo") === "terrain") {
    const url = new URL(location.href);
    url.searchParams.delete("demo");
    history.replaceState(null,"",url);
  }
  $("demo-launch").focus();
}

function drawTerrainDemo(now,elapsed) {
  const demo = terrainDemo;
  if (!demo.frozen) {
    simulationStep += elapsed;
    while (simulationStep >= .01) {
      tick(.01);
      simulationStep -= .01;
    }
  }
  const aspect = canvas.clientWidth / Math.max(1,canvas.clientHeight);
  const live = frame(aspect);
  if (!demo.frozen) {
    demo.trail.push(live.pilots);
    if (demo.trail.length > 65) demo.trail.shift();
  }
  if (live.pilots[demo.pilot].finish > 0 && !demo.frozen) {
    const stillFlying = live.pilots.findIndex((p,i) => i > 0 && !p.finish);
    if (stillFlying === -1) {
      resetDemoFlight();
      return;
    }
    selectDemoPilot(stillFlying);
    return;
  }
  const p = live.pilots[demo.pilot];
  const cutaway = demo.view === 0;
  let camera = live.camera;
  if (cutaway) {
    // Peel back only the metal mesh in this view. Pilots, collision,
    // gate credits, forks and terrain still use the enclosed race model.
    const yaw = .95 + live.time * .045;
    const height = Math.max(80,180-p.y);
    const back = height * .58;
    camera = {x:p.x-back*Math.cos(yaw),y:p.y+height,z:p.z-back*Math.sin(yaw),
              yaw,pitch:-Math.atan2(height,back),roll:0};
  } else if (demo.view === 1) {
    // Follow the real turn and altitude behind this pilot, even on the splits.
    for (let i = demo.trail.length-1; i >= 0; i--) {
      const pose = demo.trail[i][demo.pilot];
      const dx = p.x-pose.x, dz = p.z-pose.z;
      const range = Math.hypot(dx,dz);
      if (range < 13) continue;
      const y = pose.y+2;
      camera = {...pose,y,yaw:Math.atan2(dz,dx),pitch:Math.atan2(p.y-y,range),roll:0};
      break;
    }
  } else if (demo.view === 2) {
    camera = {...p,pitch:p.pitch-.151};
  }
  renderer.render({...live, camera, cutaway, assist:false,
                   firstPerson:demo.view===2, watchPilot:demo.pilot}, course);
  show("demo-focus",cutaway);
  if (now-lastRadar >= 65) {
    demo.map(live.pilots);
    lastRadar = now;
  }
  if (now-lastHud >= 55) {
    hint("demo-stage",p.name+" · "+(demo.pilot === 3 ? "Main" : "Alt "+demo.pilot));
    hint("demo-speed",Math.round(p.speed*3.6)+" km/h · "+Math.min(p.next,8)+"/8 gates");
    hint("demo-fps",fps > 0 ? fps+" FPS" : "— FPS");
    lastHud = now;
  }
}
