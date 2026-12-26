"use strict";

const COLORS = ["#ffc15a","#41eed4","#79c0ff","#ff8291"];
const SCENE_ORIGIN = { x:748, y:24.3, z:499 };
const COCKPIT_VIEW = { x:0, y:0, z:0, yaw:0, pitch:-.151, roll:0 };
const installGeometry = (gl, array) => {
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  gl.bufferData(gl.ARRAY_BUFFER,array,gl.STATIC_DRAW);
  return buffer;
};

class DomeRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = canvas.getContext("webgl2",{
      alpha:false, depth:true, antialias:false, powerPreference:"high-performance"
    });
    if (!this.gl) throw new Error("WebGL 2 is unavailable on this device.");
  }

  async load() {
    const gl = this.gl;
    [this.sky,this.land,this.shape] = await Promise.all(
      ["horizon","land","shape"].map(name => this.program(name))
    );
    this.empty = gl.createVertexArray();
    this.tracers = gl.createVertexArray();
    this.tracerBuffer = gl.createBuffer();
    gl.bindVertexArray(this.tracers);
    gl.bindBuffer(gl.ARRAY_BUFFER,this.tracerBuffer);
    this.attributes(11);
    this.world = [];
    for (const [name,stride,mode] of [
      ["mounted.land",6,0],["mounted.mesh",11,9],["barriers.mesh",11,8],["tunnel.mesh",11,7]
    ]) this.world.push({ data:await this.mesh(name,stride),mode });
    this.yard = this.geometry(salvageYard());
    this.gate = this.geometry(gateGeometry(false));
    this.finish = this.geometry(gateGeometry(true));
    const guide = solidGeometry();
    guide.box(-.4,.4,-.08,.08,-1.8,1.8,0x26fff2);
    this.guide = this.geometry(guide.array());
    this.noise = await this.texture("sky.raw",true);
    this.environment = await this.texture("env.png");
    this.linen = await this.texture("linen.png");
    this.stars = await this.texture("stars.png");
    this.fleet = [];
    this.pilots = [];
    for (let i = 0; i < 5; i++) {
      this.fleet.push(await this.aircraft("era"+i));
      this.pilots.push(await this.aircraft("pilot"+i));
    }
    this.props = [await this.aircraft("spin0"),await this.aircraft("spin1")];
    this.parts = [];
    for (const name of ["rudder","wheel_l","wheel_r","tail_wheel"])
      this.parts.push(await this.aircraft("yard_"+name));
    gl.clearColor(.06,.12,.18,1);
    gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
  }

  async program(name) {
    const gl = this.gl;
    const program = gl.createProgram();
    for (const [ext,type] of [["vert",gl.VERTEX_SHADER],["frag",gl.FRAGMENT_SHADER]]) {
      const shader = gl.createShader(type);
      const code = await gameAsset(name+"."+ext,"text");
      gl.shaderSource(shader,code.replace(/\r\n/g,"\n"));
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS))
        throw new Error(name+"."+ext+" "+gl.getShaderInfoLog(shader));
      gl.attachShader(program,shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program,gl.LINK_STATUS))
      throw new Error(name+" "+gl.getProgramInfoLog(program));
    const uniforms = {};
    for (let i = 0; i < gl.getProgramParameter(program,gl.ACTIVE_UNIFORMS); i++) {
      const u = gl.getActiveUniform(program,i);
      uniforms[u.name] = gl.getUniformLocation(program,u.name);
    }
    return { program, uniforms };
  }

  async texture(file, repeat = false) {
    const gl = this.gl;
    const raw = file.endsWith(".raw");
    const content = await gameAsset(file,raw ? null : "image");
    let image, src;
    if (!raw) {
      src = URL.createObjectURL(content);
      try {
        image = new Image();
        image.src = src;
        await image.decode();
      } catch (error) {
        URL.revokeObjectURL(src);
        throw error;
      }
    }
    const id = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D,id);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    for (const axis of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])
      gl.texParameteri(gl.TEXTURE_2D,axis,repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    if (raw)
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,512,512,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(content));
    else {
      try {
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);
      } finally {
        URL.revokeObjectURL(src);
      }
    }
    gl.generateMipmap(gl.TEXTURE_2D);
    return id;
  }

  attributes(stride) {
    const gl = this.gl;
    const fields = stride === 6 ? [[0,3,0],[1,3,3]] : [[0,3,0],[1,3,3],[2,2,6],[3,3,8]];
    for (const [index,size,start] of fields) {
      gl.enableVertexAttribArray(index);
      gl.vertexAttribPointer(index,size,gl.FLOAT,false,stride*4,start*4);
    }
  }

  geometry(data,stride = 11) {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const buffer = installGeometry(gl,data);
    this.attributes(stride);
    gl.bindVertexArray(null);
    return { vao, buffer, count:data.length/stride };
  }

  async mesh(file,stride) {
    const content = await gameAsset(file);
    if (content.byteLength % (12*stride) !== 0) throw new Error("Invalid mesh "+file);
    return this.geometry(new Float32Array(content),stride);
  }

  async aircraft(name) {
    const mesh = await this.mesh(name+".mesh",11);
    mesh.texture = await this.texture(name+".png");
    return mesh;
  }

  use(stage, matrices, camera, race) {
    const gl = this.gl, u = stage.uniforms;
    gl.useProgram(stage.program);
    if (u.view) gl.uniformMatrix4fv(u.view,false,matrices.view);
    if (u.sky) gl.uniformMatrix4fv(u.sky,false,matrices.sky);
    gl.uniform3f(u.camera,camera.x,camera.y,camera.z);
    gl.uniform1f(u.dusk,race.night ? 1 : 0);
    gl.uniform1f(u.clock,race.time);
  }

  bind(stage,name,texture,unit = 0) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0+unit);
    gl.bindTexture(gl.TEXTURE_2D,texture);
    gl.uniform1i(stage.uniforms[name],unit);
    gl.activeTexture(gl.TEXTURE0);
  }

  draw(mesh, mode, model = identity()) {
    const gl = this.gl, u = this.shape.uniforms;
    if (mesh.texture) this.bind(this.shape,"atlas",mesh.texture);
    gl.uniform1i(u.mode,mode);
    gl.uniform1f(u.alpha,1);
    gl.uniformMatrix4fv(u.model,false,model);
    gl.bindVertexArray(mesh.vao);
    gl.drawArrays(gl.TRIANGLES,0,mesh.count);
  }

  plane(model,era,pieces,angle,color,pivot) {
    const tint = parseInt(color.slice(1),16);
    this.gl.uniform3f(this.shape.uniforms.stripe,(tint>>16)/255,(tint>>8&255)/255,(tint&255)/255);
    this.draw(this.fleet[era],era === 0 ? 5 : 6,model);
    if (era === 0) {
      if (pieces & 2) this.draw(this.parts[0],6,model);
      if (pieces & 4) for (const part of this.parts.slice(1)) this.draw(part,6,model);
    }
    if (era < 2 && pieces & 1) {
      const prop = multiply(model,multiply(translate(pivot.x,pivot.y,pivot.z),rollX(angle*Math.PI/180)));
      this.draw(this.props[era],6,prop);
    }
  }

  resize() {
    const {canvas,gl} = this;
    // Keep a landscape drawing buffer on touch devices. Some WebKit
    // compositors lose the WebGL layer if its backing size changes on rotation.
    // Project for the actual CSS aspect, including portrait setup and safe areas.
    const w = Math.max(1,canvas.clientWidth), h = Math.max(1,canvas.clientHeight);
    const touch = navigator.maxTouchPoints > 0 || matchMedia("(pointer: coarse)").matches;
    if (touch && this.bufferReady) return w/h;
    const long = touch ? Math.max(w,h) : w;
    const short = touch ? Math.min(w,h) : h;
    const scale = Math.min(window.devicePixelRatio || 1,1.6,1600/long);
    const width = Math.max(1,Math.round(long*scale));
    const height = Math.max(1,Math.round(short*scale));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0,0,width,height);
    }
    this.bufferReady = true;
    return w/h;
  }

  render(race,course) {
    const gl = this.gl;
    const aspect = this.resize(), camera = race.camera;
    const matrices = project(camera,aspect,false);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    this.use(this.sky,matrices,camera,race);
    this.bind(this.sky,"detail",this.noise);
    this.bind(this.sky,"nightField",this.stars,1);
    gl.uniform1f(this.sky.uniforms.mounted,1);
    gl.bindVertexArray(this.empty);
    gl.drawArrays(gl.TRIANGLES,0,3);
    gl.depthMask(true);
    gl.enable(gl.DEPTH_TEST);
    this.use(this.land,matrices,camera,race);
    this.bind(this.land,"detail",this.noise);
    const land = this.world[0].data;
    gl.bindVertexArray(land.vao);
    gl.drawArrays(gl.TRIANGLES,0,land.count);
    this.use(this.shape,matrices,camera,race);
    this.bind(this.shape,"environment",this.environment,1);
    this.bind(this.shape,"linen",this.linen,2);
    this.bind(this.shape,"clouds",this.noise,3);
    for (const mesh of this.world.slice(1)) {
      if (race.cutaway && mesh.mode === 7) continue;
      this.draw(mesh.data,mesh.mode);
    }
    const era = race.era, pivot = course.pivots[era];
    this.draw(this.yard,4,modelAt(SCENE_ORIGIN));
    if (race.mode !== 2) {
      const {x,y,z} = SCENE_ORIGIN;
      this.plane(translate(x,y+(era === 0 ? .6 : 2),z),era,race.installed,25,COLORS[0],pivot);
      if (era === 0) {
        if (!(race.installed & 1))
          this.draw(this.props[0],6,modelAt({x:x+2.65,y:y+1.36,z:z+4.7,yaw:75*Math.PI/180}));
        if (!(race.installed & 2)) this.draw(this.parts[0],6,translate(x+3.65,y-1.02,z+4.7));
        if (!(race.installed & 4)) {
          const stand = translate(x-3.65,y+.41,z+4.7);
          this.draw(this.parts[1],6,stand);
          this.draw(this.parts[2],6,stand);
        }
      }
      return;
    }
    const player = race.pilots[race.watchPilot || 0];
    this.draw(this.finish,4,modelAt(pointOnRoute(0)));
    for (const gate of course.gates.subarray(0,8)) {
      if (gate-player.station >= -65 && gate-player.station <= 320)
        this.draw(this.gate,4,modelAt(pointOnRoute(gate)));
    }
    if (race.assist) {
      for (let d = 12*Math.ceil(player.station/12); d < Math.min(course.length,player.station+320); d += 12)
        this.draw(this.guide,4,multiply(modelAt(pointOnRoute(d)),translate(0,0,-4)));
    }
    for (const [index, aircraft] of race.pilots.entries()) {
      if (index === (race.watchPilot || 0) && race.firstPerson) continue;
      if (index !== 0 && (aircraft.finish > 0 || Math.hypot(aircraft.x-camera.x,aircraft.z-camera.z)>475))
        continue;
      const size = .75*(era === 2 || era === 3 ? .57 : era === 4 ? .82 : 1);
      const base = modelAt(aircraft,size);
      const model = era === 0 ? multiply(base,translate(0,0,-1.42)) : base;
      this.plane(model,era,7,race.propAngle+30*index,COLORS[index],pivot);
    }
    this.drawTracers(race);
    if (race.firstPerson) {
      this.projectAim(race,matrices.view);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      this.use(this.shape,project(COCKPIT_VIEW,aspect,true),COCKPIT_VIEW,race);
      this.draw(this.pilots[era],0);
    }
  }

  projectAim(race,view) {
    const p = race.pilots[0], reach = 70;
    const horizontal = reach*Math.cos(p.pitch);
    const x = p.x+horizontal*Math.cos(p.yaw);
    const y = p.y-.65+reach*Math.sin(p.pitch);
    const z = p.z+horizontal*Math.sin(p.yaw);
    const w = view[3]*x+view[7]*y+view[11]*z+view[15];
    const sx = (view[0]*x+view[4]*y+view[8]*z+view[12])/w;
    const sy = (view[1]*x+view[5]*y+view[9]*z+view[13])/w;
    this.aim = {x:50+50*sx,y:50-50*sy};
  }

  drawTracers(race) {
    const shots = race.tracers.filter(Boolean);
    if (!shots.length) return;
    const gl = this.gl, {yaw} = race.camera;
    const data = [];
    const right = [.34*Math.sin(yaw),-.34*Math.cos(yaw)];
    for (const {x,y,z} of shots) {
      for (const [side,up,u,v] of [
        [-1,-1,0,0],[1,-1,1,0],[-1,1,0,1],[-1,1,0,1],[1,-1,1,0],[1,1,1,1]
      ]) data.push(x+side*right[0],y+up*.32,z+side*right[1],0,1,0,u,v,1,.72,.28);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER,this.tracerBuffer);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.DYNAMIC_DRAW);
    gl.enable(gl.BLEND);
    this.draw({vao:this.tracers,count:data.length/11},3);
    gl.disable(gl.BLEND);
  }
}



