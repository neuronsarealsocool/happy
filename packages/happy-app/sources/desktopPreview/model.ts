import * as T from 'three';
import { studioSetup, type Preset } from './studio';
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
    pivot.updateMatrixWorld(true);
    const studioView = studioSetup(model, sphere, pivot);
    const light = new T.DirectionalLight(0xfff5e7, 1.9);
    light.position.set(3, 5, 4);
    light.castShadow = true;
    light.shadow.mapSize.set(1024, 1024);
    Object.assign(light.shadow.camera, { left: -2, right: 2, top: 2, bottom: -2, near: 0.1, far: 14 });
    light.shadow.camera.updateProjectionMatrix();
    light.shadow.normalBias = 0.003;
    model.traverse(node => {
        if (node instanceof T.Mesh) node.castShadow = ![node.material].flat().some(m =>
            m.emissive?.getHex() && m.emissiveIntensity > 1);
    });
    const floor = new T.Mesh(new T.PlaneGeometry(12, 12), new T.ShadowMaterial({ opacity: 0.6 }));
    floor.rotation.x = -Math.PI / 2;
    floor.material.side = T.DoubleSide;
    floor.position.y = studioView.floorY - 0.002;
    floor.receiveShadow = true;
    const rim = new T.DirectionalLight(0xc6deff, 1.5);
    rim.position.set(-3, 2, -4);
    scene.add(pivot, floor, light, rim, studioView.rig);
    const mixer = new T.AnimationMixer(model);
    if (animations.length) mixer.clipAction(animations[0]).play();
    const camera = new T.PerspectiveCamera(studioView.fov, 1, 0.005, 200);
    const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFShadowMap;
    light.shadow.radius = 5;
    renderer.toneMapping = T.ACESFilmicToneMapping;
    const studio = new RoomEnvironment();
    const generator = new T.PMREMGenerator(renderer);
    const environment = generator.fromScene(studio, 0.015);
    scene.environment = environment.texture;
    const setPreset = (preset: Preset) => {
        const dark = preset === 'Dark Studio';
        const day = preset === 'Daylight';
        const original = preset === 'Original Scene';
        const authored = original && (studioView.embedded.length + studioView.rig.children.length > 0);
        studioView.rig.visible = original;
        for (const source of studioView.embedded) source.visible = original;
        light.visible = rim.visible = !authored;
        floor.visible = !original;
        light.position.set(day ? 4 : -4, day ? 7 : 6, 2);
        light.color.set(day ? 0xffedcd : 0xffffff);
        light.intensity = day ? 2.8 : dark ? 0.8 : 1.32;
        rim.position.set(1, 4, -4);
        rim.color.set(dark ? 0x90baff : 0xffffff);
        rim.intensity = dark ? 2.4 : day ? 0.55 : 1.14;
        renderer.toneMappingExposure = dark ? 0.88 : 1.1;
        scene.environmentIntensity = dark ? 0.38 : authored ? 0.42 : day ? 1.25 : 1;
        canvas.style.background = original ? studioView.world?.getStyle() ?? '#45474c'
            : dark ? 'linear-gradient(#0a0b10,#272c36 60%,#121318 85%)'
            : day ? 'linear-gradient(#8ab9e6,#edf8ff 57%,#e4e2dc 78%)'
            : 'linear-gradient(#29292d,#767678 58%,#fafafa 78%)';
    };
    setPreset('Studio');
    studio.dispose();
    generator.dispose();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    const controls = new OrbitControls(camera, canvas);
    controls.maxDistance = 80;
    controls.minDistance = 0.05;
    const { home, target } = studioView;
    controls.target.copy(target);
    let fit = 0;
    const move = (action: CameraAction) => {
        const offset = camera.position.clone().sub(controls.target);
        if (action === 'reset') {
            controls.target.copy(target);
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
        camera.fov = studioView.verticalFov(camera.aspect);
        const nextFit = studioView.fit(Math.max(1, camera.aspect));
        controls.maxDistance = Math.max(80, nextFit * 2);
        camera.far = controls.maxDistance * 3;
        if (!fit) camera.position.copy(home).multiplyScalar(nextFit).add(target);
        else camera.position.sub(controls.target).multiplyScalar(nextFit / fit).add(controls.target);
        fit = nextFit;
        camera.updateProjectionMatrix();
        controls.update();
    });
    resize.observe(canvas);
    const clock = new T.Clock();
    renderer.setAnimationLoop(() => {
        if (!canvas.clientWidth || !canvas.clientHeight) return;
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
    return { move, dispose, setPreset, render: studioView.render };
}
