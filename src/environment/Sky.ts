import * as THREE from 'three';

/** Gradient sky with sun, moon, stars and drifting clouds. Also the source of image-based lighting. */
export class Sky {
  readonly mesh: THREE.Mesh;
  readonly u = {
    uZenith: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uGround: { value: new THREE.Color(0.12, 0.12, 0.12) },
    uSun: { value: new THREE.Vector3(0, 1, 0) }, uSunColor: { value: new THREE.Color() }, uMoon: { value: new THREE.Vector3(0, -1, 0) },
    uCover: { value: 0.35 }, uStars: { value: 0 }, uTime: { value: 0 }, uGrey: { value: 0 }, uCity: { value: 0 }, uDisc: { value: 1 },
  };
  constructor() {
    const mat = new THREE.ShaderMaterial({
      uniforms: this.u, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false, toneMapped: false,
      vertexShader: 'varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position,1.); gl_Position = p.xyww; }',
      fragmentShader: /* glsl */ `
        varying vec3 vDir; uniform vec3 uZenith,uHorizon,uGround,uSun,uSunColor,uMoon; uniform float uCover,uStars,uTime,uGrey,uCity,uDisc;
        float h21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
        float n2(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }
        float fbm(vec2 p){ float s=0.,a=.5; mat2 m=mat2(1.6,1.2,-1.2,1.6); for(int i=0;i<6;i++){ s+=a*n2(p); p=m*p+3.1; a*=.5; } return s; }
        void main(){
          vec3 d = normalize(vDir); float up = max(d.y,0.);
          vec3 col = mix(uHorizon, uZenith, pow(smoothstep(0.,.62,up),.62));
          float sd = max(dot(d,uSun),0.);
          // Warm scattering around the sun, strongest near the horizon.
          col += uSunColor * (pow(sd,7.)*.10 + pow(sd,60.)*.28) * (1.-uGrey*.85) * mix(1.4,.55,clamp(uSun.y*2.5,0.,1.));
          col += vec3(1.,.62,.32)*uCity*.05*exp(-up*7.);
          if (d.y>0.) {
            vec2 sp = d.xz/(abs(d.y)+.35)*150.; vec2 id=floor(sp); float r=h21(id);
            float st = step(.988,r)*smoothstep(.42,.0,length(fract(sp)-.5-(.35*(vec2(h21(id+7.),h21(id+3.))-.5))));
            col += st*uStars*(.35+.9*h21(id+1.7))*(1.-uCover*.7);
            float md = dot(d,uMoon); col += vec3(.75,.82,1.)*uStars*(smoothstep(.99965,.9998,md)*3.2 + pow(max(md,0.),900.)*.35);
          }
          col += uSunColor*uDisc*(1.-uGrey)*smoothstep(.99985,.99995,sd)*24.*step(-.02,uSun.y);
          if (d.y>.012) {
            vec2 p = d.xz/(d.y+.09)*1.15 + uTime*vec2(.0042,.0018);
            float c = fbm(p), e = fbm(p*2.1+c*1.4+7.);
            float den = smoothstep(1.02-uCover, 1.32-uCover*.78, c*1.05+e*.42+.12);
            float lit = clamp(fbm(p+uSun.xz*.11+.02)*1.3-c*.65+.34,0.,1.);
            vec3 base = mix(uHorizon,uZenith,.45);
            vec3 cl = mix(base*.62, base*.55 + uSunColor*.30*max(uSun.y+.22,0.) + uHorizon*.34, lit);
            cl += uSunColor*pow(sd,18.)*.32*(1.-den)*(1.-uGrey);
            cl = mix(cl, uHorizon*(.72+.42*e), uGrey);
            col = mix(col, cl, den*smoothstep(.012,.17,d.y)*.96);
          }
          if (d.y<0.) col = mix(uHorizon, uGround, smoothstep(0.,-.16,d.y));
          gl_FragColor = vec4(col,1.);
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 32), mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = -1000;
  }
}
