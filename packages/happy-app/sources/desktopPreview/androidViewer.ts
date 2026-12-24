import { renderModel, type CameraAction } from './model';
import type { Preset } from './studio';
import { marked } from 'marked';
import DOMPurify from 'dompurify';

const body = document.body;
const type = body.dataset.type!;
const style = document.createElement('style');
style.textContent = 'body{margin:0;display:flex;flex-direction:column;height:100dvh;font:16px system-ui}main,canvas,img,video,audio{width:100%;flex:1;min-height:0;object-fit:contain}main{overflow:auto;padding:12px;box-sizing:border-box;overflow-wrap:anywhere}nav{display:flex;overflow:auto;flex-shrink:0}button,select{background:white;color:#006ae7;min-height:44px;min-width:44px;border:0;font-size:16px}canvas{touch-action:none}pre{white-space:pre-wrap}img[hidden],canvas[hidden]{display:none}';
document.head.append(style);

function button(nav: HTMLElement, label: string, action: () => void) {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = action;
    nav.append(b);
    return b;
}

async function view() {
    if (type.startsWith('model/')) {
        const canvas = document.createElement('canvas');
        const nav = document.createElement('nav');
        body.append(canvas, nav);
        const scene = await renderModel(canvas, '/file', type, new AbortController().signal);
        // Service WebViews can't reliably open Android's separate select dialog.
        const modes: Preset[] = ['Studio', 'Daylight', 'Dark Studio', 'Original Scene'];
        let mode = 0;
        const lighting = button(nav, modes[0], () => {
            mode = (mode + 1) % modes.length;
            scene.setPreset(modes[mode]);
            lighting.textContent = modes[mode];
        });
        lighting.style.flexShrink = '0';
        if (scene.render) {
            const still = new Image();
            still.src = scene.render;
            still.hidden = true;
            canvas.after(still);
            const blend = body.dataset.blend === 'true';
            const toggle = button(nav, blend ? 'Camera' : 'Render', () => {
                still.hidden = !still.hidden;
                canvas.hidden = !still.hidden;
                toggle.textContent = still.hidden ? (blend ? 'Camera' : 'Render') : '3D';
                for (const control of nav.children) if (control !== toggle) (control as HTMLElement).hidden = !still.hidden;
            });
            nav.prepend(toggle);
            if (blend) requestAnimationFrame(() => toggle.click());
        }
        for (const [key, label] of Object.entries({reset:'Reset', in:'+', out:'−', left:'←', right:'→', up:'↑', down:'↓'})) {
            button(nav, label, () => scene.move(key as CameraAction));
        }
        window.onpagehide = scene.dispose;
        return;
    }
    if (/^(audio|video|image)\//.test(type)) {
        const media = type.startsWith('image/') ? new Image() : document.createElement(type.startsWith('audio/') ? 'audio' : 'video');
        if (media instanceof HTMLMediaElement) media.controls = true;
        media.onerror = () => { body.textContent = 'Unsupported media. Use Open or Share.'; };
        media.src = '/file';
        body.append(media);
        return;
    }
    const main = document.createElement('main');
    const nav = document.createElement('nav');
    body.append(main, nav);
    const size = 32768;
    async function page(start: number) {
        const res = await fetch('/file', { headers: { Range: 'bytes=' + start + '-' + (start + size - 1) } });
        const total = Number(res.headers.get('Content-Range')?.split('/')[1]);
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (type === 'text/markdown') {
            main.innerHTML = DOMPurify.sanitize(await marked.parse(new TextDecoder().decode(bytes)), { USE_PROFILES: { html: true } });
        } else {
            const pre = document.createElement('pre');
            pre.textContent = type.startsWith('text/') ? new TextDecoder().decode(bytes) :
                Array.from(bytes, (b,i) => b.toString(16).padStart(2,'0') + (i%16 === 15 ? '\n' : ' ')).join('');
            main.replaceChildren(pre);
        }
        main.scrollTop = 0;
        nav.replaceChildren();
        if (start) button(nav, 'Previous', () => void page(start - size));
        if (start + size < total) button(nav, 'Next', () => void page(start + size));
    }
    await page(0);
}
view().catch(() => { body.textContent = 'Preview unavailable. Use Open or Share.'; });
