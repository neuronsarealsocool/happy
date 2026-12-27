import { NativeModules, ToastAndroid } from 'react-native';
import { sessionReadFile } from '@/sync/ops';
import { mimeForPath, sessionReadablePathCandidates, friendlyReadError } from '@/desktopPreview/sessionFiles';
import { mobileHtml } from '@/desktopPreview/mobileHtml';
import { decodeBase64, encodeBase64 } from '@/encryption/base64';
import sodium from '@/encryption/libsodium.lib';
import { TokenStorage } from '@/auth/tokenStorage';
import { sync, syncRestoreForChatHead } from '@/sync/sync';
import { storage } from '@/sync/storage';
import { getSessionName } from '@/utils/sessionUtils';
import {
    acknowledgeAndroidChatHeadPendingReply,
    acknowledgeAndroidChatHeadPendingAttachment,
    cacheAndroidChatHeadSession,
    consumeAndroidChatHeadPendingAttachments,
    consumeAndroidChatHeadPendingReplies,
} from '@/utils/androidChatHeads';

export const ANDROID_CHAT_HEAD_REPLY_TASK = 'HappyChatHeadReplyTask';

const drainingSessions = new Set<string>();

export async function drainAndroidChatHeadReplies(sessionId: string) {
    if (!sessionId || drainingSessions.has(sessionId)) {
        return;
    }

    drainingSessions.add(sessionId);
    try {
        console.warn(`[chat-head] ${sessionId}: waiting for encryption`);
        await sodium.ready;
        const credentials = await TokenStorage.getCredentials();
        if (!credentials) {
            throw new Error('Agentic Messenger is not signed in');
        }
        console.warn(`[chat-head] ${sessionId}: restoring targeted sync`);
        await syncRestoreForChatHead(credentials, sessionId);
        console.warn(`[chat-head] ${sessionId}: targeted sync ready`);

        while (true) {
            const replies = await consumeAndroidChatHeadPendingReplies(sessionId);
            const attachments = await consumeAndroidChatHeadPendingAttachments(sessionId);
            console.warn(`[chat-head] ${sessionId}: found ${replies.length} pending replies`);
            if (replies.length === 0 && attachments.length === 0) {
                break;
            }
            if (attachments.length > 0) {
                console.warn(`[chat-head] ${sessionId}: sending ${attachments.length} attachment(s)`);
                try {
                    await sync.sendChatHeadMessage(sessionId, '', attachments);
                } catch (error) {
                    ToastAndroid.show('Upload not confirmed. Files remain queued.', ToastAndroid.LONG);
                    throw error;
                }
                for (const attachment of attachments) {
                    await acknowledgeAndroidChatHeadPendingAttachment(sessionId, attachment.id);
                }
            }
            for (const reply of replies) {
                console.warn(`[chat-head] ${sessionId}: sending ${reply.id}`);
                await sync.sendChatHeadMessage(sessionId, reply.text);
                console.warn(`[chat-head] ${sessionId}: acknowledging ${reply.id}`);
                await acknowledgeAndroidChatHeadPendingReply(sessionId, reply.id);
            }
        }

    } finally {
        drainingSessions.delete(sessionId);
    }
}

async function refreshAndroidChatHeadSession(sessionId: string) {
    await sodium.ready;
    const credentials = await TokenStorage.getCredentials();
    if (!credentials) {
        throw new Error('Agentic Messenger is not signed in');
    }
    await syncRestoreForChatHead(credentials, sessionId);
    await sync.refreshChatHeadSession(sessionId);
    const state = storage.getState();
    const session = state.sessions[sessionId];
    const messages = state.sessionMessages[sessionId]?.messages;
    if (session && messages) {
        cacheAndroidChatHeadSession(
            sessionId,
            getSessionName(session),
            '',
            messages,
            session.thinking,
        );
    }
}

export async function runAndroidChatHeadReplyTask(data: { sessionId?: unknown; refresh?: unknown; preview?: string }) {
    const sessionId = typeof data.sessionId === 'string' ? data.sessionId.trim() : '';
    if (!sessionId) {
        return;
    }
    if (data.preview) return deliverPreview(sessionId, JSON.parse(data.preview));
    console.log(`[chat-head] Headless reply task started for ${sessionId}`);
    try {
        if (data.refresh === true) {
            await refreshAndroidChatHeadSession(sessionId);
        } else {
            await drainAndroidChatHeadReplies(sessionId);
        }
        console.log(`[chat-head] Headless reply task completed for ${sessionId}`);
    } catch (error) {
        console.error(`[chat-head] Headless reply task failed for ${sessionId}`, error);
        throw error;
    }
}

async function deliverPreview(sessionId: string, request: { token: string; uri: string; title: string }) {
    const { token, uri, title } = request;
    const bridge = NativeModules.HappyChatHeads;
    const signal = new AbortController().signal;
    try {
        await sodium.ready;
        const credentials = await TokenStorage.getCredentials();
        if (!credentials) throw Error('Sign in to Agentic Messenger first.');
        await syncRestoreForChatHead(credentials, sessionId);
        const root = storage.getState().sessions[sessionId]?.metadata?.path;
        let error;
        for (const path of sessionReadablePathCandidates(uri, root)) {
            const result = await sessionReadFile(sessionId, path, signal, {});
            if (!result.success) { error = result.error; continue; }
            const mime = mimeForPath(path);
            if (result.streamSize && result.hash) {
                const { streamSize, hash } = result;
                let offset = 0;
                while (offset < streamSize) {
                    const chunk = await sessionReadFile(sessionId, path, signal, { offset, hash });
                    if (!chunk.success || !chunk.content || chunk.hash !== hash) throw Error('File changed or transfer interrupted.');
                    const written = await bridge.previewPart(token, chunk.content, streamSize);
                    if (!written) return;
                    offset += written;
                }
            } else {
                let data = result.content ?? '';
                if (mime === 'text/html') {
                    const html = await mobileHtml(path, new TextDecoder().decode(decodeBase64(data)),
                        async asset => (await sessionReadFile(sessionId, asset, signal)).content);
                    data = encodeBase64(new TextEncoder().encode(html));
                }
                const size = data.length / 4 * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
                for (let i = 0; i < data.length; i += 655360) {
                    if (!await bridge.previewPart(token, data.slice(i, i + 655360), size)) return;
                }
            }
            bridge.finishPreview(token, mime, '');
            return;
        }
        throw Error(friendlyReadError(error, title));
    } catch (e) {
        bridge.finishPreview(token, '', e instanceof Error ? e.message : 'Could not load file.');
    }
}
