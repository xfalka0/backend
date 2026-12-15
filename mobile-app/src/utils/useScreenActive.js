import { useCallback, useContext, useEffect, useState } from 'react';
import { AccessibilityInfo, AppState, InteractionManager } from 'react-native';
import { NavigationContext } from '@react-navigation/native';
import { useReducedMotion } from 'react-native-reanimated';
import { PERFORMANCE } from '../config';
import { useAppStore } from '../store/useAppStore';

// Module-level shared singletons so N screens/components never create N native bridge listeners
let sharedSysReduceMotion = false;
let sharedIsAppActive = AppState.currentState === 'active';
let lastReduceMotionCheckAt = 0;
let listenersInitialized = false;
const reduceMotionSubscribers = new Set();
const appActiveSubscribers = new Set();

function refreshSharedReduceMotion(force = false) {
    const now = Date.now();
    if (!force && now - lastReduceMotionCheckAt < 15000) return;
    lastReduceMotionCheckAt = now;

    if (typeof AccessibilityInfo?.isReduceMotionEnabled === 'function') {
        AccessibilityInfo.isReduceMotionEnabled()
            .then((enabled) => {
                const next = Boolean(enabled);
                if (next !== sharedSysReduceMotion) {
                    sharedSysReduceMotion = next;
                    reduceMotionSubscribers.forEach((fn) => fn(next));
                }
            })
            .catch(() => {});
    }
}

function ensureSharedMotionListeners() {
    if (listenersInitialized) return;
    listenersInitialized = true;
    refreshSharedReduceMotion(true);

    if (typeof AccessibilityInfo?.addEventListener === 'function') {
        AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) => {
            const next = Boolean(enabled);
            if (next !== sharedSysReduceMotion) {
                sharedSysReduceMotion = next;
                reduceMotionSubscribers.forEach((fn) => fn(next));
            }
        });
    }

    AppState.addEventListener('change', (nextState) => {
        const nextActive = nextState === 'active';
        if (nextActive !== sharedIsAppActive) {
            sharedIsAppActive = nextActive;
            appActiveSubscribers.forEach((fn) => fn(nextActive));
        }
        if (nextActive) {
            refreshSharedReduceMotion(true);
        }
    });
}

/**
 * Schedules background focus work (AsyncStorage/API sync) after tab bar animation settles (~240ms),
 * returning a cancel handle for useFocusEffect cleanup.
 */
export function scheduleAfterTabTransition(callback, delayMs = 220) {
    let cancelled = false;
    let timerId = null;
    const interactionTask = InteractionManager.runAfterInteractions(() => {
        if (cancelled) return;
        timerId = setTimeout(() => {
            if (!cancelled) callback();
        }, delayMs);
    });

    return {
        cancel: () => {
            cancelled = true;
            interactionTask?.cancel?.();
            if (timerId) {
                clearTimeout(timerId);
                timerId = null;
            }
        },
    };
}

/**
 * Live accessibility & performance motion preferences hook.
 * Backed by module-level singleton listeners so mounting or switching tabs adds zero bridge overhead.
 */
export function useMotionPreferences() {
    const reanimatedReduced = useReducedMotion();
    const performanceMode = useAppStore((state) => state.performanceMode);
    const [sysReduceMotion, setSysReduceMotion] = useState(sharedSysReduceMotion);

    const refreshReduceMotion = useCallback(() => {
        refreshSharedReduceMotion(false);
    }, []);

    useEffect(() => {
        ensureSharedMotionListeners();
        setSysReduceMotion(sharedSysReduceMotion);
        reduceMotionSubscribers.add(setSysReduceMotion);
        return () => {
            reduceMotionSubscribers.delete(setSysReduceMotion);
        };
    }, []);

    const reducedMotion = Boolean(PERFORMANCE.reduceMotion || reanimatedReduced || sysReduceMotion);
    const isLowPerf = Boolean(reducedMotion || performanceMode === 'low');

    return {
        performanceMode,
        reducedMotion,
        sysReduceMotion,
        isLowPerf,
        refreshReduceMotion,
    };
}

/**
 * Tracks whether the host screen is focused, the app is active in the foreground,
 * and continuous animations are allowed under current performance/accessibility settings.
 */
export function useScreenActive() {
    const navigation = useContext(NavigationContext);
    const {
        performanceMode,
        reducedMotion,
        sysReduceMotion,
        isLowPerf,
        refreshReduceMotion,
    } = useMotionPreferences();

    const [isFocused, setIsFocused] = useState(() => {
        if (navigation && typeof navigation.isFocused === 'function') {
            return navigation.isFocused();
        }
        return true;
    });
    const [isAppActive, setIsAppActive] = useState(sharedIsAppActive);

    useEffect(() => {
        ensureSharedMotionListeners();
        setIsAppActive(sharedIsAppActive);
        appActiveSubscribers.add(setIsAppActive);
        return () => {
            appActiveSubscribers.delete(setIsAppActive);
        };
    }, []);

    useEffect(() => {
        if (!navigation || typeof navigation.addListener !== 'function') {
            setIsFocused(true);
            return;
        }

        if (typeof navigation.isFocused === 'function') {
            setIsFocused(navigation.isFocused());
        }

        const unsubFocus = navigation.addListener('focus', () => {
            setIsFocused(true);
        });
        const unsubBlur = navigation.addListener('blur', () => {
            setIsFocused(false);
        });

        return () => {
            if (typeof unsubFocus === 'function') unsubFocus();
            if (typeof unsubBlur === 'function') unsubBlur();
        };
    }, [navigation]);

    const isActive = isFocused && isAppActive;

    return {
        isFocused,
        isAppActive,
        isActive,
        performanceMode,
        reducedMotion,
        sysReduceMotion,
        isLowPerf,
        shouldAnimate: isActive && !isLowPerf,
    };
}
