import * as T from 'three';

export type Preset = 'Studio' | 'Daylight' | 'Dark Studio' | 'Original Scene';

const vector = (v: unknown): v is number[] => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);

export function studioSetup(model: T.Object3D, sphere: T.Sphere, pivot: T.Group) {
    const data = model.userData.agenticStudio;
    const render: string | undefined = typeof data?.render === 'string' && data.render.length < 17e6 &&
        /^data:image\/png;base64,iVBORw0KGgo/.test(data.render) ? data.render : undefined;
    const embedded: T.Light[] = [];
    const cameras: T.PerspectiveCamera[] = [];
    model.traverse(o => {
        if (o instanceof T.Light) embedded.push(o);
        if (o instanceof T.PerspectiveCamera) cameras.push(o);
    });
    const saved = cameras[0];
    const position = new T.Vector3();
    const direction = new T.Vector3();
    let aspect = 1, fov = 30;
    if (vector(data?.position) && vector(data.direction) && data.aspect > 0 && data.aspect < 20 &&
        data.tanHalfFov > 0 && data.tanHalfFov < 10) {
        position.fromArray(data.position).sub(sphere.center).divideScalar(sphere.radius);
        direction.fromArray(data.direction).normalize();
        aspect = data.aspect;
        fov = T.MathUtils.radToDeg(2 * Math.atan(data.tanHalfFov));
    } else if (saved) {
        saved.getWorldPosition(position);
        saved.getWorldDirection(direction);
        aspect = saved.aspect || 1;
        fov = saved.fov;
    }
    const original = direction.lengthSq() > 0;
    const distance = Math.max(0.05, -position.dot(direction));
    const target = original ? position.clone().addScaledVector(direction, distance) : new T.Vector3();
    const bounds = new T.Box3().setFromObject(pivot);
    const size = bounds.getSize(new T.Vector3());
    // Use a low angle only for detached overhead fixtures, never for the whole subject.
    let overhead = false;
    model.traverse(o => {
        if (!(o instanceof T.Mesh) || overhead || size.y < size.x * 0.4) return;
        const box = new T.Box3().setFromObject(o);
        if (box.min.y > bounds.max.y - size.y * 0.12 &&
            [o.material].flat().some(m => m.emissive?.getHex() && m.emissiveIntensity > 1)) overhead = true;
    });
    const home = original ? direction.negate() : new T.Vector3(
        size.x > size.z ? -1.05 : 0.48, overhead ? -0.16 : size.y < size.x * 0.4 ? 0.28 : 0.42, 1).normalize();

    // Fit visible geometry instead of empty corners of a bounding sphere.
    const right = new T.Vector3().crossVectors(new T.Vector3(0, 1, 0), home).normalize();
    const up = new T.Vector3().crossVectors(home, right);
    const tan = Math.tan(T.MathUtils.degToRad(fov / 2));
    let vertical = 0, horizontal = 0;
    const point = new T.Vector3();
    if (!original) model.traverse(o => {
        if (!(o instanceof T.Mesh)) return;
        const vertices = o.geometry.getAttribute('position');
        if (!vertices) return;
        const step = Math.max(1, Math.ceil(vertices.count / 512));
        for (let i = 0; i < vertices.count; i += step) {
            const p = point.fromBufferAttribute(vertices, i).applyMatrix4(o.matrixWorld);
            const depth = p.dot(home);
            vertical = Math.max(vertical, depth + 1.18 * Math.abs(p.dot(up)) / tan);
            horizontal = Math.max(horizontal, depth + 1.18 * Math.abs(p.dot(right)) / tan);
        }
    });
    function fit(ratio: number) {
        if (original) return distance;
        if (!vertical && !horizontal) return 1.2 / tan;
        return Math.max(1.05, vertical, 1 + (horizontal - 1) / ratio);
    }

    const rig = new T.Group();
    if (Array.isArray(data?.lights)) for (const lamp of data.lights.slice(0, 12)) {
        if (!vector(lamp?.color) || !vector(lamp.direction) || !vector(lamp.position) || !Number.isFinite(lamp.power)) continue;
        const sun = lamp.type === 'SUN';
        const source = sun ? new T.DirectionalLight() : new T.PointLight();
        source.color.fromArray(lamp.color);
        source.intensity = T.MathUtils.clamp(sun ? lamp.power : lamp.power / (4 * Math.PI * sphere.radius ** 2), 0, 100);
        if (sun) source.position.fromArray(lamp.direction).negate();
        else source.position.fromArray(lamp.position).sub(sphere.center).divideScalar(sphere.radius);
        rig.add(source);
    }
    const world = vector(data?.world) ? new T.Color().fromArray(data.world) : null;
    function verticalFov(ratio: number) {
        const scale = original ? Math.max(1, aspect / ratio) : Math.max(1, 1 / ratio);
        return T.MathUtils.radToDeg(2 * Math.atan(tan * scale));
    }
    return { rig, embedded, world, render, home, target, fov, fit, verticalFov, floorY: bounds.min.y };
}
