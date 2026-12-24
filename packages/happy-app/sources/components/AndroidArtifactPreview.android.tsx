import * as React from 'react';
import { NativeModules } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import type { ArtifactPreviewProps } from './AndroidArtifactPreview';

export function AndroidArtifactPreview({ sessionId, target, onClose }: ArtifactPreviewProps) {
    const focused = useIsFocused();
    const close = React.useRef(onClose);
    close.current = onClose;
    React.useEffect(() => {
        if (!focused) return;
        let active = true;
        const bridge = NativeModules.HappyChatHeads;
        bridge.openPreview(sessionId, JSON.stringify(target)).finally(() => {
            if (active) close.current();
        });
        return () => {
            active = false;
            bridge.closePreview();
        };
    }, [focused, sessionId, target]);
    return null;
}
