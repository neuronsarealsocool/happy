import * as React from 'react';
import type { ViewerProps } from './ArtifactViewer';
import { sessionBash } from '@/sync/ops';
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

function Model({ url, mime }: ViewerProps) {
    const canvas = React.useRef<HTMLCanvasElement>(null);
    const [error, setError] = React.useState(false);
    React.useEffect(() => {
        const abort = new AbortController();
        let dispose: (() => void) | undefined;
        import('@/desktopPreview/model').then(async module => {
            if (canvas.current && !abort.signal.aborted) {
                dispose = await module.renderModel(canvas.current, url, mime, abort.signal);
                if (abort.signal.aborted) dispose?.();
            }
        }).catch(() => { if (!abort.signal.aborted) setError(true); });
        return () => { abort.abort(); dispose?.(); };
    }, [url, mime]);
    return error ? <span role="alert">Unable to load model. Use a self-contained GLB, glTF, STL or OBJ and a WebGL browser.</span>
        : <canvas aria-label="Interactive 3D model" style={{ ...fill, flex: 1, touchAction: 'none' }} ref={canvas} />;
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
        {mime === 'application/octet-stream' || mime === 'text/plain' || mime === 'text/markdown' ? <FilePage {...props} />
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
