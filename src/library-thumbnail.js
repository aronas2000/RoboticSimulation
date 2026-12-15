import { AmbientLight, Box3, DirectionalLight, OrthographicCamera, Scene, Vector3, WebGLRenderer } from 'three';

export function libraryThumbnail(model) {
  const bounds = new Box3().setFromObject(model);
  const center = bounds.getCenter(new Vector3());
  const radius = bounds.getSize(new Vector3()).length() / 2;
  if (!Number.isFinite(radius) || radius <= 0) return;

  const size = 144;
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('webgl2', { alpha: true, antialias: true, preserveDrawingBuffer: true });
  if (!context) return;

  const scene = new Scene();
  const extent = radius * 1.08;
  const camera = new OrthographicCamera(-extent, extent, extent, -extent, radius * 0.1, radius * 6);
  camera.up.set(0, 0, 1);
  camera.position.copy(center).addScaledVector(new Vector3(1, -1.5, 0.95).normalize(), radius * 3);
  camera.lookAt(center);
  const key = new DirectionalLight(0xfff4e6, 2.5);
  key.position.copy(camera.position);
  key.target.position.copy(center);
  let renderer;
  try {
    renderer = new WebGLRenderer({ canvas, context });
    renderer.setSize(size, size, false);
    scene.add(model, new AmbientLight(0xe4efff, 1.8), key, key.target);
    renderer.render(scene, camera);
    const thumbnail = canvas.toDataURL('image/webp', 0.75);
    if (thumbnail.startsWith('data:image/webp;base64,') && thumbnail.length <= 16000) return thumbnail;
  } catch {
    // Import remains available with a generic JT icon when rendering is unavailable.
  } finally {
    scene.remove(model);
    renderer?.dispose();
    context.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
