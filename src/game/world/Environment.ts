/**
 * Sky, sun/moon lighting, day-night cycle, weather, fog, rain and the sea.
 * Exposes `nightFactor` and `wetness` so materials (windows, lamps, roads)
 * can react without knowing about the time system.
 */
import * as THREE from "three";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import { clamp, damp, lerp, smoothstep } from "../util/math";
import { WATER_LEVEL } from "./mapData";

export type Weather = "clear" | "cloudy" | "rain" | "fog";

const WEATHER_PARAMS: Record<Weather, { clouds: number; fog: number; light: number; wet: number; rain: number }> = {
  clear: { clouds: 0.25, fog: 0.0009, light: 1, wet: 0, rain: 0 },
  cloudy: { clouds: 0.7, fog: 0.0016, light: 0.7, wet: 0, rain: 0 },
  rain: { clouds: 0.95, fog: 0.0028, light: 0.45, wet: 1, rain: 1 },
  fog: { clouds: 0.6, fog: 0.0075, light: 0.6, wet: 0.3, rain: 0 },
};

/** Real seconds per in-game hour. A full day lasts 24 minutes. */
export const SECONDS_PER_HOUR = 60;

export interface EnvironmentOptions {
  shadows: boolean;
  shadowMapSize: number;
  rainDrops: number;
}

export class Environment {
  readonly sky: Sky;
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly water: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  readonly fog: THREE.FogExp2;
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
  private envScene = new THREE.Scene();
  private envSky: Sky;
  private envTarget: THREE.WebGLRenderTarget | null = null;
  private envTimer = 0;
  private sunDir = new THREE.Vector3();
  private elapsed = 0;

  constructor(
    private scene: THREE.Scene,
    private renderer: THREE.WebGLRenderer,
    opts: EnvironmentOptions,
    timeOfDay: number,
  ) {
    this.timeOfDay = timeOfDay;
    this.sky = new Sky();
    this.sky.scale.setScalar(2800);
    this.sky.frustumCulled = false;
    const u = this.sky.material.uniforms;
    u.turbidity.value = 4;
    u.rayleigh.value = 1.6;
    u.mieCoefficient.value = 0.004;
    u.mieDirectionalG.value = 0.85;
    u.cloudScale.value = 0.00025;
    u.cloudSpeed.value = 0.00003;
    scene.add(this.sky);

    this.envSky = new Sky();
    this.envSky.scale.setScalar(1000);
    this.envScene.add(this.envSky);
    this.pmrem = new THREE.PMREMGenerator(renderer);

    this.fog = new THREE.FogExp2(0xbfd4e6, 0.0012);
    scene.fog = this.fog;

    this.hemi = new THREE.HemisphereLight(0xcfe6ff, 0x6d6a55, 0.9);
    scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = opts.shadows;
    if (opts.shadows) {
      const s = this.sun.shadow;
      s.mapSize.set(opts.shadowMapSize, opts.shadowMapSize);
      const r = 70;
      s.camera.left = -r;
      s.camera.right = r;
      s.camera.top = r;
      s.camera.bottom = -r;
      s.camera.near = 1;
      s.camera.far = 600;
      s.bias = -0.0004;
      s.normalBias = 0.6;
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
        uTime: { value: 0 },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uSunColor: { value: new THREE.Color(1, 1, 1) },
        uSky: { value: new THREE.Color(0x9cc7ea) },
        uDeep: { value: new THREE.Color(0x0d5a7a) },
        uShallow: { value: new THREE.Color(0x3fc2c0) },
        uFogColor: { value: new THREE.Color() },
        uFogDensity: { value: 0.001 },
        uNight: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          vWorld = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime; uniform vec3 uSunDir; uniform vec3 uSunColor; uniform vec3 uSky;
        uniform vec3 uDeep; uniform vec3 uShallow; uniform vec3 uFogColor; uniform float uFogDensity; uniform float uNight;
        varying vec3 vWorld;
        float beach(float x) {
          return -smoothstep(350.0, 450.0, x) * 2.4 - smoothstep(450.0, 700.0, x) * 5.0;
        }
        vec2 waveGrad(vec2 p) {
          vec2 g = vec2(0.0);
          float t = uTime;
          g += vec2(0.8, 0.3) * cos(dot(p, vec2(0.8, 0.3)) * 0.35 + t * 1.1) * 0.35;
          g += vec2(-0.4, 0.9) * cos(dot(p, vec2(-0.4, 0.9)) * 0.6 + t * 1.6) * 0.22;
          g += vec2(0.6, -0.7) * cos(dot(p, vec2(0.6, -0.7)) * 1.4 + t * 2.3) * 0.12;
          g += vec2(-0.9, -0.2) * cos(dot(p, vec2(-0.9, -0.2)) * 3.1 + t * 3.4) * 0.06;
          return g;
        }
        void main() {
          vec3 view = cameraPosition - vWorld;
          float dist = length(view);
          vec3 V = view / dist;
          vec2 g = waveGrad(vWorld.xz) * mix(1.0, 0.35, smoothstep(80.0, 900.0, dist));
          vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
          float fres = 0.04 + 0.96 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
          float depth = ${WATER_LEVEL.toFixed(2)} - beach(vWorld.x);
          vec3 body = mix(uShallow, uDeep, smoothstep(0.2, 4.5, depth));
          body *= mix(1.0, 0.18, uNight);
          vec3 col = mix(body, uSky, fres * 0.85);
          vec3 H = normalize(uSunDir + V);
          float spec = pow(max(dot(N, H), 0.0), 220.0) * 3.0 * step(0.0, uSunDir.y);
          col += uSunColor * spec;
          float foam = smoothstep(0.45, 0.0, depth) * (0.6 + 0.4 * sin(vWorld.z * 0.35 + uTime * 1.7 + vWorld.x * 0.8));
          col = mix(col, vec3(0.95) * mix(1.0, 0.25, uNight), clamp(foam, 0.0, 1.0) * 0.8);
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
    const mat = new THREE.LineBasicMaterial({ color: 0xaec4d8, transparent: true, opacity: 0.45, depthWrite: false });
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

    // Sun path: rises 6:00 in the east (+x, over the sea), sets 18:00 in the west.
    const t = ((this.timeOfDay - 6) / 12) * Math.PI;
    const elevation = Math.sin(t);
    this.sunDir.set(Math.cos(t), elevation * 0.9 + 0.02, -0.35).normalize();
    const day = smoothstep(-0.12, 0.18, this.sunDir.y);
    const golden = smoothstep(0.45, 0.05, this.sunDir.y) * day;
    this.nightFactor = 1 - day;

    const u = this.sky.material.uniforms;
    u.sunPosition.value.copy(this.sunDir).multiplyScalar(450000);
    u.cloudCoverage.value = this.current.clouds;
    u.cloudDensity.value = lerp(0.35, 0.85, this.current.clouds);
    u.turbidity.value = lerp(3, 10, this.current.clouds);
    u.rayleigh.value = lerp(1.6, 0.6, this.current.clouds) + golden * 1.2;
    u.time.value = this.elapsed;

    const light = this.current.light;
    const sunColor = new THREE.Color().setRGB(1, lerp(1, 0.72, golden), lerp(1, 0.48, golden));
    const moon = this.nightFactor;
    // At night the "sun" light becomes a dim, blue moonlight from above.
    if (day > 0.01) {
      this.sun.position.copy(focus).addScaledVector(this.sunDir, 250);
      this.sun.color.copy(sunColor);
      this.sun.intensity = 2.7 * day * light;
    } else {
      this.sun.position.copy(focus).add(new THREE.Vector3(-80, 220, 60));
      this.sun.color.setRGB(0.6, 0.7, 1);
    }
    if (moon > 0.5) this.sun.intensity = 0.35 * moon;
    this.sun.target.position.copy(focus);
    this.hemi.intensity = lerp(0.22, 0.62, day) * lerp(0.75, 1, light);
    this.hemi.color.setRGB(lerp(0.35, 0.82, day), lerp(0.42, 0.9, day), lerp(0.7, 1, day));
    this.hemi.groundColor.setRGB(lerp(0.12, 0.45, day), lerp(0.12, 0.42, day), lerp(0.16, 0.34, day));

    const fogDay = new THREE.Color(0.75, 0.84, 0.92).lerp(new THREE.Color(0.98, 0.78, 0.6), golden * 0.7);
    fogDay.lerp(new THREE.Color(0.62, 0.66, 0.7), this.current.clouds * 0.6);
    const fogNight = new THREE.Color(0.05, 0.07, 0.12);
    this.fog.color.copy(fogDay).lerp(fogNight, this.nightFactor);
    this.fog.density = this.current.fog;
    this.renderer.toneMappingExposure = lerp(0.6, 0.8, day);

    const wu = this.water.material.uniforms;
    wu.uTime.value = this.elapsed;
    wu.uSunDir.value.copy(this.sunDir);
    wu.uSunColor.value.copy(sunColor).multiplyScalar(day * light);
    wu.uSky.value.copy(this.fog.color).lerp(new THREE.Color(0.55, 0.75, 0.95), day * 0.4 * light);
    wu.uFogColor.value.copy(this.fog.color);
    wu.uFogDensity.value = this.fog.density;
    wu.uNight.value = this.nightFactor;

    if (this.rain) {
      const on = this.current.rain > 0.05;
      this.rain.visible = on;
      if (on) {
        (this.rain.material as THREE.LineBasicMaterial).opacity = 0.45 * this.current.rain;
        this.rain.position.copy(focus);
        const pos = this.rain.geometry.getAttribute("position") as THREE.BufferAttribute;
        const a = pos.array as Float32Array;
        const fall = this.rainVelocity * dt;
        for (let i = 0; i < a.length; i += 6) {
          a[i + 1] -= fall;
          a[i + 4] -= fall;
          if (a[i + 4] < -2) {
            a[i + 1] += 42;
            a[i + 4] += 42;
          }
        }
        pos.needsUpdate = true;
      }
    }

    // Refresh image-based lighting occasionally (cheap enough every few seconds).
    this.envTimer -= dt;
    if (this.envTimer <= 0 || force) {
      this.envTimer = 4;
      const eu = this.envSky.material.uniforms;
      for (const key of Object.keys(u)) eu[key].value = u[key].value;
      eu.showSunDisc.value = 0;
      this.envTarget?.dispose();
      this.envTarget = this.pmrem.fromScene(this.envScene, 0, 1, 2000);
      this.scene.environment = this.envTarget.texture;
      this.scene.environmentIntensity = lerp(0.1, 0.5, day) * lerp(0.6, 1, light);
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
    this.sky.geometry.dispose();
    this.sky.material.dispose();
    this.envSky.geometry.dispose();
    this.envSky.material.dispose();
    if (this.rain) {
      this.rain.geometry.dispose();
      (this.rain.material as THREE.Material).dispose();
    }
  }
}
