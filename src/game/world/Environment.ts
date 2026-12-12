/**
 * Sky, sun/moon lighting, day-night cycle, weather, fog, rain and the sea.
 *
 * The sky is photographic: CC0 HDRI panoramas (one per time-of-day keyframe,
 * plus an overcast sky for bad weather) are cross-faded on a dome. The
 * directional "sun" light follows the sun position measured in those
 * panoramas, and each panorama is rotated so its sun lines up with the light.
 * Image-based lighting (scene.environment) is rebuilt from the same blended
 * HDRIs whenever the blend changes noticeably.
 *
 * Exposes `nightFactor` and `wetness` so materials (windows, lamps, roads)
 * can react without knowing about the time system.
 */
import * as THREE from "three";
import { clamp, damp, lerp, smoothstep } from "../util/math";
import { WATER_LEVEL } from "./mapData";
import { SKY_CROP, type GameAssets, type SkyKeyframe } from "../core/assets";

export type Weather = "clear" | "cloudy" | "rain" | "fog";

const WEATHER_PARAMS: Record<Weather, { overcast: number; fog: number; wet: number; rain: number }> = {
  clear: { overcast: 0, fog: 0.00045, wet: 0, rain: 0 },
  cloudy: { overcast: 0.75, fog: 0.0008, wet: 0, rain: 0 },
  rain: { overcast: 1, fog: 0.0024, wet: 1, rain: 1 },
  fog: { overcast: 0.85, fog: 0.0065, wet: 0.3, rain: 0 },
};

/** Lighting for each sky keyframe. Azimuth is the world direction of the sun (0 = east, π/2 = north). */
const KEY_LIGHT: Record<string, { color: [number, number, number]; sun: number; env: number; sky: number; exposure: number; day: number; azimuth: number }> = {
  night: { color: [0.55, 0.66, 1], sun: 0.35, env: 0.5, sky: 0.09, exposure: 1.5, day: 0, azimuth: 2.2 },
  dawn: { color: [1, 0.72, 0.5], sun: 1.6, env: 0.9, sky: 1.25, exposure: 1.05, day: 0.45, azimuth: 0.12 },
  morning: { color: [1, 0.95, 0.88], sun: 3.4, env: 1, sky: 1.35, exposure: 0.95, day: 1, azimuth: 0.55 },
  noon: { color: [1, 0.98, 0.95], sun: 3.8, env: 1, sky: 1.3, exposure: 0.9, day: 1, azimuth: Math.PI / 2 },
  afternoon: { color: [1, 0.86, 0.7], sun: 3.0, env: 1, sky: 1.35, exposure: 0.95, day: 1, azimuth: 2.45 },
  dusk: { color: [1, 0.55, 0.36], sun: 1.0, env: 0.8, sky: 1.3, exposure: 1.1, day: 0.3, azimuth: 2.95 },
};
const OVERCAST_LIGHT = { color: [0.85, 0.88, 0.95] as [number, number, number], sun: 0.6, env: 1.1, sky: 1.25, exposure: 1.05 };

/** Real seconds per in-game hour. A full day lasts 24 minutes. */
export const SECONDS_PER_HOUR = 60;

export interface EnvironmentOptions {
  shadows: boolean;
  shadowMapSize: number;
  rainDrops: number;
}

/** GLSL: sample the blended sky panoramas in direction `d`. */
const SKY_GLSL = /* glsl */ `
  uniform sampler2D uSkyA; uniform sampler2D uSkyB; uniform sampler2D uSkyC;
  uniform float uMixAB; uniform float uMixC;
  uniform vec3 uRot; // per-panorama u offset (A, B, C)
  uniform vec3 uGain; // per-panorama exposure (A, B, C)
  uniform float uCrop;
  vec3 skyTex(sampler2D t, vec3 d, float rot) {
    float u = atan(d.z, d.x) * 0.15915494 + 0.5 + rot;
    float e = asin(clamp(d.y, -1.0, 1.0));
    float f = (0.5 - e * 0.31830989) / uCrop;
    return texture2D(t, vec2(u, 1.0 - clamp(f, 0.0, 0.995))).rgb;
  }
  vec3 skyColor(vec3 d) {
    vec3 a = skyTex(uSkyA, d, uRot.x) * uGain.x;
    vec3 b = skyTex(uSkyB, d, uRot.y) * uGain.y;
    vec3 c = skyTex(uSkyC, d, uRot.z) * uGain.z;
    return mix(mix(a, b, uMixAB), c, uMixC);
  }
`;

function skyUniforms(crop: number) {
  return {
    uSkyA: { value: null as THREE.Texture | null },
    uSkyB: { value: null as THREE.Texture | null },
    uSkyC: { value: null as THREE.Texture | null },
    uMixAB: { value: 0 },
    uMixC: { value: 0 },
    uRot: { value: new THREE.Vector3() },
    uGain: { value: new THREE.Vector3(1, 1, 1) },
    uCrop: { value: crop },
  };
}

function skyDome(radius: number, crop: number, fog: boolean) {
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...skyUniforms(crop), uFogColor: { value: new THREE.Color() }, uHaze: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww; // always at the far plane
      }`,
    fragmentShader: /* glsl */ `
      ${SKY_GLSL}
      uniform vec3 uFogColor; uniform float uHaze;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec3 col = skyColor(d);
        ${fog ? "col = mix(col, uFogColor, uHaze * (1.0 - smoothstep(-0.02, 0.35, d.y)));" : ""}
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false, // drawn first, at the far plane, behind everything
    fog: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 24), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  // Keep the dome centred on whichever camera renders it (main view, cube camera).
  mesh.onBeforeRender = (_r, _s, camera) => {
    camera.getWorldPosition(mesh.position);
    mesh.updateMatrixWorld();
  };
  return mesh;
}

export class Environment {
  readonly sun: THREE.DirectionalLight;
  readonly water: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  readonly fog: THREE.FogExp2;
  readonly sunDir = new THREE.Vector3(0, 1, 0);
  timeOfDay: number;
  timeScale = 1;
  weather: Weather = "clear";
  nightFactor = 0;
  wetness = 0;
  private weatherTimer = 240;
  private current = { ...WEATHER_PARAMS.clear };
  private rain: THREE.LineSegments | null = null;
  private rainVelocity = 38;
  private pmrem: THREE.PMREMGenerator;
  private dome: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private envScene = new THREE.Scene();
  private envDome: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private envTarget: THREE.WebGLRenderTarget | null = null;
  private envKey = "";
  private envTimer = 0;
  private elapsed = 0;
  private timeline: { hour: number; sky: SkyKeyframe }[];
  private sunColor = new THREE.Color();

  constructor(
    private scene: THREE.Scene,
    private renderer: THREE.WebGLRenderer,
    private assets: GameAssets,
    opts: EnvironmentOptions,
    timeOfDay: number,
  ) {
    this.timeOfDay = timeOfDay;

    // Keyframe timeline that wraps around midnight.
    const skies = assets.skies;
    const night = skies.find((s) => s.key === "night")!;
    const dayKeys = skies.filter((s) => s.key !== "night");
    this.timeline = [
      { hour: -2.5, sky: night },
      { hour: 4.6, sky: night },
      ...dayKeys.map((s) => ({ hour: s.hour, sky: s })),
      { hour: 21.5, sky: night },
      { hour: 28.6, sky: night },
    ];

    this.dome = skyDome(2900, SKY_CROP, true);
    scene.add(this.dome);
    this.envDome = skyDome(100, 1, false);
    this.envScene.add(this.envDome);
    this.pmrem = new THREE.PMREMGenerator(renderer);

    this.fog = new THREE.FogExp2(0xbfd4e6, 0.0008);
    scene.fog = this.fog;

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = opts.shadows;
    if (opts.shadows) {
      const s = this.sun.shadow;
      s.mapSize.set(opts.shadowMapSize, opts.shadowMapSize);
      const r = 60;
      s.camera.left = -r;
      s.camera.right = r;
      s.camera.top = r;
      s.camera.bottom = -r;
      s.camera.near = 1;
      s.camera.far = 700;
      s.bias = -0.0002;
      s.normalBias = 0.35;
      s.radius = 2;
    }
    scene.add(this.sun);
    scene.add(this.sun.target);

    this.water = this.createWater();
    scene.add(this.water);

    if (opts.rainDrops > 0) this.rain = this.createRain(opts.rainDrops);
    this.update(0, new THREE.Vector3(), true);
  }

  private createWater() {
    const geo = new THREE.PlaneGeometry(6000, 6000, 1, 1);
    geo.rotateX(-Math.PI / 2);
    geo.translate(3300, WATER_LEVEL, 0);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        ...skyUniforms(SKY_CROP),
        uTime: { value: 0 },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uSunColor: { value: new THREE.Color(1, 1, 1) },
        uDeep: { value: new THREE.Color(0x06384f) },
        uShallow: { value: new THREE.Color(0x2a9b9a) },
        uFogColor: { value: new THREE.Color() },
        uFogDensity: { value: 0.001 },
        uNight: { value: 0 },
        uLight: { value: 1 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          vWorld = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        ${SKY_GLSL}
        uniform float uTime; uniform vec3 uSunDir; uniform vec3 uSunColor;
        uniform vec3 uDeep; uniform vec3 uShallow; uniform vec3 uFogColor; uniform float uFogDensity; uniform float uNight; uniform float uLight;
        varying vec3 vWorld;
        float beach(float x) {
          return -smoothstep(350.0, 450.0, x) * 2.4 - smoothstep(450.0, 700.0, x) * 5.0;
        }
        // Sum of directional waves (analytic gradient) — several octaves for small chop.
        // fp = world-space pixel footprint: octaves finer than a pixel are faded
        // out instead of aliasing into glitter.
        vec2 waveGrad(vec2 p, float fp) {
          vec2 g = vec2(0.0);
          float t = uTime;
          float a = 0.32; float f = 0.3; float s = 1.0;
          vec2 dir = vec2(0.8, 0.3);
          for (int i = 0; i < 7; i++) {
            dir = normalize(vec2(dir.x * 0.8 - dir.y * 0.6, dir.x * 0.6 + dir.y * 0.8) + vec2(0.13 * float(i), -0.07));
            float k = 1.0 - smoothstep(0.35, 1.1, f * fp);
            g += dir * cos(dot(p, dir) * f + t * s) * a * f * k;
            a *= 0.62; f *= 1.75; s *= 1.33;
          }
          return g;
        }
        void main() {
          vec3 view = cameraPosition - vWorld;
          float dist = length(view);
          vec3 V = view / dist;
          // Footprint is very anisotropic at grazing angles: filter waves by the
          // minor axis (like anisotropic filtering), roughen by the major one.
          float fx = length(dFdx(vWorld.xz));
          float fy = length(dFdy(vWorld.xz));
          vec2 g = waveGrad(vWorld.xz, min(fx, fy) * 1.5) * mix(1.0, 0.6, smoothstep(60.0, 1200.0, dist));
          float rough = clamp(max(fx, fy) * 0.15, 0.0, 1.0); // lost micro-normals become roughness
          vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
          float fres = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
          float depth = ${WATER_LEVEL.toFixed(2)} - beach(vWorld.x);
          vec3 body = mix(uShallow, uDeep, smoothstep(0.2, 5.0, depth)) * uLight;
          body *= mix(1.0, 0.08, uNight);
          vec3 R = reflect(-V, N);
          R.y = abs(R.y);
          vec3 refl = skyColor(R);
          vec3 col = mix(body, refl, clamp(fres, 0.0, 0.8));
          vec3 H = normalize(uSunDir + V);
          float e1 = mix(600.0, 60.0, rough);
          float spec = pow(max(dot(N, H), 0.0), e1) * mix(40.0, 6.0, rough) + pow(max(dot(N, H), 0.0), 60.0) * 0.6;
          col += uSunColor * spec * smoothstep(-0.02, 0.08, uSunDir.y);
          float foamLine = smoothstep(0.5, 0.0, depth);
          float foam = foamLine * (0.55 + 0.45 * sin(vWorld.z * 0.35 + uTime * 1.7 + vWorld.x * 0.8));
          col = mix(col, vec3(0.9) * uLight * mix(1.0, 0.12, uNight), clamp(foam, 0.0, 1.0) * 0.75);
          float fogF = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
          col = mix(col, uFogColor, fogF);
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    return mesh;
  }

  private createRain(count: number) {
    const pos = new Float32Array(count * 6);
    for (let i = 0; i < count; i++) {
      const x = (Math.random() - 0.5) * 70;
      const y = Math.random() * 40;
      const z = (Math.random() - 0.5) * 70;
      pos.set([x, y, z, x + 0.05, y - 0.9, z + 0.05], i * 6);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.LineBasicMaterial({ color: 0xaec4d8, transparent: true, opacity: 0.35, depthWrite: false });
    const lines = new THREE.LineSegments(geo, mat);
    lines.frustumCulled = false;
    lines.visible = false;
    this.scene.add(lines);
    return lines;
  }

  setWeather(w: Weather) {
    this.weather = w;
    this.weatherTimer = 180 + Math.random() * 240;
  }

  setShadows(enabled: boolean, size: number) {
    this.sun.castShadow = enabled;
    if (enabled && this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
  }

  clockString() {
    const h = Math.floor(this.timeOfDay);
    const m = Math.floor((this.timeOfDay - h) * 60);
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  }

  /** Two keyframes around the current hour and the blend between them. */
  private keyframes() {
    const h = this.timeOfDay < 4.6 ? this.timeOfDay + 24 : this.timeOfDay;
    const tl = this.timeline;
    let i = 0;
    while (i < tl.length - 2 && tl[i + 1].hour <= h) i++;
    const a = tl[i];
    const b = tl[i + 1];
    const t = smoothstep(0, 1, clamp((h - a.hour) / (b.hour - a.hour), 0, 1));
    return { a: a.sky, b: b.sky, t };
  }

  /** Equirect u-offset that rotates a panorama so its sun sits in world direction `dir`. */
  private static rotationFor(sky: SkyKeyframe, dir: THREE.Vector3) {
    const uWorld = Math.atan2(dir.z, dir.x) / (Math.PI * 2) + 0.5;
    return sky.sunAzimuth / (Math.PI * 2) - uWorld;
  }

  /** `focus` = point the shadow camera should follow (player). */
  update(dt: number, focus: THREE.Vector3, force = false) {
    this.elapsed += dt;
    this.timeOfDay = (this.timeOfDay + (dt * this.timeScale) / SECONDS_PER_HOUR) % 24;

    // Weather: random walk between states, smoothly blended.
    this.weatherTimer -= dt;
    if (this.weatherTimer <= 0) {
      const r = Math.random();
      this.setWeather(r < 0.5 ? "clear" : r < 0.75 ? "cloudy" : r < 0.9 ? "rain" : "fog");
    }
    const target = WEATHER_PARAMS[this.weather];
    const k = force ? 1e3 : 0.15;
    for (const key of Object.keys(target) as (keyof typeof target)[]) {
      this.current[key] = damp(this.current[key], target[key], k, Math.max(dt, 0.001));
    }
    this.wetness = this.current.wet;
    const oc = this.current.overcast;

    // ---- Keyframe blend
    const { a, b, t } = this.keyframes();
    const la = KEY_LIGHT[a.key];
    const lb = KEY_LIGHT[b.key];
    const day = lerp(la.day, lb.day, t);
    this.nightFactor = 1 - day;

    // Sun direction: elevation from the photographs, azimuth from our world layout.
    const azA = la.azimuth;
    let azB = lb.azimuth;
    if (Math.abs(azB - azA) > Math.PI) azB += azB < azA ? Math.PI * 2 : -Math.PI * 2;
    const az = lerp(azA, azB, t);
    const el = Math.max(0.05, lerp(a.sunElevation, b.sunElevation, t));
    this.sunDir.set(Math.cos(az) * Math.cos(el), Math.sin(el), -Math.sin(az) * Math.cos(el)).normalize();
    void azA;

    // Overcast skies have no hard sun: fade towards the overcast keyframe in bad weather
    // (but never at night, where the dark sky already reads as overcast).
    const ocMix = oc * smoothstep(0.1, 0.6, day);
    const rotA = Environment.rotationFor(a, this.sunDir);
    const rotB = Environment.rotationFor(b, this.sunDir);
    const rotC = Environment.rotationFor(this.assets.overcast, this.sunDir);
    const ocGain = OVERCAST_LIGHT.sky * lerp(0.15, 1, day);

    for (const mat of [this.dome.material, this.water.material]) {
      const u = mat.uniforms;
      u.uSkyA.value = a.background;
      u.uSkyB.value = b.background;
      u.uSkyC.value = this.assets.overcast.background;
      u.uMixAB.value = t;
      u.uMixC.value = ocMix;
      u.uRot.value.set(rotA, rotB, rotC);
      u.uGain.value.set(la.sky, lb.sky, ocGain);
    }

    // ---- Light
    this.sunColor.setRGB(lerp(la.color[0], lb.color[0], t), lerp(la.color[1], lb.color[1], t), lerp(la.color[2], lb.color[2], t));
    this.sunColor.lerp(new THREE.Color().setRGB(...OVERCAST_LIGHT.color), ocMix);
    const sunI = lerp(la.sun, lb.sun, t) * lerp(1, OVERCAST_LIGHT.sun / 3.5, ocMix);
    this.sun.color.copy(this.sunColor);
    this.sun.intensity = sunI;
    this.sun.position.copy(focus).addScaledVector(this.sunDir, 300);
    this.sun.target.position.copy(focus);
    // Snap the shadow camera to texel-sized steps so shadows don't shimmer while driving.
    if (this.sun.castShadow) {
      const step = (this.sun.shadow.camera.right * 2) / this.sun.shadow.mapSize.x;
      this.sun.target.position.set(Math.round(focus.x / step) * step, focus.y, Math.round(focus.z / step) * step);
      this.sun.position.copy(this.sun.target.position).addScaledVector(this.sunDir, 300);
    }
    this.sun.target.updateMatrixWorld();

    const exposure = lerp(la.exposure, lb.exposure, t);
    this.renderer.toneMappingExposure = lerp(exposure, OVERCAST_LIGHT.exposure, ocMix);

    // ---- Fog from the sky's own horizon colour
    const horizon = a.horizon.clone().multiplyScalar(la.sky).lerp(b.horizon.clone().multiplyScalar(lb.sky), t);
    horizon.lerp(this.assets.overcast.horizon.clone().multiplyScalar(ocGain), ocMix);
    this.fog.color.copy(horizon);
    this.fog.density = this.current.fog;
    const du = this.dome.material.uniforms;
    du.uFogColor.value.copy(horizon);
    du.uHaze.value = clamp(0.25 + oc * 0.5 + smoothstep(0.002, 0.006, this.current.fog) * 0.5, 0, 1);

    // ---- Water
    const wu = this.water.material.uniforms;
    wu.uTime.value = this.elapsed;
    wu.uSunDir.value.copy(this.sunDir);
    wu.uSunColor.value.copy(this.sunColor).multiplyScalar(sunI * 0.3 * (1 - ocMix * 0.8));
    wu.uFogColor.value.copy(horizon);
    wu.uFogDensity.value = this.fog.density;
    wu.uNight.value = this.nightFactor;
    wu.uLight.value = lerp(0.35, 1, day) * lerp(1, 0.7, ocMix);

    if (this.rain) {
      const on = this.current.rain > 0.05;
      this.rain.visible = on;
      if (on) {
        (this.rain.material as THREE.LineBasicMaterial).opacity = 0.35 * this.current.rain;
        this.rain.position.copy(focus);
        const pos = this.rain.geometry.getAttribute("position") as THREE.BufferAttribute;
        const arr = pos.array as Float32Array;
        const fall = this.rainVelocity * dt;
        for (let i = 0; i < arr.length; i += 6) {
          arr[i + 1] -= fall;
          arr[i + 4] -= fall;
          if (arr[i + 4] < -2) {
            arr[i + 1] += 42;
            arr[i + 4] += 42;
          }
        }
        pos.needsUpdate = true;
      }
    }

    // ---- Image-based lighting: re-render the blended HDRIs when the blend moved enough.
    const envIntensity = lerp(la.env, lb.env, t) * lerp(1, OVERCAST_LIGHT.env, ocMix);
    this.scene.environmentIntensity = envIntensity;
    this.envTimer -= dt;
    const key = `${a.key}|${b.key}|${Math.round(t * 20)}|${Math.round(ocMix * 10)}`;
    if (force || (this.envTimer <= 0 && key !== this.envKey)) {
      this.envTimer = 1.5;
      this.envKey = key;
      const eu = this.envDome.material.uniforms;
      eu.uSkyA.value = a.lighting;
      eu.uSkyB.value = b.lighting;
      eu.uSkyC.value = this.assets.overcast.lighting;
      eu.uMixAB.value = t;
      eu.uMixC.value = ocMix;
      eu.uRot.value.set(rotA, rotB, rotC);
      eu.uGain.value.set(1, 1, lerp(0.15, 1, day));
      const prevTone = this.renderer.toneMapping;
      this.renderer.toneMapping = THREE.NoToneMapping;
      const next = this.pmrem.fromScene(this.envScene, 0, 0.1, 200);
      this.renderer.toneMapping = prevTone;
      this.envTarget?.dispose();
      this.envTarget = next;
      this.scene.environment = next.texture;
    }
  }

  get rainAmount() {
    return clamp(this.current.rain, 0, 1);
  }

  dispose() {
    this.envTarget?.dispose();
    this.pmrem.dispose();
    this.water.geometry.dispose();
    this.water.material.dispose();
    this.dome.geometry.dispose();
    this.dome.material.dispose();
    this.envDome.geometry.dispose();
    this.envDome.material.dispose();
    if (this.rain) {
      this.rain.geometry.dispose();
      (this.rain.material as THREE.Material).dispose();
    }
  }
}
