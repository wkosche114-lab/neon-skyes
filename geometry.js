"use strict";

const identity = () => new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
function multiply(a,b) {
  const result = new Float32Array(16);
  for (let column = 0; column < 16; column += 4) {
    for (let row = 0; row < 4; row++) {
      result[column+row] = a[row]*b[column] + a[row+4]*b[column+1] +
        a[row+8]*b[column+2] + a[row+12]*b[column+3];
    }
  }
  return result;
}

function translate(x,y,z) {
  const matrix = identity();
  matrix[12] = x; matrix[13] = y; matrix[14] = z;
  return matrix;
}

function rollX(angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  return new Float32Array([1,0,0,0, 0,c,s,0, 0,-s,c,0, 0,0,0,1]);
}

function modelAt({x,y,z,yaw = 0,pitch = 0,roll = 0}, size = 1) {
  const a = Math.cos(yaw), b = Math.sin(yaw), c = Math.cos(pitch), d = Math.sin(pitch);
  const nose = [a*c,d,b*c], up = [-a*d,c,-b*d], right = [-b,0,a];
  return multiply(new Float32Array([
    size*nose[0],size*nose[1],size*nose[2],0,
    size*up[0],size*up[1],size*up[2],0,
    size*right[0],size*right[1],size*right[2],0,x,y,z,1
  ]),rollX(roll));
}

function project(camera, aspect, cockpit) {
  const {x,y,z,yaw,pitch,roll} = camera;
  const a = Math.cos(yaw), b = Math.sin(yaw), c = Math.cos(pitch), d = Math.sin(pitch);
  const g = Math.cos(roll), h = Math.sin(roll);
  const forward = [a*c, d, b*c];
  const up = [-a*d*g-b*h, c*g, -b*d*g+a*h];
  const right = cross(forward,up);
  const eye = [x,y,z], dot = (r,v) => r[0]*v[0]+r[1]*v[1]+r[2]*v[2];
  const view = new Float32Array([
    right[0],up[0],-forward[0],0,right[1],up[1],-forward[1],0,right[2],up[2],-forward[2],0,
    -dot(right,eye),-dot(up,eye),dot(forward,eye),1
  ]);
  const factor = 1/Math.tan(29*Math.PI/180);
  const near = cockpit ? .018 : 1.6;
  const far = cockpit ? 18 : 33000;
  const projection = new Float32Array([
    factor/aspect,0,0,0, 0,factor,0,0, 0,0,(far+near)/(near-far),-1,
    0,0,2*far*near/(near-far),0
  ]);
  // Inverse projection and camera basis for the existing directional sky shader.
  const inverseView = new Float32Array([
    ...right,0,...up,0,...forward.map(value => -value),0,x,y,z,1
  ]);
  const inverseProjection = new Float32Array([
    aspect/factor,0,0,0, 0,1/factor,0,0, 0,0,0,(near-far)/(2*far*near),
    0,0,-1,(far+near)/(2*far*near)
  ]);
  return { view:multiply(projection,view), sky:multiply(inverseView,inverseProjection) };
}

function solidGeometry() {
  const data = [];
  const face = (a,b,c,d,col) => {
    const color = [16,8,0].map(shift => (col >> shift & 255)/255);
    for (const p of [a,b,c,c,b,d]) data.push(...p,0,1,0,0,0,...color);
  };
  return {
    box(a,b,l,h,n,f,color) {
      const shade = (((color&0xfefefe)>>1)+((color&0xfcfcfc)>>2))&0xffffff;
      face([a,h,n],[b,h,n],[a,h,f],[b,h,f],color);
      face([a,l,n],[b,l,n],[a,l,f],[b,l,f],shade);
      face([a,l,n],[b,l,n],[a,h,n],[b,h,n],shade);
      face([a,l,f],[b,l,f],[a,h,f],[b,h,f],color);
      face([a,l,n],[a,l,f],[a,h,n],[a,h,f],shade);
      face([b,l,n],[b,l,f],[b,h,n],[b,h,f],color);
    },
    array: () => new Float32Array(data)
  };
}

function salvageYard() {
  const geometry = solidGeometry();
  const { box } = geometry;
  box(-21,21,-1,0,-18,19,0x4b5b62);
  for (let i = -3; i <= 3; i++) {
    box(i*5-.025,i*5+.025,.002,.012,-18,18,0x36454a);
    box(-20,20,.002,.012,i*5-.025,i*5+.025,0x36454a);
  }
  for (let i = 0; i < 12; i++)
    for (const side of [-1,1])
      box(i-6.45,i-5.83,.016,.026,side*5.1-.13,side*5.1+.13,0xffba45);
  const paint = [0x9e5443,0x65777a,0xc7893e,0x436670];
  for (let i = 0; i < 12; i++) {
    const x = -19+i*3.3, z = -12-i%3;
    for (let level = 0; level < (i%3 === 0 ? 2 : 1); level++) {
      const y = 1.9*level;
      box(x,x+3.1,y,y+1.8,z-2,z,paint[(i+level)%paint.length]);
      for (let slat = 0; slat < 9; slat++)
        box(x+.12+slat*.34,x+.18+slat*.34,y+.11,y+1.7,z,z+.05,0x354348);
    }
  }
  for (let k = 0; k < 24; k++) {
    const x = -10+k*23%20, z = -7.5+k*7%5*.3;
    box(x,x+.8,.03,.35+k%5*.24,z-1.2,z,0x796656);
    box(x,x+.84,.065,.12,z-1.2,z,0x2f4756);
  }
  for (const side of [-1,1]) {
    box(side*7-.18,side*7+.18,0,7,-5.3,-4.9,0xf1a841);
    box(side*7-.41,side*7+.41,0,1.2,-5.5,-4.7,0x263943);
    box(side*7-.2,side*7+.2,5.75,5.88,-4.9,-4.7,0x68f7ea);
    box(-1.6,1.25,.01,.16,side*1.36-.12,side*1.36+.12,0xe59431);
  }
  box(-7.4,7.4,6.6,7.15,-5.42,-4.85,0xf1a841);
  for (let i = 0; i < 27; i++)
    box(i*.54-7.25,i*.54-7.04,6.62,7.12,-4.85,-4.81,0x302f2c);
  for (let i = 0; i < 3; i++) {
    const x = 2.65-i*2.65;
    box(x-1.18,x+1.18,0,.35,3.4,6,0x384551);
    box(x-1.18,x+1.18,.35,.41,3.4,6,0xfdb362);
  }
  box(-.55,.55,0,.95,-.6,.6,0xe49c32);
  box(-.85,.85,.95,1,-.65,.65,0x263742);
  return geometry.array();
}

function gateGeometry(finish) {
  const geometry = solidGeometry();
  const { box } = geometry;
  for (const side of [-1,1]) {
    const z = side*34, h = side*11.7;
    const light = finish ? 0xffc54a : 0x4cffe3;
    box(-1,1,-12,12,z-1,z+1,0x183749);
    box(-1,1,h-.7,h+.7,-34,34,0x183749);
    for (let i = 0; i < 7; i++)
      box(-1.17,1.17,-10+3*i,-8+3*i,z-.79,z+.79,light);
    if (!finish) box(-1.19,1.19,h-.4,h+.4,-33,33,light);
  }
  if (finish) {
    for (let row = 0; row < 2; row++) {
      for (let column = 0; column < 24; column++) {
        const z = -34+column*68/24;
        const color = (row+column)%2 === 0 ? 0xffffff : 0x111820;
        box(-1.15,1.15,11+row*1.35,11+(row+1)*1.35,z,z+68/24,color);
      }
    }
  }
  return geometry.array();
}

