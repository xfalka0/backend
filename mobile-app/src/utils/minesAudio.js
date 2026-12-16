import { Audio } from 'expo-av';

const CHILL_MUSIC_ASSET = require('../../assets/sounds/mines_chill.wav');

const SFX_ASSETS = {
    diamond: require('../../assets/sounds/mines_diamond.wav'),
    mine: require('../../assets/sounds/mines_mine.wav'),
    cashout: require('../../assets/sounds/mines_cashout.wav'),
};

let audioConfigured = false;
let chillSound = null;
let chillLoadingPromise = null;
let chillMusicDesired = false;

const soundPools = {
    diamond: { pool: [], idx: 0, loading: null },
    mine: { pool: [], idx: 0, loading: null },
    cashout: { pool: [], idx: 0, loading: null },
};

async function ensureAudioMode() {
    if (audioConfigured) return;
    audioConfigured = true;
    try {
        await Audio.setAudioModeAsync({
            playsInSilentModeIOS: false,
            staysActiveInBackground: false,
            shouldDuckAndroid: false,
        });
    } catch (_) {}
}

async function ensurePool(key) {
    const slot = soundPools[key];
    const asset = SFX_ASSETS[key];
    if (!slot || !asset) return null;
    if (slot.pool.length > 0) return slot;

    if (!slot.loading) {
        slot.loading = (async () => {
            await ensureAudioMode();
            const count = key === 'diamond' ? 2 : 1;
            const createdList = [];
            for (let i = 0; i < count; i++) {
                const { sound } = await Audio.Sound.createAsync(asset, {
                    shouldPlay: false,
                    volume: key === 'mine' ? 0.72 : 0.65,
                });
                createdList.push(sound);
            }
            slot.pool = createdList;
            return slot;
        })().catch(() => {
            slot.loading = null;
            return null;
        });
    }

    return slot.loading;
}

/**
 * Starts (or resumes) the clean 44.1kHz chill lo-fi lounge loop.
 */
export async function startChillMusic() {
    chillMusicDesired = true;
    try {
        await ensureAudioMode();
        if (!chillMusicDesired) return;

        if (chillSound) {
            const st = await chillSound.getStatusAsync().catch(() => null);
            if (!chillMusicDesired) return;
            if (st?.isLoaded && !st.isPlaying) {
                await chillSound.playAsync();
            }
            return;
        }

        if (!chillLoadingPromise) {
            chillLoadingPromise = Audio.Sound.createAsync(CHILL_MUSIC_ASSET, {
                shouldPlay: false,
                isLooping: true,
                volume: 0.30,
            })
                .then(({ sound }) => {
                    chillLoadingPromise = null;
                    chillSound = sound;
                    return sound;
                })
                .catch(() => {
                    chillLoadingPromise = null;
                    return null;
                });
        }

        const loaded = await chillLoadingPromise;
        if (!loaded) return;
        if (!chillMusicDesired) {
            await loaded.stopAsync().catch(() => {});
            return;
        }
        await loaded.playAsync().catch(() => {});
    } catch (_) {}
}

/**
 * Pauses background chill music cleanly without interrupting SFX.
 */
export async function stopChillMusic() {
    chillMusicDesired = false;
    try {
        if (chillLoadingPromise) {
            const loaded = await chillLoadingPromise;
            if (loaded && !chillMusicDesired) {
                await loaded.pauseAsync().catch(() => {});
            }
        }
        if (chillSound) {
            const st = await chillSound.getStatusAsync().catch(() => null);
            if (st?.isLoaded && st.isPlaying) {
                await chillSound.pauseAsync().catch(() => {});
            }
        }
    } catch (_) {}
}

/**
 * Preloads core Mines SFX into memory when sound is active so rapid taps trigger reliably.
 */
export function preloadMinesSfx() {
    ensurePool('diamond').catch(() => {});
    ensurePool('mine').catch(() => {});
}

/**
 * Plays a Mines SFX key ('diamond' | 'mine' | 'cashout') using replayAsync so
 * Android ExoPlayer reliably restarts from 0 even after reaching playback end.
 */
export function playMinesSfx(key, soundEnabled) {
    if (!soundEnabled || !SFX_ASSETS[key]) return;
    ensurePool(key)
        .then((slot) => {
            if (!slot || slot.pool.length === 0) return;
            const sound = slot.pool[slot.idx % slot.pool.length];
            slot.idx = (slot.idx + 1) % slot.pool.length;
            if (!sound) return;
            return sound.replayAsync();
        })
        .catch(() => {});
}

/**
 * Releases all cached expo-av Sound objects and chill music on screen unmount.
 */
export async function unloadMinesSfx() {
    chillMusicDesired = false;
    try {
        const loaded = chillLoadingPromise ? await chillLoadingPromise : chillSound;
        chillSound = null;
        chillLoadingPromise = null;
        if (loaded) {
            await loaded.stopAsync().catch(() => {});
            await loaded.unloadAsync().catch(() => {});
        }
    } catch (_) {}

    for (const key of Object.keys(soundPools)) {
        const slot = soundPools[key];
        const items = slot.pool;
        slot.pool = [];
        slot.idx = 0;
        slot.loading = null;
        for (const sound of items) {
            try {
                await sound?.unloadAsync?.();
            } catch (_) {}
        }
    }
}
