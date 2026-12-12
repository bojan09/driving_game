/**
 * Post-processing chain (pmndrs/postprocessing + N8AO):
 *   scene → [ambient occlusion] → bloom + tone mapping + colour grade + vignette → SMAA
 * Effects are merged into as few full-screen passes as possible. Quality levels:
 *   0 = off (renderer draws straight to screen with ACES tone mapping)
 *   1 = bloom, grading, SMAA
 *   2 = + half-resolution ambient occlusion
 */
import * as THREE from "three";
import {
  BloomEffect,
  BrightnessContrastEffect,
  EffectComposer,
  EffectPass,
  HueSaturationEffect,
  RenderPass,
  SMAAEffect,
  SMAAPreset,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from "postprocessing";
import { N8AOPostPass } from "n8ao";

export type PostLevel = 0 | 1 | 2;

export class PostFX {
  private composer: EffectComposer | null = null;
  private ao: N8AOPostPass | null = null;
  private bloom: BloomEffect | null = null;
  level: PostLevel = 0;

  constructor(
    private renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
  ) {}

  setLevel(level: PostLevel) {
    if (level === this.level && (level === 0 || this.composer)) return;
    this.disposeComposer();
    this.level = level;
    if (level === 0) {
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      return;
    }
    // Tone mapping moves to the end of the post chain.
    this.renderer.toneMapping = THREE.NoToneMapping;
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const composer = new EffectComposer(this.renderer, {
      frameBufferType: THREE.HalfFloatType,
      depthBuffer: true,
      stencilBuffer: level === 2,
      multisampling: 0,
    });
    composer.addPass(new RenderPass(this.scene, this.camera));
    if (level === 2) {
      const ao = new N8AOPostPass(this.scene, this.camera, size.x, size.y);
      ao.configuration.aoRadius = 2.2;
      ao.configuration.distanceFalloff = 0.6;
      ao.configuration.intensity = 2.4;
      ao.configuration.halfRes = true;
      ao.configuration.gammaCorrection = false;
      ao.setQualityMode("Low");
      composer.addPass(ao);
      this.ao = ao;
    }
    this.bloom = new BloomEffect({ mipmapBlur: true, luminanceThreshold: 1.0, luminanceSmoothing: 0.25, intensity: 0.55, radius: 0.7 });
    const tone = new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC });
    const contrast = new BrightnessContrastEffect({ contrast: 0.06, brightness: 0.0 });
    const sat = new HueSaturationEffect({ saturation: 0.08 });
    const vignette = new VignetteEffect({ offset: 0.32, darkness: 0.42 });
    composer.addPass(new EffectPass(this.camera, this.bloom, tone, contrast, sat, vignette));
    composer.addPass(new EffectPass(this.camera, new SMAAEffect({ preset: SMAAPreset.MEDIUM })));
    composer.setSize(size.x / this.renderer.getPixelRatio(), size.y / this.renderer.getPixelRatio(), false);
    this.composer = composer; // passes that need depth (AO) get the depth texture from the composer
  }

  setSize(width: number, height: number) {
    this.composer?.setSize(width, height, false);
  }

  /** Night needs a lower bloom threshold so lamps and windows glow. */
  setNight(night: number) {
    if (!this.bloom) return;
    this.bloom.luminanceMaterial.threshold = 1.0 - night * 0.45;
    this.bloom.intensity = 0.55 + night * 0.5;
  }

  render(dt: number) {
    if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }

  private disposeComposer() {
    this.composer?.dispose();
    this.composer = null;
    this.ao = null;
    this.bloom = null;
  }

  dispose() {
    this.disposeComposer();
  }
}
