import { useCallback } from 'react';

export function useAudio() {
    const playSound = useCallback((file: File | null, fallback: () => void) => {
        if (file) {
            const url = URL.createObjectURL(file);
            const audio = new Audio(url);
            audio.play().catch(e => console.error("Failed to play custom sound:", e));
            audio.onended = () => URL.revokeObjectURL(url);
        } else {
            fallback();
        }
    }, []);

    return { playSound };
}
