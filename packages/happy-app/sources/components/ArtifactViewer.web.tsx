import * as React from 'react';
import { Ionicons } from '@expo/vector-icons';
import type { CameraAction } from '@/desktopPreview/model';
import type { Preset } from '@/desktopPreview/studio';
import type { ViewerProps } from './ArtifactViewer';
import { loadBlend } from '@/desktopPreview/blend';
import { sessionReadFile, sessionBash } from '@/sync/ops';
import { emulatorCommand, gesture } from '@/desktopPreview/emulator';

const fill = { width: '100%', height: '100%', minHeight: 0 } as const;

function Emulator({ sessionId }: { sessionId: string }) {
    const [frame, setFrame] = React.useState('');
    const [error, setError] = React.useState('');
    const [revision, refresh] = React.useReducer(x => x + 1, 0);
    const start = React.useRef<[number, number] | null>(null);
    const queue = React.useRef<string[]>([]);
    React.useEffect(() => {
        let disposed = false;
        let timer: ReturnType<typeof setTimeout>;
        setError('');
        async function poll() {
            if (document.hidden) {
                timer = setTimeout(poll, 750);
                return;
            }
            const command = emulatorCommand(queue.current.shift());
            const result = await sessionBash(sessionId, { command, cwd: '/', timeout: 12000 });
            if (disposed) return;
            const data = result.stdout?.trim() ?? '';
            if (!result.success || !data.startsWith('/9j/')) {
                setError('No emulator frame. Start one Android emulator on the Windows PC and use a session with shell access.');
                queue.current = [];
                return;
            }
            setFrame('data:image/jpeg;base64,' + data);
            timer = setTimeout(poll, 250);
        }
        void poll();
        return () => { disposed = true; clearTimeout(timer); };
    }, [sessionId, revision]);

    function point(e: React.PointerEvent<HTMLImageElement>): [number, number] {
        const box = e.currentTarget.getBoundingClientRect();
        return [(e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height];
    }
    if (error) return <div role="alert">{error} <button onClick={refresh}>Retry</button></div>;
    return <>
        <div style={{ flex: 1, minHeight: 0, display: 'grid', placeItems: 'center', gridTemplateRows: 'minmax(0,1fr)' }}>
            {frame ? <img src={frame} alt="Android emulator" draggable={false}
                style={{ maxWidth: '100%', maxHeight: '100%', touchAction: 'none', cursor: 'pointer' }}
                onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); start.current = point(e); }}
                onPointerCancel={() => { start.current = null; }}
                onPointerUp={e => {
                    if (start.current) queue.current.push(gesture(start.current, point(e)));
                    start.current = null;
                }} /> : 'Connecting to emulator...'}
        </div>
        <div style={{display:'flex', gap:16}}>
            <button onClick={() => queue.current.push('back')}>Back</button>
            <button onClick={() => queue.current.push('home')}>Home</button>
        </div>
    </>;
}

const commands: [CameraAction, string, string, React.ComponentProps<typeof Ionicons>['name']][] = [
    ['out', 'Zoom out', '-', 'remove'],
    ['in', 'Zoom in', '+', 'add'],
    ['reset', 'Reset view', '0', 'scan-outline'],
    ['left', 'Rotate left', 'ArrowLeft', 'chevron-back'],
    ['right', 'Rotate right', 'ArrowRight', 'chevron-forward'],
    ['up', 'Rotate up', 'ArrowUp', 'chevron-up'],
    ['down', 'Rotate down', 'ArrowDown', 'chevron-down'],
    ['panLeft', 'Pan left', 'Shift+ArrowLeft', 'arrow-back'],
    ['panRight', 'Pan right', 'Shift+ArrowRight', 'arrow-forward'],
    ['panUp', 'Pan up', 'Shift+ArrowUp', 'arrow-up'],
    ['panDown', 'Pan down', 'Shift+ArrowDown', 'arrow-down'],
];

function Model({ url, mime, blendPath, focusModel = true }: ViewerProps) {
    const canvas = React.useRef<HTMLCanvasElement>(null);
    React.useLayoutEffect(() => {
        if (focusModel) canvas.current?.focus({ preventScroll: true });
    }, [url, focusModel]);
    const move = React.useRef<((action: CameraAction) => void) | null>(null);
    const lighting = React.useRef<((preset: Preset) => void) | null>(null);
    const [reference, setReference] = React.useState<string>();
    const [still, setStill] = React.useState(false);
    const picker = React.useRef<HTMLInputElement>(null);
    const select = React.useRef<HTMLSelectElement>(null);
    React.useEffect(() => () => {
        if (reference?.startsWith('blob:')) URL.revokeObjectURL(reference);
    }, [reference]);
    const [ready, setReady] = React.useState(false);
    const [error, setError] = React.useState(false);
    React.useEffect(() => {
        setReady(false);
        setStill(false);
        setReference(undefined);
        if (select.current) select.current.value = 'Studio';
        const abort = new AbortController();
        let dispose: (() => void) | undefined;
        import('@/desktopPreview/model').then(async module => {
            if (canvas.current && !abort.signal.aborted) {
                const viewer = await module.renderModel(canvas.current, url, mime, abort.signal);
                dispose = viewer.dispose;
                if (abort.signal.aborted) dispose?.();
                else {
                    move.current = viewer.move;
                    lighting.current = viewer.setPreset;
                    setReference(viewer.render);
                    setReady(true);
                }
            }
        }).catch(() => { if (!abort.signal.aborted) setError(true); });
        return () => { abort.abort(); move.current = null; dispose?.(); };
    }, [url, mime]);
    return error ? <span role="alert">Unable to load model. Use a self-contained GLB, glTF, STL or OBJ and a WebGL browser.</span>
        : <div role="group" aria-label="3D viewer" style={{ ...fill, flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}
            onKeyDown={event => {
                if (still || event.target === select.current || !move.current || event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented) return;
                const key = event.key === '=' ? '+' : event.shiftKey && event.key.startsWith('Arrow')
                    ? 'Shift+' + event.key : event.key;
                const command = commands.find(item => item[2] === key);
                if (!command) return;
                event.preventDefault();
                event.stopPropagation();
                move.current(command[0]);
            }}>
            <style>{`
                .model-tools button { background:transparent; border:0; color:white; width:36px; height:36px; cursor:pointer; display:grid; place-items:center; border-radius:5px }
                .model-tools button:hover { background:#414853 }
                .model-tools button:active { background:#1764aa }
                .model-tools button:disabled { opacity:.45; cursor:wait }
                .model-tools button:focus-visible, .model-canvas:focus-visible { outline:2px solid #94caff; outline-offset:-2px }
                @media (pointer:coarse) { .model-tools button { width:44px; height:44px } }
            `}</style>
            <div style={{display:'flex', gap:8, justifyContent:'center', flexWrap:'wrap', colorScheme:'dark'}}>
                <select aria-label="Lighting environment" ref={select} disabled={!ready || still}
                    style={{background:'#282c32', color:'white', border:0, borderRadius:6, padding:'8px 12px'}}
                    onChange={e => lighting.current?.(e.currentTarget.value as Preset)}>
                    {(['Studio', 'Daylight', 'Dark Studio', 'Original Scene'] as const).map(name =>
                        <option key={name}>{name}</option>)}
                </select>
                <input type="file" ref={picker} hidden accept="image/png,image/jpeg,image/webp"
                    onChange={e => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        setReference(URL.createObjectURL(file));
                        setStill(true);
                        e.target.value = '';
                    }} />
                {!blendPath && <button type="button" disabled={!ready} style={{background:'#282c32', color:'white', border:0, borderRadius:6, padding:'8px 12px', cursor:'pointer'}}
                    onClick={() => {
                        if (!reference) return picker.current?.click();
                        setStill(!still);
                        if (still) requestAnimationFrame(() => canvas.current?.focus());
                    }}>{still ? 'Interactive 3D' : reference ? 'Original render' : 'Load render'}</button>}
            </div>
            {still && <img src={reference} alt="Original render" style={{...fill, flex:'1 1 0', objectFit:'contain'}}
                onError={() => { setStill(false); setReference(undefined); }} />}
            <canvas className="model-canvas" tabIndex={0} aria-label="Interactive 3D model" ref={canvas}
                onPointerDown={event => event.currentTarget.focus({ preventScroll: true })}
                style={{ ...fill, display: still ? 'none' : 'block', flex: '1 1 0', touchAction: 'none' }} />
            <div className="model-tools" style={{ display:'flex', flexWrap:'wrap', justifyContent:'center', gap:6 }}>
                {(['Zoom', 'Rotate', 'Pan'] as const).map((label, i) =>
                    <div role="group" aria-label={label} key={label} style={{ display:'flex', alignItems:'center', background:'#282c32', borderRadius:6 }}>
                        <span style={{ padding:'0 6px 0 10px', fontSize:12, color:'#ccd4df' }}>{label}</span>
                        {commands.slice([0,3,7][i], [3,7,11][i]).map(([id, title, key, icon]) =>
                            <button type="button" key={id} title={title + ' (' + key + ')'} aria-label={title}
                                aria-keyshortcuts={key === '+' ? 'Plus' : key} disabled={!ready || still} onClick={() => move.current?.(id)}>
                                <Ionicons name={icon} size={19} color="#eef3fc" />
                            </button>)}
                    </div>)}
            </div>
        </div>;
}

function BlendPreview({ path, ...props }: ViewerProps & { path: string }) {
    const [scene, setScene] = React.useState<{ url: string; camera?: string; fallback?: string }>();
    const [error, setError] = React.useState('');
    const [interactive, setInteractive] = React.useState(true);
    const focus = React.useRef(props.focusModel);
    React.useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        let url: string | undefined;
        const cancelFocus = () => { focus.current = false; };
        document.addEventListener('focusin', cancelFocus, { signal });
        document.addEventListener('input', cancelFocus, { signal });
        loadBlend(path, file => sessionReadFile(props.sessionId, file, signal), signal)
            .then(result => {
                if (!result || signal.aborted) return;
                url = URL.createObjectURL(result.file);
                setScene({ url, camera: result.camera, fallback: result.fallback });
            }).catch(e => { if (!signal.aborted) setError(e.message); });
        return () => {
            controller.abort();
            if (url) URL.revokeObjectURL(url);
        };
    }, [path, props.sessionId]);

    if (error) return <span role="alert">{error}</span>;
    if (!scene) return <span role="status">Preparing Blender preview on your PC…</span>;
    return <>
        {scene.fallback && <small>Saved export: {scene.fallback} (may be out of date)</small>}
        {scene.camera && <div role="group" aria-label="Blender view" style={{display:'flex', gap:4}}>
            {['Interactive 3D', 'Blender Camera'].map((label, index) => {
                const active = interactive === (index === 0);
                return <button key={label} type="button" aria-pressed={active}
                    style={{background:active ? '#1264bc' : '#282c32', color:'white', border:0, borderRadius:6, padding:'9px 12px', cursor:'pointer'}}
                    onClick={() => { focus.current = true; setInteractive(index === 0); }}>{label}</button>;
            })}
        </div>}
        {scene.camera && !interactive
            ? <img src={scene.camera} alt="Blender camera render" style={{...fill, flex:'1 1 0', objectFit:'contain'}}
                onError={() => setScene({ ...scene, camera: undefined })} />
            : <Model {...props} url={scene.url} mime="model/gltf-binary" focusModel={focus.current} />}
    </>;
}

// Read a bounded page even for multi-gigabyte text and unrecognized binary files.
function FilePage({ url, mime }: ViewerProps) {
    const [offset, move] = React.useState(0);
    const [page, show] = React.useState({ text: '', total: 0 });
    const binary = mime === 'application/octet-stream';
    const length = binary ? 512 : 32768;
    React.useEffect(() => {
        const abort = new AbortController();
        const signal = abort.signal;
        void (async () => {
            const response = await fetch(url, { headers: { Range: 'bytes=' + offset + '-' + (offset + length - 1) }, signal });
            if (!response.ok || (response.status !== 206 && Number(response.headers.get('Content-Length')) > length)) {
                throw new Error('Range unavailable');
            }
            const bytes = new Uint8Array(await response.arrayBuffer());
            const total = Number(response.headers.get('Content-Range')?.split('/')[1] ?? bytes.length);
            const text = binary ? Array.from({ length: Math.ceil(bytes.length / 16) }, (_, row) => {
                const chunk = bytes.subarray(row * 16, row * 16 + 16);
                return (offset + row * 16).toString(16).padStart(9, '0') + '  ' +
                    Array.from(chunk, n => n.toString(16).padStart(2, '0')).join(' ');
            }).join('\n') : new TextDecoder().decode(bytes);
            if (!signal.aborted) show({ text, total });
        })().catch(() => { if (!signal.aborted) show({ text: 'Preview unavailable. Reload the file.', total: 0 }); });
        return () => abort.abort();
    }, [url, offset, length, binary]);
    return <>
        <pre style={{ ...fill, flex: 1, overflow: 'auto', textAlign: 'left', whiteSpace: binary ? 'pre' : 'pre-wrap', overflowWrap: 'anywhere' }}>{page.text}</pre>
        {page.total > length && <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button aria-label="Previous page" disabled={!offset} onClick={() => move(offset - length)}>&larr;</button>
            <input type="range" aria-label="File page" min={0} max={Math.ceil(page.total / length) - 1}
                value={offset / length} onChange={e => move(Number(e.target.value) * length)} />
            <button aria-label="Next page" disabled={offset + length >= page.total} onClick={() => move(offset + length)}>&rarr;</button>
        </div>}
    </>;
}

export function ArtifactViewer(props: ViewerProps) {
    const { mime, url, name, sessionId } = props;
    const [error, failed] = React.useState(false);
    const [live, setLive] = React.useState(false);
    const apk = mime.includes('android.package');
    return <div style={{ ...fill, flex: 1, display:'flex', flexDirection:'column', justifyContent:'center', alignItems:'center',
        background:'#151619', color:'#fafafa', font:'15px system-ui', textAlign:'center', gap:12, padding:12, boxSizing:'border-box' }}>
        {props.blendPath ? <BlendPreview key={url} {...props} path={props.blendPath} />
        : mime === 'application/octet-stream' || mime === 'text/plain' || mime === 'text/markdown' ? <FilePage {...props} />
        : mime === 'application/pdf' || mime === 'text/html' ? <iframe src={url} title={name}
            sandbox={mime === 'text/html' ? 'allow-scripts' : undefined} referrerPolicy="no-referrer"
            style={{ ...fill, flex: 1, border: 0, background: 'white' }} />
        : mime.startsWith('image/') ? (error ? <span role="alert">Image unavailable. Download to open locally.</span>
            : <img src={url} alt={name} onError={() => failed(true)} style={{ ...fill, flex: 1, objectFit: 'contain' }} />)
        : apk ? <>
            {live ? <Emulator sessionId={sessionId} /> : <span>Install the build on your PC’s Android emulator to test it here.</span>}
            <button onClick={() => setLive(!live)}>{live ? 'Disconnect' : 'Control running emulator'}</button>
        </> : mime.startsWith('model/') ? <Model {...props} /> : error ? <span role="alert">Playback unavailable. Download to open in a compatible player.</span>
            : React.createElement(mime.startsWith('video/') ? 'video' : 'audio', {
                src:url, controls:true, playsInline:true, preload:'metadata', onError:() => failed(true),
                style:{width:'100%', maxHeight:'85%'}, referrerPolicy:'no-referrer',
            })}
        {/* Edge bypasses the service worker for download attributes. The worker sets Content-Disposition instead. */}
        <a href={props.streaming ? url + '?download' : url} download={props.streaming ? undefined : name}
            style={{ color:'#94caff', overflowWrap:'anywhere' }}>Download {name}</a>
        {props.streaming && <small>Keep this preview open until the download finishes.</small>}
    </div>;
}
