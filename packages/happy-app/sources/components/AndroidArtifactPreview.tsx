import type { SessionPreviewTarget } from '@/utils/sessionPreviewTargets';

export type ArtifactPreviewProps = {
    target: SessionPreviewTarget;
    sessionId: string;
    projectPath?: string | null;
    onClose: () => void;
};

// Metro selects the Android implementation only for the Messenger APK.
export function AndroidArtifactPreview(_props: ArtifactPreviewProps) {
    return null;
}
