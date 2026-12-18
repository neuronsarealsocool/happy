import * as T from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';

export type CameraAction = 'in' | 'out' | 'reset' | 'left' | 'right' | 'up' | 'down' |
    'panLeft' | 'panRight' | 'panUp' | 'panDown';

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
    const light = new T.DirectionalLight(0xfff5e7, 1.9);
    light.position.set(3, 5, 4);
    light.castShadow = true;
    light.shadow.mapSize.set(1024, 1024);
    Object.assign(light.shadow.camera, { left: -2, right: 2, top: 2, bottom: -2, near: 0.1, far: 14 });
    light.shadow.camera.updateProjectionMatrix();
    light.shadow.normalBias = 0.003;
    model.traverse(node => { if (node instanceof T.Mesh) node.castShadow = true; });
    const floor = new T.Mesh(new T.PlaneGeometry(12, 12), new T.ShadowMaterial({ opacity: 0.6 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = new T.Box3().setFromObject(pivot).min.y - 0.002;
    floor.receiveShadow = true;
    const rim = new T.DirectionalLight(0xc6deff, 1.5);
    rim.position.set(-3, 2, -4);
    scene.add(pivot, floor, light, rim);
    const mixer = new T.AnimationMixer(model);
    if (animations.length) mixer.clipAction(animations[0]).play();
    const camera = new T.PerspectiveCamera(42, 1, 0.01, 200);
    camera.position.set(1, 0.6, 2);
    const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFSoftShadowMap;
    renderer.toneMapping = T.ACESFilmicToneMapping;
    const studio = new RoomEnvironment();
    const generator = new T.PMREMGenerator(renderer);
    const environment = generator.fromScene(studio, 0.04);
    scene.environment = environment.texture;
    scene.environmentIntensity = 0.75;
    studio.dispose();
    generator.dispose();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    const controls = new OrbitControls(camera, canvas);
    controls.maxDistance = 80;
    controls.minDistance = 0.05;
    const home = camera.position.clone().normalize();
    let fit = 0;
    const move = (action: CameraAction) => {
        const offset = camera.position.clone().sub(controls.target);
        if (action === 'reset') {
            controls.target.set(0, 0, 0);
            offset.copy(home).multiplyScalar(fit);
        } else if (action === 'in' || action === 'out') {
            offset.multiplyScalar(action === 'in' ? 0.8 : 1.25);
        } else if (action.startsWith('pan')) {
            const x = Number(action === 'panRight') - Number(action === 'panLeft');
            const y = Number(action === 'panUp') - Number(action === 'panDown');
            const step = offset.length() * 0.09 * Math.min(1, camera.aspect);
            controls.target.addScaledVector(new T.Vector3(x, y, 0).applyQuaternion(camera.quaternion), step);
        } else {
            const orbit = new T.Spherical().setFromVector3(offset);
            const step = Math.PI / 12;
            orbit.theta += (Number(action === 'right') - Number(action === 'left')) * step;
            orbit.phi += (Number(action === 'down') - Number(action === 'up')) * step;
            offset.setFromSpherical(orbit.makeSafe());
        }
        camera.position.copy(controls.target).add(offset);
        controls.update();
    };
    const resize = new ResizeObserver(() => {
        const { clientWidth: w, clientHeight: h } = canvas;
        if (!w || !h) return;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        const nextFit = 3.1 / Math.min(1, camera.aspect);
        if (!fit) camera.position.setLength(nextFit);
        else camera.position.sub(controls.target).multiplyScalar(nextFit / fit).add(controls.target);
        fit = nextFit;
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
    const dispose = () => {
        resize.disconnect();
        renderer.setAnimationLoop(null);
        controls.dispose();
        light.shadow.dispose();
        environment.dispose();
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
    return { move, dispose };
}
