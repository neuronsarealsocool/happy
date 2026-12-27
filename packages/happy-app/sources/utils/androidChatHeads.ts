import { conversationArtifact, presentedFiles, discoverPreviewTargetsInText } from './sessionPreviewTargets';
import { NativeEventEmitter, NativeModules, Platform } from 'react-native';
import type { Message } from '@/sync/typesMessage';
import type { Session } from '@/sync/storageTypes';
import { getSessionName } from '@/utils/sessionUtils';
import type { AttachmentPreview } from '@/sync/attachmentTypes';

type HappyChatHeadsModule = {
    canDrawOverlays: () => Promise<boolean>;
    openOverlaySettings: () => void;
    canReadNotifications: () => Promise<boolean>;
    openNotificationListenerSettings: () => void;
    showTestChatHead: (title?: string, body?: string, sessionId?: string, avatarUri?: string) => void;
    cacheSession: (sessionId: string, title: string, avatarUri: string, messagesJson: string | undefined, isWorking: boolean) => void;
    consumePendingReplies: (sessionId: string) => Promise<string>;
    acknowledgePendingReply: (sessionId: string, replyId: string) => Promise<void>;
    consumePendingAttachments: (sessionId: string) => Promise<string>;
    acknowledgePendingAttachment: (sessionId: string, attachmentId: string) => Promise<void>;
    getActiveSessionId: () => Promise<string>;
    addListener: (eventName: string) => void;
    removeListeners: (count: number) => void;
};

const nativeModule = Platform.OS === 'android'
    ? NativeModules.HappyChatHeads as HappyChatHeadsModule | undefined
    : undefined;
const nativeEvents = Platform.OS === 'android' && nativeModule
    ? new NativeEventEmitter(nativeModule)
    : null;

export const ANDROID_CHAT_HEAD_OPENED_EVENT = 'HappyChatHeadOpened';
export const ANDROID_CHAT_HEAD_REPLY_EVENT = 'HappyChatHeadReplyQueued';

export async function getActiveAndroidChatHeadSessionId(): Promise<string> {
    if (Platform.OS !== 'android' || !nativeModule) {
        return '';
    }
    return (await nativeModule.getActiveSessionId())?.trim() ?? '';
}

export function addAndroidChatHeadListener(
    eventName: typeof ANDROID_CHAT_HEAD_OPENED_EVENT | typeof ANDROID_CHAT_HEAD_REPLY_EVENT,
    listener: (event: { sessionId?: string }) => void
) {
    return nativeEvents?.addListener(eventName, listener) ?? null;
}

export async function canUseAndroidChatHeads(): Promise<boolean> {
    if (Platform.OS !== 'android' || !nativeModule) {
        return false;
    }
    return nativeModule.canDrawOverlays();
}

export function openAndroidChatHeadSettings() {
    if (Platform.OS !== 'android' || !nativeModule) {
        return;
    }
    nativeModule.openOverlaySettings();
}

export async function canUseAndroidNotificationAccess(): Promise<boolean> {
    if (Platform.OS !== 'android' || !nativeModule) {
        return false;
    }
    return nativeModule.canReadNotifications();
}

export function openAndroidNotificationAccessSettings() {
    if (Platform.OS !== 'android' || !nativeModule) {
        return;
    }
    nativeModule.openNotificationListenerSettings();
}

export function showAndroidChatHeadPreview() {
    if (Platform.OS !== 'android' || !nativeModule) {
        return;
    }
    nativeModule.showTestChatHead(
        'Agentic Messenger',
        'Chat heads are ready. New notifications can pop over other apps.',
        '',
        ''
    );
}

export function cacheAndroidChatHeadSession(
    sessionId: string,
    title: string,
    avatarUri: string | null | undefined,
    messages: Message[],
    isWorking = false,
) {
    if (Platform.OS !== 'android' || !nativeModule || !sessionId) {
        return;
    }

    const latest = conversationArtifact(messages);
    const chatMessages = [...messages]
        .sort((a, b) => a.createdAt - b.createdAt)
        .flatMap<{ text: string; outgoing: boolean; createdAt?: number; attachment?: boolean; preview?: string; latest?: boolean }>((message) => {
            const files = presentedFiles([message]);
            if (files.length) return files.map(file => ({
                text: file.title, outgoing: false, preview: JSON.stringify(file), latest: file.id === latest?.id,
            }));
            if (message.kind === 'user-text') {
                const text = (message.displayText ?? message.text).trim();
                return text ? [{ text, outgoing: true, createdAt: message.createdAt }] : [];
            }
            if (message.kind === 'agent-text' && !message.isThinking) {
                const text = message.text.trim();
                return text ? [{ text, outgoing: false, createdAt: message.createdAt }, ...discoverPreviewTargetsInText(text).map(file => ({
                    text: file.title, outgoing: false, preview: JSON.stringify(file),
                    latest: latest?.uri === file.uri && latest.createdAt === message.createdAt,
                }))] : [];
            }
            if (message.kind === 'tool-call' && message.tool.name === 'file') {
                const name = typeof message.tool.input?.name === 'string'
                    ? message.tool.input.name.trim()
                    : '';
                const text = name || message.tool.description?.replace(/^Attached (?:file|image):\s*/i, '').trim();
                return text ? [{ text: `Attachment: ${text}`, outgoing: false, attachment: true, createdAt: message.createdAt }] : [];
            }
            return [];
        });

    nativeModule.cacheSession(
        sessionId,
        title,
        avatarUri ?? '',
        JSON.stringify(chatMessages),
        isWorking,
    );
}

export function cacheAndroidChatHeadSessionSummaries(
    sessions: Session[],
    sessionProfilePictures: Record<string, string>,
    legacySessionProfilePictures: Record<string, string>
) {
    if (Platform.OS !== 'android' || !nativeModule) {
        return;
    }

    sessions.forEach((session) => {
        if (!session.id || session.metadata?.isSideChat) {
            return;
        }
        nativeModule.cacheSession(
            session.id,
            getSessionName(session),
            sessionProfilePictures[session.id] ?? legacySessionProfilePictures[session.id] ?? '',
            undefined,
            session.thinking,
        );
    });
}

export type AndroidChatHeadPendingReply = {
    id: string;
    text: string;
    createdAt: number;
};

export async function consumeAndroidChatHeadPendingReplies(sessionId: string): Promise<AndroidChatHeadPendingReply[]> {
    if (Platform.OS !== 'android' || !nativeModule || !sessionId) {
        return [];
    }

    const raw = await nativeModule.consumePendingReplies(sessionId);
    try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) {
            return [];
        }
        return parsed.flatMap((item) => {
            const text = typeof item?.text === 'string' ? item.text.trim() : '';
            if (!text) {
                return [];
            }
            return [{
                id: typeof item?.id === 'string' ? item.id : `${Date.now()}`,
                text,
                createdAt: typeof item?.createdAt === 'number' ? item.createdAt : Date.now(),
            }];
        });
    } catch {
        return [];
    }
}

export async function acknowledgeAndroidChatHeadPendingReply(sessionId: string, replyId: string): Promise<void> {
    if (Platform.OS !== 'android' || !nativeModule || !sessionId || !replyId) {
        return;
    }
    await nativeModule.acknowledgePendingReply(sessionId, replyId);
}

export type AndroidChatHeadPendingAttachment = AttachmentPreview & {
    createdAt: number;
};

export async function consumeAndroidChatHeadPendingAttachments(sessionId: string): Promise<AndroidChatHeadPendingAttachment[]> {
    if (Platform.OS !== 'android' || !nativeModule || !sessionId) return [];
    try {
        const parsed = JSON.parse(await nativeModule.consumePendingAttachments(sessionId));
        if (!Array.isArray(parsed)) return [];
        return parsed.flatMap((item) => {
            const id = typeof item?.id === 'string' ? item.id : '';
            const uri = typeof item?.uri === 'string' ? item.uri : '';
            const name = typeof item?.name === 'string' ? item.name : '';
            if (!id || !uri || !name) return [];
            return [{
                id,
                uri,
                name,
                mimeType: typeof item?.mimeType === 'string' ? item.mimeType : 'application/octet-stream',
                size: typeof item?.size === 'number' ? item.size : 0,
                width: 0,
                height: 0,
                createdAt: typeof item?.createdAt === 'number' ? item.createdAt : Date.now(),
            }];
        });
    } catch {
        return [];
    }
}

export async function acknowledgeAndroidChatHeadPendingAttachment(sessionId: string, attachmentId: string): Promise<void> {
    if (Platform.OS !== 'android' || !nativeModule || !sessionId || !attachmentId) return;
    await nativeModule.acknowledgePendingAttachment(sessionId, attachmentId);
}
