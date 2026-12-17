import * as T from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';

export async function renderModel(canvas: HTMLCanvasElement, url: string, mime: string, signal: AbortSignal) {
    const response = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw Error('Read failed');
    const data = await response.arrayBuffer();
    const manager = new T.LoadingManager();
    manager.setURLModifier(resource => {
        if (/^(data:|blob:)/.test(resource)) return resource;
        throw Error('Model requires external resources');
    });
    let model: T.Object3D;
    let animations: T.AnimationClip[] = [];
    if (mime === 'model/stl') {
        model = new T.Mesh(new STLLoader(manager).parse(data), new T.MeshStandardMaterial({ color: 0x93c8ff, side: T.DoubleSide }));
    } else if (mime === 'model/obj') {
        model = new OBJLoader(manager).parse(new TextDecoder().decode(data));
    } else {
        const asset = await new GLTFLoader(manager).parseAsync(data, '');
        model = asset.scene;
        animations = asset.animations;
    }
    const sphere = new T.Box3().setFromObject(model).getBoundingSphere(new T.Sphere());
    if (!Number.isFinite(sphere.radius) || sphere.radius <= 0) throw Error('No geometry');
    const scene = new T.Scene();
    const pivot = new T.Group();
    pivot.add(model);
    pivot.scale.setScalar(1 / sphere.radius);
    pivot.position.copy(sphere.center).multiplyScalar(-1 / sphere.radius);
    const light = new T.DirectionalLight(0xffffff, 2.3);
    light.position.set(3, 5, 4);
    scene.add(pivot, light, new T.HemisphereLight(0xffffff, 0xb1bfd8, 1.8));
    const mixer = new T.AnimationMixer(model);
    if (animations.length) mixer.clipAction(animations[0]).play();
    const camera = new T.PerspectiveCamera(42, 1, 0.01, 200);
    camera.position.set(1, 0.6, 2);
    const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    const controls = new OrbitControls(camera, canvas);
    controls.maxDistance = 80;
    const resize = new ResizeObserver(() => {
        const { clientWidth: w, clientHeight: h } = canvas;
        if (!w || !h) return;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.position.setLength(3.1 / Math.min(1, camera.aspect));
        camera.updateProjectionMatrix();
        controls.update();
    });
    resize.observe(canvas);
    const clock = new T.Clock();
    renderer.setAnimationLoop(() => {
        mixer.update(clock.getDelta());
        controls.update();
        renderer.render(scene, camera);
    });
    return () => {
        resize.disconnect();
        renderer.setAnimationLoop(null);
        controls.dispose();
        scene.traverse(node => {
            if (!(node instanceof T.Mesh || node instanceof T.Line || node instanceof T.Points)) return;
            node.geometry.dispose();
            for (const material of [node.material].flat()) {
                for (const value of Object.values(material)) if (value instanceof T.Texture) value.dispose();
                material.dispose();
            }
        });
        renderer.dispose();
    };
}
