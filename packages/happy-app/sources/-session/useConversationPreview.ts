import * as React from 'react';
import { Platform } from 'react-native';
import type { Message } from '@/sync/typesMessage';
import { conversationArtifact, discoverSessionPreviewTarget, type SessionPreviewTarget } from '@/utils/sessionPreviewTargets';
import { useSessionPreviewStore } from './sessionPreviewStore';

export function useConversationPreview(sessionId: string, focused: boolean, loaded: boolean,
    messages: Message[], path?: string | null, primary?: SessionPreviewTarget) {
    const previewVisit = React.useRef<string | null>(null);
    const registerDetectedPreview = useSessionPreviewStore.getState().registerDetectedPreview;
    React.useEffect(() => {
        if (!focused) {
            previewVisit.current = null;
            return;
        }
        if (!loaded) return;
        if (Platform.OS !== 'web' && Platform.OS !== 'android') {
            registerDetectedPreview(sessionId, discoverSessionPreviewTarget(messages, { projectPath: path }));
            return;
        }
        const artifact = conversationArtifact(messages, path, primary);
        if (!artifact) return;
        const entering = previewVisit.current !== sessionId;
        previewVisit.current = sessionId;
        registerDetectedPreview(sessionId, artifact, entering ? 'enter' : artifact === primary);
    }, [messages, registerDetectedPreview, path, sessionId, primary, loaded, focused]);
}
